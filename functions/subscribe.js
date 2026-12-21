// functions/subscribe.js
// Cloudflare Pages Function — Newsletter subscribe endpoint.
//
// Dec 2026: single opt-in. A new address is active at once and gets the first
// briefing; /confirm still works for old pending links. Account sign-up
// (functions/auth.js) uses activateSubscriber() when its box is ticked.
//
// June 2026: switched from "add + send briefing immediately" to DOUBLE OPT-IN:
//   1. POST /subscribe { email } → stores a pending record + emails a
//      confirmation link (protects sender reputation: typos, bots and
//      prank entries never reach the real list — and it's the consent
//      model GDPR/DPDP expect).
//   2. The link hits /confirm?email=…&token=… (functions/confirm.js) which
//      activates the address and sends the first briefing.
//
// Existing subscribers (stored before double opt-in) are grandfathered as
// active — nothing changes for them.
//
// KV layout (SUBSCRIBERS binding):
//   <email>            → active subscriber  { email, subscribedAt, source, confirmedAt? }
//   pending:<email>    → { token, at }      (TTL 7 days)
//   rl:<ip>            → signup rate-limit counters
//   meta:*             → operational bookkeeping (never emailed)
//
// Setup: Pages → Settings → Functions → KV namespace bindings → SUBSCRIBERS

import { resendFetch } from './lib/mailguard.js';
import { briefingContent, briefingDate, editorsTake, digestHtml, digestText } from './send-digest.js';
import { unsubscribeUrl } from './lib/feedlib.js';

const PENDING_TTL = 60 * 60 * 24 * 7; // unconfirmed signups expire after 7 days

// ── CORS: only our own origins may call this endpoint (review #6 — was '*';
// now consistent with auth.js). Same allow-list as functions/auth.js. ──
function corsOrigin(request) {
  const o = request.headers.get('Origin') || '';
  if (/^https:\/\/(www\.)?promptai\.in$/.test(o)) return o;
  if (/^https:\/\/[\w-]+\.pages\.dev$/.test(o)) return o;       // CF preview deploys
  if (/^http:\/\/localhost(:\d+)?$/.test(o)) return o;          // local dev
  return 'https://promptai.in';
}

const mkJson = (origin) => (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': origin }, extra),
  });

export async function onRequest(context) {
  const { request, env } = context;
  const json = mkJson(corsOrigin(request));

  // CORS preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': corsOrigin(request),
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }

  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    let email = '';
    let honeypot = '';
    let frequency = '';
    const contentType = request.headers.get('content-type') || '';

    if (contentType.includes('application/json')) {
      const body = await request.json();
      email = body.email || '';
      honeypot = body.website || '';
      frequency = body.frequency || '';
    } else {
      const body = await request.text();
      const params = new URLSearchParams(body);
      email = params.get('email') || '';
      honeypot = params.get('website') || '';
      frequency = params.get('frequency') || '';
    }
    // Frequency choice (review #3/#8): 'daily' or 'weekly'. A form that sends
    // no choice (pre-launch test, 14 Dec) signs new people up for the daily
    // brief the site promises and leaves an existing subscriber's choice alone.
    const chose = frequency === 'daily' || frequency === 'weekly';
    frequency = frequency === 'weekly' ? 'weekly' : 'daily';

    // ── Honeypot: real users never fill the hidden "website" field. If it's
    // populated, silently pretend success so the bot gets no signal. ──
    if (honeypot.trim()) return json({ success: true, message: 'Subscribed!' });

    email = email.trim().toLowerCase();

    // Validate
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: 'Invalid email address' }, 400);
    }

    // ── Rate limiting: max 5 signups per IP per hour (KV-backed). ──
    if (env.SUBSCRIBERS) {
      const ip = request.headers.get('CF-Connecting-IP')
        || request.headers.get('X-Forwarded-For') || 'unknown';
      const rlKey = 'rl:' + ip;
      try {
        const count = parseInt(await env.SUBSCRIBERS.get(rlKey) || '0', 10);
        if (count >= 5) {
          return json({ error: 'Too many requests — please try again later.' }, 429, { 'Retry-After': '3600' });
        }
        await env.SUBSCRIBERS.put(rlKey, String(count + 1), { expirationTtl: 3600 });
      } catch (e) { /* fail open */ }
    }

    const canEmail = !!(env.RESEND_API_KEY && env.FROM_EMAIL);

    // ── No KV configured → legacy behavior: just send the briefing once ──
    if (!env.SUBSCRIBERS) {
      let emailSent = false, emailError = null;
      if (canEmail) {
        const r = await sendFirstBriefing(env, email);
        emailSent = r.sent; emailError = r.error;
      }
      return json({ success: true, message: 'Subscribed!', emailSent, emailError });
    }

    // ── Already an ACTIVE subscriber → update frequency if they chose a new one ──
    const active = await env.SUBSCRIBERS.get(email);
    if (active) {
      let rec = {};
      try { rec = JSON.parse(active) || {}; } catch (e) {}
      const cur = rec.frequency === 'daily' ? 'daily' : 'weekly';
      if (chose && frequency !== cur) {
        rec.frequency = frequency;
        rec.frequencyUpdatedAt = new Date().toISOString();
        if (!rec.email) rec.email = email;
        await env.SUBSCRIBERS.put(email, JSON.stringify(rec));
        return json({ success: true, alreadySubscribed: true, frequency,
          message: frequency === 'daily'
            ? 'Switched you to the daily briefing — starting tomorrow.'
            : 'Switched you to the weekly digest — see you Tuesday!' });
      }
      return json({ success: true, alreadySubscribed: true,
        message: 'You’re already subscribed — see you in your inbox!' });
    }

    // ── New → active straight away (single opt-in, Dec 2026: Pradeep asked to
    // drop the confirm-by-email step). The first briefing goes out now; every
    // email carries a one-click unsubscribe. Honeypot + 5/hour/IP limit stay.
    const r = await activateSubscriber(env, email, frequency, 'promptai.in (signup form)');
    return json({ success: true, subscribed: true, emailSent: r.sent, emailError: r.error,
      message: r.sent ? 'You’re in! Your first briefing is on its way.' : 'You’re in! Your first briefing comes with the next send.' });

  } catch (err) {
    return json({ error: 'Server error', detail: err.message }, 500);
  }
}

