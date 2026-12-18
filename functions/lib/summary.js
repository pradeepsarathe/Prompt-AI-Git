// functions/lib/summary.js
// Shared pieces of the per-story AI summary: cache key, safe article fetch
// and the generate-and-cache step. Used by /api/summarize (on open) and
// /api/warm-summaries (ahead of time, after each feed refresh).

import { aiStorySummary, urlHash } from './feedlib.js';

// 'sum2:' is the key /api/summarize has always read. (The old pre-warm loop
// in refresh-feeds wrote 'sum:' keys, which nothing read.)
export async function summaryKey(url) { return 'sum2:' + await urlHash(url); }

// ── SSRF guard (review #6) — only public http(s) hostnames may be fetched.
// Rejects IP-literal hosts (v4 + v6), localhost / internal-looking names and
// userinfo URLs; every redirect hop is re-validated (capped at 3 redirects).
export function safeRemoteUrl(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  const h = (u.hostname || '').toLowerCase().replace(/\.$/, '');
  if (!h || !h.includes('.')) return null;                    // bare names: localhost, kv, metadata…
  if (h.startsWith('[') || h.includes(':')) return null;      // any IPv6 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return null;         // any IPv4 literal — articles live on hostnames
  if (/(^|\.)(localhost|local|internal|home\.arpa|in-addr\.arpa)$/.test(h)) return null;
  return u;
}

// Fetch a public page's HTML (same guard and limits as before), following
// up to 3 redirects, each one re-checked. Returns { html, url } or null.
// Used for article text (summaries) and for a story's photo and video
// (lib/media.js).
export async function fetchHtml(url, maxChars = 600000) {
  try {
    let target = safeRemoteUrl(url);
    if (!target) return null;
    let r = null;
    for (let hop = 0; hop < 4; hop++) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6000);
      r = await fetch(target.toString(), {
        signal: ctrl.signal,
        redirect: 'manual',
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PromptAI-Summarizer/1.0; +https://promptai.in)' },
        cf: { cacheTtl: 3600, cacheEverything: true },
      });
      clearTimeout(t);
      if (r.status >= 301 && r.status <= 308) {
        const loc = r.headers.get('location') || '';
        target = safeRemoteUrl(new URL(loc, target).toString());
        if (!target) return null;
        continue;
      }
      break;
    }
    if (!r || !r.ok) return null;
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('text/html') && !ct.includes('application/xhtml')) return null;
    return { html: (await r.text()).slice(0, maxChars), url: target.toString() };
  } catch (e) { return null; }
}

// Pull readable paragraph text out of article HTML.
export function textFromHtml(html) {
  html = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ');
  // Prefer paragraph content; fall back to the whole body if too little.
  const ps = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map(m => m[1]);
  let text = ps.join(' ');
  if (text.length < 400) text = html;
  text = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp|mdash|ndash|hellip|rsquo|lsquo|ldquo|rdquo);/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.slice(0, 8000);
}

// Fetch the article and pull readable paragraph text out of the HTML.
export async function fetchArticleText(url) {
  const page = await fetchHtml(url);
  return page ? textFromHtml(page.html) : '';
}


// Build and cache a summary. Returns the text, or null.
// opts.store === false: make it but don't save it (the day's cap on reader-tap
// saves was reached in this data centre, lib/kvguard.js, 18 Dec 2026).
export async function makeSummary(env, { url, title, desc }, opts = {}) {
  let material = String(desc || '');
  if (material.replace(/\s+/g, ' ').trim().length < 300) {
    const fetched = await fetchArticleText(url);
    if (fetched.length > material.length) material = fetched;
  }
  if (!material || material.length < 80) return null;
  const summary = await aiStorySummary(env, title, material);
  if (!summary) return null;
  if (opts.store !== false) {
    try { await env.STATS.put(await summaryKey(url), summary, { expirationTtl: 60 * 60 * 24 * 30 }); } catch (e) {}
  }
  return summary;
}
