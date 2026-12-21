// functions/lib/mailguard.js
// Stops sending email for the rest of the day once Resend says the free
// plan's daily limit is used up (limit guard, 18 Dec 2026).
//
// Why: Resend's free plan sends 100 emails a day. On 16 Dec it mailed at
// 80%, 100% and then 200%: after the limit, every later run (welcome emails,
// digest retries) tried again and each refused try counted. Now the first
// "quota" refusal sets a flag in the free edge cache (no KV) until midnight
// UTC, and every send checks the flag first.
//
// resendFetch(url, init) is a drop-in for fetch() to api.resend.com. While
// the flag is set it answers 429 itself without calling Resend, so the
// callers' existing "if (r.ok)" handling keeps working.

const FLAG_URL = (day) => 'https://promptai.in/__edge/mail-stop-v1/' + day;
const isoDay = () => new Date().toISOString().slice(0, 10);

function cache() { try { return caches.default; } catch (e) { return null; } }

function secondsToMidnightUtc() {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(60, Math.ceil((next - now.getTime()) / 1000));
}

// Resend's daily (or monthly) quota refusal, as opposed to its 2-per-second
// rate limit, which clears by itself and must not stop the day.
export function isQuotaError(status, bodyText) {
  const t = String(bodyText || '').toLowerCase();
  if (/daily_quota|monthly_quota|quota_exceeded|daily sending quota|exceeded your (daily|monthly)/.test(t)) return true;
  return status === 429 && /quota/.test(t);
}

export async function mailStopped() {
  const c = cache();
  if (!c) return null;
  try {
    const r = await c.match(FLAG_URL(isoDay()));
    if (r) return await r.json();
  } catch (e) {}
  return null;
}

export async function stopMailForToday(reason) {
  const c = cache();
  if (!c) return;
  try {
    await c.put(FLAG_URL(isoDay()), new Response(JSON.stringify({ at: new Date().toISOString(), reason: String(reason || '').slice(0, 200) }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + secondsToMidnightUtc() },
    }));
  } catch (e) {}
}

export const STOPPED_MESSAGE = "Daily email limit reached: PromptAI stopped sending for the rest of today (UTC).";

export async function resendFetch(url, init) {
  const stop = await mailStopped();
  if (stop) {
    return new Response(JSON.stringify({ name: 'daily_quota_exceeded', message: STOPPED_MESSAGE, stoppedAt: stop.at }), {
      status: 429, headers: { 'Content-Type': 'application/json', 'X-PromptAI-Mail-Stop': '1' },
    });
  }
  const r = await fetch(url, init);
  if (!r.ok) {
    let text = '';
    try { text = await r.clone().text(); } catch (e) {}
    if (isQuotaError(r.status, text)) await stopMailForToday(text);
  }
  return r;
}

// Read-only: the newest emails Resend has on record (subject, recipients,
// time, latest status), for the private stats page (/dashboard, 21 Dec 2026).
// Listing sends nothing and doesn't count toward the 100-a-day limit. Needs
// a full-access API key; a sending-only key answers 401, which the page
// explains instead of failing.
export async function resendListEmails(env, limit = 100) {
  if (!env || !env.RESEND_API_KEY) return { ok: false, status: 0, error: 'RESEND_API_KEY not set', data: [] };
  try {
    const r = await fetch('https://api.resend.com/emails?limit=' + Math.max(1, Math.min(100, limit)), {
      headers: { 'Authorization': 'Bearer ' + env.RESEND_API_KEY },
    });
    if (!r.ok) {
      let t = '';
      try { t = (await r.text()).slice(0, 200); } catch (e) {}
      return { ok: false, status: r.status, error: t, data: [] };
    }
    const j = await r.json();
    return { ok: true, status: r.status, data: Array.isArray(j && j.data) ? j.data : [] };
  } catch (e) {
    return { ok: false, status: 0, error: String(e && e.message || e), data: [] };
  }
}
