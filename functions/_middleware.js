// functions/_middleware.js
// ═══════════════════════════════════════════════════════════════════
// Server-renders today's headlines into the homepage HTML (R19).
//
// The homepage is a JS app — crawlers historically got an empty shell.
// This middleware intercepts "/" only, and replaces the
// <!--SSR:HOME--> placeholder in index.html with real, visible HTML:
// the AI "Today in 60 seconds" summary + today's top headlines as
// plain links, straight from the KV feed cache. The client app then
// replaces it with the live interactive feed once it boots (the block
// is inside #ssr-home, which pai-google-ui.js hides when ready).
//
// Zero extra latency for every other route — they pass straight through.
// ═══════════════════════════════════════════════════════════════════

import { readFeedPayload, esc } from './lib/feedlib.js';
import { SRC_META } from './lib/sources.js';
import { guardEnv, flushTally } from './lib/kvguard.js';
import { countTraffic, pageFields, isPageView } from './lib/traffic.js';

// Internal working files that live in the repo but are not part of the site
// (notes, reviews, uploads, screenshots). Since 18 Dec 2026 Cloudflare only
// publishes site/, so these are not published at all; this list stays as a
// second guard in case the build folder is ever set back to the top.
const PUBLIC_TXT = new Set(['/llms.txt', '/robots.txt']);
function isInternalPath(pathname) {
  let p = pathname;
  try { p = decodeURIComponent(pathname); } catch (e) {}
  p = p.toLowerCase();
  if (p.startsWith('/uploads/') || p === '/uploads' || p.startsWith('/screenshots/') || p === '/screenshots') return true;
  if (p.startsWith('/promptai full platform review')) return true;
  if (p === '/wrangler.jsonc' || p === '/wrangler.json' || p === '/wrangler.toml') return true;
  const top = p.lastIndexOf('/') === 0;           // file in the site root
  if (top && /\.(md|diff)$/.test(p)) return true;
  if (top && p.endsWith('.txt') && !PUBLIC_TXT.has(p)) return true;
  return false;
}
async function notFound(env, request) {
  let body = '<!doctype html><title>Not found</title><h1>Page not found</h1><p><a href="/">Go to PromptAI</a></p>';
  try {
    const r = await env.ASSETS.fetch(new URL('/404.html', request.url));
    if (r.ok) body = await r.text();
  } catch (e) {}
  return new Response(body, { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' } });
}

// Company blogs are not news for a general reader; a Hacker News link is
// named by the site it points to (the publisher), not by Hacker News.
const VENDOR_SRC = new Set(['databricks', 'cohere', 'langchain']);
function pubName(s) {
  if (s.src === 'hn') {
    try { const h = new URL(s.url).hostname.replace(/^www\./, ''); if (h !== 'news.ycombinator.com') return h; } catch (e) {}
  }
  return (SRC_META[s.src] && SRC_META[s.src].label) || s.src;
}

// Round 3 (14 Dec 2026): a headline in the list under the cards opens
// PromptAI's own story sheet first (summary, why it matters, source last).
function storyHref(s) {
  return '/home?story=' + encodeURIComponent(s.url) + '&t=' + encodeURIComponent(String(s.title || '').slice(0, 200)) + '&src=' + encodeURIComponent(s.src || '');
}

// Round 3 test (15 Dec 2026): the headline list follows the same order as the
// cards (payload.deckOrder), so the first headline is the first card.
function inDeckOrder(payload) {
  const order = Array.isArray(payload.deckOrder) ? payload.deckOrder : [];
  if (!order.length) return payload.news;
  const pos = new Map(order.map((u, i) => [u, i]));
  return payload.news.slice().sort((a, b) => (pos.has(a.url) ? pos.get(a.url) : 1e6) - (pos.has(b.url) ? pos.get(b.url) : 1e6));
}

// Every request: count KV writes by kind (lib/kvguard.js, 18 Dec 2026), then
// hand over to the page logic below. Counting never changes a response.
export async function onRequest(context) {
  try { guardEnv(context.env); } catch (e) {}
  const res = await handle(context);
  // Page loads by bots and by browsers, for the private stats page
  // (lib/traffic.js): edge cache only, saved to KV every 6 h. 21 Dec 2026.
  try {
    if (isPageView(context.request, res)) {
      const job = countTraffic(context.env, context, pageFields(context.request)).catch(() => {});
      if (context.waitUntil) context.waitUntil(job);
    }
  } catch (e) {}
  try {
    const colo = (context.request.cf && context.request.cf.colo) || '';
    const job = flushTally(context.env, colo).catch(() => {});
    if (context.waitUntil) context.waitUntil(job);
  } catch (e) {}
  return res;
}

async function handle(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  if (isInternalPath(url.pathname)) return notFound(env, request);

  if ((url.pathname !== '/' && url.pathname !== '/index.html' && url.pathname !== '/home.html') || request.method !== 'GET') {
    return next();
  }

  const res = await next();
  const type = res.headers.get('content-type') || '';
  if (!type.includes('text/html') || !env.STATS) return res;

  let html;
  try { html = await res.text(); } catch (e) { return res; }
  if (!html.includes('<!--SSR:HOME-->')) {
    return new Response(html, res);
  }

  let block = '';
  try {
    const payload = await readFeedPayload(env.STATS);
    if (payload && payload.news && payload.news.length) {
      const day = (payload.generatedAt || '').slice(0, 10);
      const bullets = payload.summary && payload.summary.bullets ? payload.summary.bullets : [];
      block = `
<section id="ssr-home" aria-label="Today's AI headlines">
  ${bullets.length ? `<div class="ssr-summary">
    <h2>Today in 60 seconds</h2>
    <ul>${bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>
  </div>` : ''}
  <h2>Top AI stories right now</h2>
  <ul class="ssr-headlines">
    ${inDeckOrder(payload).filter(s => !VENDOR_SRC.has(s.src)).slice(0, 12).map(s => `<li><a href="${esc(storyHref(s))}">${esc(s.title)}</a>${s.src ? ` <span>(${esc(pubName(s))})</span>` : ''}</li>`).join('\n    ')}
  </ul>
  <p class="ssr-more">${day ? `<a href="/issue/${day}">Read today's full briefing →</a> · ` : ''}<a href="/issues">All issues</a> · <a href="/prompts">Prompt library</a></p>
</section>`;
    }
  } catch (e) { /* serve unmodified page */ }

  const out = html.replace('<!--SSR:HOME-->', block);
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  return new Response(out, { status: res.status, headers });
}
