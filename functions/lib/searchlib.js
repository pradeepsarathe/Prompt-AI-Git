// functions/lib/searchlib.js
// ═══════════════════════════════════════════════════════════════════
// PromptAI search (Dec 2026): the pieces behind /api/search.
//
// How a search works:
//   1. Keyword match (BM25) over the story archive (arch:all, ~4,000 news
//      stories, papers and deep dives). Understands plurals, common AI
//      synonyms (LLM = language model, GenAI = generative AI …) and ignores
//      question words, so "how are banks using AI agents?" still matches.
//   2. Meaning match: if the archive has been turned into embeddings
//      (lib/searchindex.js, built by /api/refresh-feeds), the question is
//      embedded too and stories close in meaning are found even when they
//      share no words with it.
//   3. Both lists are merged (reciprocal rank fusion), newer stories get a
//      small boost, and the top few are handed to the AI to write a short
//      answer that cites them by number. Every sentence of that answer is
//      fact-checked against the stories it cites, and dropped if not.
//
// Everything here is pure and has no Cloudflare dependency, so it can be
// tested with plain Node (see the tests in the task notes).
// ═══════════════════════════════════════════════════════════════════

export const STOP = new Set(('a an the and or but if of to in on at by for with from into onto about as is are was were be been being am do does did doing have has had having ' +
  'i me my we our you your he she it its they them their this that these those there here what which who whom whose when where why how ' +
  'can could would should will shall may might must not no nor so than too very just also any some all each every more most other such only own same ' +
  'tell show give find get latest new news recent recently today know explain about please want need help me us list top best story stories article articles ' +
  'system systems use uses using used way ways thing things lot really good bad happen happening going ' +
  'kya hai kaise kaun ki ka ke mein se ko').split(/\s+/));

// Two-way synonym groups. Each query word expands to the others in its group
// (expanded words count for a little less than the word typed).
const SYN_GROUPS = [
  ['llm', 'llms', 'language model', 'language models', 'large language model'],
  ['genai', 'generative ai'],
  ['ai', 'artificial intelligence'],
  ['agent', 'agents', 'agentic', 'ai agent'],
  ['chatgpt', 'openai', 'gpt'],
  ['gemini', 'google', 'deepmind', 'bard'],
  ['claude', 'anthropic'],
  ['llama', 'meta'],
  ['copilot', 'microsoft'],
  ['grok', 'xai'],
  ['robot', 'robots', 'robotics', 'humanoid'],
  ['job', 'jobs', 'layoff', 'layoffs', 'hiring', 'workforce', 'employment', 'workers'],
  ['law', 'laws', 'regulation', 'regulations', 'policy', 'rules', 'bill', 'act'],
  ['image', 'images', 'picture', 'photo', 'vision'],
  ['video', 'videos', 'sora', 'veo'],
  ['code', 'coding', 'programming', 'developer', 'developers', 'software'],
  ['chip', 'chips', 'gpu', 'gpus', 'nvidia', 'semiconductor'],
  ['security', 'cybersecurity', 'hack', 'hacking', 'vulnerability', 'attack'],
  ['safety', 'alignment', 'guardrails'],
  ['hallucination', 'hallucinations', 'hallucinate', 'make things up', 'wrong answers'],
  ['rag', 'retrieval', 'retrieval augmented'],
  ['fine tuning', 'finetuning', 'fine-tuning', 'finetune'],
  ['open source', 'open weights', 'open-weight', 'open-source'],
  ['india', 'indian', 'bharat'],
  ['health', 'healthcare', 'medical', 'medicine', 'doctor', 'doctors'],
  ['education', 'school', 'schools', 'students', 'learning', 'teachers'],
  ['money', 'funding', 'investment', 'raise', 'raises', 'valuation'],
  ['voice', 'speech', 'audio'],
  ['search', 'search engine'],
];
const SYN = new Map();
for (const g of SYN_GROUPS) for (const w of g) SYN.set(w, g.filter(x => x !== w));

