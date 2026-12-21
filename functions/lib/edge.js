// functions/lib/edge.js
// Counters that live in Cloudflare's free edge cache instead of KV storage.
//
// Why (pre-launch test, 14 Dec 2026): the free plan allows 1,000 KV writes a
// day for the whole account. The feed refresh, new subscribers and accounts
// need those writes. Stats (visits, reads, taps) and rate limits used to write
// KV on every request, so a busy launch day could use the whole budget and
// then sign-ups and the news refresh would fail for the rest of the day.
//
// 1. edgeCount(name, windowS): a per-data-centre counter for rate limits.
//    No KV at all. Counts can reset if the cache drops the entry, which only
//    makes a limit a little looser, never locks a reader out.
// 2. bufferCounters(env, context, incs, popUrl): stats increments are added
//    to one buffer in the edge cache and written to KV at most once every
//    FLUSH_MS (6 hours) per data centre (one write per counter that changed, plus one
//    for the popularity map). A rare lost increment is fine for stats.

import { edgeWritesToday } from './kvguard.js';

const ORIGIN = 'https://promptai.in/__edge/';
const FLUSH_MS = 6 * 60 * 60 * 1000; // at most one stats flush per 6 hours per data centre (was 2 h; storage budget, 15 Dec 2026)
const BUF_URL = ORIGIN + 'stats-buffer-v1';

function cache() { try { return caches.default; } catch (e) { return null; } }

async function readJson(c, url) {
  try { const r = await c.match(url); if (r) return await r.json(); } catch (e) {}
  return null;
}
async function writeJson(c, url, obj, ttlS) {
  try {
    await c.put(url, new Response(JSON.stringify(obj), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + ttlS },
    }));
  } catch (e) {}
}

// Returns the count after this hit, within a fixed window of windowS seconds.
export async function edgeCount(name, windowS) {
  const c = cache();
  if (!c) return 0;
  const slot = Math.floor(Date.now() / (windowS * 1000));
  const url = ORIGIN + 'rl/' + encodeURIComponent(name) + '/' + slot;
  const cur = await readJson(c, url);
  const n = ((cur && cur.n) || 0) + 1;
  await writeJson(c, url, { n }, windowS);
  return n;
}

// Daily cap per data centre (limit guard, 18 Dec 2026). Returns true while
// fewer than `max` uses of `name` happened today (UTC) in this data centre.
// For saves that readers trigger (story summaries, explanations): past the
// cap the answer is still shown, it just isn't saved to KV.
export async function underDailyCap(name, max) {
  try { return (await edgeCount('cap:' + name, 86400)) <= max; } catch (e) { return true; }
}

// Stats flushes wait while this data centre has already made this many KV
// writes today; the counts stay in the edge buffer and go out the next day.
export const STATS_FLUSH_WAIT_AT = 350;

// TTL (seconds) each KV counter key family has always used.
function ttlFor(key) {
  if (key.startsWith('ev:')) return 60 * 60 * 24 * 90;
  if (key.startsWith('e:')) return 60 * 60 * 24 * 180;
  return 60 * 60 * 24 * 120; // v:day:, a:day:
}

// incs: { kvKey: n }. popUrl: a story URL whose read count goes up by one.
export async function bufferCounters(env, context, incs, popUrl) {
  const kv = env && env.STATS;
  if (!kv) return;
  const c = cache();
  if (!c) { // no edge cache (local preview): write straight through
    await flushNow(kv, { c: incs || {}, pop: popUrl ? { [popUrl]: 1 } : {} });
    return;
  }
  const now = Date.now();
  const buf = (await readJson(c, BUF_URL)) || { since: now, c: {}, pop: {} };
  for (const [k, n] of Object.entries(incs || {})) buf.c[k] = (buf.c[k] || 0) + n;
  if (popUrl) buf.pop[popUrl] = (buf.pop[popUrl] || 0) + 1;
  if (now - (buf.since || now) >= FLUSH_MS && (await edgeWritesToday()) < STATS_FLUSH_WAIT_AT) {
    const pending = { c: buf.c, pop: buf.pop };
    await writeJson(c, BUF_URL, { since: now, c: {}, pop: {} }, 60 * 60 * 24 * 2);
    const job = flushNow(kv, pending).catch(() => {});
    if (context && context.waitUntil) context.waitUntil(job); else await job;
    return;
  }
  await writeJson(c, BUF_URL, buf, 60 * 60 * 24 * 2);
}

async function flushNow(kv, pending) {
  const writes = [];
  for (const [k, n] of Object.entries(pending.c || {})) {
    if (!n) continue;
    writes.push((async () => {
      const cur = parseInt((await kv.get(k)) || '0', 10) || 0;
      await kv.put(k, String(cur + n), { expirationTtl: ttlFor(k) });
    })());
  }
  const popEntries = Object.entries(pending.pop || {});
  if (popEntries.length) {
    writes.push((async () => {
      let pop = {};
      try { pop = JSON.parse((await kv.get('popular')) || '{}') || {}; } catch (e) {}
      for (const [u, n] of popEntries) pop[u] = (pop[u] || 0) + n;
      const trimmed = Object.fromEntries(Object.entries(pop).sort((a, b) => b[1] - a[1]).slice(0, 300));
      await kv.put('popular', JSON.stringify(trimmed), { expirationTtl: 60 * 60 * 24 * 30 });
    })());
  }
  await Promise.all(writes);
}

// Stats counts in this data centre not written to KV yet (private stats
// page, 21 Dec 2026): { kvKey: n }.
export async function unsavedCounters() {
  const c = cache();
  if (!c) return {};
  const buf = await readJson(c, BUF_URL);
  return (buf && buf.c) || {};
}
