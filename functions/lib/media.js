// functions/lib/media.js
// ═══════════════════════════════════════════════════════════════════
// Photos, video and the 60-word card summary for the swipe cards
// (Dec 2026, Inshorts-style cards on the swipe page).
//
// /api/warm-media reads each new deck story's own page once, after a feed
// refresh, and keeps what it finds in ONE storage key (MEDIA_KEY):
//   p: photos [[imageUrl, sourceId], …]  (the story's own photo first, then
//      photos from the other sources that covered it, for the slideshow)
//   y: a YouTube video id, only when the story's page carries one
//   b: the 60-word plain summary (Workers AI, aiStoryBrief)
// /api/refresh-feeds reads that key once per run (attachMedia) and puts the
// fields on the stories it saves, so readers never cause a storage read.
// ═══════════════════════════════════════════════════════════════════

import { fetchHtml, textFromHtml, safeRemoteUrl } from './summary.js';
import { aiStoryBrief, urlHash } from './feedlib.js';

export const MEDIA_KEY = 'media1';
const KEEP_MS = 5 * 86400000;   // forget stories after 5 days
const MAX_ENTRIES = 400;
const MAX_TRIES = 2;            // page and summary attempts per story

// ── reading a page ─────────────────────────────────────────────────
function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-zA-Z_:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    out[m[1].toLowerCase()] = m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : m[5]);
  }
  return out;
}
const unent = s => String(s || '').replace(/&amp;/g, '&').replace(/&#x2F;/gi, '/').replace(/&#47;/g, '/').replace(/&quot;/g, '"').trim();

export function metaTags(html) {
  const head = String(html || '').slice(0, 250000);
  const m = {};
  for (const t of head.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(t[0]);
    const k = (a.property || a.name || a.itemprop || '').toLowerCase();
    if (!k || a.content === undefined) continue;
    if (!(k in m)) m[k] = unent(a.content);
  }
  return m;
}

const BAD_IMG = /(logo|favicon|placeholder|default[-_.]|blank\.|spacer|sprite|avatar|icon[-_.]|\/icons?\/|gravatar|1x1|pixel\.)/i;
export function goodImageUrl(raw, base) {
  let u;
  try { u = new URL(unent(raw), base); } catch (e) { return null; }
  if (u.protocol !== 'https:' || !safeRemoteUrl(u.toString())) return null;
  const s = u.toString();
  if (s.length > 600 || BAD_IMG.test(u.pathname) || /\.svg(\?|$)/i.test(u.pathname)) return null;
  return s;
}

// The page's own one-line description, when it is a real sentence (12+ words).
export function pageDesc(meta) {
  for (const k of ['og:description', 'description', 'twitter:description']) {
    const d = String(meta[k] || '').replace(/\s+/g, ' ').trim();
    if (wordCount(d) >= 12 && d.length <= 600) return d;
  }
  return '';
}

export function pageImage(meta, base) {
  const w = parseInt(meta['og:image:width'] || '0', 10);
  if (w && w < 400) return null;
  for (const k of ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']) {
    if (meta[k]) { const g = goodImageUrl(meta[k], base); if (g) return g; }
  }
  return null;
}

const YT_ID = /(?:youtube(?:-nocookie)?\.com\/(?:embed|v)\/|youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/;
// A video counts only when the page says it is the story's video (og:video /
// twitter:player) or embeds it inside the article itself, never in a sidebar.
export function pageVideo(meta, html) {
  for (const k of ['og:video:secure_url', 'og:video:url', 'og:video', 'twitter:player']) {
    const m = (meta[k] || '').match(YT_ID);
    if (m) return m[1];
  }
  const s = String(html || '');
  const a = s.search(/<article\b/i);
  if (a < 0) return null;
  const end = s.indexOf('</article>', a);
  const body = s.slice(a, end > a ? end : a + 150000);
  const f = body.match(/<iframe\b[^>]*\bsrc\s*=\s*["'][^"']*youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})/i);
  return f ? f[1] : null;
}

// ── which stories ──────────────────────────────────────────────────
// The swipe deck shows the news (not Hacker News threads) first, then deep
// dives when a reader asks for more; the home page leads with the same news.
const CODE_SITE = /^(github\.com|gitlab\.com|huggingface\.co|pypi\.org|npmjs\.com|crates\.io|news\.ycombinator\.com|arxiv\.org)$/i;
export function hnOutlet(u) {
  try { const h = new URL(u).hostname.replace(/^www\./, ''); return !CODE_SITE.test(h); } catch (e) { return false; }
}
const wordCount = t => String(t || '').trim().split(/\s+/).filter(Boolean).length;

export function mediaCandidates(payload) {
  // 21 Dec web review, item 1: a Hacker News post that links to a news site
  // (not a Hacker News thread, not a code site) is read like any other story,
  // so the day's big story found through Hacker News gets a photo and a brief.
  const news = (payload.news || []).filter(s => s && (s.src !== 'hn' || hnOutlet(s.url))).slice(0, 18);
  const blogs = (payload.blogs || []).slice(0, 6);
  const seen = new Set(), out = [];
  for (const s of news.concat(blogs)) {
    if (!s.url || !s.title || seen.has(s.url) || !safeRemoteUrl(s.url)) continue;
    seen.add(s.url); out.push(s);
  }
  return out;
}

export async function readMediaMap(kv) {
  try { const m = JSON.parse(await kv.get(MEDIA_KEY) || 'null'); if (m && m.s) return m; } catch (e) {}
  return { v: 1, s: {} };
}

function prune(map, now) {
  const ent = Object.entries(map.s).filter(([, e]) => e && now - (e.t || 0) < KEEP_MS);
  ent.sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
  map.s = Object.fromEntries(ent.slice(0, MAX_ENTRIES));
}

// ── the work, run by /api/warm-media ───────────────────────────────
// Budgets keep one run inside the free plan: at most `pages` page fetches
// (Cloudflare allows 50 outbound calls per run), `briefs` AI summaries, one
// storage read and at most one storage write.
export async function warmMedia(env, stories, opts = {}) {
  const pages = opts.pages || 14, briefs = opts.briefs || 5, budget = opts.budget || 23000;
  const t0 = Date.now(), now = Date.now();
  const res = { looked: 0, fetched: 0, photos: 0, videos: 0, briefs: 0, failed: 0, wrote: false };
  const map = await readMediaMap(env.STATS);
  let fetchLeft = pages, changed = false;

  // 1. stories that still need something
  const todo = [];
  for (const s of stories) {
    const h = await urlHash(s.url);
    const e = map.s[h] || null;
    const needPage = !e || (!e.pd && (e.pa || 0) < MAX_TRIES);
    const needBrief = !e || (!e.b && (e.ba || 0) < MAX_TRIES);
    // A story with no blurb of its own (a Hacker News link) keeps the page's description.
    const needDesc = wordCount(s.desc) < 12 && (!e || (!e.d && (e.da || 0) < MAX_TRIES));
    if (needPage || needBrief || needDesc) todo.push({ s, h, e: e || { t: now }, needPage, needBrief, needDesc });
    if (todo.length >= 8) break;
  }
  res.looked = todo.length;
  if (!todo.length) return res;

  // 2. each story's own page, in parallel (photo, video, text for the summary)
  await Promise.all(todo.map(async j => {
    if (fetchLeft <= 0) return;
    fetchLeft--;
    const page = await fetchHtml(j.s.url, 400000);
    res.fetched++;
    if (!page) { if (j.needPage) j.e.pa = (j.e.pa || 0) + 1; if (j.needDesc) j.e.da = (j.e.da || 0) + 1; return; }
    const meta = metaTags(page.html);
    if (j.needDesc) {
      j.e.da = (j.e.da || 0) + 1;
      const d = pageDesc(meta);
      if (d) { j.e.d = d; j.s.desc = d; }
      changed = true;
    }
    if (j.needPage) {
      const own = pageImage(meta, page.url) || goodImageUrl(j.s.image || '', j.s.url);
      j.e.p = own ? [[own, j.s.src || '']] : [];
      const y = pageVideo(meta, page.html);
      if (y) { j.e.y = y; res.videos++; }
      j.e.pd = 1; j.e.pa = (j.e.pa || 0) + 1;
      if (own) res.photos++;
      changed = true;
    }
    if (j.needBrief) j.text = textFromHtml(page.html);
  }));

  // 3. photos from the other sources that covered the story (slideshow)
  const extra = [];
  for (const j of todo) {
    if (!j.needPage || !j.e.pd) continue;
    for (const o of (j.s.also || []).slice(0, 2)) {
      if (o && o.url && safeRemoteUrl(o.url)) extra.push({ j, o });
    }
  }
  await Promise.all(extra.map(async ({ j, o }) => {
    if (fetchLeft <= 0 || Date.now() - t0 > budget - 8000) return;
    fetchLeft--;
    const page = await fetchHtml(o.url, 250000);
    res.fetched++;
    if (!page) return;
    const img = pageImage(metaTags(page.html), page.url);
    if (img && !(j.e.p || []).some(p => p[0] === img) && (j.e.p || []).length < 3) {
      j.e.p = (j.e.p || []).concat([[img, o.src || '']]); res.photos++; changed = true;
    }
  }));

  // 4. the 60-word summaries, in parallel, within the time budget
  const want = todo.filter(j => j.needBrief).slice(0, briefs);
  await Promise.all(want.map(async j => {
    if (Date.now() - t0 > budget - 15000) return;
    let material = j.text || '';
    if (material.length < 400) material = [j.s.desc || '', material].join(' ').trim();
    j.e.ba = (j.e.ba || 0) + 1; changed = true;
    if (material.length < 300) { res.failed++; return; }
    const b = await aiStoryBrief(env, j.s.title, material);
    if (b) { j.e.b = b; res.briefs++; } else res.failed++;
  }));

  // 5. one write, only when something changed
  if (changed) {
    for (const j of todo) { j.e.t = j.e.t || now; map.s[j.h] = j.e; }
    prune(map, now);
    map.at = new Date().toISOString();
    try { await env.STATS.put(MEDIA_KEY, JSON.stringify(map)); res.wrote = true; } catch (e) {}
  }
  res.ms = Date.now() - t0;
  return res;
}

// ── putting it on the stories (in /api/refresh-feeds, one read) ────
export async function attachMedia(kv, payload) {
  const map = await readMediaMap(kv);
  let n = 0;
  for (const s of mediaCandidates(payload)) {
    const e = map.s[await urlHash(s.url)];
    if (!e) continue;
    if (e.p && e.p.length) s.pics = e.p.map(p => ({ u: p[0], s: p[1] || '' }));
    if (e.y) s.yt = e.y;
    if (e.b) s.brief = e.b;
    if (e.d && wordCount(s.desc) < 12) s.desc = e.d;
    n++;
  }
  return n;
}
