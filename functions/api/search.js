// functions/api/search.js
// ═══════════════════════════════════════════════════════════════════
// GET /api/search?q=<words or a question>[&ai=1] — PromptAI's search (Dec 2026).
//
// Searches the whole story archive (~4,000 news stories, research papers and
// deep dives), not just what the page has loaded:
//   • keyword match that understands plurals, AI synonyms and questions
//   • meaning match with embeddings (lib/searchindex.js), when built
//   • with ai=1, a short AI answer that cites the stories by number; every
//     sentence is fact-checked against the stories it cites. If our stories
//     don't answer it, the answer comes from free web sources (Wikipedia,
//     arXiv, Hacker News; lib/websearch.js), and as a last resort from the
//     AI's general knowledge, labelled as such on the page
// Hindi searches are turned into English search words by the AI first.
//
// Free-plan budget:
//   • KV: 2-3 reads per edge location every 10 minutes (kept in memory),
//     NO writes, NO list calls.
//   • Workers AI: one tiny embedding per search, plus one answer per new
//     question. Answers are kept in the edge cache for 3 hours, each visitor
//     gets 20 new answers an hour, each edge location 300 a day; past that,
//     or if the AI fails, results still come back without the answer.
// ═══════════════════════════════════════════════════════════════════

import { aiRun, bulletIsGrounded, withTimeout } from '../lib/feedlib.js';
import { SRC_META } from '../lib/sources.js';
import { queryTerms, docTokens, bm25, fuse, diversify, nearest, quantize, unpackVectors, urlId, answerPrompt, checkAnswer, renumberAnswer, normQuery, hasDevanagari } from '../lib/searchlib.js';
import { VEC_KEY, DIM, embed, readVecs } from '../lib/searchindex.js';
import { webSources, webAnswerPrompt, generalPrompt, checkGeneral } from '../lib/websearch.js';

const CORPUS_TTL = 10 * 60e3;
const ANSWER_CACHE_S = 3 * 3600;
const PLAIN_CACHE_S = 15 * 60;
const IP_HOURLY = 20;
const COLO_DAILY = 300;
const CACHE_VERSION = 'v3';

let corpus = null;   // { at, items, docs, extra: Map(url → feed fields) }
let vectors = null;  // { at, ids, all, rowOf: Map(itemIndex → row) }

const json = (obj, maxAge) => new Response(JSON.stringify(obj), {
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': maxAge ? 'public, max-age=' + maxAge : 'no-store',
  },
});

async function loadCorpus(env) {
  if (corpus && Date.now() - corpus.at < CORPUS_TTL) return corpus;
  let items = [], feed = null;
  const [a, f] = await Promise.all([env.STATS.get('arch:all'), env.STATS.get('feeds:v1')]);
  try { items = JSON.parse(a || '[]'); } catch (e) { items = []; }
  try { feed = JSON.parse(f || 'null'); } catch (e) { feed = null; }
  if (!Array.isArray(items)) items = [];
  // today's feed stories may not be in the archive yet; add them first
  const extra = new Map();
  const seen = new Set(items.map(i => i && i.url));
  const now = Date.now();
  if (feed) {
    const add = (s, type) => {
      if (!s || !s.url || !s.title) return;
      extra.set(s.url, { image: s.image || '', why: s.why || '' });
      if (!seen.has(s.url)) { seen.add(s.url); items.unshift({ url: s.url, title: s.title, desc: (s.desc || '').slice(0, 600), src: s.src, type, topic: s.topic || s.cat || '', savedAt: now }); }
    };
    (feed.news || []).forEach(s => add(s, 'news'));
    (feed.blogs || []).forEach(s => add(s, 'blog'));
    (feed.papers || []).forEach(p => add(Object.assign({ src: 'arxiv' }, p), 'paper'));
  }
  items = items.filter(i => i && i.url && i.title);
  corpus = { at: Date.now(), items, docs: items.map(docTokens), extra };
  vectors = null; // item positions changed
  return corpus;
}

async function loadVectors(env, c) {
  if (vectors && Date.now() - vectors.at < CORPUS_TTL) return vectors;
  const v = readVecs(await env.STATS.get(VEC_KEY));
  if (!v) { vectors = { at: Date.now(), none: true }; return vectors; }
  const all = unpackVectors(v.vec);
  const posOf = new Map(c.items.map((it, i) => [urlId(it.url), i]));
  const itemOfRow = v.ids.map(id => posOf.has(id) ? posOf.get(id) : -1);
  vectors = { at: Date.now(), all, itemOfRow, count: v.ids.length };
  return vectors;
}

