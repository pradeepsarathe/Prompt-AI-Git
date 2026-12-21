// functions/lib/traffic.js
// Who visits PromptAI, for the private stats page (/dashboard), 21 Dec 2026.
//
// Pradeep asked for one simple page with: how many people visited, which
// were bots and which real people, which country and city they came from,
// subscribers, and each email that went out.
//
// Two free sources, no paid plan and no KV write per visit:
// 1. People: the visit beacon (/stats action 'visit') that the site's own
//    script sends once per browser session. Bots that don't run the page's
//    script never send it. Each beacon adds country, city, device, new or
//    returning, where they came from and the India-time hour.
// 2. Page loads: every HTML page the server sends (functions/_middleware.js),
//    sorted into bots and browsers by the user agent text.
//
// Counts are kept in this data centre's free edge cache and written to KV at
// most once every 6 hours per data centre, as one JSON record per day:
//   STATS  d:YYYY-MM-DD  → { "c.IN": 12, "ct.Pune|IN": 3, "dev.phone": 9, ... }
// Days are UTC days, the same as the existing v:day:YYYY-MM-DD visit counts.

import { edgeWritesToday } from './kvguard.js';
import { STATS_FLUSH_WAIT_AT } from './edge.js';

const BUF_URL = 'https://promptai.in/__edge/traffic-buffer-v1';
const FLUSH_MS = 6 * 60 * 60 * 1000;
export const DAY_PREFIX = 'd:';
const DAY_TTL_S = 60 * 60 * 24 * 120;
const MAX_FIELDS = 400; // a day's record stays small even with many cities

function cache() { try { return caches.default; } catch (e) { return null; } }
const utcDay = () => new Date().toISOString().slice(0, 10);

// ── sorting a request ─────────────────────────────────────────────────

// Bots that say who they are. Order matters: the first match names it.
const BOTS = [
  ['Googlebot', /googlebot|google-inspectiontool|googleother|adsbot-google|mediapartners-google|storebot-google/i],
  ['Google AI (Gemini)', /google-extended|google-cloudvertexbot/i],
  ['Bing', /bingbot|bingpreview|msnbot|adidxbot/i],
  ['ChatGPT / OpenAI', /gptbot|chatgpt-user|oai-searchbot/i],
  ['Claude / Anthropic', /claudebot|claude-user|claude-searchbot|anthropic-ai/i],
  ['Perplexity', /perplexitybot|perplexity-user/i],
  ['Meta / Facebook', /facebookexternalhit|meta-externalagent|meta-externalfetcher|facebookbot/i],
  ['WhatsApp preview', /whatsapp/i],
  ['LinkedIn preview', /linkedinbot/i],
  ['Twitter / X preview', /twitterbot/i],
  ['Telegram preview', /telegrambot/i],
  ['Slack / Discord preview', /slackbot|slack-imgproxy|discordbot/i],
  ['Apple', /applebot/i],
  ['Yandex', /yandex/i],
  ['Baidu', /baiduspider/i],
  ['DuckDuckGo', /duckduckbot|duckassistbot/i],
  ['Common Crawl', /ccbot/i],
  ['Bytedance', /bytespider/i],
  ['Amazon', /amazonbot/i],
  ['SEO tools', /ahrefsbot|semrushbot|mj12bot|dotbot|dataforseobot|serpstatbot|blexbot|petalbot|seznambot/i],
  ['Uptime checkers', /uptimerobot|pingdom|statuscake|better ?uptime|cron-job\.org|site24x7/i],
  ['Scripts (curl, Python, ...)', /^curl\/|^wget\/|python-requests|python-urllib|aiohttp|httpx|go-http-client|node-fetch|axios\/|okhttp|java\/|libwww-perl|scrapy|headlesschrome|phantomjs/i],
];
const GENERIC_BOT = /bot\b|bot\/|crawler|spider|crawl|slurp|fetcher|preview|scanner|monitor|checker|archiver/i;

