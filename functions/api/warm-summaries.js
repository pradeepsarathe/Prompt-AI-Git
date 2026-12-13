// functions/api/warm-summaries.js
// ═══════════════════════════════════════════════════════════════════
// POST /api/warm-summaries — writes AI summaries ahead of time for the
// stories readers see first (top news, deep dives, research papers), so
// opening a card shows the summary at once instead of waiting 5–20 s.
//
// Called by /api/refresh-feeds on each feed refresh (every 30 min), with
// the stories to warm in the body: { items: [{ url, title, desc }] }.
// Header: Authorization: Bearer <CRON_SECRET>
// Answers 202 straight away and does the work in the background, at most
// MAX_NEW summaries per run, so the AI and storage limits stay safe.
// Only stories without a cached summary are generated.
// ═══════════════════════════════════════════════════════════════════

import { readFeedPayload } from '../lib/feedlib.js';
import { summaryKey, safeRemoteUrl, makeSummary } from '../lib/summary.js';

const MAX_NEW = 3;        // new summaries per run (each one is one storage write)
const TIME_BUDGET = 22000; // stop starting new ones after this many ms

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

// The order readers meet stories: home page news first, then the first
// deep dives and papers, then the rest of the first screens.
export function warmCandidates(payload) {
  const n = payload.news || [], b = payload.blogs || [], p = payload.papers || [];
  const seen = new Set(), out = [];
  const add = arr => arr.forEach(s => {
    if (!s || !s.url || !s.title || seen.has(s.url) || !safeRemoteUrl(s.url)) return;
    seen.add(s.url); out.push(s);
  });
  add(n.slice(0, 6)); add(b.slice(0, 4)); add(p.slice(0, 4));
  add(n.slice(6, 12)); add(b.slice(4, 8)); add(p.slice(4, 8));
  return out;
}

export async function warm(env, items, opts = {}) {
  const max = opts.max || MAX_NEW, budget = opts.budget || TIME_BUDGET;
  const t0 = Date.now();
  const res = { checked: 0, made: 0, failed: 0, cached: 0 };
  for (const s of items) {
    if (res.made + res.failed >= max || Date.now() - t0 > budget) break;
    res.checked++;
    let hit = null;
    try { hit = await env.STATS.get(await summaryKey(s.url)); } catch (e) {}
    if (hit) { res.cached++; continue; }
    const sum = await makeSummary(env, { url: s.url, title: s.title, desc: s.desc || '' });
    if (sum) res.made++; else res.failed++;
  }
  return res;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const authz = request.headers.get('Authorization') || '';
  const presented = authz.startsWith('Bearer ') ? authz.slice(7).trim() : (url.searchParams.get('key') || '');
  if (!env.CRON_SECRET || presented !== env.CRON_SECRET) return json({ error: 'Unauthorized' }, 401);
  if (!env.STATS || !env.AI) return json({ error: 'Needs STATS and AI bindings' }, 503);
  // Stories come in the request (from refresh-feeds); otherwise use the saved feed.
  let items = null;
  try { const b = await request.json(); if (b && Array.isArray(b.items)) items = b.items; } catch (e) {}
  if (!items) { const payload = await readFeedPayload(env.STATS); items = payload ? warmCandidates(payload) : []; }
  items = items.filter(s => s && typeof s.url === 'string' && typeof s.title === 'string' && safeRemoteUrl(s.url))
    .slice(0, 30).map(s => ({ url: s.url.slice(0, 500), title: s.title.slice(0, 300), desc: String(s.desc || '').slice(0, 2000) }));
  const job = warm(env, items).catch(() => null);
  if (url.searchParams.get('wait') === '1') return json({ ok: true, result: await job });
  context.waitUntil(job);
  return json({ ok: true, started: true }, 202);
}