function srcLabel(k) { return (SRC_META[k] && SRC_META[k].label) || k || ''; }

// Round 2 test: Hacker News threads had no summary in search. Say plainly what
// the link is when the thread has no text of its own.
export function plainDesc(it) {
  let d = String(it.desc || '').replace(/\s+/g, ' ').trim();
  if (!d || /^discussion on hacker news$/i.test(d)) {
    d = it.src === 'hn' || /news\.ycombinator\.com/.test(it.url || '')
      ? 'A link that engineers are talking about on Hacker News, a tech forum. Open it to read the post and the comments.'
      : '';
  }
  return wholeBlurb(d, 300);
}
// 20 Dec review, fix 12: a result's blurb ends on a whole sentence, not mid-word
export function wholeBlurb(d, max) {
  d = String(d || '').replace(/\s*(\u2026|\.\.\.|\[\u2026\])\s*$/, '').trim();
  if (d.length <= max && /[.!?)"\u201d]$/.test(d)) return d;
  const cut = d.slice(0, max);
  const m = cut.match(/^[\s\S]*[.!?](?=\s|$)/);
  if (m && m[0].length >= 60) return m[0];
  if (d.length <= max) return d;
  return cut.replace(/\s+\S*$/, '').replace(/[,;:\-\s]+$/, '') + '\u2026';
}

function shape(it, extra) {
  const x = extra.get(it.url) || {};
  return {
    title: it.title, url: it.url, desc: plainDesc(it),
    src: it.src || '', srcLabel: srcLabel(it.src), type: it.type || 'news', topic: it.topic || '',
    date: it.savedAt ? new Date(it.savedAt).toISOString().slice(0, 10) : '', ts: it.savedAt || 0,
    image: x.image || '', why: x.why || '',
  };
}

// Small counters kept in this edge location's cache (no KV writes).
async function bump(cache, key, limit, ttl) {
  const req = new Request('https://promptai.in/__rl/' + key);
  let n = 0;
  try { const r = await cache.match(req); if (r) n = parseInt(await r.text(), 10) || 0; } catch (e) {}
  if (n >= limit) return false;
  try { await cache.put(req, new Response(String(n + 1), { headers: { 'Cache-Control': 'public, max-age=' + ttl } })); } catch (e) {}
  return true;
}

async function englishWords(env, q) {
  const t = await aiRun(env, {
    messages: [
      { role: 'system', content: 'You turn a search typed in Hindi (or Hinglish) into a short English search query about AI and technology. Reply with the English search words only.' },
      { role: 'user', content: q },
    ],
    max_tokens: 40,
  }, 6000);
  return String(t || '').split('\n')[0].replace(/["“”]/g, '').trim().slice(0, 120);
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' } });
  if (request.method !== 'GET') return json({ error: 'Method not allowed' });
  const t0 = Date.now();
  const url = new URL(request.url);
  const qRaw = String(url.searchParams.get('q') || '').slice(0, 160).trim();
  const wantAI = url.searchParams.get('ai') === '1';
  const q = normQuery(qRaw);
  if (q.length < 2) return json({ q: qRaw, results: [], answer: null, note: 'Type a word or a question.' });
  if (!env.STATS) return json({ q: qRaw, results: [], answer: null, offline: true });

  const cache = caches.default;
  const cacheKey = new Request('https://promptai.in/__search/' + CACHE_VERSION + '?ai=' + (wantAI ? 1 : 0) + '&q=' + encodeURIComponent(q));
  try { const hit = await cache.match(cacheKey); if (hit) return hit; } catch (e) {}

  const c = await loadCorpus(env);
  let searchText = qRaw;
  let translated = '';
  if (hasDevanagari(qRaw) && env.AI) {
    translated = await englishWords(env, qRaw);
    if (translated) searchText = translated + ' ' + qRaw;
  }
  const qt = queryTerms(searchText);
  const lexical = qt.terms.size ? bm25(c.docs, qt, { max: 60 }) : [];

  // meaning match
  let semantic = [], vecNote = 'off';
  if (env.AI) {
    const v = await loadVectors(env, c);
    if (!v.none) {
      try {
        const e = await withTimeout(embed(env, [translated || qRaw]), 4000, null);
        if (e && e[0]) {
          const near = nearest(quantize(e[0]), v.all, DIM, 60);
          semantic = near.map(([s, r]) => [s, v.itemOfRow[r]]).filter(x => x[1] >= 0);
          vecNote = 'on (' + v.count + ')';
        } else vecNote = 'timed out';
      } catch (err) { vecNote = 'failed'; }
    } else vecNote = 'not built yet';
  }

  const fused = diversify(fuse(lexical, semantic, c.items), c.items, 3, 10).slice(0, 24);
  // For everyday questions ("Will AI change my job?") put news and deep dives
  // ahead of research papers and Hacker News threads, which led to a niche,
  // alarming paper being the answer (pre-launch test, 14 Dec 2026). Searches
  // that ask for research keep the plain order.
  const researchy = /\b(paper|papers|research|study|studies|arxiv|benchmark|dataset|architecture|survey|preprint|hacker news|hn)\b/i.test(searchText);
  const niche = r => r.type === 'paper' || r.src === 'arxiv' || r.src === 'hn';
  let results = fused.map(([, i]) => shape(c.items[i], c.extra));
  if (!researchy) results = results.map((r, k) => [r, k + (niche(r) ? 8 : 0)]).sort((a, b) => a[1] - b[1]).map(x => x[0]);

  // AI answer, in this order (each step only if the one before found nothing):
  //   1. from our own stories (cited by number, fact-checked)
  //   2. from the web: Wikipedia, arXiv, Hacker News (cited, fact-checked)
  //   3. from the AI's general knowledge, for stable "what is" questions,
  //      clearly labelled on the page as not checked against a source
  let answer = null, note = '';
  if (wantAI) {
    if (!env.AI) note = 'AI answers are off right now.';
    else {
      const ip = request.headers.get('CF-Connecting-IP') || 'x';
      const day = new Date().toISOString().slice(0, 10);
      const okIp = await bump(cache, 'ip-' + ip + '-' + new Date().getUTCHours(), IP_HOURLY, 3600);
      const okDay = okIp && await bump(cache, 'day-' + day, COLO_DAILY, 86400);
      if (!okIp || !okDay) note = 'AI answers are resting for a while. Here are the matching stories.';
      else {
        let raw = null;
        if (results.length) {
          // Everyday questions are answered from news and deep dives only, when
          // there are enough of them; papers and forum threads still show below.
          const plainPicks = researchy ? [] : results.filter(r => !niche(r));
          const picks = (plainPicks.length >= 2 ? plainPicks : results).slice(0, 6);
          raw = await aiRun(env, { messages: answerPrompt(qRaw, picks), max_tokens: 260, temperature: 0.2 }, 15000);
          answer = raw ? renumberAnswer(checkAnswer(raw, picks, bulletIsGrounded), picks) : null;
          if (answer && !answer.cites.length) answer = null;
          if (answer) {
            answer.from = 'stories';
            answer.stories = answer.picked;
          }
          if (answer) delete answer.picked;
        }
        const question = translated || qRaw;
        if (!answer) {
          const web = await webSources(question);
          if (web.length) {
            const wraw = await aiRun(env, { messages: webAnswerPrompt(question, web), max_tokens: 260, temperature: 0.2 }, 15000);
            const w = wraw ? renumberAnswer(checkAnswer(wraw, web, bulletIsGrounded), web) : null;
            if (w && w.cites.length) answer = { text: w.text, cites: w.cites, from: 'web', sources: w.picked.map(x => ({ title: x.title, url: x.url, srcLabel: x.srcLabel, kind: x.kind, date: x.date || '' })) };
          }
        }
        if (!answer && question.split(/\s+/).length >= 2) {
          const graw = await aiRun(env, { messages: generalPrompt(question), max_tokens: 160, temperature: 0.2 }, 12000);
          const g = checkGeneral(graw);
          if (g) answer = { text: g.text, cites: [], from: 'general' };
        }
        if (!answer) note = results.length ? 'No story or web source answers this directly. Here are the closest matches.' : 'We couldn’t find an answer to this, in our stories or on the web.';
      }
    }
  }

  const body = {
    q: qRaw, translated: translated || undefined,
    answer, note: note || undefined,
    results, total: results.length,
    searched: c.items.length, meaning: vecNote, ms: Date.now() - t0,
  };
  // Cache answers for 3 hours; a failed or skipped answer only for a minute.
  const ttl = wantAI ? (answer || note.startsWith('We couldn') || note.startsWith('No story') ? ANSWER_CACHE_S : 60) : PLAIN_CACHE_S;
  const res = json(body, ttl);
  try { context.waitUntil(cache.put(cacheKey, res.clone())); } catch (e) {}
  return res;
}
