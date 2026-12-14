// functions/lib/websearch.js
// ═══════════════════════════════════════════════════════════════════
// Web lookup for PromptAI search (Dec 2026), used when our own stories don't
// answer a question. Free public APIs only, no keys, no sign-ups:
//   • Wikipedia  — explainers ("what is RAG", "who is Sam Altman")
//   • arXiv      — research papers
//   • Hacker News (Algolia) — fresh tech news links, with the article's own site
// Each call has a short timeout; whatever comes back in time is used.
// Nothing is stored in KV. Answers are cached by /api/search.
// ═══════════════════════════════════════════════════════════════════

import { STOP } from './searchlib.js';
import { withTimeout } from './feedlib.js';

const UA = 'PromptAI-search/1.0 (+https://promptai.in)';
const TIMEOUT = 4500;

// Plain search words from a question: drop question words and filler.
export function webKeywords(q) {
  const words = String(q || '').toLowerCase()
    .replace(/[^a-z0-9.+#\- ]+/g, ' ').split(/\s+/)
    .filter(w => w && w.length > 1 && !STOP.has(w));
  return [...new Set(words)].slice(0, 6);
}

const clean = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

async function getJSON(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' }, cf: { cacheTtl: 3600 } });
  if (!r.ok) return null;
  return r.json();
}

export async function wikipedia(words) {
  if (!words.length) return [];
  const u = 'https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*' +
    '&generator=search&gsrlimit=3&gsrsearch=' + encodeURIComponent(words.join(' ')) +
    '&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exsentences=5';
  const d = await getJSON(u);
  const pages = (d && d.query && d.query.pages) || [];
  return pages.sort((a, b) => (a.index || 0) - (b.index || 0))
    .filter(p => p && p.title && p.extract && !/may refer to/i.test(p.extract))
    .map(p => ({
      title: p.title, url: p.fullurl || ('https://en.wikipedia.org/wiki/' + encodeURIComponent(p.title.replace(/ /g, '_'))),
      desc: clean(p.extract).slice(0, 700), srcLabel: 'Wikipedia', kind: 'explainer',
    }));
}

export function parseArxiv(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const pick = tag => { const x = e.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>')); return x ? clean(x[1]) : ''; };
    const id = pick('id');
    const title = pick('title');
    if (!id || !title) continue;
    out.push({
      title, url: id.replace(/^http:/, 'https:').replace(/v\d+$/, ''),
      desc: pick('summary').slice(0, 700), srcLabel: 'arXiv', kind: 'paper',
      date: pick('published').slice(0, 10),
    });
  }
  return out;
}

export async function arxiv(words) {
  if (!words.length) return [];
  const qs = words.slice(0, 4).map(w => 'all:' + encodeURIComponent(w)).join('+AND+');
  const r = await fetch('https://export.arxiv.org/api/query?search_query=' + qs + '&start=0&max_results=3&sortBy=relevance', { headers: { 'User-Agent': UA }, cf: { cacheTtl: 3600 } });
  if (!r.ok) return [];
  return parseArxiv(await r.text());
}

const domainOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };

export async function hackerNews(words) {
  if (!words.length) return [];
  const d = await getJSON('https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=6&numericFilters=points%3E30&query=' + encodeURIComponent(words.join(' ')));
  const hits = (d && d.hits) || [];
  return hits.filter(h => h && h.title && h.url).slice(0, 4).map(h => {
    const date = h.created_at ? String(h.created_at).slice(0, 10) : '';
    return {
      title: clean(h.title), url: h.url,
      desc: clean(h.title) + (h.story_text ? '. ' + clean(h.story_text).slice(0, 400) : ''),
      srcLabel: domainOf(h.url) || 'Hacker News', kind: 'news', date,
    };
  });
}

// All three in parallel; at most 8 sources, explainers first.
export async function webSources(q) {
  const words = webKeywords(q);
  if (!words.length) return [];
  const safe = p => withTimeout(p.catch(() => []), TIMEOUT, []);
  const [w, a, h] = await Promise.all([safe(wikipedia(words)), safe(arxiv(words)), safe(hackerNews(words))]);
  const seen = new Set();
  return [...w, ...h, ...a].filter(s => !seen.has(s.url) && seen.add(s.url)).slice(0, 8);
}

export function webAnswerPrompt(question, sources) {
  const list = sources.map((p, i) => `[${i + 1}] ${p.title}\nSource: ${p.srcLabel}${p.date ? ', ' + p.date : ''}\nWhat it says: ${p.desc}`).join('\n\n');
  return [
    { role: 'system', content: 'You are the search assistant of PromptAI, a daily AI-news site for working professionals in India. Answer ONLY from the numbered web sources you are given. Plain, friendly English, no hype. Never add facts, names, numbers or dates that are not in the sources.' },
    { role: 'user', content: `Reader's question: "${question}"\n\nWeb sources:\n${list}\n\nWrite a short answer of 2 to 4 sentences (at most 90 words). End every sentence with the number of the source it comes from, like [2] or [1][3]. If none of the sources answers the question, reply with exactly: NONE` },
  ];
}

// Last resort: the AI's own general knowledge, clearly labelled on the page.
export function generalPrompt(question) {
  return [
    { role: 'system', content: 'You are the search assistant of PromptAI, an AI-news site for working professionals in India. Plain, friendly English. Only state well-established facts you are sure of. Your knowledge has a cut-off date, so never claim to know the latest news.' },
    { role: 'user', content: `Reader's question: "${question}"\n\nIf this is a general question about AI or technology with a stable answer (a concept, how something works, a well-known company or person), answer it in 2 or 3 short sentences, at most 70 words, with no lists. If it asks about recent news, prices, releases, dates, or anything you are not sure of, or it is not a real question, reply with exactly: NONE` },
  ];
}

export function checkGeneral(raw) {
  let t = String(raw || '').replace(/\*\*|__|^#+\s*|^[-•*]\s*/gm, '').replace(/\s+/g, ' ').trim();
  if (!t || /^none\b/i.test(t) || /\bNONE\b/.test(t) || /\[\d+\]/.test(t)) return null;
  if (/\b(as of my|knowledge cut-?off|I (?:don't|do not) have (?:access|real-time))\b/i.test(t)) return null;
  const sentences = (t.match(/[^.!?]+[.!?]+/g) || [t]).slice(0, 3);
  const text = sentences.join(' ').trim();
  if (text.split(/\s+/).length < 6 || text.split(/\s+/).length > 90) return null;
  return { text, cites: [] };
}
