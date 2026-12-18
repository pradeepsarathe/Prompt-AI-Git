// functions/api/contact.js
// ═══════════════════════════════════════════════════════════════════
// POST /api/contact — the message box on /contact.html (2026-12-11).
//
// Body (JSON): { topic, message, name?, email?, website (honeypot), page? }
// Returns:     { ok:true } | { ok:false, error } with 400 / 429 / 503
//
// Each message is:
//   1. saved to STATS KV as  contact:<ISO time>:<id>  (180-day TTL), so
//      nothing is lost even if email delivery fails, and
//   2. emailed to CONTACT_EMAIL (default hello@promptai.in) through Resend,
//      with Reply-To set to the sender's address when they gave one.
// Abuse guards: same-origin only, honeypot field, length limits, and at
// most 5 messages per IP per hour (KV counter rl:contact:<ip>).
// Uses existing bindings/secrets only: STATS, RESEND_API_KEY, FROM_EMAIL.
// ═══════════════════════════════════════════════════════════════════

import { resendFetch } from '../lib/mailguard.js';
const TOPICS = ['Feedback', 'Suggestion', 'Question', 'Partnership', 'Other'];
const HOURLY_LIMIT = 5;
const KEEP_SECONDS = 60 * 60 * 24 * 180;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function sameOrigin(request) {
  const o = request.headers.get('Origin') || '';
  if (!o) return true; // some browsers omit Origin on same-origin POSTs
  return /^https:\/\/(www\.)?promptai\.in$/.test(o) || /^https:\/\/[\w-]+\.pages\.dev$/.test(o) || /^http:\/\/localhost(:\d+)?$/.test(o);
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return json({ ok: false, error: 'Use POST' }, 405);
  if (!sameOrigin(request)) return json({ ok: false, error: 'Not allowed' }, 403);

  let body = {};
  try { body = (await request.json()) || {}; } catch (e) { return json({ ok: false, error: 'Bad request' }, 400); }

  // honeypot: real people never fill the hidden "website" field
  if (String(body.website || '').trim()) return json({ ok: true });

  const message = String(body.message || '').trim().slice(0, 4000);
  const name = String(body.name || '').trim().slice(0, 80);
  const email = String(body.email || '').trim().slice(0, 120);
  const topic = TOPICS.includes(body.topic) ? body.topic : 'Feedback';
  const page = String(body.page || '').slice(0, 300);
  if (message.length < 5) return json({ ok: false, error: 'Please write a little more.' }, 400);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (email && !emailOk) return json({ ok: false, error: 'That email address doesn’t look right.' }, 400);

  // rate limit per IP (fails open if KV is unavailable — email still has Resend's own limits)
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (env.STATS) {
    try {
      const rlKey = 'rl:contact:' + ip;
      const n = parseInt((await env.STATS.get(rlKey)) || '0', 10) || 0;
      if (n >= HOURLY_LIMIT) return json({ ok: false, error: 'You’ve sent a few messages already — please try again in an hour.' }, 429);
      await env.STATS.put(rlKey, String(n + 1), { expirationTtl: 3600 });
    } catch (e) { /* fail open */ }
  }

  const at = new Date().toISOString();
  const record = { at, topic, name, email: emailOk ? email : '', message, page, country: (request.cf && request.cf.country) || '' };

  let stored = false;
  if (env.STATS) {
    try {
      const id = crypto.randomUUID().slice(0, 8);
      await env.STATS.put('contact:' + at + ':' + id, JSON.stringify(record), { expirationTtl: KEEP_SECONDS });
      stored = true;
    } catch (e) { /* keep going — try email */ }
  }

  let emailed = false;
  if (env.RESEND_API_KEY && env.FROM_EMAIL) {
    const to = env.CONTACT_EMAIL || 'hello@promptai.in';
    const who = name ? `${name}${emailOk ? ' <' + email + '>' : ''}` : (emailOk ? email : 'Anonymous');
    const text = `${topic} from ${who}\n\n${message}\n\n—\nSent ${at} via promptai.in/contact.html${page ? '\nFrom page: ' + page : ''}${record.country ? '\nCountry: ' + record.country : ''}`;
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.55;color:#202124">
<p style="margin:0 0 6px"><b>${esc(topic)}</b> from ${esc(who)}</p>
<div style="white-space:pre-wrap;border-left:3px solid #0f766e;padding:8px 12px;margin:10px 0;background:#f7f5f1">${esc(message)}</div>
<p style="color:#80868b;font-size:12px;margin:0">Sent ${esc(at)} via promptai.in/contact.html${page ? ' · from ' + esc(page) : ''}${record.country ? ' · ' + esc(record.country) : ''}</p></div>`;
    try {
      const payload = {
        from: env.FROM_EMAIL,
        to: [to],
        subject: `[PromptAI ${topic}] ${message.slice(0, 60).replace(/\s+/g, ' ')}${message.length > 60 ? '…' : ''}`,
        html, text,
      };
      if (emailOk) payload.reply_to = email;
      const r = await resendFetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      emailed = r.ok;
    } catch (e) { /* stored copy is the fallback */ }
  }

  if (!stored && !emailed) return json({ ok: false, error: 'Couldn’t send right now.' }, 503);
  return json({ ok: true });
}
