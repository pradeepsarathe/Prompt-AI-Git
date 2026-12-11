// functions/api/issues-recent.js
// ═══════════════════════════════════════════════════════════════════
// GET /api/issues-recent — the last few daily briefings, for the swipe
// homepage's "Missed a day? Catch up" cards and "Past issues" strip
// (2026-12-11).
//
// Reads the issue:<YYYY-MM-DD> snapshots that /api/refresh-feeds already
// writes, so nothing new is stored. Read-only.
//
//   ?n=7 (default 7, max 14) · ?exclude=YYYY-MM-DD (usually today)
//   → { issues: [ { date, count, lead }, … ] }  newest first
//
// Cached at the edge for 10 minutes so a busy homepage costs one KV list
// plus ≤14 KV reads per 10 minutes, not per visitor.
// ═══════════════════════════════════════════════════════════════════

const json = (obj, status = 200, maxAge = 600) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${maxAge}` },
  });

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return json({ error: 'Use GET' }, 405, 0);
  if (!env.STATS) return json({ issues: [] }, 200, 60);

  const url = new URL(request.url);
  const n = Math.max(1, Math.min(14, parseInt(url.searchParams.get('n') || '7', 10) || 7));
  const exclude = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('exclude') || '') ? url.searchParams.get('exclude') : '';

  // edge cache: one response per (n, exclude) for 10 minutes
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(url.origin + '/api/issues-recent?n=' + n + '&exclude=' + exclude, { method: 'GET' });
  if (cache) { try { const hit = await cache.match(cacheKey); if (hit) return hit; } catch (e) {} }

  let days = [];
  try {
    let cursor;
    do {
      const page = await env.STATS.list({ prefix: 'issue:', cursor, limit: 1000 });
      days.push(...page.keys.map(k => k.name.slice(6)));
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
  } catch (e) { return json({ issues: [] }, 200, 60); }

  days = days.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d !== exclude).sort().reverse().slice(0, n);

  const issues = (await Promise.all(days.map(async (date) => {
    try {
      const raw = await env.STATS.get('issue:' + date);
      if (!raw) return null;
      const it = JSON.parse(raw);
      const count = (it.news || []).length + (it.blogs || []).length + (it.paper ? 1 : 0);
      const lead = (it.news && it.news[0] && it.news[0].title) || (it.blogs && it.blogs[0] && it.blogs[0].title) || '';
      return count ? { date, count, lead: String(lead).slice(0, 160) } : null;
    } catch (e) { return null; }
  }))).filter(Boolean);

  const res = json({ issues });
  if (cache) { try { context.waitUntil(cache.put(cacheKey, res.clone())); } catch (e) {} }
  return res;
}
