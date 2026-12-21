// functions/dashboard-data.js
// GET /dashboard-data?days=30   (Authorization: Bearer <password>)
//
// Data for the private stats page (site/dashboard.html), rebuilt 21 Dec 2026
// because Pradeep found Cloudflare's own dashboards hard to read. It answers:
// how many people visited, how many page loads were bots, where people came
// from (country, city, site), subscribers, and every email that went out.
//
// Password: DASHBOARD_KEY if it is set in Cloudflare, otherwise CRON_SECRET
// (the secret the daily email schedule already uses). Nothing is readable
// without it, subscriber addresses are masked, and the answer is never cached
// by browsers. Reads only, except one edge-cache copy of the answer for 3
// minutes so refreshing the page doesn't repeat ~200 KV reads and a list.
//
// Sources (all free):
//   STATS v:day:<d>, a:day:<d>     visits (visit beacon, self-named bots left out) and story reads per UTC day
//   STATS d:<d>                    lib/traffic.js: countries, cities, devices,
//                                  sources, hours, bot and browser page loads
//   STATS kvw:<d>:<colo>           today's KV writes (limit guard)
//   SUBSCRIBERS <email>            one record per subscriber
//   SUBSCRIBERS meta:sendLog       send-digest: last 60 bulk sends
//   SUBSCRIBERS meta:lastRun etc.  last digest / welcome / win-back runs
//   Resend GET /emails             newest 100 emails with their status

import { readTotal } from './lib/totals.js';
import { DAY_PREFIX, unsavedTraffic, mergeFields } from './lib/traffic.js';
import { unsavedCounters, underDailyCap } from './lib/edge.js';
import { edgeTally, TALLY_PREFIX } from './lib/kvguard.js';
import { resendListEmails, mailStopped } from './lib/mailguard.js';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, private',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });

const num = (raw) => { const n = parseInt(raw || '0', 10); return Number.isFinite(n) ? n : 0; };
const dayStr = (offset) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
const CACHE_URL = (days) => 'https://promptai.in/__edge/dashboard-v2/' + days;
const CACHE_S = 180;

export function maskEmail(e) {
  const s = String(e || '');
  const at = s.lastIndexOf('@');
  if (at < 1) return '•••';
  const local = s.slice(0, at), domain = s.slice(at + 1);
  return local.slice(0, Math.min(2, local.length)) + '•••@' + domain;
}

export function passwordOk(env, presented) {
  const p = String(presented || '');
  if (!p) return false;
  if (env.DASHBOARD_KEY && p === env.DASHBOARD_KEY) return true;
  return !!env.CRON_SECRET && p === env.CRON_SECRET;
}

