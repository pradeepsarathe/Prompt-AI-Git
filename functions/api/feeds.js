// functions/api/feeds.js
// ═══════════════════════════════════════════════════════════════════
// GET /api/feeds — THE aggregated live feed (R1/R6).
//
// One request replaces the browser's old ~80-request first-visit storm
// (61 HN item fetches + 17 RSS feeds × up-to-4 proxy race attempts).
// The payload is built server-side every ~30 min by /api/refresh-feeds
// (external cron) and cached in KV; this endpoint just serves it.
//
// Self-healing: if the cron hasn't run yet (or is late) it serves the
// stale copy immediately and rebuilds in the background; if the cache
// is empty entirely it builds inline once (skipping the AI summary to
// keep latency sane).
// ═══════════════════════════════════════════════════════════════════

import { buildFeedPayload, readFeedPayload, mergeIntoArchive, FEEDS_KEY, FEEDS_TTL_MS, attachWhyTopics, syncSummaryToDeck } from '../lib/feedlib.js';

const json = (obj, status = 200, extra) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=300',
    }, extra || {}),
  });

async function refreshInBackground(env) {
  const kv = env.STATS;
  // Stampede lock in the free edge cache (per data centre), not KV: a KV lock
  // cost a storage write each time and, being eventually consistent, did not
  // stop other data centres rebuilding at the same moment (15 Dec 2026).
  let cache = null;
  try { cache = caches.default; } catch (e) {}
  const LOCK_URL = 'https://promptai.in/__edge/feeds-rebuild-lock';
  if (cache) {
    try { if (await cache.match(LOCK_URL)) return; } catch (e) {}
    try { await cache.put(LOCK_URL, new Response('1', { headers: { 'Cache-Control': 'public, max-age=600' } })); } catch (e) {}
  }
  try {
    const payload = await buildFeedPayload(env, { skipAI: true });
    if (payload.news.length + payload.blogs.length + payload.papers.length > 0) {
      const prev = await readFeedPayload(kv);
      // Cached whys cost KV reads only; one batch keeps a late cron from
      // leaving the deck without them.
      await attachWhyTopics(env, kv, payload, 1);
      // Summary from the cards' order, as the refresh job does (round 2 test).
      try { await syncSummaryToDeck(env, payload, prev, []); } catch (e) {}
      if (!payload.summary && prev && prev.summary) payload.summary = prev.summary;
      await kv.put(FEEDS_KEY, JSON.stringify(payload));
      await mergeIntoArchive(kv, payload);
    }
  } catch (e) { /* next request retries */ }
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' } });
  }
  if (!env.STATS) return json({ offline: true, error: 'No STATS KV binding' }, 200, { 'Cache-Control': 'no-store' });

  const cached = await readFeedPayload(env.STATS);
  const age = cached ? Date.now() - Date.parse(cached.generatedAt || 0) : Infinity;

  if (cached && age < FEEDS_TTL_MS) return json(cached);

  if (cached) {
    // Stale: serve immediately, rebuild in the background.
    context.waitUntil(refreshInBackground(env));
    return json(cached, 200, { 'X-Feed-Stale': '1' });
  }

  // Cold start: build inline once (no AI summary — keep it fast-ish).
  try {
    const payload = await buildFeedPayload(env, { skipAI: true });
    if (payload.news.length + payload.blogs.length + payload.papers.length > 0) {
      context.waitUntil((async () => {
        await env.STATS.put(FEEDS_KEY, JSON.stringify(payload));
        await mergeIntoArchive(env.STATS, payload);
      })());
      return json(payload, 200, { 'Cache-Control': 'public, max-age=120' });
    }
    return json({ offline: true, error: 'All feeds failed' }, 200, { 'Cache-Control': 'no-store' });
  } catch (e) {
    return json({ offline: true, error: e.message }, 200, { 'Cache-Control': 'no-store' });
  }
}