// Make an address an active subscriber (welcome series included) and send the
// first briefing. Leaves an existing subscriber as it is.
export async function activateSubscriber(env, email, frequency, source) {
  if (!env.SUBSCRIBERS) return { sent: false, error: 'no KV' };
  if (await env.SUBSCRIBERS.get(email)) return { sent: false, error: null, already: true };
  const nowIso = new Date().toISOString();
  await env.SUBSCRIBERS.put(email, JSON.stringify({
    email, subscribedAt: nowIso, confirmedAt: nowIso, source: source || 'promptai.in',
    frequency: frequency === 'weekly' ? 'weekly' : 'daily',
    welcome: { enrolledAt: nowIso, sent: [] },
  }));
  try { await env.SUBSCRIBERS.delete('pending:' + email); } catch (e) {}
  if (!(env.RESEND_API_KEY && env.FROM_EMAIL)) return { sent: false, error: 'RESEND_API_KEY / FROM_EMAIL not configured' };
  return sendFirstBriefing(env, email);
}

async function sendFirstBriefing(env, email) {
  try {
    const content = await briefingContent(env);
    const hasContent = content.news.length + content.blogs.length > 0 || content.paper;
    if (!hasContent) return { sent: false, error: 'No content available' };
    const dateStr = briefingDate();
    const take = await editorsTake(env, 'https://promptai.in/');
    const unsub = await unsubscribeUrl(env, email);
    const issueDate = new Date().toISOString().slice(0, 10);
    const resp = await resendFetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.FROM_EMAIL,
        to: [email],
        subject: `✅ You're subscribed — your PromptAI briefing inside`,
        html: digestHtml({ ...content, dateStr, email, unsubUrl: unsub, issueDate, take }),
        text: digestText({ ...content, dateStr, email, unsubUrl: unsub, issueDate, take }),
        headers: {
          'List-Unsubscribe': '<' + unsub + '>',
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }),
    });
    if (resp.ok) return { sent: true, error: null };
    return { sent: false, error: (await resp.text()).slice(0, 300) };
  } catch (e) { return { sent: false, error: e.message }; }
}

// ── confirmation email (light briefing brand) ────────────────────────
// "Then every morning" for daily subscribers, "then every Tuesday" for weekly.
function cadenceLine(frequency) {
  return frequency === 'daily' ? 'every morning after that' : 'every Tuesday after that';
}
function confirmHtml(confirmUrl, frequency) {
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#eef2f7;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f7;"><tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:#fff;border-radius:16px;overflow:hidden;">
    <tr><td style="background:#0a1628;padding:26px 40px;font-family:Georgia,serif;font-size:22px;font-weight:bold;color:#fff;">
      <span style="display:inline-block;width:10px;height:10px;background:#2563eb;border-radius:50%;margin-right:9px;vertical-align:middle;"></span>PromptAI</td></tr>
    <tr><td style="padding:40px 40px 8px;font-family:Helvetica,Arial,sans-serif;">
      <div style="font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#2563eb;">One last step</div>
      <h1 style="margin:12px 0 0;font-family:Georgia,serif;font-size:30px;line-height:1.2;color:#0a1628;font-weight:normal;">Confirm your subscription</h1></td></tr>
    <tr><td style="padding:18px 40px 6px;font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:1.7;color:#475569;">
      <p style="margin:0 0 14px;">Tap the button below and your first PromptAI briefing — today's top AI story, 5 headlines, 5 good reads, one new paper and a prompt to try — lands right away. Then ${cadenceLine(frequency)}.</p></td></tr>
    <tr><td align="center" style="padding:16px 40px 32px;">
      <a href="${confirmUrl}" style="display:inline-block;padding:15px 36px;background:#2563eb;border-radius:10px;font-family:Helvetica,Arial,sans-serif;font-size:15px;font-weight:bold;color:#fff;text-decoration:none;">Confirm &amp; get my first briefing →</a></td></tr>
    <tr><td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:24px 40px;font-family:Helvetica,Arial,sans-serif;font-size:12px;line-height:1.7;color:#94a3b8;text-align:center;">
      Didn’t sign up at promptai.in? Ignore this email and you won’t be subscribed.<br/>
      The link expires in 7 days.</td></tr>
  </table></td></tr></table></body></html>`;
}

function confirmText(confirmUrl, frequency) {
  return [
    'PROMPTAI — CONFIRM YOUR SUBSCRIPTION',
    '====================================',
    '',
    'One last step: confirm your email and your first PromptAI briefing',
    'lands right away — then ' + cadenceLine(frequency) + '.',
    '',
    'Confirm: ' + confirmUrl,
    '',
    'Didn\u2019t sign up at promptai.in? Ignore this email and you won\u2019t be subscribed.',
    'The link expires in 7 days.',
  ].join('\n');
}