// Very light stemmer: enough to match "agents"/"agent", "models"/"model",
// "regulating"/"regulate" without the false matches of a full stemmer.
export function stem(w) {
  if (w.length <= 3) return w;
  if (/ies$/.test(w) && w.length > 4) return w.slice(0, -3) + 'y';
  if (/sses$/.test(w)) return w.slice(0, -2);
  if (/([^s])s$/.test(w) && !/(us|is|ss)$/.test(w)) w = w.slice(0, -1);
  if (/ing$/.test(w) && w.length > 5) { w = w.slice(0, -3); if (/(.)\1$/.test(w) && !/(ll|ss|zz)$/.test(w)) w = w.slice(0, -1); }
  else if (/ed$/.test(w) && w.length > 4) { w = w.slice(0, -2); if (/(.)\1$/.test(w) && !/(ll|ss|zz)$/.test(w)) w = w.slice(0, -1); }
  return w;
}

export function tokenize(text) {
  return String(text || '').toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[’'`]s\b/g, '')
    .split(/[^a-z0-9ऀ-ॿ+#.]+/)
    .map(t => t.replace(/^[.]+|[.]+$/g, ''))
    .filter(t => t && t.length < 30);
}

// Query → weighted terms. { term(stemmed): weight }. Typed words weigh 1,
// synonyms 0.6. Multi-word synonyms add each word at a lower weight.
export function queryTerms(q) {
  const raw = tokenize(q);
  const typed = raw.filter(t => !STOP.has(t));
  const words = typed.length ? typed : raw.filter(t => t.length > 1);
  const out = new Map();
  const add = (t, w) => { const s = stem(t); if (!s || STOP.has(t)) return; out.set(s, Math.max(out.get(s) || 0, w)); };
  words.forEach(t => add(t, 1));
  // two-word phrases typed by the reader ("language model") also expand
  const phrases = words.slice(0, -1).map((t, i) => t + ' ' + words[i + 1]);
  for (const key of words.concat(phrases)) {
    const syns = SYN.get(key);
    if (!syns) continue;
    for (const s of syns) {
      const parts = s.split(/[\s-]+/);
      parts.forEach(p => add(p, parts.length > 1 ? 0.35 : 0.6));
    }
  }
  return { terms: out, typed: words.map(stem) };
}

// Per-document text, lower-cased once per isolate (cheap: no splitting,
// so 4,000 stories take a couple of milliseconds of CPU).
export function docTokens(item) {
  const t = String(item.title || '').toLowerCase();
  const d = String(item.desc || '').toLowerCase().slice(0, 700);
  return { t, d, len: (t.length * 3 + d.length) / 6 };
}

const SUFFIX = '(?:s|es|e|ed|ing|ies|y|er|ers|ic|al|ion|ions|or|ors|ory|ly)?';
function termRegex(t) {
  const e = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const core = /y$/.test(t) && t.length > 3 ? '(?:' + e(t) + '|' + e(t.slice(0, -1)) + 'ies)' : e(t);
  return new RegExp('(?:^|[^a-z0-9])' + core + SUFFIX + '(?![a-z0-9])', 'g');
}
function countIn(str, term, re) {
  if (str.indexOf(/y$/.test(term) && term.length > 3 ? term.slice(0, -1) : term) < 0) return 0;
  re.lastIndex = 0;
  let n = 0; while (re.exec(str)) { n++; if (n > 9) break; }
  return n;
}

const GENERIC = new Set(['ai', 'artificial', 'intelligence', 'model', 'tool', 'tech', 'technology']);

// BM25 over title (counted 3x) + description. Returns [[score, index], ...].
// A story must match at least one word that narrows the search: "jobs lost
// to AI" never returns stories that only say "AI".
export function bm25(docs, query, opts) {
  const k1 = 1.2, b = 0.75;
  const N = docs.length || 1;
  const avg = docs.reduce((s, d) => s + d.len, 0) / N || 1;
  const terms = [...query.terms.entries()].map(([t, w]) => ({ t, w, re: termRegex(t), df: 0 }));
  const tfs = new Array(docs.length);
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i];
    let m = null;
    for (let k = 0; k < terms.length; k++) {
      const x = terms[k];
      const tf = countIn(d.t, x.t, x.re) * 3 + countIn(d.d, x.t, x.re);
      if (tf) { (m = m || []).push([k, tf]); x.df++; }
    }
    tfs[i] = m;
  }
  const typed = new Set(query.typed);
  // "Rare" = a word that narrows the search. Generic words (AI, artificial
  // intelligence) and words in over a quarter of all stories never do.
  const common = terms.map(x => GENERIC.has(x.t) || x.df / N > 0.25);
  const anyRare = terms.some((x, k) => !common[k]);
  const res = [];
  for (let i = 0; i < docs.length; i++) {
    const m = tfs[i]; if (!m) continue;
    let s = 0, hitTyped = 0, rare = false;
    for (const [k, tf] of m) {
      const x = terms[k];
      const idf = Math.log(1 + (N - x.df + 0.5) / (x.df + 0.5));
      s += x.w * idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * docs[i].len / avg));
      if (typed.has(x.t)) hitTyped++;
      if (!common[k]) rare = true;
    }
    if (anyRare && !rare) continue;
    // reward stories that cover more of what was typed
    if (typed.size > 1) s *= 0.5 + 0.5 * (hitTyped / typed.size);
    if (s > 0) res.push([s, i]);
  }
  res.sort((a, b2) => b2[0] - a[0]);
  return res.slice(0, (opts && opts.max) || 60);
}

