// functions/api/summarize.js
// ═══════════════════════════════════════════════════════════════════
// POST /api/summarize — ~250-word AI summary for ANY opened item
// (news, research, blogs, HN…). Shown in the story modal.
//
// Body: { url, title, desc }
// Returns: { summary, cached } or { offline:true } when AI is absent.
//
// Strategy:
//   • KV cache per URL (30 days) — most opens hit the cache.
//   • If the RSS description is thin (<300 chars), fetch the article
//     server-side and extract paragraph text to summarize from.
//   • Per-IP rate limit on FRESH generations (30/hour) so one visitor
//     can't drain the free Workers AI quota.
// Requires: STATS KV binding + an AI (Workers AI) binding named "AI".
// ═══════════════════════════════════════════════════════════════════

import { summaryKey, safeRemoteUrl, makeSummary } from '../lib/summary.js';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
    },
  });

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!env.STATS) return json({ offline: true, error: 'No STATS KV binding' });

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'Bad JSON' }, 400); }
  const url = String(body.url || '').slice(0, 500);
  const title = String(body.title || '').slice(0, 300);
  const desc = String(body.desc || '').slice(0, 2000);
  if (!url || !title || !/^https?:\/\//.test(url)) return json({ error: 'url and title required' }, 400);
  if (!safeRemoteUrl(url)) return json({ error: 'URL not allowed' }, 400);

  const key = await summaryKey(url);

  // Cache first — published items don't change.
  try {
    const hit = await env.STATS.get(key);
    if (hit) return json({ summary: hit, cached: true });
  } catch (e) {}

  if (!env.AI) return json({ offline: true, error: 'AI binding not configured' });

  // Rate limit FRESH generations: 30 per IP per hour.
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const rlKey = 'rl:sum:' + ip;
  try {
    const n = parseInt(await env.STATS.get(rlKey) || '0', 10);
    if (n >= 30) return json({ error: 'Rate limited — try again in a bit.' }, 429);
    await env.STATS.put(rlKey, String(n + 1), { expirationTtl: 3600 });
  } catch (e) { /* fail open */ }

  const summary = await makeSummary(env, { url, title, desc });
  if (!summary) return json({ offline: true, error: 'Generation failed or not enough source text' });

  return json({ summary, cached: false });
}
