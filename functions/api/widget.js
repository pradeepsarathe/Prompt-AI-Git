// functions/api/widget.js
// ═══════════════════════════════════════════════════════════════════
// GET /api/widget — the small "Today in AI" payload behind the PromptAI
// widget that other sites embed (/embed/today, /widget.js). Dec 2026.
//
// Same content as the home page and the daily email: the day's lead story
// with its "Why it matters" line, the "Today in 60 seconds" bullets and a
// few more headlines. Links point to promptai.in (the story's AI summary),
// never straight to the source; the widget adds the utm tags.
//
// Cost: read-only. One KV read (feeds:v1) per edge location per 10 minutes,
// because the answer is kept in the edge cache. No KV writes, no list calls.
// ═══════════════════════════════════════════════════════════════════

import { readFeedPayload, cleanBlurb, truncate } from '../lib/feedlib.js';
import { SRC_META } from '../lib/sources.js';

const CACHE_SECONDS = 600;
const STORY_HOME = 'https://promptai.in/home';

const json = (obj, maxAge) =>
  new Response(JSON.stringify(obj), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=' + maxAge,
    },
  });

function storyLink(s) {
  if (!s || !s.url) return STORY_HOME;
  if (!s.src) return s.url;
  return STORY_HOME + '?story=' + encodeURIComponent(s.url) +
    '&t=' + encodeURIComponent(String(s.title || '').slice(0, 200)) +
    '&src=' + encodeURIComponent(s.src);
}
const srcLabel = (k) => (SRC_META[k] && SRC_META[k].label) || k || '';
const clean = (t, n) => truncate(String(t || '').replace(/\s+/g, ' ').trim(), n);

// India date label for the widget header ("Mon, 14 Dec").
function istDate(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}

// How easy a story is for a general working reader to follow (higher = broader).
// Exported for tests. A rough, cheap check on the title and why line.
const JARGON = /\b\d+(\.\d+)?\s?[BM]\b|\bMoE\b|mixture[- ]of[- ]experts|\bparam(eter)?s?\b|\bbench(mark)?\b|-bench|kinase|checkpoint|open[- ]weight|base model|diffusion|retriever|\bCLI\b|\barxiv\b|\bPDEs?\b|\btokens?\b|fine-?tun|\bLLMs?\b|transformer|\bGPUs?\b|apache 2|residual|decoding|inference|embedding|quantiz/i;
const BROAD = /\b(jobs?|work(ers?|place)?|office|users?|people|kids|children|young|students?|schools?|teachers?|money|revenue|price[sd]?|pay|salar(y|ies)|law(s|makers)?|government|senat(e|or)|ban|rules?|privacy|safety|scams?|security|phones?|apps?|chatgpt|gemini|google|microsoft|amazon|apple|meta|openai|claude|india|health|doctors?|delivery|bugs?|water|power|electricity|films?|videos?|music|creators?|shopping)\b/i;
const DEV_SOURCES = new Set(['marktechpost', 'databricks', 'hf']);
export function plainScore(s) {
  const text = String(s.title || '') + ' ' + String(s.why || '');
  let n = 0;
  if (JARGON.test(String(s.title || ''))) n -= 3;
  else if (JARGON.test(text)) n -= 1;
  if (BROAD.test(text)) n += 2;
  if (DEV_SOURCES.has(s.src)) n -= 1;
  if (s.why) n += 1;
  return n;
}

// Pure builder (exported for tests): feed payload -> widget payload.
export function widgetContent(p) {
  if (!p || !Array.isArray(p.news)) return null;
  const usable = p.news.filter(s => s && s.title && /^https:\/\//i.test(s.url || ''));
  if (!usable.length) return null;
  const lead = usable.find(s => s.top) || usable[0];
  // The rest: stories most readers can follow first (PromptAI's rule: generic
  // stories understandable by all), at most two per source, newest first among
  // equals. Model-release and developer-only stories drop to the end.
  const more = usable.filter(s => s !== lead)
    .map((s, i) => ({ s, i, score: plainScore(s) }))
    .sort((a, b) => (b.score - a.score) || (a.i - b.i))
    .map(x => x.s);
  const perSource = { [lead.src]: 1 };
  const top = [];
  for (const s of more) {
    if (top.length >= 5) break;
    if ((perSource[s.src] || 0) >= 2) continue;          // at most 2 per site
    if (top.length >= 3 && plainScore(s) < 1) continue;  // keep niche stories out once there are enough
    perSource[s.src] = (perSource[s.src] || 0) + 1;
    top.push(s);
  }
  const bullets = (p.summary && Array.isArray(p.summary.bullets) ? p.summary.bullets : [])
    .map(b => clean(b, 200)).filter(Boolean).slice(0, 5);
  return {
    date: istDate(p.generatedAt),
    updated: p.generatedAt || '',
    lead: {
      title: clean(lead.title, 180),
      why: clean(lead.why || cleanBlurb(lead.desc || ''), 240),
      source: srcLabel(lead.src),
      link: storyLink(lead),
    },
    bullets,
    top: top.map(s => ({ title: clean(s.title, 160), why: clean(s.why || '', 200), source: srcLabel(s.src), link: storyLink(s) })),
    site: 'https://promptai.in/',
    subscribe: 'https://promptai.in/home#subscribe',
  };
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' } });
  }
  if (request.method !== 'GET') return json({ error: 'Use GET' }, 0);
  if (!env.STATS) return json({ ok: false }, 60);

  const url = new URL(request.url);
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(url.origin + '/api/widget?v=2', { method: 'GET' });
  if (cache) { try { const hit = await cache.match(cacheKey); if (hit) return hit; } catch (e) {} }

  let body = null;
  try { body = widgetContent(await readFeedPayload(env.STATS)); } catch (e) { body = null; }
  if (!body) return json({ ok: false }, 60);

  const res = json(Object.assign({ ok: true }, body), CACHE_SECONDS);
  if (cache) { try { context.waitUntil(cache.put(cacheKey, res.clone())); } catch (e) {} }
  return res;
}
