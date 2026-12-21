// functions/stats.js
// Cloudflare Pages Function — GLOBAL visitor counter for PromptAI.
//
// Why this exists:
//   The old counter lived in localStorage, so every device/browser had its own
//   number and it "reset every day". This stores ONE shared, monotonic count in
//   Cloudflare KV so the visitor total is the same on every device and never
//   silently drops.
//
// Setup (one time):
//   Cloudflare Pages → Settings → Functions → KV namespace bindings
//   → add a binding named   STATS   pointing at a KV namespace.
//   (The same STATS binding is also used by functions/archive-data.js.)
//
// Endpoints:
//   GET  /stats                 → { totalVisitors, todayVisitors, days, offline? }
//   POST /stats {action:'visit'}→ increments the counter once, returns fresh totals
//
// If the STATS binding is missing it returns offline:true (200) so the client
// falls back to its local number gracefully — the site never breaks.

import { readTotal, readVisitDays } from './lib/totals.js';
import { bufferCounters } from './lib/edge.js';
import { countTraffic, visitFields, botName } from './lib/traffic.js';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
    },
  });

const dayKey = () => 'v:day:' + new Date().toISOString().slice(0, 10); // v:day:YYYY-MM-DD
const TOTAL_KEY = 'v:total';
// Article-read counters (separate namespace from visitors).
const aDayKey = () => 'a:day:' + new Date().toISOString().slice(0, 10); // a:day:YYYY-MM-DD
const A_TOTAL_KEY = 'a:total';
// Per-URL read counts — powers honest "Trending" + search ranking (review #5).
const POPULAR_KEY = 'popular';
// Funnel events (review #10) — named daily counters, e:YYYY-MM-DD:<name>.
const EVENTS = ['modal_open', 'subscribe_submit', 'subscribe_success', 'sample_issue_click', 'explain_click', 'search_used', 'contact_sent', 'brief_up', 'brief_down'];

async function readNum(kv, key) {
  const raw = await kv.get(key);
  const n = parseInt(raw || '0', 10);
  return Number.isFinite(n) ? n : 0;
}

// Readers' pages ask for these numbers on every load, and counting days needs
// a storage "list" call (the free plan allows 1,000 a day), so the snapshot is
// kept in Cloudflare's edge cache for 2 minutes instead of rebuilt each time.
const SNAP_CACHE_URL = 'https://promptai.in/__cache/stats-snapshot-v2';
const SNAP_TTL_S = 120;

async function buildSnapshot(kv) {
  const [today, aToday, popRaw] = await Promise.all([
    readNum(kv, dayKey()),
    readNum(kv, aDayKey()),
    kv.get(POPULAR_KEY),
  ]);
  // Stored count, refreshed once a day by /api/refresh-feeds: no list call
  // per snapshot (lib/totals.js, readVisitDays).
  const days = await readVisitDays(kv, today);
  const [total, aTotal] = await Promise.all([
    readTotal(kv, TOTAL_KEY, 'v:day:', today),
    readTotal(kv, A_TOTAL_KEY, 'a:day:', aToday),
  ]);
  let popular = {};
  try { popular = JSON.parse(popRaw || '{}') || {}; } catch (e) {}
  return {
    totalVisitors: total, todayVisitors: today, days,
    articlesReadTotal: aTotal, articlesReadToday: aToday, popular,
  };
}

async function snapshot(kv) {
  let cache = null;
  try { cache = caches.default; } catch (e) {}
  if (cache) {
    try {
      const hit = await cache.match(SNAP_CACHE_URL);
      if (hit) return await hit.json();
    } catch (e) {}
  }
  const snap = await buildSnapshot(kv);
  if (cache) {
    try {
      await cache.put(SNAP_CACHE_URL, new Response(JSON.stringify(snap), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + SNAP_TTL_S },
      }));
    } catch (e) {}
  }
  return snap;
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === 'OPTIONS') return json({}, 204);

  // No KV → tell the client to use its local fallback number.
  if (!env.STATS) return json({ offline: true, totalVisitors: 0, todayVisitors: 0, days: 0, articlesReadTotal: 0, articlesReadToday: 0 });

  const kv = env.STATS;

  try {
    if (request.method === 'POST') {
      // Actions: 'read' bumps ARTICLE counters (+ the per-URL popularity map),
      // 'event' bumps a named funnel counter, anything else (default 'visit')
      // bumps the VISITOR counters. Legacy clients send {read:<url>} with no
      // action — treat that as a read, NOT a visit (it used to inflate visits).
      let body = {};
      try { body = (await request.json()) || {}; } catch (e) {}
      const action = body.action || (body.read ? 'read' : 'visit');

      if (action === 'event') {
        const name = String(body.name || '');
        if (!EVENTS.includes(name)) return json({ ok: false, error: 'Unknown event' }, 400);
        const key = 'e:' + new Date().toISOString().slice(0, 10) + ':' + name;
        // Buffered in the edge cache, written to KV every couple of hours
        // (lib/edge.js) so stats never eat the free daily write budget.
        await bufferCounters(env, context, { [key]: 1 });
        return json({ ok: true });
      }

      if (action === 'read') {
        // The day counter and the per-URL popularity map are buffered in the
        // edge cache and written to KV every couple of hours (lib/edge.js).
        const u = typeof body.read === 'string' ? body.read.slice(0, 500)
          : (typeof body.url === 'string' ? body.url.slice(0, 500) : '');
        await bufferCounters(env, context, { [aDayKey()]: 1 }, u && /^https?:\/\//.test(u) ? u : '');
        return json(await snapshot(kv));
      }

      // Default: a visit. A visitor that names itself as a bot or script
      // (Googlebot, curl, Python and so on) isn't counted as a visit
      // (21 Dec 2026, private stats page).
      if (botName(request.headers.get('User-Agent') || '')) return json(await snapshot(kv));
      // One write: the day counter. The lifetime total is folded in once a day
      // by /api/refresh-feeds (lib/totals.js). Day buckets expire after ~120
      // days so the "days of history" stays sane.
      await bufferCounters(env, context, { [dayKey()]: 1 });
      // Country, city, device, new/returning, source and hour for the private
      // stats page (lib/traffic.js): edge cache, saved to KV every 6 h.
      try { await countTraffic(env, context, visitFields(request, body)); } catch (e) {}
      return json(await snapshot(kv));
    }

    // GET — ?events=YYYY-MM-DD returns that day's funnel-event counts;
    // otherwise just report current totals.
    const evDate = new URL(request.url).searchParams.get('events');
    if (evDate && /^\d{4}-\d{2}-\d{2}$/.test(evDate)) {
      const prefix = 'e:' + evDate + ':';
      const events = {};
      let cursor;
      do {
        const page = await kv.list({ prefix, cursor, limit: 1000 });
        for (const k of page.keys) events[k.name.slice(prefix.length)] = await readNum(kv, k.name);
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      return json({ date: evDate, events });
    }
    return json(await snapshot(kv));
  } catch (err) {
    return json({ offline: true, error: err.message, totalVisitors: 0, todayVisitors: 0, days: 0, articlesReadTotal: 0, articlesReadToday: 0 });
  }
}
