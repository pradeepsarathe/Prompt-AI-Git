// functions/api/run-prompt.js
// ═══════════════════════════════════════════════════════════════════
// POST /api/run-prompt — the prompt-library playground.
//
// Body: { prompt, input?, slug? }
// Returns: { output } | { offline:true, error } | 429
//
// Runs a library prompt (with the reader's own text substituted into the
// [bracketed] placeholders) against Workers AI so the 50 prompt pages
// stop being read-only. Results are NEVER cached — every run has
// different user input — so this endpoint is the one place a visitor can
// spend AI quota directly. It is therefore rate-limited hard per IP.
//
// Requires: STATS KV binding + an AI (Workers AI) binding named "AI".
// ═══════════════════════════════════════════════════════════════════

import { AI_MODEL, withTimeout } from '../lib/feedlib.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, CORS),
  });

const HOURLY_LIMIT = 12;

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!env.AI) return json({ offline: true, error: 'AI binding not configured' });

  let body;
  try { body = await request.json(); } catch (e) { return json({ error: 'Bad JSON' }, 400); }
  const prompt = String(body.prompt || '').slice(0, 4000).trim();
  const input = String(body.input || '').slice(0, 6000).trim();
  if (prompt.length < 20) return json({ error: 'prompt required' }, 400);

  // Rate limit per IP — fail CLOSED here (unlike the cached endpoints):
  // an uncacheable generation is the only user-triggered AI spend we have.
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (env.STATS) {
    const rlKey = 'rl:run:' + ip;
    try {
      const n = parseInt(await env.STATS.get(rlKey) || '0', 10);
      if (n >= HOURLY_LIMIT) {
        return json({ error: "You've used this hour's free runs. Copy the prompt into Claude or ChatGPT above — or try again later." }, 429);
      }
      await env.STATS.put(rlKey, String(n + 1), { expirationTtl: 3600 });
    } catch (e) { return json({ error: 'Rate limiter unavailable — try again shortly.' }, 503); }
  }

  const full = input ? prompt + '\n\n' + input : prompt;

  let out = null;
  try {
    const r = await withTimeout(env.AI.run(AI_MODEL, {
      messages: [
        { role: 'system', content: 'Follow the user\'s instructions exactly and answer directly. No preamble, no restating the task, no mention of being an AI. If the instructions reference material that was not supplied, say so in one line instead of inventing it.' },
        { role: 'user', content: full },
      ],
      max_tokens: 900,
    }), 25000, null);
    out = r && (r.response || '').trim();
  } catch (e) { out = null; }

  if (!out) return json({ offline: true, error: 'Generation failed or timed out — try a shorter input.' });
  return json({ output: out, model: AI_MODEL, remaining: null });
}
