// functions/lib/feedlib.js
// ═══════════════════════════════════════════════════════════════════
// Shared server-side feed machinery (R1/R2).
//   • fetch + parse RSS/Atom (no DOMParser in Workers — regex parser)
//   • image extraction, entity decoding, quality + relevance filters
//   • topic classification (same rules the client used)
//   • buildFeedPayload(env) — the aggregated payload /api/feeds serves
//   • aiSummary / aiExplain — Workers AI helpers (R30)
//   • mergeIntoArchive — single-writer KV archive merge (R3/R36)
//   • hmacSign / hmacVerify — signed unsubscribe links (R17)
// Imported by api/feeds.js, api/refresh-feeds.js, send-digest.js, …
// (This file defines no route — it exports no onRequest.)
// ═══════════════════════════════════════════════════════════════════

import {
  SRC_META, WEB_NEWS_FEEDS, WEB_BLOG_FEEDS, ARXIV_FEEDS, ARXIV_API, PAPER_CAT_MAP,
} from './sources.js';
import { deckOrder, mergeSameEvent } from './deck.js';

// ── tiny XML helpers ────────────────────────────────────────────────
export function tagText(block, name) {
  const m = block.match(new RegExp('<' + name + '[^>]*>([\\s\\S]*?)<\\/' + name + '>', 'i'));
  return m ? m[1] : '';
}
export function decodeEntities(s) {
  return (s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    // Feeds that escape their HTML (e.g. &lt;/h2&gt;&lt;p&gt;) leave real tags
    // after decoding; strip those with a space too, or a heading and the next
    // sentence run together ("telco AIMost"). Pre-launch test, 14 Dec 2026.
    .replace(/<\/?[a-z][a-z0-9]*\b[^>]*>/gi, ' ')
    .replace(/\s+/g, ' ').trim();
}
export function truncate(s, n) { s = s || ''; return s.length > n ? s.slice(0, n - 1).trim() + '…' : s; }
export function domainOf(u) { try { return new URL(u).hostname.replace('www.', ''); } catch (e) { return u; } }
export function withTimeout(promise, ms, fallback) {
  return Promise.race([promise, new Promise(res => setTimeout(() => res(fallback), ms))]);
}

// ── image extraction ────────────────────────────────────────────────
export function pickImage(block) {
  if (!block) return '';
  const cands = [];
  let m;
  const mediaRe = /<media:(?:content|thumbnail)\b[^>]*\burl=["']([^"']+)["']/gi;
  while ((m = mediaRe.exec(block))) cands.push(m[1]);
  const encRe = /<enclosure\b[^>]*>/gi;
  while ((m = encRe.exec(block))) {
    const tag = m[0];
    const um = tag.match(/\burl=["']([^"']+)["']/i);
    if (um && (/type=["']image\//i.test(tag) || isImgUrl(um[1]))) cands.push(um[1]);
  }
  m = block.match(/<itunes:image\b[^>]*\bhref=["']([^"']+)["']/i); if (m) cands.push(m[1]);
  m = block.match(/<image\b[^>]*>[\s\S]*?<url>([\s\S]*?)<\/url>/i);  if (m) cands.push(m[1]);
  const imgRe = /<img\b[^>]*\bsrc=["']([^"']+)["']/gi;
  while ((m = imgRe.exec(block))) cands.push(m[1]);
  for (const c of cands) { const u = cleanImg(c); if (u) return u; }
  return '';
}
export function cleanImg(u) {
  if (!u) return '';
  u = decodeEntities(String(u)).trim();
  if (u.startsWith('//')) u = 'https:' + u;
  if (!/^https?:\/\//i.test(u)) return '';
  if (/feedburner|doubleclick|googlesyndication|\/pixel|1x1|spacer|gravatar|\.svg(\?|$)/i.test(u)) return '';
  return u;
}
function isImgUrl(u) { return /\.(jpe?g|png|webp|avif|gif)(\?|$)/i.test(u || ''); }
export function firstImgIn(html) {
  const m = (html || '').match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  return m ? m[1] : '';
}

// ── topic classification + relevance (mirrors the old client rules) ─
const TOPIC_RULES = [
  // Order matters: the first rule that matches wins. Policy sits above
  // Security so "security clearances" stories read as policy.
  ['Policy',   /\b(regulat\w*|polic(?:y|ies)|governance|lawmakers?|senat(?:e|or)s?|congress\w*|government\w*|officials|courts?|judges?|lawsuits?|sues?|sued|copyright|bans?|banned|eu ai act|ai office|nationali[sz]\w*|elections?|deepfakes?|watermark\w*|c2pa|synthid|safety|safeguards?|harmful|harm|ethic\w*|alignment|white house|antitrust)\b/i],
  ['Security', /\b(security|cyber\w*|vulnerabilit\w*|exploits?|malware|backdoors?|hack(?:s|ers?|ed|ing)?|phishing|encryption|jailbreaks?|prompt injection|breach\w*|ransomware|appsec)\b/i],
  ['Business', /\b(funding|raises|raised|valuation|revenue|profits?|earnings|acquir\w*|acquisition|mergers?|ipo|investors?|investments?|layoffs?|startups?|shuts? down|partners?|partnership|deal|market share|economy|pricing|price cut)\b|\$\d/i],
  ['Robotics', /\b(robots?|robotics|robotic|embodied|drones?|self[- ]?driving|autonomous vehicles?|humanoids?|manipulation)\b/i],
  ['Science',  /\b(health\w*|medical|medicine|clinic\w*|patients?|diseases?|drugs?|molecul\w*|proteins?|biolog\w*|genom\w*|climate|weather|floods?|cryo-?em|chemistry|physics|bioscience|diagnos\w*|screenings?|antidepressants?|medgemma)\b/i],
  ['Agents',   /\b(agents?|agentic|autonomous|tool[- ]?use|multi[- ]?agent|orchestrat\w*|computer use|swarms?)\b/i],
  ['LLMs',     /\b(llms?|gpt[\w.-]*|claude|gemini|gemma|llama|mistral|qwen|deepseek|grok|chatgpt|copilot|language models?|base models?|open[- ]weights?|open[- ]source models?|open models?|foundation models?|reasoning models?|small models?|frontier models?|chatbots?|prompts?|prompting|context windows?|rag|transformers?|post[- ]training|nemotron|olmo)\b/i],
  ['Vision',   /\b(vision|images?|video|diffusion|midjourney|dall[- ]?e|multimodal|segmentation|speech|text[- ]to[- ]speech|tts|transcri\w*|voice|audio|satellites?)\b/i],
  ['Research', /\b(benchmarks?|arxiv|study|studies|researchers?|research|papers?|state[- ]of[- ]the[- ]art|sota|fine[- ]?tun\w*|pre[- ]?train\w*|datasets?|neurips|icml|iclr|corl|techniques?|algorithms?|unlearn\w*|training|deep[- ]learning|forecast\w*|experiment\w*)\b/i],
  ['Tools',    /\b(launch\w*|releases?|released|api|sdk|platform|plugins?|apps?|available|rolls? out|updates?|features?|cli|open[- ]sources?|now lets|introduc\w*|announc\w*|tools?|deploy\w*|productivity software)\b/i],
];
function topicMatch(text) {
  for (const [name, re] of TOPIC_RULES) { if (re.test(text)) return name; }
  return '';
}
// The headline decides first; the blurb is only used when the headline says
// nothing (a word in passing in the blurb used to mislabel many stories).
export function classifyTopic(title, desc) {
  const t = title || '';
  const d = (desc || '').replace(/<[^>]+>/g, ' ');
  return topicMatch(t) || topicMatch(t + ' ' + d) || 'General';
}
// Topics a story can carry (AI tagging is checked against this list).
export const TOPICS = ['LLMs', 'Agents', 'Business', 'Policy', 'Security', 'Science', 'Vision', 'Robotics', 'Research', 'Tools'];
export const TOPIC_SLUGS = {
  agents: 'Agents', vision: 'Vision', robotics: 'Robotics', policy: 'Policy',
  research: 'Research', tools: 'Tools', llms: 'LLMs',
  business: 'Business', security: 'Security', science: 'Science',
};

const AI_RELEVANCE = /\b(AI|A\.I\.|artificial intelligence|machine learning|\bML\b|LLM|GPT|chatbot|deep learning|neural|openai|anthropic|claude|gemini|llama|mistral|robotics|automation|transformer|diffusion|agent|RAG|model|inference|fine[- ]?tun|dataset|benchmark|nvidia|deepmind)\b/i;
// Stricter check for general tech outlets (The Verge, Ars Technica): their AI
// sections still carry gadget, privacy and business stories that only mention
// AI in passing. Words like "model", "agent" or "automation" don't count here.
const AI_STRONG = /\b(AI|A\.I\.|artificial intelligence|machine learning|LLMs?|GPT|ChatGPT|chatbots?|deep learning|neural networks?|generative|OpenAI|Anthropic|Claude|Gemini|Copilot|Llama|Mistral|DeepMind|Nvidia|Grok|xAI)\b/;
export function isAiStory(title, desc) {
  if (AI_STRONG.test(title || '')) return true;
  const hits = ((desc || '').match(new RegExp(AI_STRONG.source, 'g')) || []).length;
  return hits >= 2;
}
// Deep-dive blogs (Towards Data Science, Microsoft Research) cover all of
// data work; keep the posts about AI and modern ML only.
const ML_TERMS = /\b(deep[- ]learning|machine[- ]learning|neural|transformers?|fine[- ]?tun\w*|embeddings?|diffusion|RAG|agents?|agentic|(?:language|vision|foundation|reasoning) models?|computer vision|NLP|reinforcement learning|LangGraph|LangChain|PyTorch|Hugging Face|LoRA|quantiz\w*|retrieval|prompt\w*|tokeni[sz]\w*|MCP)\b/i;
export function isMlStory(title, desc) {
  if (isAiStory(title, desc) || ML_TERMS.test(title || '')) return true;
  const d = desc || '';
  const hits = (d.match(new RegExp(AI_STRONG.source, 'g')) || []).length + (d.match(new RegExp(ML_TERMS.source, 'gi')) || []).length;
  return hits >= 2;
}
const SPAM_NEG = /\b(casino|coupon|horoscope|betting|airdrop|forex|essay writing service|buy now|discount code|porn|viagra)\b/i;

function passesQuality(title, desc) {
  if (!title || title.trim().length < 15 || title.length > 250) return false;
  if (/<[a-zA-Z]/.test(title) || /https?:\/\//.test(title)) return false;
  if (/[{}\[\]\\;]/.test(title)) return false;
  if (/^[\d\s.,!?:-]+$/.test(title)) return false;
  if (SPAM_NEG.test(title + ' ' + (desc || ''))) return false;
  return true;
}

// ── editorial pick rules (Dec 2026 content review) ──────────────────
// A story has to be news a professional would want: a release, a research
// result, a rule or court decision, a security/safety incident, or a business
// move that changes the market. These rules drop what isn't.
const NOT_NEWS = [
  /^(ask|tell|show) hn\b/i,                                   // reader questions, chat and hobby-project posts
  /\b(stock|shares)\b.{0,40}\b(falls?|drops?|rises?|jumps?|slides?|soars?|tumbles?|plunges?|sinks?|surges?|gives? back|rall(y|ies))\b/i,
  /\b(stock price|share price|market cap)\b/i,                // share-price stories
  /^(investing in|honou?ring|celebrating|congratulations)\b/i, // company notices
  /^(additional |updated )?privacy (information|notice|policy)\b/i,
  /\b(we['’]re hiring|join our team|webinar|event recap)\b/i,
];
export function isNotNews(title, desc) {
  const t = (title || '').trim();
  if (NOT_NEWS.some(re => re.test(t))) return true;
  // Old documents resurfacing, e.g. "Something (2001)".
  const yr = t.match(/\((19\d\d|20\d\d)\)\s*$/);
  if (yr && +yr[1] < new Date().getUTCFullYear()) return true;
  return false;
}
// A blurb that is only a web address tells the reader nothing.
// Feed footers ("The post X appeared first on Y.") and text cut mid-word
// read as broken on a card (Dec 2026 review): drop the footer and, when the
// blurb was cut, end it on its last full sentence.
export function cleanBlurb(desc) {
  let d = (desc || '').trim();
  if (/^(https?:\/\/|www\.)\S*(…)?$/i.test(d)) return '';
  d = d.replace(/\s*The post\b[\s\S]*$/, '').replace(/\s*(Continue reading|Read more)\b[\s\S]*$/i, '').trim();
  if (/(…|\.\.\.)$/.test(d) || !/[.!?]["'\u201d)]?$/.test(d)) {
    const cut = d.match(/^[\s\S]*[.!?]["'\u201d)]?(?=\s)/);
    if (cut && cut[0].split(/\s+/).length >= 10) d = cut[0].trim();
    else if (d) d = d.replace(/(…|\.\.\.)$/, '').replace(/\s+\S*$/, '').replace(/[,;:\s]+$/, '') + '…';
  }
  return d;
}
const HN_MIN_POINTS = 100;      // Hacker News stories need real traction
const TOP_N = 10;               // the "top stories" window readers see first
const MAX_PER_SOURCE_TOP = 2;   // no single source owns the top 10

// Keep the top 10 varied: at most MAX_PER_SOURCE_TOP stories from one source.
// Overflow isn't dropped, it moves down below the top 10 in its original order.
export function balanceTop(list) {
  const top = [], rest = [], per = {};
  for (const s of list || []) {
    if (top.length < TOP_N && (per[s.src] || 0) < MAX_PER_SOURCE_TOP) {
      top.push(s); per[s.src] = (per[s.src] || 0) + 1;
    } else rest.push(s);
  }
  return [...top, ...rest];
}

// ── RSS/Atom fetch + parse ──────────────────────────────────────────
export function parseFeed(xml, take) {
  const isRss = /<item[\s>]/i.test(xml);
  const chunks = xml.split(isRss ? /<item[\s>]/i : /<entry[\s>]/i).slice(1);
  const out = [];
  for (const block of chunks) {
    const title = decodeEntities(tagText(block, 'title'));
    let link = decodeEntities(tagText(block, 'link'));
    if (!link || /^https?:/.test(link) === false) {
      const lm = block.match(/<link[^>]*href=["']([^"']+)["']/i);
      if (lm) link = lm[1];
    }
    const descRaw = tagText(block, 'description') || tagText(block, 'summary') || tagText(block, 'content');
    const desc = truncate(decodeEntities(descRaw).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(), 220);
    const img = pickImage(block);
    const dt = tagText(block, 'pubDate') || tagText(block, 'published') || tagText(block, 'updated') || tagText(block, 'dc:date');
    const cats = [];
    const catRe = /<category[^>]*(?:term=["']([^"']+)["'][^>]*)?>([\s\S]*?)<\/category>|<category[^>]*term=["']([^"']+)["'][^>]*\/>/gi;
    let cm;
    while ((cm = catRe.exec(block))) cats.push(decodeEntities(cm[1] || cm[2] || cm[3] || ''));
    if (title && link) out.push({ title, link, desc, img, cats, date: dt ? new Date(dt) : new Date(0) });
    if (out.length >= take) break;
  }
  return out;
}

export async function fetchDirect(feed, take) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 7000);
  try {
    const r = await fetch(feed, {
      signal: ac.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; PromptAI/1.0; +https://promptai.in)',
        'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
      cf: { cacheTtl: 900, cacheEverything: true },
    });
    if (!r.ok) return [];
    const xml = await r.text();
    if (!xml || xml.length < 100) return [];
    const header = xml.split(/<item[\s>]/i)[0] || xml;
    const feedTitle = (decodeEntities(tagText(header, 'title')) || domainOf(feed)).replace(/\s*[-–|].*$/, '').trim();
    return parseFeed(xml, take).map(i => ({ ...i, feedTitle }));
  } catch (e) { return []; }
  finally { clearTimeout(t); }
}

export async function fetchViaRss2json(feed, take) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 7000);
  try {
    const r = await fetch('https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(feed), { signal: ac.signal });
    const data = await r.json();
    if (data.status === 'ok' && data.items?.length) {
      const feedTitle = (data.feed?.title || domainOf(feed)).replace(/\s*[-–|].*$/, '').trim();
      return data.items.slice(0, take).map(item => ({
        title: (item.title || '').trim(),
        link: item.link || item.guid || '',
        desc: truncate((item.description || item.content || '').replace(/<[^>]+>/g, '').trim(), 220),
        img: cleanImg(item.thumbnail || item.enclosure?.link || firstImgIn(item.content || item.description || '')),
        cats: Array.isArray(item.categories) ? item.categories : [],
        feedTitle,
        date: item.pubDate ? new Date(item.pubDate) : new Date(0),
      }));
    }
  } catch (e) { /* ignore */ }
  finally { clearTimeout(t); }
  return [];
}

export async function fetchFeedItems(feed, take) {
  const direct = await fetchDirect(feed, take);
  if (direct.length) return direct;
  return fetchViaRss2json(feed, take);
}

export async function mergeFeeds(feeds, perFeed, total) {
  const out = [];
  const settled = await Promise.allSettled(feeds.map(f => fetchFeedItems(f, perFeed)));
  settled.forEach(s => { if (s.status === 'fulfilled') out.push(...s.value); });
  const seen = new Set();
  return out
    .filter(b => b.link && !seen.has(b.link) && seen.add(b.link))
    .sort((a, b) => b.date - a.date)
    .slice(0, total);
}

// ── Hacker News (server-side, replaces the client's 61-request storm) ─
// Dec 2026: one request to the Hacker News search API instead of 46 (the old
// top-list + one fetch per story). Cloudflare's free plan allows 50
// subrequests per run, and the old way used them all up, so the AI summary,
// the "why it matters" lines and some feeds were silently refused.
export const hnDiag = { via: '', hits: 0, error: '' };
export async function fetchHNStories(max) {
  hnDiag.via = ''; hnDiag.hits = 0; hnDiag.error = '';
  try {
    let items = [];
    try {
      const res = await fetch('https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=50', { signal: AbortSignal.timeout(6000) });
      const hits = ((await res.json()) || {}).hits || [];
      items = hits.map(h => ({
        id: h.objectID, title: h.title, url: h.url, text: h.story_text || '',
        score: h.points || 0, time: h.created_at_i || 0,
      }));
      hnDiag.via = 'search'; hnDiag.hits = items.length;
    } catch (e) { hnDiag.error = String((e && e.message) || e).slice(0, 120); }
    if (!items.length) {
      // Fallback: the official API, capped at 12 stories (13 calls) so the
      // refresh stays under Cloudflare's 50-call limit.
      const r2 = await fetch('https://hacker-news.firebaseio.com/v0/topstories.json', { signal: AbortSignal.timeout(5000) });
      const ids = (await r2.json()).slice(0, 12);
      items = (await Promise.all(ids.map(id =>
        fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, { signal: AbortSignal.timeout(4000) })
          .then(r => r.json()).catch(() => null)))).filter(Boolean);
      hnDiag.via = 'fallback'; hnDiag.hits = items.length;
    }
    return items
      .filter(i => i && i.title && (AI_RELEVANCE.test(i.title) || AI_RELEVANCE.test(i.text || '')))
      .filter(i => (i.score || 0) >= HN_MIN_POINTS && !isNotNews(i.title, i.text))
      .slice(0, max || 8)
      .map(i => ({
        src: 'hn', title: i.title,
        url: i.url || `https://news.ycombinator.com/item?id=${i.id}`,
        ts: (i.time || 0) * 1000, date: i.time ? new Date(i.time * 1000).toUTCString().slice(0, 16) : '',
        score: i.score || 0, image: '',
        // 21 Dec web review, item 8: no "Discussion on Hacker News" filler. A post
        // that links to a news site gets that page's own description and a
        // 60-word brief from /api/warm-media (lib/media.js), like any other story.
        desc: cleanBlurb(i.text ? truncate(decodeEntities(i.text), 200) : ''),
        topic: classifyTopic(i.title, i.text || ''),
      }));
  } catch (e) { return []; }
}

// ── normalize a parsed feed item into the client story shape ────────
function toStory(i, src) {
  return {
    src,
    title: i.title,
    url: i.link,
    date: i.date && +i.date ? i.date.toUTCString().slice(0, 16) : '',
    ts: i.date ? +i.date : 0,
    desc: cleanBlurb(i.desc),
    image: i.img || '',
    topic: classifyTopic(i.title, i.desc),
  };
}

async function fetchKindStories(feeds, perFeed, requireRelevance) {
  const settled = await Promise.allSettled(feeds.map(f => fetchFeedItems(f.url, perFeed)));
  const out = [];
  settled.forEach((s, idx) => {
    if (s.status !== 'fulfilled') return;
    const src = feeds[idx].src;
    const strict = !!feeds[idx].strict;
    s.value.forEach(i => {
      if (!passesQuality(i.title, i.desc)) return;
      if (strict && !(strict === 'ml' ? isMlStory(i.title, i.desc) : isAiStory(i.title, i.desc))) return;
      if (isNotNews(i.title, i.desc)) return;
      if (requireRelevance && !AI_RELEVANCE.test(i.title) && !AI_RELEVANCE.test(i.desc || '')) return;
      out.push(toStory(i, src));
    });
  });
  const seen = new Set();
  return out.filter(s => s.url && !seen.has(s.url) && seen.add(s.url))
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));
}

export async function fetchPapers(cat, max) {
  // API first (returns papers every day, incl. weekends), RSS as fallback.
  let items = await fetchFeedItems(ARXIV_API[cat] || ARXIV_API.all, max || 30);
  if (!items.length) items = await fetchFeedItems(ARXIV_FEEDS[cat] || ARXIV_FEEDS.all, max || 30);
  return items.map(i => {
    const catMatch = (i.cats || []).find(c => PAPER_CAT_MAP[c]) || (i.cats || [])[0] || 'cs.AI';
    const catInfo = PAPER_CAT_MAP[catMatch] || { label: 'AI', cls: 'cat-llm' };
    return {
      title: (i.title || '').replace(/\[.*?\]/g, '').trim(),
      url: i.link,
      desc: truncate(i.desc || '', 300),
      cat: catInfo.label, cls: catInfo.cls,
      authors: 'arXiv',
      date: i.date && +i.date ? i.date.toISOString().slice(0, 10) : '',
      src: 'arxiv',
      topic: 'Research',
    };
  }).filter(p => p.title && p.url);
}

// ── Workers AI (R30) — graceful no-op when the AI binding is absent ─
// Dec 2026: moved from Llama 3.1 8B (2024) to Gemma 4 26B, a current model on
// the Workers AI free plan ($0.10 in / $0.30 out per million tokens). If it
// errors or returns nothing, the call falls back to the faster Llama 3.1 8B.
export const AI_MODEL = '@cf/google/gemma-4-26b-a4b-it';
export const AI_FALLBACK_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';

// Newer models answer in the OpenAI shape (choices[0].message.content); older
// ones in { response }. Reasoning text, if any, is never shown to readers.
export function aiText(r) {
  if (!r) return '';
  let t = '';
  if (typeof r === 'string') t = r;
  else if (typeof r.response === 'string') t = r.response;
  else if (r.choices && r.choices[0]) {
    const c = r.choices[0];
    const m = c.message || {};
    if (typeof m.content === 'string') t = m.content;
    else if (Array.isArray(m.content)) t = m.content.map(p => (p && typeof p.text === 'string') ? p.text : '').join('');
    else if (typeof c.text === 'string') t = c.text;
  }
  return t.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();
}

// Gemma 4 can "think" before it answers. With thinking on, the short word
// limits we set are used up by the thinking and the answer comes back empty,
// so it is switched off here; the limit is also sent under its newer name.
function modelInput(model, input) {
  if (!/gemma-4/.test(model)) return input;
  const out = Object.assign({}, input, { chat_template_kwargs: { enable_thinking: false } });
  if (input.max_tokens && !input.max_completion_tokens) out.max_completion_tokens = input.max_tokens;
  return out;
}

// When an answer comes back empty, note its shape (never its text) so the
// feed shows what the model sent instead.
function emptyWhy(r) {
  try {
    const c = r && r.choices && r.choices[0];
    if (!c) return 'empty answer (keys: ' + Object.keys(r || {}).join(',') + ')';
    return 'empty answer (finish: ' + (c.finish_reason || '?') + '; message keys: ' + Object.keys(c.message || {}).join(',') + ')';
  } catch (e) { return 'empty answer'; }
}

// One AI call with a fallback model. Returns the answer text, or '' on failure.
// Why recent AI calls failed (model + short reason), so the feed can show
// the cause instead of failing silently. Reset at the start of each refresh.
export const aiDiag = { ok: 0, errors: [], lastModel: '' };
function aiNote(model, why) {
  aiDiag.errors.push(model.split('/').pop() + ': ' + String(why).slice(0, 160));
  if (aiDiag.errors.length > 6) aiDiag.errors.shift();
}

export async function aiRun(env, input, ms) {
  for (const model of [AI_MODEL, AI_FALLBACK_MODEL]) {
    try {
      const r = await withTimeout(env.AI.run(model, modelInput(model, input)), ms, null);
      const t = aiText(r);
      if (t) { aiDiag.ok++; aiDiag.lastModel = model; return t; }
      aiNote(model, r == null ? 'no answer within ' + ms + ' ms' : emptyWhy(r));
    } catch (e) { aiNote(model, (e && e.message) || e); /* try the next model */ }
  }
  return '';
}

// Shared cache-key derivation (same hash /api/summarize uses).
export async function urlHash(u) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(u));
  return [...new Uint8Array(buf)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Fact check for "Today in 60 seconds": every name and number in a bullet
// (capitalised words after the first, figures like 26.4B or 2.1x) must appear
// in the headlines the model was given; otherwise the bullet is dropped.
const GROUND_SKIP = new Set(['The','A','An','This','That','These','Its','It','In','On','For','With','And','But','Also','New','AI','Today','Meanwhile','Separately','Plus']);
export function bulletIsGrounded(bullet, source) {
  const src = (source || '').toLowerCase();
  const words = (bullet || '').replace(/[“”"'’‘()]/g, ' ').split(/\s+/).filter(Boolean);
  // Group runs of capitalised words into one name ("Thinking Machines Lab");
  // a name passes if any of its words is in the source. Figures must match.
  let run = [];
  const flush = () => {
    if (run.length && !run.some(k => src.includes(k))) return false;
    run = []; return true;
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/[.,;:!?]+$/, '');
    const key = w.toLowerCase().replace(/'s$/, '');
    if (/\d/.test(w)) { if (!flush()) return false; if (!src.includes(key)) return false; continue; }
    if (i > 0 && /^[A-Z]/.test(w) && !GROUND_SKIP.has(w)) { run.push(key); }
    else if (!flush()) return false;
    if (/[.,;:!?]$/.test(words[i]) && !flush()) return false;
  }
  return flush();
}

export async function aiSummary(env, stories, papers) {
  if (!env.AI || !stories || !stories.length) return null;
  const heads = stories.slice(0, 12).map((s, i) => `${i + 1}. ${s.title}${s.desc ? ' — ' + s.desc.slice(0, 120) : ''}`).join('\n');
  const paper = papers && papers[0] ? `\nTop new paper: ${papers[0].title}` : '';
  try {
    const text0 = await aiRun(env, {
      messages: [
        { role: 'system', content: 'You are the editor of PromptAI, a daily AI-news briefing. Write tight, factual, jargon-light copy. Never invent facts not present in the headlines given.' },
        { role: 'user', content: `Here are today's top AI headlines:\n${heads}${paper}\n\nWrite "Today in 60 seconds" for busy working people who are not AI experts: exactly 4 bullet points, each one plain sentence (max 22 words), on the 4 distinct developments an ordinary office worker would most care about (jobs, money, everyday apps, safety, big companies, rules). The first bullet is about headline 1; the others follow the order of the headlines. Leave out model releases described only by size or parameter counts and narrow research unless nothing else is left. No jargon: no "parameters", "MoE", "weights", "benchmark", "fine-tuning"; explain any technical idea in everyday words. No preamble, no numbering — start each line with "• ".` },
      ],
      max_tokens: 320,
    }, 15000);
    const text = text0;
    if (!text) return null;
    const bullets = text.split('\n').map(l => l.replace(/^[•\-\*\d.]+\s*/, '').trim()).filter(l => l.length > 15)
      .filter(l => bulletIsGrounded(l, heads + paper)).slice(0, 4);
    if (!bullets.length) return null;
    return { bullets, at: new Date().toISOString(), model: aiDiag.lastModel || AI_MODEL };
  } catch (e) { return null; }
}

export async function aiExplain(env, title, abstract) {
  if (!env.AI) return null;
  try {
    const text0 = await aiRun(env, {
      messages: [
        { role: 'system', content: 'You explain AI research papers to smart non-experts. Plain language, no hype, no invented details — if the abstract does not say something, do not claim it.' },
        { role: 'user', content: `Paper title: ${title}\nAbstract: ${(abstract || '').slice(0, 1500)}\n\nExplain in three short labelled parts:\nWhat it does: (1-2 sentences)\nWhy it matters: (1-2 sentences)\nIn plain English: (one everyday analogy, 1 sentence)` },
      ],
      max_tokens: 380,
    }, 18000);
    const text = text0;
    return text || null;
  } catch (e) { return null; }
}

export async function aiStorySummary(env, title, text) {
  if (!env.AI) return null;
  try {
    const text0 = await aiRun(env, {
      messages: [
        { role: 'system', content: 'You write the in-depth summary for PromptAI, a daily AI briefing. Be factual and plain-spoken. Use ONLY the material given — if it is thin, summarize what is there as fully as possible; never invent specifics, numbers or quotes.' },
        { role: 'user', content: `Title: ${title}\nMaterial:\n${(text || '').slice(0, 7000)}\n\nWrite a clear summary of about 200–260 words that lets the reader understand the story without leaving the page. Cover what happened, the key details and why it matters. Use 2–3 short paragraphs separated by a blank line. No preamble, no bullet points, no "This article…" opener — start directly with the substance.` },
      ],
      max_tokens: 560,
    }, 20000);
    const out = text0;
    if (!out || out.length < 60) return null;
    return out;
  } catch (e) { return null; }
}

// One flat sentence per story: the consequence, not a restatement. Generated
// at cron time (see attachWhy) so readers never wait and the quota is bounded.
export async function aiWhyItMatters(env, title, text) {
  if (!env.AI) return null;
  try {
    const text0 = await aiRun(env, {
      messages: [
        { role: 'system', content: 'You are the editor of PromptAI, a daily AI-news briefing. Flat, factual, jargon-light. No hype. Never claim anything the material does not say.' },
        { role: 'user', content: `Headline: ${title}\nMaterial: ${(text || '').slice(0, 1200)}\n\nWrite ONE sentence of at most 28 words on what this changes for people who build with or follow AI: who is affected and how (cost, speed, access, risk, competition, rules). Do NOT repeat the headline or describe the announcement again. Avoid vague words like crucial, significant, potential, landscape, game-changer. No preamble, no "This matters because". If the material is too thin to say anything specific, reply with exactly: SKIP` },
      ],
      max_tokens: 90,
    }, 14000);
    let out = text0;
    if (!out) return null;
    out = out.split('\n')[0].replace(/^["'\u201c]|["'\u201d]$/g, '').trim();
    if (/^skip\b/i.test(out)) return null;
    const words = out.split(/\s+/).filter(Boolean);
    if (words.length < 6 || words.length > 42) return null;
    if (!whyIsUseful(title, out)) return null;
    return out;
  } catch (e) { return null; }
}

// The 60-word card summary (Dec 2026, Inshorts-style swipe cards): one short
// plain-English paragraph for the swipe card, written once per story at
// refresh time by /api/warm-media, never per reader.
export async function aiStoryBrief(env, title, text) {
  if (!env.AI) return null;
  try {
    const raw = await aiRun(env, {
      messages: [
        { role: 'system', content: 'You are the editor of PromptAI, a daily AI-news briefing for busy working professionals who are not AI experts. Plain, flat, factual words. No hype. Never claim anything the material does not say.' },
        { role: 'user', content: `Headline: ${title}\nMaterial: ${(text || '').slice(0, 3500)}\n\nWrite a summary of this story in 45 to 60 words, as ONE paragraph of 2 or 3 sentences. Say what happened, who did it, and what it means in practice. Use only facts from the material, with the real names of the companies and people. Use at most two numbers, rounded the way people say them (for example "about 490,000" or "about a third"). Leave out model version codes, model sizes, prices per token and the names of tests or benchmarks; say what they mean in plain words instead (for example "its newest model" or "a coding test"). Explain any technical term in plain words. Do not copy the headline. No preamble, no heading, no bullet points, and do not start with "This article", "The article" or "The story". If the material is too thin to summarise, reply with exactly: SKIP` },
      ],
      max_tokens: 170,
    }, 15000);
    return cleanBrief(title, raw);
  } catch (e) { return null; }
}

// Checks a card summary: one paragraph, roughly 35 to 75 words, ends on a
// full sentence, no preamble, and not just the headline again.
export function cleanBrief(title, raw) {
  if (!raw) return null;
  let out = String(raw).replace(/\*\*/g, '').replace(/^\s*(summary|here(?: is|'s)[^:]*)\s*:\s*/i, '');
  out = out.replace(/\s*\n+\s*/g, ' ').replace(/^["'\u201c]|["'\u201d]$/g, '').replace(/\s+/g, ' ').trim();
  if (/^skip\b/i.test(out)) return null;
  if (/^(this|the) (article|story|piece|material)\b|^(sure|okay|certainly)\b/i.test(out)) return null;
  if (/^[-*\u2022]/.test(out)) return null;
  if (!/[.!?]["'\u201d)]?$/.test(out)) {
    const cut = out.match(/^[\s\S]*[.!?]["'\u201d)]?(?=\s)/);
    if (!cut) return null;
    out = cut[0].trim();
  }
  const words = out.split(/\s+/).filter(Boolean);
  if (words.length < 35 || words.length > 75) return null;
  if (!/^[A-Z0-9"'\u201c]/.test(out)) return null;
  const head = new Set(contentWords(title));
  const w = contentWords(out);
  if (!w.length || w.filter(x => head.has(x)).length / w.length > 0.6) return null;
  return out;
}

// A "why it matters" line earns its place only if it adds something: reject
// lines made mostly of the headline's own words, and stock filler phrases.
const WHY_FILLER = /\b(is crucial|crucial for|significant (step|development|milestone)|potential (to|for|of)|may reflect|landscape|game[- ]changer|highlights the importance|underscores|paves the way|marks a)\b/i;
const WHY_STOP = new Set(['the','a','an','and','or','of','to','in','on','for','with','by','is','are','its','it','this','that','new','now','as','at','from','be','can','could','will','may']);
function contentWords(t) {
  return (t || '').toLowerCase().replace(/[^a-z0-9\s.-]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !WHY_STOP.has(w));
}
export function whyIsUseful(title, why) {
  if (!/^[A-Z0-9"'\u201c]/.test(why)) return false; // a fragment, not a sentence
  if (WHY_FILLER.test(why)) return false;
  const head = new Set(contentWords(title));
  const w = contentWords(why);
  if (!w.length) return false;
  const fromHead = w.filter(x => head.has(x)).length;
  return fromHead / w.length < 0.5;
}

// Attach "why it matters" to the top stories. Cached whys are free (KV reads);
// at most `cap` fresh generations per run so a cron tick can't drain the quota.
export async function attachWhy(env, kv, payload, cap) {
  const list = (payload.news || []).slice(0, 14);
  let made = 0, reused = 0;
  for (const s of list) {
    if (!s.url) continue;
    const key = 'why2:' + await urlHash(s.url); // v2: Gemma + stricter check (Dec 2026)
    try {
      const hit = await kv.get(key);
      if (hit) { s.why = hit; reused++; continue; }
    } catch (e) {}
    if (!env.AI || made >= (cap || 0)) continue;
    if ((s.desc || '').length < 120) continue;
    const why = await aiWhyItMatters(env, s.title, s.desc);
    if (!why) continue;
    s.why = why;
    made++;
    try { await kv.put(key, why, { expirationTtl: 60 * 60 * 24 * 30 }); } catch (e) {}
  }
  return { made, reused };
}

// ── why lines + topics in batches (Dec 2026) ─────────────────────────
// One AI call writes the "why it matters" line AND picks the topic for up to
// 10 stories, so a refresh needs 1–2 calls instead of one per story (the free
// plan allows 50 outbound calls per run). Results are kept in ONE KV entry
// (one write per run at most) so the free daily write budget is not used up.
const WT_KEY = 'wt4map'; // v4 (Dec 2026 review): adds the plain headline and an ease score
const TOPIC_HELP = 'LLMs (language models, chatbots, model releases), Agents (AI that takes actions or runs tasks), Business (funding, deals, pricing, company results and company moves), Tools (new apps, features, product launches), Policy (laws, governments, courts, safety rules, copyright), Security (attacks, hacking, vulnerabilities, scams), Science (health, medicine, climate, biology, physics), Research (studies, papers, benchmarks, training methods), Vision (images, video, speech, audio), Robotics (robots, drones, self-driving)';
export async function aiWhyAndTopics(env, items) {
  if (!env.AI || !items.length) return [];
  const list = items.map((s, i) => `${i + 1}. ${s.title}\n   ${(s.desc || '').replace(/\s+/g, ' ').slice(0, 320)}`).join('\n');
  try {
    const out = await aiRun(env, {
      messages: [
        { role: 'system', content: 'You are the editor of PromptAI, a daily AI-news briefing for busy working professionals who are not AI experts. Flat, factual, plain everyday words. No hype. Never claim anything the material does not say.' },
        { role: 'user', content: `Stories:\n${list}\n\nFor EACH story write one line in this exact form:\nN | TOPIC | EASY | HEADLINE | WHY\n\nTOPIC: exactly one of ${TOPIC_HELP}.\nEASY: a number from 1 to 5 for how easily an ordinary office worker who is not technical would understand this story and care about it. 5 = everyday news anyone gets (jobs, money, apps people use, safety, big companies, rules, India). 1 = only researchers or engineers would follow it (model sizes, parameters, training methods, niche tools, lab science).\nHEADLINE: the headline rewritten in plain words, at most 12 words, keeping the real names of companies, products and people and their exact job titles (write CEO if the material says CEO). No jargon such as parameters, MoE, weights or benchmark. Not a question.\nWHY: one sentence of at most 20 words that starts from the reader, such as "If you use…", "This means…" or "Your…", on what changes for people at work or in daily life (cost, jobs, safety, access, rules). Do not repeat the headline. Avoid vague words like crucial, significant, potential, landscape, game-changer, mitigate, leverage. The readers live all over the world: if the material names the countries where something is available, name them plainly (for example "It is only out in the US for now"). Never write "the listed regions" or "select countries". If the material is too thin, write SKIP as the WHY.\nNo other text.` },
      ],
      max_tokens: 1300,
    }, 28000);
    const res = [];
    for (const line of (out || '').split('\n')) {
      const parts = line.replace(/^[\s*\-•]+/, '').split('|').map(x => x.trim());
      if (parts.length < 5) continue;
      const n = parts[0].match(/^(\d{1,2})/);
      if (!n) continue;
      const i = +n[1] - 1;
      if (i < 0 || i >= items.length || res[i]) continue;
      const topic = TOPICS.find(t => t.toLowerCase() === parts[1].toLowerCase()) || null;
      const em = parts[2].match(/[1-5]/);
      const ez = em ? +em[0] : 0;
      const head = plainHeadline(items[i].title, parts[3]);
      let why = parts.slice(4).join(' | ').replace(/^["'“]|["'”]$/g, '').trim();
      const words = why.split(/\s+/).filter(Boolean);
      if (/^skip\b/i.test(why) || words.length < 6 || words.length > 30 || !whyIsUseful(items[i].title, why)) why = '';
      res[i] = { why, topic, ez, head };
    }
    return res;
  } catch (e) { return []; }
}

// A plain headline is used only when it is short, reads as a headline and
// keeps at least one real name or word from the original (so it can't drift
// to another story). Otherwise the source's headline stays.
export function plainHeadline(orig, raw) {
  let h = String(raw || '').replace(/\*\*/g, '').replace(/^["'\u201c]|["'\u201d]$/g, '').replace(/\s+/g, ' ').trim().replace(/[.]$/, '');
  if (!h || /^skip\b/i.test(h) || /\?$/.test(h)) return '';
  const words = h.split(' ');
  if (words.length < 4 || words.length > 14 || h.length > 110) return '';
  if (!/^[A-Z0-9"'\u201c₹$]/.test(h)) return '';
  if (/\b(parameters?|MoE|benchmarks?)\b/i.test(h)) return '';
  const o = new Set(contentWords(orig));
  if (!contentWords(h).some(w => o.has(w))) return '';
  if (h.toLowerCase() === String(orig || '').toLowerCase()) return '';
  // round 2 test (15 Dec): keep the real job title ("Apple CEO", not "Apple executive")
  const titleWord = String(orig || '').match(/\b(CEO|CFO|CTO|COO|chief executive|president|minister|founder|chairman|chairwoman|chair)\b/i);
  if (titleWord && !new RegExp('\\b' + titleWord[1] + '\\b', 'i').test(h)) return '';
  return h;
}

// One plain-English line per research paper, for readers who are not
// researchers: what the paper tries to do, in everyday words. One AI call
// covers up to 8 papers; lines are cached with the why/topic map.
export async function aiPaperLines(env, papers) {
  if (!env.AI || !papers.length) return [];
  const list = papers.map((p, i) => `${i + 1}. ${p.title}\n   ${(p.desc || '').replace(/\s+/g, ' ').slice(0, 420)}`).join('\n');
  try {
    const out = await aiRun(env, {
      messages: [
        { role: 'system', content: 'You explain AI research papers to busy working people who are not researchers. Plain everyday words, no jargon, no hype. Never claim anything the abstract does not say.' },
        { role: 'user', content: `Papers:\n${list}\n\nFor EACH paper write one line in this exact form:\nN | LINE\n\nLINE: one sentence of at most 24 words saying, in plain English, what the researchers tried to do or found. No technical terms unless you explain them in the same sentence. Do not start with "This paper". If the abstract is too unclear, write SKIP.\nNo other text.` },
      ],
      max_tokens: Math.min(1000, 120 + 55 * papers.length),
    }, 25000);
    const res = [];
    for (const line of (out || '').split('\n')) {
      const m = line.replace(/^[\s*\-•]+/, '').match(/^(\d{1,2})\s*[.):]?\s*\|\s*(.+)$/);
      if (!m) continue;
      const i = +m[1] - 1;
      if (i < 0 || i >= papers.length || res[i] !== undefined) continue;
      let t = m[2].replace(/^["'“]|["'”]$/g, '').trim();
      const words = t.split(/\s+/).filter(Boolean);
      if (/^skip\b/i.test(t) || words.length < 6 || words.length > 34 || /^this (paper|work|study)\b/i.test(t)) t = '';
      res[i] = t;
    }
    return res;
  } catch (e) { return []; }
}

export async function attachWhyTopics(env, kv, payload, maxCalls, paperCalls) {
  // 19 Dec review, bug 5: cards 11 to 14 of the deck had no "Why it matters" line because only
  // the first 20 stories in feed order were looked at. Look at 30; the call limit stays the same.
  const list = (payload.news || []).slice(0, 30).filter(s => s && s.url && s.title);
  const now = Date.now();
  let map = {};
  try { map = JSON.parse(await kv.get(WT_KEY) || '{}') || {}; } catch (e) { map = {}; }
  let changed = false, made = 0, reused = 0, calls = 0, tagged = 0;
  const pending = [];
  for (const s of list) {
    s._h = await urlHash(s.url);
    const hit = map[s._h];
    if (hit && hit.x > now) {
      if (hit.w) { s.why = hit.w; reused++; }
      if (hit.t) { s.topic = hit.t; tagged++; }
      if (hit.e) s.ez = hit.e;
      if (hit.h && plainHeadline(s.title, hit.h)) s.head = hit.h;
      continue;
    }
    // Lines made by the older one-story-per-call version are still good.
    try { const old = await kv.get('why2:' + s._h); if (old) s.why = old; } catch (e) {}
    if ((s.desc || '').length >= 60 || s.why) pending.push(s);
  }
  for (let i = 0; i < pending.length && calls < (maxCalls || 0) && env.AI; i += 10) {
    const batch = pending.slice(i, i + 10);
    const res = await aiWhyAndTopics(env, batch);
    calls++;
    batch.forEach((s, j) => {
      const r = res[j] || {};
      // The new plain-words line wins over an older one.
      if (r.why) { s.why = r.why; made++; }
      const w = s.why || '';
      if (r.topic) { s.topic = r.topic; tagged++; }
      if (r.ez) s.ez = r.ez;
      if (r.head) s.head = r.head;
      // A story with no usable line is asked again in 6 hours, not every run.
      map[s._h] = { w, t: r.topic || '', e: r.ez || 0, h: r.head || '', x: now + ((w && r.ez) ? 30 * 864e5 : 6 * 36e5) };
      changed = true;
    });
  }
  // Plain-English line for the top research papers (refresh runs only).
  // The top 8, plus the newest 2 of each kind (Robotics, Vision...), so every
  // Research chip opens on papers with a plain line (live test 21 Dec).
  const allP = (payload.papers || []).filter(p => p && p.url && p.title);
  const papers = allP.slice(0, 8);
  const perCat = {};
  papers.forEach(p => { perCat[p.cat] = (perCat[p.cat] || 0) + 1; });
  for (const p of allP.slice(8)) {
    if (papers.length >= 16) break;
    if ((perCat[p.cat] || 0) < 2) { papers.push(p); perCat[p.cat] = (perCat[p.cat] || 0) + 1; }
  }
  const pPending = [];
  for (const p of papers) {
    const h = 'p:' + await urlHash(p.url);
    const hit = map[h];
    if (hit && hit.x > now) { if (hit.w) p.plain = hit.w; continue; }
    if ((p.desc || '').length >= 60) pPending.push([p, h]);
  }
  if (pPending.length && (paperCalls || 0) > 0 && env.AI) {
    const res = await aiPaperLines(env, pPending.map(x => x[0]));
    pPending.forEach(([p, h], j) => {
      const w = res[j] || '';
      if (w) { p.plain = w; made++; }
      map[h] = { w, t: '', x: now + (w ? 14 * 864e5 : 6 * 36e5) };
      changed = true;
    });
  }
  list.forEach(s => { delete s._h; });
  // Prune: drop expired entries, keep the newest 400.
  const keys = Object.keys(map);
  const live = keys.filter(k => map[k] && map[k].x > now).sort((a, b) => map[b].x - map[a].x).slice(0, 400);
  // Expired entries are ignored when read, so pruning alone is not worth a
  // storage write: prune only when the map is being written anyway, or when
  // it has grown well past its cap.
  if (live.length !== keys.length && (changed || keys.length > 500)) { changed = true; const m2 = {}; live.forEach(k => { m2[k] = map[k]; }); map = m2; }
  if (changed) { try { await kv.put(WT_KEY, JSON.stringify(map), { expirationTtl: 30 * 86400 }); } catch (e) {} }
  return { made, reused, calls, tagged };
}

// ── plain-first order (Dec 2026 review) ─────────────────────────────
// Within the first 20 stories, the ones an ordinary reader gets (ease 4–5)
// come first, then the rest; each group keeps its newest-first order. The day's
// top story stays first. The plain headline becomes the title readers see and
// the source's own headline is kept as `orig`.
// Round 2 test (15 Dec 2026): a why line written for "the listed regions"
// tells a reader nothing. 19 Dec (Pradeep: "we are serving worldwide"; asked to
// remove the India note): say plainly that it is only out in some places, with
// no one country singled out.
export function vagueWhy(s) {
  if (!s || !s.why) return s;
  const vague = /\b(listed (regions|countries|markets)|select(ed)? (countries|regions|markets)|those (countries|regions)|these (countries|regions)|supported (countries|regions))\b/i.test(s.why);
  if (vague) s.why = "It's only out in some countries for now, so check whether it has reached you.";
  return s;
}
export function plainFirst(list) {
  const out = (list || []).slice();
  out.forEach(s => { if (s && s.head && !s.orig) { s.orig = s.title; s.title = s.head; } if (s) delete s.head; vagueWhy(s); });
  const lead = out[0] && out[0].top ? [out.shift()] : [];
  const win = out.slice(0, 20), rest = out.slice(20);
  const tier = s => (s.ez >= 4 ? 0 : s.ez === 3 || !s.ez ? 1 : 2);
  const ordered = win.map((s, i) => [s, i]).sort((a, b) => tier(a[0]) - tier(b[0]) || a[1] - b[1]).map(x => x[0]);
  return [...lead, ...ordered, ...rest];
}

// ── story clustering (R44) ──────────────────────────────────────────
// The same story reaches us from five sources; the deck showed it five
// times. Group near-identical headlines, keep the freshest as the lead and
// hang the rest off it as `also` so the UI can say "also covered by".
const CLUSTER_STOP = new Set(['about','after','again','against','among','because','before','being','between','could','during','first','from','into','more','most','other','over','said','says','should','than','that','their','them','then','there','these','they','this','those','through','under','until','what','when','where','which','while','with','would','your','have','been','will','were','also','just','make','makes','made','using','used','uses','’s','introducing','introduces','announces','announcing','launches','launching','releases','releasing','unveils','today']);

function clusterTokens(title) {
  return new Set((title || '').toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-')            // non-breaking and other dashes → '-'
    .replace(/[^a-z0-9.\-\s]/g, ' ')
    .split(/\s+/)
    .map(w => w.replace(/^[.\-]+|[.\-]+$/g, ''))
    // keep model/version names like gpt-6.3 whole; split other words on - and .
    .flatMap(w => (/\d/.test(w) && /[a-z]/.test(w)) ? [w] : w.split(/[.\-]+/).filter(x => x.length > 3 && !CLUSTER_STOP.has(x))));
}

function overlap(a, b) {
  const small = a.size <= b.size ? a : b, big = small === a ? b : a;
  let hit = 0;
  small.forEach(w => { if (big.has(w)) hit++; });
  if (small.size >= 4) return hit / small.size;
  // Short titles ("GPT-6.3 Astra") join a story only when every word matches
  // and one of them is a model/version name, so plain short titles stay apart.
  if (small.size >= 2 && hit === small.size && [...small].some(w => /\d/.test(w))) return 1;
  return 0;
}

// Same article from two sources (HN often links the original post).
function sameUrl(a, b) {
  const n = u => (u || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  return !!a && n(a) === n(b);
}

// 21 Dec web review, item 1: every Hacker News post has src 'hn', but the
// posts link to different news sites. For "is this the same source?" a post
// counts as the site it links to, so CNBC and another outlet's copy of the
// same news (both found through Hacker News) can join as one story.
export function srcKey(s) {
  if (s && s.src === 'hn') {
    const h = domainOf(s.url || '');
    if (h && h !== 'news.ycombinator.com') return 'hn:' + h;
  }
  return (s && s.src) || '';
}

export function clusterStories(list) {
  const leads = [];
  const toks = [];
  for (const s of list || []) {
    const t = clusterTokens(s.title);
    let merged = false;
    for (let i = 0; i < leads.length; i++) {
      // compare with the lead and every copy already merged into it
      if (!sameUrl(s.url, leads[i].url) && !toks[i].some(x => overlap(t, x) >= 0.62)) continue;
      const lead = leads[i];
      lead.also = lead.also || [];
      if (lead.also.length < 6 && srcKey(lead) !== srcKey(s) && !lead.also.some(x => srcKey(x) === srcKey(s))) {
        lead.also.push({ src: s.src, url: s.url, title: s.title });
      }
      // Take the better assets from whichever copy has them.
      if (!lead.image && s.image) lead.image = s.image;
      if ((s.desc || '').length > (lead.desc || '').length + 80) lead.desc = s.desc;
      toks[i].push(t);
      merged = true;
      break;
    }
    if (!merged) { leads.push(s); toks.push([t]); }
  }
  return leads;
}

// ── top story of the day ────────────────────────────────────────────
// The story the most separate sources are covering (from clusterStories'
// `also` list) leads, marked top:true. Needs 2+ sources and to be under
// 36 hours old; ties go to the newer story. Without one, order is unchanged.
const CODE_HOST = /^(github\.com|gitlab\.com|huggingface\.co|pypi\.org|npmjs\.com|crates\.io|news\.ycombinator\.com|arxiv\.org)$/i;
export function bigHnStory(s) {
  if (!s || s.src !== 'hn' || (s.score || 0) < 300) return false;
  const h = domainOf(s.url || '');
  return !!h && !CODE_HOST.test(h) && !/^(show|ask|tell) hn\b/i.test(s.title || '');
}
export function markTopStory(list) {
  const now = Date.now();
  let best = -1, bestN = 0;
  (list || []).slice(0, 30).forEach((s, i) => {
    // 21 Dec web review, item 1: a Hacker News post with 300+ points that links
    // to a news site is a story many readers are talking about, so it counts
    // as one more source.
    const n = (s.also || []).length + (bigHnStory(s) ? 1 : 0);
    if (!n || !s.ts || now - s.ts > 36 * 3600 * 1000) return;
    if (n > bestN || (n === bestN && best >= 0 && s.ts > list[best].ts)) { best = i; bestN = n; }
  });
  if (best < 0) return list;
  const out = list.slice();
  const [top] = out.splice(best, 1);
  top.top = true;
  return [top, ...out];
}

// ── aggregated payload (R1) ─────────────────────────────────────────
export const FEEDS_KEY = 'feeds:v1';
export const FEEDS_TTL_MS = 75 * 60 * 1000; // full refresh about once an hour (storage budget, 15 Dec 2026)

// Freshness caps (2026-07-06 fix): each feed contributes its latest N items
// REGARDLESS of date, so a dormant source could push months-old posts into
// the payload (users saw "170 days ago" stories). Drop anything older than
// these windows; undated items (ts 0) are dropped from news/blogs too.
const NEWS_MAX_AGE_MS  = 30 * 24 * 60 * 60 * 1000;  // 30 days
const BLOGS_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;  // 90 days (explainers age slower)

export async function buildFeedPayload(env, opts) {
  opts = opts || {};
  const [hn, news, blogs, papers] = await Promise.all([
    withTimeout(fetchHNStories(8), 10000, []),
    withTimeout(fetchKindStories(WEB_NEWS_FEEDS, 8, true), 12000, []),
    withTimeout(fetchKindStories(WEB_BLOG_FEEDS, 6, false), 12000, []),
    withTimeout(fetchPapers('all', 30), 20000, []),
  ]);
  const now = Date.now();
  // A Hacker News post can be new while the article it links to is months old
  // (a May 2026 story reached Top stories in December). When the address
  // itself carries a date (/2026/05/04/), that date counts too.
  const urlTs = u => { const m = String(u || '').match(/\/(20\d\d)\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\//); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : 0; };
  const fresh = (list, maxAge) => list.filter(s => (s.ts || 0) > 0 && (now - s.ts) <= maxAge && !(urlTs(s.url) && (now - urlTs(s.url)) > Math.min(maxAge, 14 * 24 * 3600 * 1000)));
  const allNews = markTopStory(balanceTop(mergeSameEvent(clusterStories(fresh([...hn, ...news], NEWS_MAX_AGE_MS).sort((a, b) => (b.ts || 0) - (a.ts || 0))))));
  const freshBlogs = clusterStories(fresh(blogs, BLOGS_MAX_AGE_MS));
  const payload = {
    generatedAt: new Date().toISOString(),
    news: allNews.slice(0, 80),
    blogs: freshBlogs.slice(0, 40),
    papers,
    sources: SRC_META,
    summary: null,
    meta: { hn: { via: hnDiag.via, hits: hnDiag.hits, kept: hn.length, error: hnDiag.error } },
  };
  if (!opts.skipAI) {
    aiDiag.ok = 0; aiDiag.errors.length = 0;
    payload.summary = await aiSummary(env, payload.news, papers);
    payload.meta.ai = { binding: !!env.AI, ok: aiDiag.ok, errors: aiDiag.errors.slice() };
  }
  return payload;
}

// ── "Today in 60 seconds" from the cards (round 2 test, 15 Dec 2026) ──
// Works out the card order (lib/deck.js), saves it as payload.deckOrder and
// makes the summary from the first 10 cards, so it never talks about stories
// the cards don't show. A new AI summary is made only when the first 8 cards
// change (saves the free AI allowance). When the AI is out, earlier bullets are
// kept only if they are still about today's cards; otherwise the bullets are
// the first four cards' headlines, marked fallback so pages don't call them AI.
// "Today in 60 seconds" follows the cards (18 Dec 2026): the first bullet is
// about card 1 and the rest come in card order. When no bullet is about the
// first card, its own brief (or headline) becomes the first bullet, so the
// summary never leads with card 2 while card 1 is something else.
const bulletWords = t => new Set(String(t || '').toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w.length > 3));
function bulletCard(b, cards) {
  const bw = bulletWords(b);
  let best = -1, bestN = 1; // at least two shared words
  cards.forEach((c, i) => {
    const cw = bulletWords([c.title, c.orig, c.desc, c.brief, c.why].join(' '));
    let n = 0; bw.forEach(w => { if (cw.has(w)) n++; });
    if (n > bestN) { bestN = n; best = i; }
  });
  return best;
}
export function bulletsInDeckOrder(bullets, cards) {
  if (!Array.isArray(bullets) || !bullets.length || !cards || !cards.length) return bullets;
  const tagged = bullets.map((b, k) => ({ b, k, i: bulletCard(b, cards) }));
  tagged.sort((x, y) => (x.i < 0 ? 1e3 : x.i) - (y.i < 0 ? 1e3 : y.i) || x.k - y.k);
  const out = tagged.map(x => x.b);
  if (!tagged.some(x => x.i === 0)) {
    const c = cards[0];
    let first = '';
    const sent = String(c.brief || '').match(/^[\s\S]*?[.!?](?=\s|$)/);
    if (sent && sent[0].split(/\s+/).length >= 6 && sent[0].split(/\s+/).length <= 30) first = sent[0].trim();
    if (!first) { const t = String(c.title || '').trim(); first = /[.!?]$/.test(t) ? t : t + '.'; }
    out.unshift(first);
    if (out.length > 4) out.length = 4;
  }
  return out;
}

export async function syncSummaryToDeck(env, payload, prev, pastLeads, opts) {
  opts = opts || {};
  const deck = deckOrder(payload.news, pastLeads);
  payload.deckOrder = deck.slice(0, 40).map(s => s.url);
  const top = deck.slice(0, 10);
  if (top.length < 3) return deck;
  const basis = top.slice(0, 8).map(s => s.url).join('|');
  const prevSum = prev && prev.summary;
  if (prevSum && prevSum.basis === basis && Array.isArray(prevSum.bullets) && prevSum.bullets.length) {
    payload.summary = Object.assign({}, prevSum, { bullets: bulletsInDeckOrder(prevSum.bullets, top) }); return deck;
  }
  let sum = null;
  if (!opts.skipAI) sum = await aiSummary(env, top, null);
  if (sum && sum.bullets.length >= 3) { sum.basis = basis; sum.bullets = bulletsInDeckOrder(sum.bullets, top); payload.summary = sum; return deck; }
  const heads = top.map(s => [s.title, s.orig || '', (s.desc || '').slice(0, 200), s.brief || ''].join(' — ')).join('\n');
  const kept = ((prevSum && prevSum.bullets) || []).filter(b => bulletIsGrounded(b, heads));
  if (kept.length >= 3) {
    payload.summary = Object.assign({}, prevSum, { bullets: bulletsInDeckOrder(kept.slice(0, 4), top), basis });
    return deck;
  }
  const line = t => { t = String(t || '').trim(); return /[.!?]$/.test(t) ? t : t + '.'; };
  payload.summary = { bullets: top.slice(0, 4).map(s => line(s.title)), at: new Date().toISOString(), fallback: true, basis };
  return deck;
}

export async function readFeedPayload(kv) {
  try {
    const raw = await kv.get(FEEDS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

// ── archive: single-writer merge + monthly segment rollover (R3/R36) ─
const ARCH_KEY = 'arch:all';
const ARCH_HOT_MAX = 4000;     // hot window served by default
const SEG_MAX = 6000;          // per-month cold segment cap
const NEWS_TTL_MS = 90 * 24 * 60 * 60 * 1000;

// arXiv's API is sometimes slow or refuses Cloudflare, and its RSS feed is
// empty at weekends, so a refresh can come back with no papers. Then reuse
// the newest papers we already saved in the archive (last few days) rather
// than show no research at all.
export async function recentArchivedPapers(kv, days, max) {
  let arch = [];
  try { arch = JSON.parse(await kv.get(ARCH_KEY) || '[]'); } catch (e) { arch = []; }
  if (!Array.isArray(arch)) return [];
  const since = Date.now() - (days || 4) * 864e5;
  const clsOf = label => { const hit = Object.values(PAPER_CAT_MAP).find(c => c.label === label); return hit ? hit.cls : 'cat-llm'; };
  return arch
    .filter(i => i && i.type === 'paper' && i.url && i.title && (i.savedAt || 0) >= since)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
    .slice(0, max || 30)
    .map(i => ({
      title: i.title, url: i.url, desc: i.desc || '',
      cat: i.topic && i.topic !== 'Research' ? i.topic : 'AI', cls: clsOf(i.topic),
      authors: 'arXiv', date: new Date(i.savedAt).toISOString().slice(0, 10),
      src: 'arxiv', topic: 'Research',
    }));
}

export async function mergeIntoArchive(kv, payload) {
  const incoming = [];
  const now = Date.now();
  (payload.news || []).forEach(s => incoming.push({ url: s.url, title: s.title, desc: (s.desc || '').slice(0, 600), src: s.src, type: 'news', topic: s.topic || '', savedAt: now }));
  (payload.blogs || []).forEach(s => incoming.push({ url: s.url, title: s.title, desc: (s.desc || '').slice(0, 600), src: s.src, type: 'blog', topic: s.topic || '', savedAt: now }));
  (payload.papers || []).forEach(p => incoming.push({ url: p.url, title: p.title, desc: (p.desc || '').slice(0, 600), src: 'arxiv', type: 'paper', topic: p.cat || 'Research', savedAt: now }));

  let existing = [];
  try { existing = JSON.parse(await kv.get(ARCH_KEY) || '[]'); } catch (e) { existing = []; }
  if (!Array.isArray(existing)) existing = [];

  const byUrl = new Map(existing.map(i => [i.url, i]));
  let added = 0;
  let improved = 0;
  for (const it of incoming) {
    if (!it.url || !it.title) continue;
    if (!byUrl.has(it.url)) { byUrl.set(it.url, it); added++; continue; }
    // 21 Dec web review, item 8: an entry saved with no blurb (or the old
    // "Discussion on Hacker News" filler) takes the real one once it exists.
    const old = byUrl.get(it.url);
    const thin = !old.desc || /^Discussion on Hacker News$/i.test(old.desc.trim());
    if (thin && it.desc && it.desc.split(/\s+/).length >= 12) { old.desc = it.desc; improved++; }
  }
  const cutoff = now - NEWS_TTL_MS;
  let merged = [...byUrl.values()]
    .filter(i => i.type === 'news' ? (i.savedAt || 0) >= cutoff : true)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));

  // Rollover: anything past the hot window moves into a monthly segment so
  // papers/blogs are never silently dropped by the old 5,000-item cap.
  let rolled = 0;
  if (merged.length > ARCH_HOT_MAX) {
    const overflow = merged.slice(ARCH_HOT_MAX);
    merged = merged.slice(0, ARCH_HOT_MAX);
    const bySeg = {};
    overflow.forEach(i => {
      const ym = new Date(i.savedAt || now).toISOString().slice(0, 7);
      (bySeg[ym] = bySeg[ym] || []).push(i);
    });
    for (const ym of Object.keys(bySeg)) {
      const segKey = 'arch:seg:' + ym;
      let seg = [];
      try { seg = JSON.parse(await kv.get(segKey) || '[]'); } catch (e) { seg = []; }
      const segUrls = new Set(seg.map(i => i.url));
      let gained = 0;
      bySeg[ym].forEach(i => { if (!segUrls.has(i.url)) { seg.push(i); rolled++; gained++; } });
      if (!gained) continue; // nothing new for this month: no write
      seg.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
      await kv.put(segKey, JSON.stringify(seg.slice(0, SEG_MAX)));
    }
  }
  // Only write when something changed (storage budget, Dec 2026).
  const written = added > 0 || rolled > 0 || improved > 0 || merged.length !== existing.length;
  if (written) await kv.put(ARCH_KEY, JSON.stringify(merged));
  return { count: merged.length, added, rolled, written };
}

// ── HMAC-signed links (R17) ─────────────────────────────────────────
async function hmacHex(secret, value) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(value));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
export async function hmacSign(secret, value) {
  return (await hmacHex(secret, value)).slice(0, 32);
}
export async function hmacVerify(secret, value, sig) {
  if (!secret || !sig) return false;
  const want = await hmacSign(secret, value);
  if (want.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

// Signed unsubscribe URL — used by send-digest + subscribe + confirm.
export async function unsubscribeUrl(env, email) {
  const base = 'https://promptai.in/unsubscribe?email=' + encodeURIComponent(email);
  const secret = env.UNSUB_SECRET || env.CRON_SECRET;
  if (!secret) return base;
  const sig = await hmacSign(secret, email.trim().toLowerCase());
  return base + '&sig=' + sig;
}

export function esc(s) {
  return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
