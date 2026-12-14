// functions/api/warm-media.js
// ═══════════════════════════════════════════════════════════════════
// POST /api/warm-media — reads each new deck story's own page once and keeps
// its photo, any video and a 60-word plain summary for the swipe cards
// (lib/media.js). Called by /api/refresh-feeds after each refresh, in its own
// run so the page fetches have their own limit of outbound calls.
// Header: Authorization: Bearer <CRON_SECRET>
// Body: { items: [{ url, title, desc, src, image, also }] }
// Answers 202 straight away and does the work in the background
// (?wait=1 waits and returns the result, for checking by hand).
// ═══════════════════════════════════════════════════════════════════

import { readFeedPayload } from '../lib/feedlib.js';
import { safeRemoteUrl } from '../lib/summary.js';
import { warmMedia, mediaCandidates } from '../lib/media.js';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const clip = (v, n) => String(v || '').slice(0, n);

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const authz = request.headers.get('Authorization') || '';
  const presented = authz.startsWith('Bearer ') ? authz.slice(7).trim() : (url.searchParams.get('key') || '');
  if (!env.CRON_SECRET || presented !== env.CRON_SECRET) return json({ error: 'Unauthorized' }, 401);
  if (!env.STATS) return json({ error: 'Needs the STATS binding' }, 503);
  let items = null;
  try { const b = await request.json(); if (b && Array.isArray(b.items)) items = b.items; } catch (e) {}
  if (!items) { const payload = await readFeedPayload(env.STATS); items = payload ? mediaCandidates(payload) : []; }
  items = items.filter(s => s && typeof s.url === 'string' && typeof s.title === 'string' && safeRemoteUrl(s.url))
    .slice(0, 30).map(s => ({
      url: clip(s.url, 500), title: clip(s.title, 300), desc: clip(s.desc, 2000), src: clip(s.src, 40), image: clip(s.image, 600),
      also: Array.isArray(s.also) ? s.also.slice(0, 3).map(o => ({ url: clip(o && o.url, 500), src: clip(o && o.src, 40) })) : [],
    }));
  const job = warmMedia(env, items).catch(() => null);
  if (url.searchParams.get('wait') === '1') return json({ ok: true, result: await job });
  context.waitUntil(job);
  return json({ ok: true, started: true }, 202);
}