// Resend's time looks like "2026-12-21 01:30:12.123+00"; make it ISO.
export function resendTime(s) {
  const t = String(s || '').trim().replace(' ', 'T').replace(/\+00$/, 'Z').replace(/\+00:00$/, 'Z');
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

// { "c.IN": 3, "c.US": 1 } → [{ k: "IN", n: 3 }, ...] for one prefix.
function group(fields, prefix, top) {
  const out = [];
  for (const [k, n] of Object.entries(fields)) if (k.startsWith(prefix + '.')) out.push({ k: k.slice(prefix.length + 1), n });
  out.sort((a, b) => b.n - a.n);
  return top ? out.slice(0, top) : out;
}

function cache() { try { return caches.default; } catch (e) { return null; } }

export const MAX_WRONG = 10;
async function wrongTries(ip, add) {
  const c = cache();
  if (!c) return 0;
  const url = 'https://promptai.in/__edge/dashpw/' + encodeURIComponent(ip) + '/' + Math.floor(Date.now() / 3600000);
  let n = 0;
  try { const hit = await c.match(url); if (hit) n = ((await hit.json()) || {}).n || 0; } catch (e) {}
  if (add) {
    n++;
    try { await c.put(url, new Response(JSON.stringify({ n }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' } })); } catch (e) {}
  }
  return n;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (request.method !== 'GET') return json({ error: 'GET only' }, 405);

  const authz = request.headers.get('Authorization') || '';
  const key = authz.startsWith('Bearer ') ? authz.slice(7).trim() : '';
  if (!env.CRON_SECRET && !env.DASHBOARD_KEY) return json({ error: 'No password is set up in Cloudflare yet (CRON_SECRET or DASHBOARD_KEY).' }, 503);
  // At most 10 wrong passwords an hour from one address; past that every
  // try is refused for the rest of the hour (edge cache, no KV writes).
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const tries = await wrongTries(ip, false);
  if (tries >= MAX_WRONG) return json({ error: 'Too many wrong passwords. Try again in an hour.' }, 429);
  if (!passwordOk(env, key)) { await wrongTries(ip, true); return json({ error: 'Wrong password' }, 401); }
  if (!env.STATS) return json({ error: 'No STATS storage on this copy of the site (the preview has none).' }, 503);

  const days = [7, 30, 90].includes(parseInt(url.searchParams.get('days'), 10)) ? parseInt(url.searchParams.get('days'), 10) : 30;
  const c = cache();
  if (c && url.searchParams.get('fresh') !== '1') {
    try { const hit = await c.match(CACHE_URL(days)); if (hit) { const j = await hit.json(); j.fromCache = true; return json(j); } } catch (e) {}
  }

  try {
    const out = await build(env, days);
    if (c) {
      try {
        await c.put(CACHE_URL(days), new Response(JSON.stringify(out), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + CACHE_S },
        }));
      } catch (e) {}
    }
    return json(out);
  } catch (err) {
    return json({ error: 'Server error', detail: String(err && err.message || err) }, 500);
  }
}

async function build(env, days) {
  const kv = env.STATS;
  const get = (k) => kv.get(k).catch(() => null);
  const today = dayStr(0);
  const dates = [];
  for (let i = days - 1; i >= 0; i--) dates.push(dayStr(i));

  // Counts this data centre hasn't saved to KV yet (saved every 6 h).
  const [unsavedC, unsavedT] = await Promise.all([unsavedCounters().catch(() => ({})), unsavedTraffic().catch(() => ({}))]);

  // ── visits and traffic per day ──
  const perDay = await Promise.all(dates.map(async (d) => {
    const [v, a, doc] = await Promise.all([get('v:day:' + d), get('a:day:' + d), get(DAY_PREFIX + d)]);
    let fields = {};
    try { fields = JSON.parse(doc || '{}') || {}; } catch (e) {}
    const hasDoc = !!doc;
    if (unsavedT[d]) mergeFields(fields, unsavedT[d]);
    return {
      date: d,
      people: num(v) + (unsavedC['v:day:' + d] || 0),
      reads: num(a) + (unsavedC['a:day:' + d] || 0),
      botPages: fields['pv.bot'] || 0,
      browserPages: fields['pv.browser'] || 0,
      fields, hasDoc: hasDoc || !!unsavedT[d],
    };
  }));

  const all = {};
  for (const r of perDay) mergeFields(all, r.fields);
  const trackedFrom = (perDay.find((r) => r.hasDoc) || {}).date || null;
  const todayRow = perDay[perDay.length - 1];
  const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] || 0), 0);

  let allTime = 0;
  try { allTime = await readTotal(kv, 'v:total', 'v:day:', todayRow.people); } catch (e) {}

  const hours = Array.from({ length: 24 }, (_, h) => all['h.' + h] || 0);

  const traffic = {
    trackedFrom,
    countries: group(all, 'c', 30),
    cities: group(all, 'ct', 25).map((r) => { const [name, cc] = r.k.split('|'); return { name, cc: cc || '', n: r.n }; }),
    devices: group(all, 'dev'),
    sources: group(all, 'src', 15),
    newVisits: all['new'] || 0,
    returning: all['ret'] || 0,
    hours,
    bots: group(all, 'b', 25),
    botCountries: group(all, 'bc', 10),
    botPages: all['pv.bot'] || 0,
    browserPages: all['pv.browser'] || 0,
    today: {
      botPages: todayRow.fields['pv.bot'] || 0,
      browserPages: todayRow.fields['pv.browser'] || 0,
    },
  };

  // ── subscribers ──
  let subscribers = null;
  if (env.SUBSCRIBERS) {
    const names = [];
    let pending = 0, cursor, pages = 0;
    do {
      const page = await env.SUBSCRIBERS.list({ cursor, limit: 1000 });
      for (const k of page.keys) {
        if (k.name.startsWith('pending:')) { pending++; continue; }
        if (k.name.startsWith('rl:') || k.name.startsWith('meta:')) continue;
        names.push(k.name);
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor && ++pages < 10);
    const recs = [];
    for (let i = 0; i < names.length; i += 50) {
      const chunk = names.slice(i, i + 50);
      const raws = await Promise.all(chunk.map((n) => env.SUBSCRIBERS.get(n).catch(() => null)));
      raws.forEach((raw, j) => { let r = {}; try { r = JSON.parse(raw || '{}') || {}; } catch (e) {} recs.push({ email: chunk[j], r }); });
    }
    const when = (r) => String(r.subscribedAt || r.confirmedAt || '');
    const joinedByDay = Object.fromEntries(dates.map((d) => [d, 0]));
    const srcCount = {};
    let daily = 0, weekly = 0;
    for (const { r } of recs) {
      if (r.frequency === 'daily') daily++; else weekly++;
      const d = when(r).slice(0, 10);
      if (d in joinedByDay) joinedByDay[d]++;
      const s = String(r.source || 'not recorded').slice(0, 60);
      srcCount[s] = (srcCount[s] || 0) + 1;
    }
    const withDate = recs.filter((x) => when(x.r)).sort((a, b) => when(b.r).localeCompare(when(a.r)));
    const since = (n) => { const cut = dayStr(n - 1); return recs.filter((x) => when(x.r).slice(0, 10) >= cut).length; };
    subscribers = {
      total: recs.length, pending, daily, weekly,
      joinedToday: since(1), joined7: since(7), joined30: since(30),
      joinedSeries: dates.map((d) => ({ date: d, n: joinedByDay[d] })),
      sources: Object.entries(srcCount).map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n).slice(0, 10),
      // Everyone on the list, newest first (his word 21 Dec: show the emails).
      recent: withDate.concat(recs.filter((x) => !when(x.r))).slice(0, 1000).map((x) => ({
        who: x.email, at: when(x.r),
        freq: x.r.frequency === 'daily' ? 'daily' : 'weekly',
        source: String(x.r.source || '').slice(0, 60),
      })),
      noDate: recs.length - withDate.length,
    };
  }

  // ── emails ──
  const meta = async (k) => { if (!env.SUBSCRIBERS) return null; try { return JSON.parse((await env.SUBSCRIBERS.get(k)) || 'null'); } catch (e) { return null; } };
  const [sendLog, lastRun, lastWelcome, lastWinback, list, stop] = await Promise.all([
    meta('meta:sendLog'), meta('meta:lastRun'), meta('meta:lastWelcomeRun'), meta('meta:lastWinbackRun'),
    resendListEmails(env, 100), mailStopped().catch(() => null),
  ]);
  const resendEmails = (list.data || []).map((e) => ({
    at: resendTime(e.created_at),
    subject: String(e.subject || '').slice(0, 160),
    to: (Array.isArray(e.to) ? e.to : [e.to]).filter(Boolean).slice(0, 3).map((t) => String(t).slice(0, 200)),
    status: String(e.last_event || 'unknown'),
  }));
  const emails = {
    sendLog: Array.isArray(sendLog) ? sendLog : [],
    lastRun, lastWelcome, lastWinback,
    resend: { ok: list.ok, status: list.status, error: list.ok ? null : list.error, emails: resendEmails },
    sentTodayUtc: resendEmails.filter((e) => e.at && e.at.slice(0, 10) === today).length,
    stoppedToday: stop ? stop.at : null,
  };

  // ── free limits today ──
  let kvWrites = null;
  try {
    const here = await edgeTally();
    let saved = null;
    if (await underDailyCap('dash-kv', 60)) {
      saved = 0;
      const page = await kv.list({ prefix: TALLY_PREFIX + today + ':', limit: 100 });
      const raws = await Promise.all(page.keys.map((k) => kv.get(k.name).catch(() => null)));
      for (const raw of raws) { try { const r = JSON.parse(raw || 'null'); if (r) saved += r.writes || 0; } catch (e) {} }
    }
    kvWrites = { savedAllDataCentres: saved, thisDataCentreLive: here.writes || 0 };
  } catch (e) {}

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    rangeDays: days,
    people: {
      today: todayRow.people,
      yesterday: perDay.length > 1 ? perDay[perDay.length - 2].people : 0,
      last7: sum(perDay.slice(-7), 'people'),
      range: sum(perDay, 'people'),
      allTime,
      readsRange: sum(perDay, 'reads'),
    },
    series: perDay.map(({ date, people, reads, botPages, browserPages }) => ({ date, people, reads, botPages, browserPages })),
    traffic,
    subscribers,
    emails,
    limits: { kvWrites, kvWritesPerDay: 1000, emailsPerDay: 100 },
  };
}
