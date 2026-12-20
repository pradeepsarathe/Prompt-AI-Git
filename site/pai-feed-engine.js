/* ════════════════════════════════════════════════════════════════════
   PromptAI — Shared Live-Feed Engine
   Lifted verbatim from index.html so the Google-style page pulls the
   SAME live sources (HN + RSS news + arXiv + explainer blogs), with the
   same proxy-race, quality filters, classifiers, cache and counters.
   Exposes everything under window.PAI.
   ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  // ── CACHE (localStorage, TTL) ─────────────────────────
  const CACHE_TTL_NEWS   = 30 * 60 * 1000;
  const CACHE_TTL_BLOGS  = 3 * 60 * 60 * 1000;
  const CACHE_TTL_PAPERS = 6 * 60 * 60 * 1000;

  function cacheGet(key, ttl = CACHE_TTL_NEWS) {
    try {
      const raw = localStorage.getItem('pai_' + key);
      if (!raw) return null;
      const { ts, data, t } = JSON.parse(raw);
      const effectiveTtl = t || ttl;
      // the feed copy stays (savedPayload shows it when the site can't be reached)
      if (Date.now() - ts > effectiveTtl) { if (key !== 'apifeeds') localStorage.removeItem('pai_' + key); return null; }
      return data;
    } catch (e) { return null; }
  }
  function cacheSet(key, data, ttl = CACHE_TTL_NEWS) {
    try { localStorage.setItem('pai_' + key, JSON.stringify({ ts: Date.now(), data, t: ttl })); } catch (e) {}
  }

  // ── AGGREGATED PAYLOAD (R1/R6) ───────────────────────────────
  // ONE request to /api/feeds replaces the old ~80-request storm. The
  // server (Pages Function + cron) aggregates every source, classifies
  // topics and adds the AI daily summary. When the API can't be reached,
  // the last copy this browser saved is shown, however old (architecture
  // step 6, 18 Dec 2026). Only a browser that never saved one falls back to
  // fetching feeds itself, and then only through PromptAI's own /rss-proxy
  // or the source directly: the outside proxies (allorigins, corsproxy,
  // rss2json) are gone, since they were slow, unreliable and saw readers'
  // requests.
  let _payloadPromise = null;
  function loadPayload() {
    if (_payloadPromise) return _payloadPromise;
    _payloadPromise = (async () => {
      const cached = cacheGet('apifeeds', 5 * 60 * 1000);
      if (cached) return cached;
      try {
        const ctrl = new AbortController();
        setTimeout(() => ctrl.abort(), 12000);
        const r = await fetch('/api/feeds', { signal: ctrl.signal });
        if (r.ok) {
          const d = await r.json();
          if (d && !d.offline && ((d.news && d.news.length) || (d.papers && d.papers.length))) {
            cacheSet('apifeeds', d, 5 * 60 * 1000);
            return d;
          }
        }
      } catch (e) {}
      const saved = savedPayload();
      if (saved) return saved;
      return null;
    })();
    return _payloadPromise;
  }
  // The last /api/feeds answer this browser kept, whatever its age.
  function savedPayload() {
    try {
      const raw = JSON.parse(localStorage.getItem('pai_apifeeds') || 'null');
      const d = raw && raw.data;
      if (d && !d.offline && ((d.news && d.news.length) || (d.papers && d.papers.length))) return d;
    } catch (e) {}
    return null;
  }
  function getPayloadSync() {
    return cacheGet('apifeeds', 5 * 60 * 1000);
  }
  async function getSummary() {
    const p = await loadPayload();
    return p && p.summary ? p.summary : null;
  }
  async function getMeta() {
    const p = await loadPayload();
    return p && p.meta ? p.meta : {};
  }

  // ── DATA-QUALITY HELPERS ──────────────────────────────
  function clip(str, n = 220) {
    const s = (str || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n).trim() + '…' : s;
  }
  function parseTs(str) {
    if (!str) return 0;
    const t = Date.parse(str);
    return Number.isFinite(t) ? t : 0;
  }
  function extractImage(item) {
    try {
      const encs = item.querySelectorAll('enclosure[url]');
      for (const enc of encs) {
        const u = enc.getAttribute('url') || '';
        if (/image\//i.test(enc.getAttribute('type') || '') || /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(u)) return u;
      }
      const media = item.getElementsByTagName('media:content')[0] || item.getElementsByTagName('media:thumbnail')[0];
      if (media && media.getAttribute('url')) return media.getAttribute('url');
      const html = (item.getElementsByTagName('content:encoded')[0]?.textContent)
        || item.querySelector('content, description, summary')?.textContent || '';
      const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
      if (m) return m[1];
    } catch (e) {}
    return '';
  }
  const TOPIC_RULES = [
    // Order matters: the first rule that matches wins. Policy sits above
    // Security so "security clearances" stories read as policy.
    ['Policy',   /\b(regulat\w*|public polic(?:y|ies)|government polic(?:y|ies)|policy ?makers?|lawmakers?|legislat\w*|senat(?:e|or)s?|congress\w*|government\w*|courts?|judges?|lawsuits?|sues?|sued|copyright|bans?|banned|eu ai act|ai act|ai office|nationali[sz]\w*|elections?|deepfakes?|watermark\w*|c2pa|synthid|ai safety|child safety|safety (?:rules|laws|standards|institute)|white house|antitrust|whistleblower)\b/i],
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
  function classifyTopic(title, desc) {
    const t = title || '';
    const d = (desc || '').replace(/<[^>]+>/g, ' ');
    return topicMatch(t) || topicMatch(t + ' ' + d) || 'General';
  }
  const AI_RELEVANCE = /\b(AI|A\.I\.|artificial intelligence|machine learning|\bML\b|LLM|GPT|chatbot|deep learning|neural|openai|anthropic|claude|gemini|llama|mistral|robotics|automation|transformer|diffusion|agent|RAG|model|inference|fine[- ]?tun|dataset|benchmark|nvidia|deepmind)\b/i;
  const SPAM_NEG = /\b(casino|coupon|horoscope|betting|airdrop|forex|essay writing service|buy now|discount code|porn|viagra)\b/i;

  function passesQualityCheck(title, desc, dateStr, src) {
    if (!title || title.trim().length < 15) return false;
    if (title.length > 250) return false;
    if (/<[a-zA-Z]/.test(title)) return false;
    if (/https?:\/\//.test(title)) return false;
    if (/[{}\[\]\\;]/.test(title)) return false;
    if (/^[\d\s.,!?:-]+$/.test(title)) return false;
    if (/^\s*undefined\s*$|^\s*null\s*$/i.test(title)) return false;
    const cleanDesc = (desc || '').replace(/…$/, '').trim();
    if (cleanDesc.length > 0 && cleanDesc.length < 40) return false;
    if (desc) {
      const codeHits = (desc.match(/function\s*\(|var\s+\w|const\s+\w|let\s+\w|=>\s*{|<\/?[a-z]+>/gi) || []).length;
      if (codeHits > 2) return false;
    }
    const EVERGREEN = new Set(['anthropic','metaai','google','mitsloan','gradient','tds','medium','verge','hf','fastai','distill','interconnects','jmlr','ieee','sciencedaily','mistral','perplexity','langchain','databricks','cohere','openai','batch','msr','mit','bair']);
    if (dateStr && !EVERGREEN.has(src)) {
      try {
        const age = Date.now() - new Date(dateStr).getTime();
        const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
        if (age > THIRTY_DAYS) return false;
      } catch (e) {}
    }
    return true;
  }

  function parseRSS(xml, src, maxItems = 10) {
    try {
      const doc = new DOMParser().parseFromString(xml, 'text/xml');
      const items = Array.from(doc.querySelectorAll('item, entry'));
      const results = [];
      for (const item of items) {
        const title = (item.querySelector('title')?.textContent || '').trim();
        const rawDesc = item.querySelector('description, summary, content')?.textContent || '';
        const desc = clip(rawDesc.replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/gi, ' ').trim(), 220);
        const link = item.querySelector('link')?.textContent?.trim()
          || item.querySelector('link')?.getAttribute('href')?.trim() || '';
        const pubDate = item.querySelector('pubDate, published, updated')?.textContent?.trim() || '';
        if (!title || !link) continue;
        if (!passesQualityCheck(title, desc, pubDate, src)) continue;
        if (src !== 'arxiv' && !AI_RELEVANCE.test(title) && !AI_RELEVANCE.test(desc)) continue;
        if (SPAM_NEG.test(title + ' ' + desc)) continue;
        results.push({ src, title, url: link, date: pubDate.slice(0, 16), ts: parseTs(pubDate),
          desc, image: extractImage(item), topic: classifyTopic(title, desc) });
        if (results.length >= maxItems) break;
      }
      return results;
    } catch (e) { return []; }
  }

  // ── SOURCE HEALTH ─────────────────────────────────────
  const SOURCE_STATUS = {};
  function _failStore() { try { return JSON.parse(localStorage.getItem('pai_srcfail') || '{}'); } catch (e) { return {}; } }
  function isSourceSkipped(src) {
    const f = _failStore()[src];
    return !!(f && f.n >= 3 && (Date.now() - f.at) < 6 * 3600 * 1000);
  }
  function recordSource(src, ok) {
    SOURCE_STATUS[src] = ok ? 'ok' : 'fail';
    const store = _failStore();
    if (ok) { delete store[src]; }
    else { const f = store[src] || { n: 0 }; f.n = (f.n || 0) + 1; f.at = Date.now(); store[src] = f; }
    try { localStorage.setItem('pai_srcfail', JSON.stringify(store)); } catch (e) {}
  }

  // ── PROXY RACE ────────────────────────────────────────
  async function fetchWithProxyRace(feedUrl) {
    const isArxiv = feedUrl.includes('arxiv.org');
    const fetchers = [
      async () => {
        const ctrl = new AbortController();
        setTimeout(() => ctrl.abort(), 6000);
        try {
          const r = await fetch(`/rss-proxy?url=${encodeURIComponent(feedUrl)}`, { signal: ctrl.signal });
          if (r.ok) { const t = await r.text(); if (t && t.length > 100) return t; }
        } catch (e) {}
        return null;
      },
      ...(isArxiv ? [async () => {
        const exportUrl = feedUrl.replace('rss.arxiv.org', 'export.arxiv.org');
        const ctrl = new AbortController();
        setTimeout(() => ctrl.abort(), 6000);
        const r = await fetch(exportUrl, { signal: ctrl.signal });
        return r.ok ? r.text() : null;
      }] : []),
    ];
    const results = await Promise.allSettled(fetchers.map(f => f()));
    for (const r of results) {
      const val = r.status === 'fulfilled' ? r.value : null;
      if (val && val.length > 200 && (val.includes('<item') || val.includes('<entry') || val.includes('<?xml'))) return val;
    }
    return null;
  }

  // ── FETCH ONE RSS FEED ────────────────────────────────
  async function fetchRSS(feedUrl, src, maxItems = 10, ttl = CACHE_TTL_NEWS) {
    const cacheKey = src + '_' + feedUrl.slice(-20).replace(/[^a-z0-9]/gi, '_');
    const cached = cacheGet(cacheKey, ttl);
    if (cached) { recordSource(src, true); return cached; }
    if (isSourceSkipped(src)) return [];
    try {
      const xml = await fetchWithProxyRace(feedUrl);
      if (xml) {
        const results = parseRSS(xml, src, maxItems);
        if (results.length > 0) { cacheSet(cacheKey, results, ttl); recordSource(src, true); return results; }
      }
    } catch (e) {}
    recordSource(src, false);
    return [];
  }

  // ── FETCH: HACKER NEWS ────────────────────────────────
  async function legacyFetchHN() {
    const cached = cacheGet('hn', CACHE_TTL_NEWS);
    if (cached) return cached;
    const res = await fetch('https://hacker-news.firebaseio.com/v0/topstories.json');
    const ids = (await res.json()).slice(0, 60);
    const batches = [ids.slice(0, 20), ids.slice(20, 40), ids.slice(40, 60)];
    const items = [];
    for (const batch of batches) {
      const fetched = await Promise.all(
        batch.map(id => fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`).then(r => r.json()).catch(() => null))
      );
      items.push(...fetched.filter(Boolean));
    }
    const aiKw = /\b(AI|LLM|GPT|claude|gemini|llama|transformer|machine learning|deep learning|neural|openai|anthropic|mistral|diffusion|RAG|fine.tun|model|agent|chatbot|copilot|inference|embedding)\b/i;
    const result = items
      .filter(i => i && i.title && (aiKw.test(i.title) || aiKw.test(i.text || '')))
      .slice(0, 7)
      .map(i => ({ src: 'hn', title: i.title, url: i.url || `https://news.ycombinator.com/item?id=${i.id}`,
        time: i.time, ts: (i.time ? i.time * 1000 : 0), score: i.score, image: '',
        topic: classifyTopic(i.title, i.text || ''),
        desc: i.text ? clip(i.text.replace(/<[^>]+>/g, ''), 200) : '' }));
    if (result.length) cacheSet('hn', result, CACHE_TTL_NEWS);
    return result;
  }

  // ── FETCH: NEWS RSS (same 9 sources as the live site) ─
  async function legacyFetchTech() {
    const feeds = [
      { url: 'https://huggingface.co/blog/feed.xml',                          src: 'hf' },
      { url: 'https://techcrunch.com/category/artificial-intelligence/feed/', src: 'tc' },
      { url: 'https://feeds.arstechnica.com/arstechnica/technology-lab',      src: 'ars' },
      { url: 'https://openai.com/news/rss.xml',                               src: 'openai' },
      { url: 'https://www.marktechpost.com/feed/',                            src: 'marktechpost' },
      { url: 'https://research.google/blog/rss/',                             src: 'google' },
      { url: 'https://news.mit.edu/rss/topic/artificial-intelligence2',      src: 'mit' },
    ];
    const settled = await Promise.allSettled(feeds.map(f => fetchRSS(f.url, f.src, 8, CACHE_TTL_NEWS)));
    const results = [];
    settled.forEach(r => { if (r.status === 'fulfilled') results.push(...r.value); });
    return results;
  }

  // ── FETCH: EXPLAINER BLOGS (Learn) ────────────────────
  const BLOG_FEEDS = [
    { url: 'https://towardsdatascience.com/feed/',         src: 'tds' },
    { url: 'https://research.google/blog/rss/',            src: 'google' },
    { url: 'https://huggingface.co/blog/feed.xml',         src: 'hf' },
    { url: 'https://www.fast.ai/index.xml',                src: 'fastai' },
    { url: 'https://interconnects.ai/feed',                src: 'interconnects' },
    { url: 'https://www.microsoft.com/en-us/research/feed/', src: 'msr' },
    { url: 'https://bair.berkeley.edu/blog/feed.xml',      src: 'bair' },
  ];
  async function legacyFetchBlogs() {
    const settled = await Promise.allSettled(BLOG_FEEDS.map(f => fetchRSS(f.url, f.src, 6, CACHE_TTL_BLOGS)));
    const out = [];
    settled.forEach(r => { if (r.status === 'fulfilled') out.push(...r.value); });
    const seen = new Set();
    return out.filter(a => { if (seen.has(a.url)) return false; seen.add(a.url); return true; })
      .sort((a, b) => storyMs(b) - storyMs(a));
  }

  // ── FETCH: PAPERS (arXiv) ─────────────────────────────
  const ARXIV_FEEDS = {
    'all':   'https://rss.arxiv.org/rss/cs.AI+cs.LG+cs.CL+cs.CV',
    'cs.AI': 'https://rss.arxiv.org/rss/cs.AI',
    'cs.LG': 'https://rss.arxiv.org/rss/cs.LG',
    'cs.CL': 'https://rss.arxiv.org/rss/cs.CL',
    'cs.CV': 'https://rss.arxiv.org/rss/cs.CV',
  };
  const PAPER_CAT_MAP = {
    'cs.AI': { label: 'AI',               cls: 'cat-llm' },
    'cs.LG': { label: 'Machine Learning', cls: 'cat-ml' },
    'cs.CL': { label: 'NLP / LLM',        cls: 'cat-nlp' },
    'cs.CV': { label: 'Computer Vision',  cls: 'cat-cv' },
    'cs.RO': { label: 'Robotics',         cls: 'cat-rl' },
    'cs.NE': { label: 'Neural Nets',      cls: 'cat-ai' },
  };
  // arXiv API endpoint — primary source. The RSS feeds above are empty on
  // weekends (<skipDays> Sat/Sun), which silently emptied the Research tab;
  // the API returns the latest papers every day. RSS kept as a fallback.
  const ARXIV_Q = 'sortBy=submittedDate&sortOrder=descending&max_results=40';
  const ARXIV_API = {
    'all':   'https://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.LG+OR+cat:cs.CL+OR+cat:cs.CV&' + ARXIV_Q,
    'cs.AI': 'https://export.arxiv.org/api/query?search_query=cat:cs.AI&' + ARXIV_Q,
    'cs.LG': 'https://export.arxiv.org/api/query?search_query=cat:cs.LG&' + ARXIV_Q,
    'cs.CL': 'https://export.arxiv.org/api/query?search_query=cat:cs.CL&' + ARXIV_Q,
    'cs.CV': 'https://export.arxiv.org/api/query?search_query=cat:cs.CV&' + ARXIV_Q,
  };
  // Fetch + parse one arXiv feed URL (RSS <item> or Atom <entry>). No cache.
  async function fetchPapersFromUrl(feedUrl) {
    const xml = await fetchWithProxyRace(feedUrl);
    if (!xml) return [];
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    // arXiv serves RSS (<item>) but the API serves Atom (<entry>) — handle both
    // so a feed-format change never empties the Research tab.
    let nodes = Array.from(doc.querySelectorAll('item'));
    if (!nodes.length) nodes = Array.from(doc.querySelectorAll('entry'));
    return nodes.slice(0, 30).map(item => {
      const title = (item.querySelector('title')?.textContent || '').replace(/\[.*?\]/g, '').replace(/\s+/g, ' ').trim();
      // RSS: <link>url</link>; Atom: <link href="url"/>; fallback to <id>
      let link = (item.querySelector('link')?.textContent || '').trim();
      if (!link) { const la = item.querySelector('link'); link = (la && la.getAttribute('href')) || ''; }
      if (!link) link = (item.querySelector('id')?.textContent || '').trim();
      const descRaw = item.querySelector('description')?.textContent
        || item.querySelector('summary')?.textContent
        || item.querySelector('content')?.textContent || '';
      const desc = descRaw.replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/gi, ' ').trim().slice(0, 300) + '…';
      const rawCats = Array.from(item.querySelectorAll('category')).map(c => (c.getAttribute('term') || c.textContent || '').trim());
      const catMatch = rawCats.find(c => PAPER_CAT_MAP[c]) || rawCats[0] || 'cs.AI';
      const catInfo = PAPER_CAT_MAP[catMatch] || { label: catMatch, cls: 'cat-llm' };
      const authors = (item.querySelector('author name')?.textContent || item.querySelector('author')?.textContent || 'arXiv').replace(/\s+/g, ' ').trim();
      const pubDate = (item.querySelector('pubDate')?.textContent || item.querySelector('published')?.textContent || item.querySelector('updated')?.textContent || '').slice(0, 16);
      return { title, url: link, desc, cat: catInfo.label, cls: catInfo.cls, authors: authors || 'arXiv', date: pubDate, src: 'arxiv' };
    }).filter(p => p.title && p.url);
  }
  async function legacyFetchPapers(cat = 'all') {
    const cKey = 'papers_' + cat;
    const cached = cacheGet(cKey, CACHE_TTL_PAPERS);
    if (cached) return cached;
    // API first (every day), RSS feed as fallback only.
    for (const feedUrl of [ARXIV_API[cat] || ARXIV_API['all'], ARXIV_FEEDS[cat] || ARXIV_FEEDS['all']]) {
      const results = await fetchPapersFromUrl(feedUrl);
      if (results.length) { cacheSet(cKey, results, CACHE_TTL_PAPERS); return results; }
    }
    return [];
  }

  // ── PUBLIC FETCHERS — aggregated payload first, legacy fallback ──
  async function fetchHN() {
    const p = await loadPayload();
    if (p) return (p.news || []).filter(s => s.src === 'hn');
    return legacyFetchHN();
  }
  async function fetchTech() {
    const p = await loadPayload();
    if (p) return (p.news || []).filter(s => s.src !== 'hn');
    return legacyFetchTech();
  }
  async function fetchBlogs() {
    const p = await loadPayload();
    if (p && p.blogs && p.blogs.length) return p.blogs.slice().sort((a, b) => storyMs(b) - storyMs(a));
    return legacyFetchBlogs();
  }
  async function fetchPapers(cat = 'all') {
    const p = await loadPayload();
    if (p && p.papers && p.papers.length) {
      if (cat === 'all') return p.papers;
      const info = PAPER_CAT_MAP[cat];
      const want = info ? info.label : cat;
      const hits = p.papers.filter(x => x.cat === want);
      if (hits.length >= 3) return hits;
    }
    return legacyFetchPapers(cat);
  }

  // ── SOURCE METADATA ───────────────────────────────────
  const SRC_LABEL = {
    hn: 'Hacker News', arxiv: 'arXiv', tc: 'TechCrunch', mit: 'MIT News', wired: 'Wired',
    deepmind: 'DeepMind', openai: 'OpenAI', gradient: 'The Gradient', tds: 'Towards Data Science',
    analytics: 'Analytics Insight', venturebeat: 'VentureBeat', ars: 'Ars Technica', google: 'Google AI',
    anthropic: 'Anthropic', hf: 'Hugging Face', metaai: 'Meta AI', perplexity: 'Perplexity',
    mistral: 'Mistral AI', cohere: 'Cohere', databricks: 'Databricks', langchain: 'LangChain',
    wandb: 'Weights & Biases', fastai: 'fast.ai', distill: 'Distill', interconnects: 'Interconnects',
    marktechpost: 'MarkTechPost', uniteai: 'Unite.AI', msr: 'Microsoft Research', bair: 'Berkeley AI',
  };
  const SRC_DOMAIN = {
    hn: 'ycombinator.com', arxiv: 'arxiv.org', tc: 'techcrunch.com', openai: 'openai.com',
    google: 'research.google', ars: 'arstechnica.com', hf: 'huggingface.co', anthropic: 'anthropic.com',
    gradient: 'thegradient.pub', tds: 'towardsdatascience.com', fastai: 'fast.ai', distill: 'distill.pub',
    langchain: 'langchain.dev', interconnects: 'interconnects.ai', marktechpost: 'marktechpost.com',
    analytics: 'analyticsinsight.net', databricks: 'databricks.com', cohere: 'cohere.com',
    venturebeat: 'venturebeat.com', mistral: 'mistral.ai', perplexity: 'perplexity.ai', bair: 'bair.berkeley.edu',
  };
  const SRC_COLOR = {
    arxiv: '#b31b1b', hn: '#ff6600', tc: '#0a9e01', openai: '#10a37f', google: '#4285f4',
    ars: '#ff4e00', hf: '#ff9d00', anthropic: '#d97757', gradient: '#5b21b6', tds: '#334155',
    fastai: '#7c3aed', distill: '#ef4444', langchain: '#1c8a76', interconnects: '#2563eb',
    marktechpost: '#0ea5e9', analytics: '#a16207', databricks: '#ff3621', cohere: '#39594d',
    venturebeat: '#d6482b', mistral: '#fa520f', perplexity: '#20808d', bair: '#003262',
  };
  function srcLabel(src) {
    const p = getPayloadSync();
    if (p && p.sources && p.sources[src]) return p.sources[src].label;
    return SRC_LABEL[src] || (src ? src.charAt(0).toUpperCase() + src.slice(1) : 'Source');
  }
  function srcColor(src) {
    const p = getPayloadSync();
    if (p && p.sources && p.sources[src]) return p.sources[src].color;
    return SRC_COLOR[src] || '#5f6368';
  }
  function srcFavicon(src, urlGuess) {
    const p = getPayloadSync();
    const meta = p && p.sources && p.sources[src];
    const dom = (meta && meta.domain) || SRC_DOMAIN[src] || (urlGuess ? domainOf(urlGuess) : '');
    return dom ? `https://www.google.com/s2/favicons?domain=${dom}&sz=64` : '';
  }

  // ── SMALL UTILITIES ───────────────────────────────────
  function storyMs(s) {
    if (!s) return 0;
    if (s.ts && s.ts > 1e11) return s.ts;
    if (s.ts) return s.ts * 1000;
    if (s.time) return s.time * 1000;
    if (s.date) { const t = Date.parse(s.date); return Number.isFinite(t) ? t : 0; }
    return 0;
  }
  function timeAgo(ms) {
    if (!ms) return '';
    const s = Math.floor((Date.now() - ms) / 1000);
    if (s < -600) return ''; // dated in the future (bad feed date): show no time rather than "just now"
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) { const h = Math.floor(s / 3600); return h === 1 ? '1 hour ago' : h + ' hours ago'; }
    const d = Math.floor(s / 86400);
    return d === 1 ? 'Yesterday' : d + ' days ago';
  }
  function domainOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }
  function summarizeContent(text, maxWords = 80) {
    if (!text) return '';
    const clean = text.replace(/<[^>]+>/g, ' ').replace(/https?:\/\/\S+/g, '')
      .replace(/&[a-z#0-9]+;/gi, ' ').replace(/\[.*?\]/g, '').replace(/\s+/g, ' ').trim();
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) return clean;
    return words.slice(0, maxWords).join(' ') + '…';
  }
  // Reader-facing names for the topic tags (Dec 2026 review): the stored tag
  // stays the same, only the words readers see change.
  const TOPIC_LABEL = {
    LLMs: 'AI models', Agents: 'AI assistants', Business: 'Business and money', Tools: 'Tools and apps',
    Policy: 'Rules and safety', Security: 'Scams and security', Science: 'Health and science',
    Research: 'Research', Vision: 'Images, video and voice', Robotics: 'Robots', General: 'AI news',
  };
  function topicLabel(t) { return TOPIC_LABEL[t] || t || ''; }
  // ── story rules from the round 2 test (15 Dec 2026) ────────────────────────
  // Kept word for word in step with deckRules in functions/lib/deck.js.
  // promo:  a company's own customer story, holiday or gift post, or a "best
  //         tools" list. These are adverts, not news, so they go last and never lead.
  // jargon: a specialist story full of model sizes and benchmarks. The cards
  //         leave it out.
  // past:   a story that led one of the last two issues moves below the top 10.
  const VENDOR_BLOGS = ['databricks', 'cohere', 'langchain', 'mistral', 'perplexity'];
  const PROMO_URL = /\/(customer-stories|customers|case-stud(y|ies)|success-stories|events?|webinars?)\//i;
  const PROMO_TEXT = /\b(holiday|festive|christmas|santa|elf|elves|gift guide|season'?s greetings|customer story|case study|webinar|join us at|register now)\b|^(the )?(\d+ )?best\b.{0,40}\b(platforms|tools|apps|providers|services|software)\b|^top \d+\b/i;
  const JARGON = /\b\d+(\.\d+)?\s?[bmt]\b(?! ?(dollars|users|people))|\bparameters?\b|\bmoe\b|mixture[- ]of[- ]experts|\bbenchmarks?\b|\bsota\b|\blora\b|quantiz|\bfine-?tun|\btokens? per second\b|\bablation|\binference (latency|throughput)\b/i;
  function isPromo(s) {
    if (!s) return false;
    if (VENDOR_BLOGS.includes(s.src)) return true;
    return PROMO_URL.test(s.url || '') || PROMO_TEXT.test(String(s.orig || s.title || '')) || PROMO_TEXT.test(String(s.desc || '').slice(0, 200));
  }
  function isJargon(s) {
    const t = String(s.orig || s.title || '') + ' ' + String(s.desc || '');
    return (t.match(new RegExp(JARGON.source, 'gi')) || []).length >= 2;
  }
  // dev:    a story only software developers follow (a code library or tool
  //         release, a GitHub project, a "ranking of N" list). It goes after
  //         the everyday stories, just before the adverts (18 Dec 2026).
  // thin:   a story with no 60-word brief whose blurb is a teaser or stops
  //         mid-sentence waits behind the stories that have one, until its
  //         brief is written (18 Dec 2026). Only when some story has a brief.
  const DEV_URL = /^https?:\/\/(www\.)?(github\.com|gitlab\.com|huggingface\.co|pypi\.org|npmjs\.com|crates\.io)\//i;
  const DEV_HEAD = /\branking of \d+\b|\b(ranking|ranked|leaderboard)\b.{0,40}\b(models|llms|tools|agents)\b|\bleaderboard\b|\bv?\d+\.\d+\.\d+\b/i;
  const DEV_TEXT = /\b(sdk|apis?|cli|repo|repository|github|open[- ]source|library|libraries|framework|python|typescript|javascript|rust|golang|java|jvm|kotlin|npm|pip|compiler|runtime|type[- ]?safe|type checking|kubernetes|docker|devops|codebase|pull requests?|developers?|programmers?|coding agents?|dev tools?|endpoints?|long[- ]term support|self[- ]host\w*|open[- ]weights?|sandbox(ed)?)\b/gi;
  const DEV_SRC = ['marktechpost'];
  // 20 Dec review: a company's "how we built it" engineering post is developer reading.
  const HOW_WE = /\bhow we (built|made|scaled|designed|trained)\b|\/how-we-(built|made|scaled|designed|trained)\b/i;
  const TEASER = /\b(read more|continue reading|click here|find out (more|how|why|what)|here'?s (what|how|why)|subscribe to)\b|(\u2026|\.\.\.)\s*\]?\s*$/i;
  function isDev(s) {
    if (!s) return false;
    const head = String(s.orig || '') + ' ' + String(s.title || '');
    if (DEV_URL.test(s.url || '') || DEV_HEAD.test(head) || HOW_WE.test(head + ' ' + (s.url || ''))) return true;
    // a developer-news site counts once, and so does a version number in the headline
    const hits = ((head + ' ' + String(s.desc || '')).match(DEV_TEXT) || []).length
      + (DEV_SRC.includes(s.src) ? 2 : 0) + (/\b\d+\.\d{1,2}\b(?!%)/.test(head) ? 1 : 0);
    return hits >= 3;
  }
  function isThin(s) {
    if (!s || s.brief) return false;
    const d = String(s.desc || '').replace(/\s+/g, ' ').trim();
    return TEASER.test(d) || !/[.!?"\u201d)]$/.test(d) || d.split(' ').filter(Boolean).length < 20;
  }
  // ── 20 Dec review (Pradeep picked all 13 fixes) ───────────────────────────
  // podcast: a podcast or show episode. It is not news, so it never sits in
  //          the top 10, and its card says Podcast.
  // opinion: one writer's view (a column, review or essay). Its card says Opinion.
  // company: a company's own blog post. Its card says From the company.
  // maker:   the company a story is about. No company gets more than 2 of the
  //          top 10 (on 20 Dec, 4 of the first 6 cards were about OpenAI).
  // stale:   a story more than 2 days old never sits in the top 10.
  // sources: news that several outlets covered comes before news only one has.
  // promo:   adverts and customer stories leave the cards (Deep dives keeps them).
  const PODCAST = /\/(podcasts?|episodes?)\/|\b(podcast|vergecast)\b|\bepisode \d+\b/i;
  const OPINION_URL = /\/(opinions?|columns?|editorials?|commentary|op-?eds?|essays?)\//i;
  const OPINION_HEAD = /^(opinion|op-ed|column|analysis|commentary|essay)\s*[:|-]|^(of course|why (we|you|i)\b|stop |it'?s time|we need|the case (for|against)|in defen[cs]e of|i (tried|used|asked|spent|tested)\b)/i;
  const COMPANY_SRC = ['openai', 'google', 'deepmind', 'anthropic', 'metaai', 'msr', 'hf', 'databricks', 'cohere', 'langchain', 'mistral', 'perplexity', 'wandb'];
  const NEWS_OUTLETS = ['tc', 'verge', 'venturebeat', 'ars', 'marktechpost', 'analytics', 'mit'];
  const SRC_MAKER = { openai: 'openai', google: 'google', deepmind: 'google', anthropic: 'anthropic', metaai: 'meta', msr: 'microsoft' };
  const MAKERS = [
    ['openai', /\b(openai|chatgpt|sora|gpt-?\d[\w.]*|codex|sam altman)\b/i],
    ['google', /\b(google|gemini|deepmind|alphabet|sundar pichai|waymo)\b/i],
    ['anthropic', /\b(anthropic|claude)\b/i],
    ['meta', /\b(meta|llama|zuckerberg)\b/i],
    ['microsoft', /\b(microsoft|copilot|satya nadella)\b/i],
    ['apple', /\b(apple|siri|iphone|tim cook)\b/i],
    ['amazon', /\b(amazon|aws|alexa)\b/i],
    ['nvidia', /\b(nvidia|jensen huang)\b/i],
    ['xai', /\b(xai|grok)\b/i],
  ];
  function isPodcast(s) {
    if (!s) return false;
    return s.kind === 'podcast' || PODCAST.test(String(s.url || '')) || PODCAST.test(String(s.orig || '') + ' ' + String(s.title || ''));
  }
  function storyKind(s) {
    if (!s) return '';
    if (isPodcast(s)) return 'podcast';
    if (s.kind === 'opinion' || OPINION_URL.test(String(s.url || '')) || OPINION_HEAD.test(String(s.orig || s.title || ''))) return 'opinion';
    // nav review (20 Dec): a news outlet's story is never a company's own post,
    // even when the AI tag says so (The Verge's OpenAI maths story was labelled one)
    if (COMPANY_SRC.includes(s.src) || (s.kind === 'company' && !NEWS_OUTLETS.includes(s.src))) return 'company';
    return '';
  }
  function makerOf(s) {
    if (!s) return '';
    if (SRC_MAKER[s.src]) return SRC_MAKER[s.src];
    const head = String(s.title || '') + ' ' + String(s.orig || '');
    for (const [name, re] of MAKERS) { if (re.test(head)) return name; }
    return '';
  }
  function capMakers(list, size, most) {
    const top = [], over = [], per = {};
    for (const s of list) {
      const m = makerOf(s);
      if (top.length >= size || (m && (per[m] || 0) >= most)) { over.push(s); continue; }
      if (m) per[m] = (per[m] || 0) + 1;
      top.push(s);
    }
    return { top, over };
  }
  function byCoverage(list, tier) {
    if (list.length < 3) return list;
    const one = s => (s.also && s.also.length ? 0 : 1);
    const rest = list.slice(1).map((s, i) => [s, i]).sort((a, b) => (tier(a[0]) - tier(b[0])) || (one(a[0]) - one(b[0])) || (a[1] - b[1])).map(x => x[0]);
    return [list[0]].concat(rest);
  }
  function isStale(s, now) {
    // nav review (20 Dec): read the date too, as the rest of the deck does; a
    // story with only a date string was never counted as old
    const t = storyMs(s);
    return !!t && now - t > 48 * 36e5;
  }
  function deckRules(out, pastLeads, tier, now) {
    now = now || Date.now();
    const norm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const past = (pastLeads || []).map(norm).filter(Boolean);
    const ledBefore = s => past.includes(norm(s.title)) || (s.orig && past.includes(norm(s.orig)));
    let list = out.filter(s => s && !(tier(s) >= 2 && isJargon(s)));
    list = list.filter(s => !isPromo(s));
    const dev = list.filter(isDev);
    list = list.filter(s => !isDev(s));
    const briefs = list.some(s => s.brief);
    const thin = briefs ? list.filter(isThin) : [];
    list = list.filter(s => !thin.includes(s));
    const before = list.filter(ledBefore);
    list = list.filter(s => !ledBefore(s));
    const pods = list.filter(isPodcast);
    list = list.filter(s => !isPodcast(s));
    const old = list.filter(s => isStale(s, now));
    const capped = capMakers(byCoverage(list.filter(s => !old.includes(s)), tier), 10, 2);
    list = capped.top;
    // a quiet day: older stories, then a third story about one company, fill
    // the top 10 only when there are too few new ones
    // nav review (20 Dec): only stories from the last 3 days fill a quiet day
    const near = old.filter(s => now - storyMs(s) <= 72 * 36e5);
    while (list.length < 10 && near.length) { const x = near.shift(); old.splice(old.indexOf(x), 1); list.push(x); }
    // older stories come after the day's own, and yesterday's lead still stays below card 10
    list = list.concat(capped.over, old);
    const cut = Math.min(10, list.length);
    return list.slice(0, cut).concat(before, list.slice(cut), pods, thin, dev);
  }

  function rankStories(stories, popular, opts) {
    const pop = popular || {};
    const o = opts || {};
    // Everyday stories first (Dec 2026 review): the server scores how easily a
    // non-expert reader gets each story (ez 1–5). 4–5 lead, then 3 or unscored,
    // then the specialist ones; reads and time decide within each group.
    // Round 3 (14 Dec 2026): a story the AI pass could not put into plain words
    // (no plain headline and no "why it matters" line) goes behind all of them.
    const plain = s => !!(s.why || s.orig);
    const tier = s => (!plain(s) ? 3 : s.ez >= 4 ? 0 : (s.ez === 3 || !s.ez) ? 1 : 2);
    const sorted = stories.filter(s => !/^(show|ask|tell) hn\b/i.test(s.title || '')).sort((a, b) => {
      const ta = tier(a), tb = tier(b);
      if (ta !== tb) return ta - tb;
      const pa = pop[a.url] || 0, pb = pop[b.url] || 0;
      if (pb !== pa) return pb - pa;
      return storyMs(b) - storyMs(a);
    });
    // Editorial pick rule (Dec 2026): no single source gets more than 2 of the
    // top 10. Overflow moves just below the top 10, in the same order.
    const top = [], rest = [], per = {};
    sorted.forEach(s => {
      const k = s.src || '';
      if (top.length < 10 && (per[k] || 0) < 2) { top.push(s); per[k] = (per[k] || 0) + 1; }
      else rest.push(s);
    });
    let out = top.concat(rest);
    if (!o.deck) {
      // The day's top story (marked by the server: most sources covering it) leads.
      const ti = out.findIndex(s => s && s.top);
      if (ti > 0) out.unshift(out.splice(ti, 1)[0]);
      return out;
    }
    // Swipe deck (round 3, 14 Dec 2026):
    // 1. Fresh everyday stories (last 2 days) first; everyday stories older than
    //    that follow under "Earlier this week"; specialist and unplain stories
    //    last. At least 6 cards stay in the fresh group.
    const now = Date.now(), FRESH = 48 * 36e5;
    const isFresh = s => { const ms = storyMs(s); return !ms || now - ms <= FRESH; };
    out.forEach(s => { if (s) s.earlier = false; });
    const easy = out.filter(s => tier(s) <= 1), hard = out.filter(s => tier(s) > 1);
    const fresh = easy.filter(isFresh), old = easy.filter(s => !isFresh(s));
    while (fresh.length < 6 && old.length) fresh.push(old.shift());
    old.forEach(s => { s.earlier = true; });
    out = fresh.concat(old, hard);
    // 2. The server's top story leads, unless it already led an earlier issue
    //    or is more than a day and a half old; then the first fresh everyday
    //    story leads and the top story keeps its place.
    const norm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const past = (o.pastLeads || []).map(norm).filter(Boolean);
    const ti = out.findIndex(s => s && s.top);
    if (ti >= 0) {
      const t = out[ti];
      const ledBefore = past.includes(norm(t.title)) || (t.orig && past.includes(norm(t.orig)));
      const stale = storyMs(t) && now - storyMs(t) > 36 * 36e5;
      // round 2 test (15 Dec): a specialist or unplain top story doesn't lead
      if (!ledBefore && !stale && tier(t) <= 1) { out.splice(ti, 1); out.unshift(t); t.earlier = false; }
    }
    out = deckRules(out, o.pastLeads, tier, now);
    // The server works out the same order once (functions/lib/deck.js) and
    // saves it as deckOrder, so the cards, "Today in 60 seconds" and the issue
    // page agree. Follow it when the feed has it; stories it doesn't list keep
    // the order above, after the listed ones.
    try {
      const p = getPayloadSync();
      const order = p && Array.isArray(p.deckOrder) ? p.deckOrder : null;
      if (order && order.length) {
        const pos = {}; order.forEach((u, i) => { pos[u] = i; });
        const listed = out.filter(s => s && pos[s.url] !== undefined).sort((a, b) => pos[a.url] - pos[b.url]);
        const other = out.filter(s => !(s && pos[s.url] !== undefined));
        if (listed.length >= 3) out = listed.concat(other);
      }
    } catch (e) {}
    return out;
  }

  // ── COUNTERS (/stats Cloudflare KV) ───────────────────
  async function syncStats() {
    try {
      const already = sessionStorage.getItem('pai_visit_sent');
      const r = await fetch('/stats', already ? { method: 'GET' } : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'visit', visit: true }),
      });
      const data = await r.json();
      if (!already) sessionStorage.setItem('pai_visit_sent', '1');
      return (data && !data.offline) ? data : null;
    } catch (e) { return null; }
  }
  function bumpReadCount(url) {
    try {
      fetch('/stats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'read', read: url || true }) }).catch(() => {});
    } catch (e) {}
  }
  // Funnel events (review #10) — fire-and-forget named counters.
  // Read back with GET /stats?events=YYYY-MM-DD.
  function event(name) {
    try {
      fetch('/stats', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'event', name }) }).catch(() => {});
    } catch (e) {}
  }
  async function subscribe(email, frequency) {
    const r = await fetch('/subscribe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(frequency ? { email, frequency } : { email }),
    });
    return r.json();
  }

  // ── EXPORT ────────────────────────────────────────────
  window.PAI = {
    fetchHN, fetchTech,
    fetchArxiv: () => fetchPapers('all'),
    fetchBlogs, fetchPapers,
    loadPayload, getSummary, getMeta,
    srcLabel, srcColor, srcFavicon, classifyTopic,
    storyMs, timeAgo, domainOf, summarizeContent, rankStories, topicLabel, storyKind,
    syncStats, bumpReadCount, subscribe, event,
  };
})();