// ── vectors: int8-quantised unit vectors packed into one base64 string ──
export function quantize(vec) {
  let n = 0; for (const x of vec) n += x * x; n = Math.sqrt(n) || 1;
  const q = new Int8Array(vec.length);
  for (let i = 0; i < vec.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(vec[i] / n * 127)));
  return q;
}
export function packVectors(list, dim) {
  const buf = new Int8Array(list.length * dim);
  list.forEach((q, i) => buf.set(q, i * dim));
  return bytesToB64(new Uint8Array(buf.buffer));
}
export function unpackVectors(b64) {
  const u = b64ToBytes(b64 || '');
  return new Int8Array(u.buffer, u.byteOffset, u.length);
}
function bytesToB64(u) {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToBytes(b64) {
  const s = atob(b64); const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
// Cosine similarity of a query (Int8 unit vector) against all stored vectors.
export function nearest(qv, all, dim, max) {
  const n = Math.floor(all.length / dim);
  const out = [];
  for (let r = 0; r < n; r++) {
    let s = 0; const o = r * dim;
    for (let i = 0; i < dim; i++) s += qv[i] * all[o + i];
    out.push([s / (127 * 127), r]);
  }
  out.sort((a, b) => b[0] - a[0]);
  return out.slice(0, max || 60);
}

// Short stable id for a story address (used to line vectors up with stories).
export function urlId(u) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const s = String(u || '');
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return h1.toString(36) + h2.toString(36).slice(0, 3);
}

// Merge ranked lists. Each list: [[score, docIndex], ...] best first.
export function fuse(lexical, semantic, items, opts) {
  opts = opts || {};
  const K = 60, now = opts.now || Date.now();
  const score = new Map();
  lexical.forEach(([, i], r) => score.set(i, (score.get(i) || 0) + 1 / (K + r)));
  // bge embeddings score even unrelated texts around 0.5, so a meaning match
  // counts only when it is close to the best one and clearly above that.
  // With no keyword match at all, only strong meaning matches are shown.
  const top = semantic.length ? semantic[0][0] : 0;
  const floor = Math.max(opts.minSim || 0.62, top - 0.1, lexical.length ? 0 : (opts.aloneSim || 0.72));
  semantic.slice(0, lexical.length ? 40 : 12).forEach(([sim, i], r) => {
    if (sim < floor) return;
    score.set(i, (score.get(i) || 0) + 1 / (K + r));
  });
  const out = [];
  for (const [i, s] of score) {
    const it = items[i];
    const age = now - (it.savedAt || 0);
    let boost = 1;
    if (age < 2 * 864e5) boost = 1.15; else if (age < 7 * 864e5) boost = 1.07; else if (age > 45 * 864e5) boost = 0.93;
    out.push([s * boost, i]);
  }
  out.sort((a, b) => b[0] - a[0]);
  return out;
}

// One card per story, and at most `perSource` in the first `window` places,
// so one busy source (usually arXiv) can't fill the page.
export function diversify(ranked, items, perSource, windowSize) {
  const first = [], rest = [], count = {}, seenTitle = new Set();
  for (const r of ranked) {
    const it = items[r[1]];
    const key = String(it.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
    if (seenTitle.has(key)) continue;
    seenTitle.add(key);
    const src = it.src || '?';
    if (first.length < windowSize && (count[src] || 0) < perSource) { first.push(r); count[src] = (count[src] || 0) + 1; }
    else rest.push(r);
  }
  return first.concat(rest);
}

// ── AI answer ──────────────────────────────────────────────────────
export function answerPrompt(question, picks) {
  const list = picks.map((p, i) => `[${i + 1}] ${p.title}\nSource: ${p.srcLabel || p.src}${p.date ? ', ' + p.date : ''}\nWhat it says: ${String(p.desc || '').replace(/\s+/g, ' ').slice(0, 420)}`).join('\n\n');
  return [
    { role: 'system', content: 'You are the search assistant of PromptAI, a daily AI-news site for working professionals in India. Answer ONLY from the numbered stories you are given. Plain, friendly English, no hype, no jargon unless the reader used it. Never add facts, names, numbers or dates that are not in the stories.' },
    { role: 'user', content: `Reader's search: "${question}"\n\nStories:\n${list}\n\nWrite a short answer of 2 to 4 sentences (at most 90 words) that tells the reader what these stories say about their search. End every sentence with the number of the story it comes from, like [2] or [1][3]. If none of the stories is really about the search, reply with exactly: NONE` },
  ];
}

// Keep only sentences that cite real story numbers and whose names and
// figures appear in the stories they cite. Returns { text, cites } or null.
export function checkAnswer(raw, picks, isGrounded) {
  let t = String(raw || '').replace(/\*\*|__|^#+\s*/gm, '').replace(/\s+/g, ' ').trim();
  if (!t || /^none\b/i.test(t)) return null;
  t = t.replace(/^(answer|summary)\s*:\s*/i, '');
  const sentences = t.match(/[^.!?]+(?:[.!?]+(?:\s*\[\d+\])*|$)/g) || [];
  const kept = [], cites = new Set();
  for (let s of sentences) {
    s = s.trim(); if (!s) continue;
    const nums = [...s.matchAll(/\[(\d+)\]/g)].map(m => +m[1]);
    const valid = nums.filter(n => n >= 1 && n <= picks.length);
    if (!valid.length) continue;
    const plain = s.replace(/\s*\[\d+\]/g, '').trim();
    if (plain.split(/\s+/).length < 4) continue;
    const src = valid.map(n => (picks[n - 1].srcLabel || picks[n - 1].src || '') + ' ' + picks[n - 1].title + ' ' + (picks[n - 1].desc || '')).join(' ');
    if (isGrounded && !isGrounded(plain, src)) continue;
    // rebuild with only valid, de-duplicated citations at the end
    const uniq = [...new Set(valid)];
    uniq.forEach(n => cites.add(n));
    const body = plain.replace(/[.!?]*$/, '.');
    kept.push(body + ' ' + uniq.map(n => '[' + n + ']').join(''));
    if (kept.length >= 4) break;
  }
  if (!kept.length) return null;
  const text = kept.join(' ');
  if (text.split(/\s+/).length > 130) return null;
  return { text, cites: [...cites].sort((a, b) => a - b) };
}

// Round 2 test (15 Dec 2026): number the sources 1, 2, 3 in the order the
// answer cites them (it used to show "2" and "3" with no "1"), and send the
// cited items with the answer so the page links the right ones.
export function renumberAnswer(ans, items) {
  if (!ans || !ans.text) return ans;
  const order = [];
  ans.text.replace(/\[(\d+)\]/g, (m, n) => { n = +n; if (items[n - 1] && !order.includes(n)) order.push(n); return m; });
  const map = {}; order.forEach((n, i) => { map[n] = i + 1; });
  const text = ans.text.replace(/\[(\d+)\]/g, (m, n) => (map[+n] ? '[' + map[+n] + ']' : ''));
  return Object.assign({}, ans, { text, cites: order.map((_, i) => i + 1), picked: order.map(n => items[n - 1]) });
}

// When the reader asks about India (or Hindi), say so if the answer doesn't.
export function placeNote(question, text) {
  if (!/\b(india|indian|bharat|hindi)\b|भारत|हिंदी/i.test(question || '')) return text;
  if (/\b(india|indian)\b/i.test(text || '')) return text;
  return (text || '').trim() + ' None of these sources says whether this applies in India yet.';
}

// Normalised form of a search, for caching.
export function normQuery(q) {
  return String(q || '').toLowerCase().replace(/[“”"'’‘]/g, '').replace(/[?!.,;:]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function hasDevanagari(q) { return /[ऀ-ॿ]/.test(q || ''); }