// Returns the bot's name, or '' when it looks like a person's browser.
// Text that only copies a browser's user agent passes as a person: there is
// no free way to catch those (Cloudflare's bot scores are a paid feature).
export function botName(ua) {
  const s = String(ua || '').trim();
  if (!s) return 'No name given';
  for (const [name, re] of BOTS) if (re.test(s)) return name;
  if (GENERIC_BOT.test(s)) return 'Other bots';
  if (!/mozilla\/|opera\//i.test(s)) return 'Other bots';
  return '';
}

export function deviceOf(ua) {
  const s = String(ua || '');
  if (/PromptAIAndroid\//.test(s)) return 'app';
  if (/ipad|tablet|(android(?!.*mobile))/i.test(s)) return 'tablet';
  if (/mobi|iphone|ipod|android/i.test(s)) return 'phone';
  return 'computer';
}

// Where a visit came from: utm_source first, then the referring site.
export function sourceOf(utm, refHost, ownHost) {
  const u = String(utm || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);
  if (u) {
    if (/whatsapp|^wa$/.test(u)) return 'WhatsApp';
    if (/linkedin|^li$/.test(u)) return 'LinkedIn';
    if (/email|newsletter|digest|resend/.test(u)) return 'Email';
    if (/twitter|^x$/.test(u)) return 'X / Twitter';
    return u;
  }
  const h = String(refHost || '').toLowerCase().replace(/^www\./, '').slice(0, 60);
  if (!h || h === String(ownHost || '').toLowerCase().replace(/^www\./, '') || h.endsWith('promptai.in') || h.endsWith('prompt-ai-git.pages.dev')) return 'Direct or bookmark';
  if (/(^|\.)google\./.test(h) || h === 'android-app' || h.startsWith('com.google')) return 'Google';
  if (/bing\.com$|duckduckgo|yahoo\.|ecosia|brave\.com$/.test(h)) return 'Other search';
  if (/whatsapp/.test(h)) return 'WhatsApp';
  if (/linkedin|lnkd\.in/.test(h)) return 'LinkedIn';
  if (/(^|\.)t\.co$|twitter|x\.com$/.test(h)) return 'X / Twitter';
  if (/facebook|fb\.|instagram/.test(h)) return 'Facebook / Instagram';
  if (/reddit/.test(h)) return 'Reddit';
  if (/mail\.|gmail|outlook|yahoo/.test(h)) return 'Email';
  if (/chatgpt|openai|perplexity|claude\.ai|gemini/.test(h)) return 'AI assistants';
  if (/github/.test(h)) return 'GitHub';
  return h;
}

export function istHour(d = new Date()) {
  return new Date(d.getTime() + 330 * 60000).getUTCHours();
}

const clean = (s, n) => String(s || '').replace(/[|.\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// Fields for one person's visit (from the visit beacon).
export function visitFields(request, body) {
  const cf = request.cf || {};
  const ua = request.headers.get('User-Agent') || '';
  const cc = /^[A-Z]{2}$/.test(cf.country || '') ? cf.country : 'XX';
  const city = clean(cf.city, 40);
  let refHost = '';
  try { if (body && body.ref) refHost = new URL(String(body.ref).slice(0, 300)).hostname; } catch (e) {}
  let ownHost = '';
  try { ownHost = new URL(request.url).hostname; } catch (e) {}
  const f = {
    people: 1,
    ['c.' + cc]: 1,
    ['dev.' + deviceOf(ua)]: 1,
    [(body && body.first === true) ? 'new' : 'ret']: 1,
    ['src.' + clean(sourceOf(body && body.utm, refHost, ownHost), 40)]: 1,
    ['h.' + istHour()]: 1,
  };
  if (city) f['ct.' + city + '|' + cc] = 1;
  return f;
}

// Fields for one HTML page the server sent.
export function pageFields(request) {
  const ua = request.headers.get('User-Agent') || '';
  const bot = botName(ua);
  if (!bot) return { 'pv.browser': 1 };
  const cc = /^[A-Z]{2}$/.test((request.cf && request.cf.country) || '') ? request.cf.country : 'XX';
  return { 'pv.bot': 1, ['b.' + clean(bot, 40)]: 1, ['bc.' + cc]: 1 };
}

// Is this request a page view worth counting? (GET, HTML, not our own tools)
export function isPageView(request, res) {
  if (request.method !== 'GET' || !res || res.status >= 400) return false;
  const type = res.headers.get('content-type') || '';
  if (!type.includes('text/html')) return false;
  let p = '/';
  try { p = new URL(request.url).pathname; } catch (e) {}
  if (p.startsWith('/dashboard') || p.startsWith('/api/') || p.startsWith('/__')) return false;
  return true;
}

// ── buffering and saving ──────────────────────────────────────────────

async function readBuf(c) {
  try { const r = await c.match(BUF_URL); if (r) return await r.json(); } catch (e) {}
  return null;
}
async function writeBuf(c, buf) {
  try {
    await c.put(BUF_URL, new Response(JSON.stringify(buf), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + 60 * 60 * 24 * 2 },
    }));
  } catch (e) {}
}

export function mergeFields(into, add) {
  for (const [k, n] of Object.entries(add || {})) {
    if (!n) continue;
    if (!(k in into) && Object.keys(into).length >= MAX_FIELDS) continue;
    into[k] = (into[k] || 0) + n;
  }
  return into;
}

// Add fields to today's counts in this data centre; save to KV every 6 h.
export async function countTraffic(env, context, fields) {
  const kv = env && env.STATS;
  if (!kv) return;
  const c = cache();
  const day = utcDay();
  if (!c) { await saveDays(kv, { [day]: fields }); return; } // local preview
  const now = Date.now();
  const buf = (await readBuf(c)) || { since: now, days: {} };
  buf.days = buf.days || {};
  mergeFields(buf.days[day] || (buf.days[day] = {}), fields);
  if (now - (buf.since || now) >= FLUSH_MS && (await edgeWritesToday()) < STATS_FLUSH_WAIT_AT) {
    const pending = buf.days;
    await writeBuf(c, { since: now, days: {} });
    const job = saveDays(kv, pending).catch(() => {});
    if (context && context.waitUntil) context.waitUntil(job); else await job;
    return;
  }
  await writeBuf(c, buf);
}

async function saveDays(kv, days) {
  await Promise.all(Object.entries(days || {}).map(async ([day, fields]) => {
    if (!fields || !Object.keys(fields).length) return;
    let cur = {};
    try { cur = JSON.parse((await kv.get(DAY_PREFIX + day)) || '{}') || {}; } catch (e) {}
    await kv.put(DAY_PREFIX + day, JSON.stringify(mergeFields(cur, fields)), { expirationTtl: DAY_TTL_S });
  }));
}

// Counts in this data centre not saved to KV yet (for the stats page).
export async function unsavedTraffic() {
  const c = cache();
  if (!c) return {};
  const buf = await readBuf(c);
  return (buf && buf.days) || {};
}
