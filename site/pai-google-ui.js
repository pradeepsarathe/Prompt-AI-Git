/* ════════════════════════════════════════════════════════════════════
   PromptAI — Google-style UI layer
   Renders the live feeds (window.PAI) into the briefing shell.
   Account / sign-in sheet lives in pai-account.js (loaded after this).
   ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const P = window.PAI;

  // ── STATE ─────────────────────────────────────────────
  let _news = [], _papers = [], _blogs = [], _popular = {}, _leadUrl = '', _deckUrls = [];
  let _loaded = { news: false, research: false, deepdives: false };
  let _newsTopic = 'All', _researchCat = 'all', _toolCat = 'all';
  let _view = 'home', _query = '', _prevView = 'home';
  const PAGE = { news:8, research:8, deepdives:8, tools:6 };
  let _limit = { news:PAGE.news, research:PAGE.research, deepdives:PAGE.deepdives, tools:PAGE.tools };

  // ── TOOLS DATA — loaded from tools.json (R35); this list is the
  //    embedded fallback for previews / cache misses. Each tool may carry
  //    `aff` (a ready affiliate URL) — otherwise links get ?ref=promptai (R43).
  let TOOLS = [
    { url:'https://claude.ai', dom:'claude.ai', name:'Claude (Anthropic)', desc:'Advanced reasoning, coding, analysis and long-context understanding.', cat:'llm', tag:'LLM', access:'both' },
    { url:'https://chatgpt.com', dom:'openai.com', name:'ChatGPT (OpenAI)', desc:'Multimodal assistant for text, images, voice and real-time tasks.', cat:'llm', tag:'LLM', access:'both' },
    { url:'https://gemini.google.com', dom:'gemini.google.com', name:'Gemini (Google)', desc:"Google's multimodal model with deep Workspace and search integration.", cat:'llm', tag:'LLM', access:'both' },
    { url:'https://www.perplexity.ai', dom:'perplexity.ai', name:'Perplexity', desc:'Answer engine that cites live sources for grounded research.', cat:'llm', tag:'LLM', access:'both' },
    { url:'https://github.com/features/copilot', dom:'github.com', name:'GitHub Copilot', desc:'AI pair programmer integrated into VS Code, JetBrains and more.', cat:'code', tag:'Coding', access:'paid' },
    { url:'https://grok.com/product/build', dom:'grok.com', name:'Grok Build (formerly Cursor)', desc:'SpaceX\'s AI code editor, formerly Cursor: run coding agents across your repos next to the editor.', cat:'code', tag:'Coding', access:'both' },
    { url:'https://replit.com', dom:'replit.com', name:'Replit Agent', desc:'Cloud IDE that builds and deploys full apps from a prompt.', cat:'code', tag:'Coding', access:'both' },
    { url:'https://www.midjourney.com', dom:'midjourney.com', name:'Midjourney', desc:'State-of-the-art text-to-image generation with photorealistic quality.', cat:'image', tag:'Image AI', access:'paid' },
    { url:'https://openai.com/index/introducing-chatgpt-images-2-5/', dom:'openai.com', name:'ChatGPT Images (OpenAI)', desc:"OpenAI's image model inside ChatGPT: edits only what you ask and keeps faces in reference photos recognisable.", cat:'image', tag:'Image AI', access:'both' },
    { url:'https://stability.ai', dom:'stability.ai', name:'Stable Diffusion', desc:'Open-weights image generation you can run and fine-tune locally.', cat:'image', tag:'Image AI', access:'free' },
    { url:'https://huggingface.co', dom:'huggingface.co', name:'Hugging Face', desc:'The hub for open models, datasets and ML demos.', cat:'data', tag:'Models & data', access:'free' },
    { url:'https://docs.databricks.com/en/generative-ai/agent-bricks.html', dom:'databricks.com', name:'Databricks Agent Bricks', desc:'Build, deploy and govern AI agents on your company data inside Databricks.', cat:'data', tag:'Data platform', access:'paid' },
    { url:'https://www.notion.so/product/ai', dom:'notion.so', name:'Notion AI', desc:'AI-enhanced workspace for notes, docs, wikis and project management.', cat:'productivity', tag:'Productivity', access:'both' },
    { url:'https://gamma.app', dom:'gamma.app', name:'Gamma', desc:'Generate polished decks, docs and sites from a single prompt.', cat:'productivity', tag:'Productivity', access:'both' },
    { url:'https://otter.ai', dom:'otter.ai', name:'Otter.ai', desc:'Live meeting transcription, summaries and action items.', cat:'productivity', tag:'Productivity', access:'both' },
    { url:'https://elevenlabs.io', dom:'elevenlabs.io', name:'ElevenLabs', desc:'Lifelike AI voice generation, dubbing and text-to-speech.', cat:'productivity', tag:'Productivity', access:'both' },
  ];
  const ACCESS = { free:{c:'free',t:'Free'}, both:{c:'both',t:'Free + Paid'}, paid:{c:'paid',t:'Paid'} };
  let TOOLS_REVIEWED = '';
  async function loadToolsJson() {
    try {
      const r = await fetch('tools.json');
      if (!r.ok) return;
      const data = await r.json();
      if (data && Array.isArray(data.tools) && data.tools.length) {
        TOOLS = data.tools;
        TOOLS_REVIEWED = data.lastReviewed || '';
        renderTools();
        const ht = $('#home-tools'); if (ht) { ht.innerHTML = ''; fill(ht, TOOLS.slice(0, 4), toolCard); }
      }
    } catch (e) { /* embedded fallback stays */ }
  }
  function toolHref(t) {
    if (t.aff) return t.aff;
    try {
      const u = new URL(t.url);
      if (!u.searchParams.has('ref')) u.searchParams.set('ref', 'promptai');
      return u.toString();
    } catch (e) { return t.url; }
  }

  // ── HELPERS ───────────────────────────────────────────
  const $ = s => document.querySelector(s);
  const el = (t, cls) => { const e = document.createElement(t); if (cls) e.className = cls; return e; };
  function favicon(dom) { return `https://www.google.com/s2/favicons?domain=${dom}&sz=64`; }
  function thumb(url, w, h) {
    if (!url) return '';
    return 'https://images.weserv.nl/?url=' + encodeURIComponent(url.replace(/^https?:\/\//, '')) + `&w=${w || 300}&h=${h || 220}&fit=cover&output=webp&q=80`;
  }
  function esc(s) { const d = document.createElement('div'); d.textContent = s || ''; return d.innerHTML; }
  // Make a card reachable + operable by keyboard (R24): real tab stop,
  // announced as a button, Enter/Space activate. aria-label = story title.
  function actionable(node, fn, label) {
    node.tabIndex = 0;
    node.setAttribute('role', 'button');
    if (label) node.setAttribute('aria-label', label);
    node.onclick = fn;
    node.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); }
    };
  }
  // Visible cue that tapping a card opens the full AI summary.
  // One wording for touch and mouse ("Read", not "Click"/"Tap"). Review item 4.
  const sumCue = () => `<span class="sum-cue"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9z"/></svg>Read the full AI summary<span class="sum-cue-arr" aria-hidden="true">→</span></span>`;
  // The source goes last and small, at the end of the time line (his rule:
  // "the user will choose that at last").
  // 21 Dec web review, item 1: a Hacker News post that links to a news site
  // is named by that site (cnbc.com), the way the swipe cards already do.
  const srcName = s => {
    if (s && s.src === 'hn') { try { const h = new URL(s.url).hostname.replace(/^www\./, ''); if (h !== 'news.ycombinator.com') return h; } catch (e) {} }
    return P.srcLabel(s && s.src);
  };
  const byLine = s => `<span class="by"><img src="${P.srcFavicon(s.src, s.url)}" alt="" loading="lazy" data-onerror="hide"/>${esc(srcName(s))}</span>`;
  // Clean excerpt → '' when the source 'description' is really just a URL / junk.
  function goodExcerpt(desc, words) {
    // 21 Dec web review, item 8: older saved stories still carry this filler.
    if (/^discussion on hacker news\.?$/i.test(String(desc || '').trim())) return '';
    const t = P.summarizeContent(desc, words || 34);
    if (!t) return '';
    const letters = t.replace(/[^a-z]/gi, '').length;
    if (letters < 18) return '';                                  // too little real text
    if (/^https?:|^www\.|\bwatch\?v=|^[\w.]+\.(com|org|net|io|ai)\b/i.test(t) && t.split(/\s+/).length < 7) return '';
    return t;
  }

  // ── SAVE / LIKE (R28 — backend lives in pai-account.js + /auth) ──
  function inList(kind, url) {
    try { return !!(window.paiAccount && window.paiAccount.getData()[kind] || []).some(x => x.url === url); }
    catch (e) { return false; }
  }
  window.paiToggle = function (kind, btn, s) {
    if (!window.paiAccount) { toast('Saving needs the account layer — try again in a second.'); return; }
    const on = inList(kind, s.url);
    if (on && window.paiAccount.unrecord) {
      window.paiAccount.unrecord(kind, s.url);
      toast(kind === 'saved' ? 'Removed from saved' : 'Unliked');
    } else {
      window.paiAccount.record(kind, { url: s.url, title: s.title, src: srcName(s) });
      toast(kind === 'saved' ? '🔖 Saved — find it in your account' : '❤️ Liked');
      if (!window.paiAccount.getSession || !window.paiAccount.getSession()) {
        // gentle nudge, once per session
        try {
          if (!sessionStorage.getItem('pai_save_nudge')) {
            sessionStorage.setItem('pai_save_nudge', '1');
            setTimeout(() => toast('Sign in to sync saves across devices'), 2800);
          }
        } catch (e) {}
      }
    }
    if (btn) syncActBtns(s.url);
    renderForYou();
  };
  const SAVE_SVG = '<svg viewBox="0 0 24 24"><path d="M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2z"/></svg>';
  const LIKE_SVG = '<svg viewBox="0 0 24 24"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
  function actBtns(s) {
    const wrap = el('span', 'card-act');
    wrap.dataset.actUrl = s.url;
    [['saved', SAVE_SVG, 'Save'], ['liked', LIKE_SVG, 'Like']].forEach(([kind, svg, label]) => {
      const b = el('button', 'act-btn' + (inList(kind, s.url) ? ' on' : ''));
      b.dataset.kind = kind;
      b.setAttribute('aria-label', label + (inList(kind, s.url) ? 'd' : '') + ': ' + s.title);
      b.title = label;
      b.innerHTML = svg;
      b.onclick = (e) => { e.stopPropagation(); e.preventDefault(); window.paiToggle(kind, b, s); };
      b.onkeydown = (e) => { e.stopPropagation(); };
      wrap.appendChild(b);
    });
    return wrap;
  }
  function syncActBtns(url) {
    document.querySelectorAll('[data-act-url]').forEach(w => {
      if (w.dataset.actUrl !== url) return;
      w.querySelectorAll('.act-btn').forEach(b => b.classList.toggle('on', inList(b.dataset.kind, url)));
    });
    const ms = $('#m-save'), ml = $('#m-like');
    if (ms && _modalStory && _modalStory.url === url) ms.classList.toggle('on', inList('saved', url));
    if (ml && _modalStory && _modalStory.url === url) ml.classList.toggle('on', inList('liked', url));
  }

  // ── STORY CARD (Google-news list row) ─────────────────
  function storyCard(s, opts) {
    opts = opts || {};
    const c = el('article', 'card');
    const img = (s.image && !opts.noThumb)
      ? `<img class="card-thumb" src="${thumb(s.image)}" alt="" width="128" height="96" loading="lazy" decoding="async" data-onerror="remove"/>` : '';
    const time = P.timeAgo(P.storyMs(s));
    c.innerHTML =
      `<div class="card-row">
         <div class="card-body">
           <h3>${esc(s.title)}</h3>
           ${goodExcerpt(s.desc, 34) ? `<p class="excerpt">${esc(goodExcerpt(s.desc, 34))}</p>` : ''}
           ${sumCue()}
           <div class="card-meta">${time ? `<span>${time}</span>` : ''}${byLine(s)}</div>
         </div>
         ${img}
       </div>`;
    actionable(c, () => openModal(s), s.title);
    const meta = c.querySelector('.card-meta');
    if (meta) meta.appendChild(actBtns(s));
    return c;
  }

  // ── VISUAL CARD (image-on-top, used by Blogs) ─────────
  function visCard(s) {
    const c = el('article', 'vis-card');
    const time = P.timeAgo(P.storyMs(s));
    c.innerHTML =
      `<img class="vis-img" src="${thumb(s.image, 520, 290)}" alt="" width="520" height="290" loading="lazy" decoding="async" data-direct="${esc(s.image)}" data-onerror="fallback"/>
       <div class="vis-body">
         <h3>${esc(s.title)}</h3>
         ${sumCue()}
         <div class="card-meta">${time ? `<span>${time}</span>` : ''}${byLine(s)}</div>
       </div>`;
    actionable(c, () => openModal(s), s.title);
    return c;
  }

  // ── LEAD CARD (always shows a proper image) ───────────
  function leadCard(s) {
    const c = el('article', 'lead');
    // round 2 test (15 Dec): use the story's photo from the photo set too, and
    // the 60-word brief rather than the source's raw text
    const pic = s.image || (s.pics && s.pics[0] && s.pics[0].u) || '';
    const media = pic
      ? `<img class="lead-img" src="${thumb(pic, 760, 360)}" alt="" width="760" height="360" fetchpriority="high" decoding="async" data-direct="${esc(pic)}" data-onerror="fallback"/>`
      : GRAD();
    const lede = s.brief ? P.summarizeContent(s.brief, 60) : goodExcerpt(s.desc, 46);
    c.innerHTML =
      media +
      `<div class="lead-body">
         ${s.top ? `<div class="top-label">Top story${(s.also || []).length ? ` · covered by ${(s.also || []).length + 1} sources` : ''}</div>` : ''}
         <h2>${esc(s.title)}</h2>
         ${lede ? `<p class="excerpt">${esc(lede)}</p>` : ''}
         ${sumCue()}
         <div class="card-meta">${P.timeAgo(P.storyMs(s)) ? `<span>${P.timeAgo(P.storyMs(s))}</span>` : ''}${byLine(s)}</div>
       </div>`;
    actionable(c, () => openModal(s), s.title);
    return c;
  }
  // Among the freshest stories, lead with the first one that has an image so
  // the big card never opens on a bare gradient.
  function pickLead(list) {
    // same lead as the swipe cards: when the day's top story already led an
    // earlier issue, the cards' first story leads here too (final review, 14 Dec)
    if (_leadUrl) { const d = list.findIndex(s => s.url === _leadUrl); if (d >= 0) return d; }
    const t = list.findIndex(s => s.top);
    if (t >= 0) return t; // the day's top story always leads
    const k = list.slice(0, 8).findIndex(s => s.image);
    return k < 0 ? 0 : k;
  }
  // <img> error chain: proxied thumbnail → original URL → branded gradient.
  window.paiImgFallback = function (img) {
    const direct = img.getAttribute('data-direct');
    if (direct) {
      img.removeAttribute('data-direct');
      img.src = direct;
      return;
    }
    if (img.classList.contains('lead-img')) img.outerHTML = GRAD();
    // web review 21 Dec: a Deep dives picture that fails keeps its space
    // with the plain teal panel, so the grid never shows a blank box
    else if (img.classList.contains('vis-img')) img.outerHTML = GRAD().replace('class="lead-grad"', 'class="lead-grad vis-grad"');
    else img.remove();
  };
  window.GRAD = () => '<div class="lead-grad"><svg viewBox="0 0 24 24"><path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-2 8H7V9h10v2zm0 4H7v-2h10v2zm-4 4H7v-2h6v2z"/></svg></div>';

  // Research cards: plain-English line as the heading, the paper's own title
  // under it with maths markup removed, and a date people can read.
  function cleanPaperTitle(t) {
    return String(t || '').replace(/\$([^$]*)\$/g, '$1').replace(/\\(?:mathcal|mathbf|mathrm|textbf|textit|emph)\{([^}]*)\}/g, '$1')
      .replace(/\\[a-zA-Z]+/g, '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  }
  function niceDate(d) {
    if (!d) return '';
    const t = Date.parse(d);
    if (isNaN(t)) return String(d);
    return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  window.PAI_paperText = { cleanPaperTitle, niceDate };
  // AI summaries sometimes carry markdown (*Title*, **bold**, # heading); show plain words.
  function plainMd(t) {
    return String(t || '').replace(/\*\*|__/g, '').replace(/(^|[^\w*])\*([^*\n]+)\*(?=[^\w*]|$)/g, '$1$2').replace(/^\s*#+\s*/gm, '');
  }
  window.PAI_plainMd = plainMd;

  // ── PAPER CARD ────────────────────────────────────────
  function paperCard(p) {
    const c = el('article', 'card');
    c.innerHTML =
      `<div class="card-src">
         <img src="${favicon('arxiv.org')}" alt="" loading="lazy"/>
         <span class="name">arXiv</span><span class="dot"></span>
         <span class="pill ${p.cls}">${esc(p.cat)}</span>
       </div>
       <div class="card-body">
         <h3>${esc(p.plain || cleanPaperTitle(p.title))}</h3>
         ${p.plain ? `<p class="paper-title">Paper: ${esc(cleanPaperTitle(p.title))}</p>` : (goodExcerpt(p.desc, 38) ? `<p class="excerpt">${esc(goodExcerpt(p.desc, 38))}</p>` : '')}
         ${sumCue()}
         <div class="card-meta"><span>${esc((p.authors || 'arXiv').slice(0, 60))}</span>${niceDate(p.date) ? `<span>${esc(niceDate(p.date))}</span>` : ''}</div>
       </div>`;
    actionable(c, () => openModal({ src:'arxiv', title:p.title, url:p.url, desc:p.desc, date:p.date, topic:p.cat }), p.title);
    return c;
  }

  // ── TOOL CARD ─────────────────────────────────────────
  function toolCard(t) {
    const a = el('a', 'tool');
    a.href = toolHref(t); a.target = '_blank'; a.rel = 'noopener'; a.dataset.cat = t.cat;
    const ac = ACCESS[t.access];
    a.innerHTML =
      `<div class="tool-head">
         <img class="tool-logo" src="${favicon(t.dom)}" alt="" loading="lazy" data-onerror="hide"/>
         <span class="access ${ac.c}">${ac.t}</span>
       </div>
       <h3>${esc(t.name)}</h3>
       <p>${esc(t.desc)}</p>
       <div class="tool-foot">
         <span class="tool-tag">${esc(t.tag)}</span>
         <span class="tool-open">Open <svg viewBox="0 0 24 24" width="13" height="13" style="fill:currentColor"><path d="M14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3z"/><path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2z"/></svg></span>
       </div>`;
    return a;
  }

  // ── RENDER LISTS ──────────────────────────────────────
  function fill(node, items, make) {
    node.innerHTML = '';
    if (!items.length) { node.innerHTML = '<div class="empty">Nothing here yet — live feeds are catching up. Refresh in a moment.</div>'; return; }
    const frag = document.createDocumentFragment();
    items.forEach(i => frag.appendChild(make(i)));
    node.appendChild(frag);
  }
  function skeleton(node, n) {
    node.innerHTML = ''; for (let i = 0; i < (n || 4); i++) { const s = el('div', 'skeleton'); node.appendChild(s); }
  }
  // Paginated fill: shows up to _limit[key] items, then a "Load more" button.
  function fillPaged(node, items, make, key, rerender) {
    node.innerHTML = '';
    if (!items.length) { node.innerHTML = '<div class="empty">Nothing here yet — live feeds are catching up. Refresh in a moment.</div>'; return; }
    const lim = _limit[key] || items.length;
    const frag = document.createDocumentFragment();
    items.slice(0, lim).forEach(i => frag.appendChild(make(i)));
    node.appendChild(frag);
    appendLoadMore(node, items.length > lim, key, rerender);
  }
  function appendLoadMore(node, show, key, rerender) {
    if (!show) return;
    const wrap = el('div', 'load-more-wrap');
    const btn = el('button', 'load-more');
    btn.innerHTML = 'Load more <svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5z"/></svg>';
    btn.onclick = () => { _limit[key] = (_limit[key] || 0) + (PAGE[key] || 10); rerender(); };
    wrap.appendChild(btn); node.appendChild(wrap);
    // infinite scroll — auto-load the next page when the button scrolls near
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(entries => {
        entries.forEach(en => { if (en.isIntersecting) { io.disconnect(); btn.click(); } });
      }, { rootMargin: '500px 0px' });
      io.observe(btn);
    }
  }

  // ── ARCHIVE (every story seen on the briefing lands in the local archive) ──
  function archiveStories(items, type) {
    if (!items || !items.length) return;
    try {
      const KEY = 'pai_archive';
      const cur = JSON.parse(localStorage.getItem(KEY) || '[]');
      const seen = new Set(cur.map(a => a.url));
      const now = Date.now();
      items.forEach(s => {
        if (!s.url || seen.has(s.url)) return;
        cur.unshift({ src: s.src, type, title: s.title, url: s.url,
          desc: (s.desc || '').slice(0, 300), topic: s.topic || '', savedAt: now, ts: s.ts || 0 });
        seen.add(s.url);
      });
      localStorage.setItem(KEY, JSON.stringify(cur.slice(0, 1000)));
    } catch (e) {}
  }

  // ── NEWS ──────────────────────────────────────────────
  async function loadNews() {
    skeleton($('#home-top'), 4); skeleton($('#news-list'), 5);
    let stories = [];
    try {
      const [hn, tech] = await Promise.allSettled([P.fetchHN(), P.fetchTech()]);
      if (hn.status === 'fulfilled') stories.push(...hn.value);
      if (tech.status === 'fulfilled') stories.push(...tech.value);
    } catch (e) {}
    const leadsP = Promise.race([
      fetch('/api/issues-recent?n=7&exclude=' + new Date().toISOString().slice(0, 10))
        .then(r => r.ok ? r.json() : { issues: [] })
        .then(j => {
          // same past leads as the swipe cards: issues before today (India time)
          const ist = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
          return (j && Array.isArray(j.issues) ? j.issues : [])
            .filter(x => x && /^\d{4}-\d{2}-\d{2}$/.test(x.date) && x.date !== ist)
            .slice(0, 2).map(x => x.lead || '');
        })
        .catch(() => []),
      new Promise(r => setTimeout(() => r([]), 2500)),
    ]);
    try { const r = await fetch('/stats'); const d = await r.json(); if (d && d.popular) _popular = d.popular; } catch (e) {}
    // dedupe by url
    const seen = new Set();
    stories = stories.filter(s => s.url && !seen.has(s.url) && seen.add(s.url));
    _news = P.rankStories(stories, _popular);
    try {
      const pastLeads = await leadsP;
      // the cards skip stories with under 12 words of summary and don't reorder by reads
      const words = t => (t || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).length;
      const deck = P.rankStories(_news.filter(x => x && x.desc && words(x.desc) >= 12), {}, { deck: true, pastLeads });
      // round 2 test (15 Dec): the full home page leads with the cards' first
      // story and lists the next cards in the same order
      _leadUrl = deck[0] ? deck[0].url : '';
      _deckUrls = deck.map(x => x.url);
      _news.forEach(x => { if (x) x.earlier = false; });
    } catch (e) { _leadUrl = ''; }
    _loaded.news = true;
    archiveStories(_news, 'news');
    renderNews(); renderHome(); renderTrending(); renderMostRead(); renderForYou(); renderContinue();
    if (_query) renderSearch();
  }
  function newsTopics() {
    const counts = {}; _news.forEach(s => { const t = s.topic || 'General'; if (t !== 'General') counts[t] = (counts[t] || 0) + 1; });
    const order = ['LLMs','Agents','Business','Tools','Policy','Security','Science','Research','Vision','Robotics'];
    return ['All', ...order.filter(t => counts[t])];
  }
  function newestFirst(list) {
    const ms = s => P.storyMs(s) || 0;
    const sorted = list.slice().sort((a, b) => ms(b) - ms(a));
    const today = new Date().toDateString();
    const isToday = s => ms(s) && new Date(ms(s)).toDateString() === today;
    const t = sorted.filter(isToday), e = sorted.filter(s => !isToday(s));
    const out = [];
    if (t.length) out.push({ _hdr: 'Today' }, ...t);
    if (e.length) out.push({ _hdr: t.length ? 'Earlier' : 'Latest' }, ...e);
    return out;
  }
  function renderNews() {
    // chips
    const chipBox = $('#news-chips'); chipBox.innerHTML = '';
    newsTopics().forEach(t => {
      const b = el('button', 'chip' + (t === _newsTopic ? ' active' : ''));
      b.textContent = t === 'All' ? t : (P.topicLabel ? P.topicLabel(t) : t); b.onclick = () => { _newsTopic = t; _limit.news = PAGE.news; renderNews(); };
      chipBox.appendChild(b);
    });
    let list = _news.slice();
    if (_newsTopic !== 'All') list = list.filter(s => s.topic === _newsTopic);
    const leadBox = $('#news-lead'); leadBox.innerHTML = '';
    // web review 21 Dec: under the lead, News reads newest first, in two groups
    const make = s => s && s._hdr ? Object.assign(el('h2', 'news-group'), { textContent: s._hdr }) : storyCard(s);
    if (list.length) {
      const li = pickLead(list);
      leadBox.appendChild(leadCard(list[li]));
      fillPaged($('#news-list'), newestFirst(list.filter((_, i) => i !== li)), make, 'news', renderNews);
    }
    else { fillPaged($('#news-list'), newestFirst(list), make, 'news', renderNews); }
  }

  // ── HOME ──────────────────────────────────────────────
  // "Today in 60 seconds" — the AI summary from the aggregator (R30).
  async function renderSummary() {
    const box = $('#home-summary'); if (!box) return;
    try {
      const sum = await P.getSummary();
      if (!sum || !sum.bullets || !sum.bullets.length) { box.innerHTML = ''; return; }
      box.innerHTML =
        '<div class="summary-card">' +
          '<div class="summary-k"><svg viewBox="0 0 24 24"><path d="M12 2 9.5 9.5 2 12l7.5 2.5L12 22l2.5-7.5L22 12l-7.5-2.5z"/></svg> Today in 60 seconds</div>' +
          '<ul>' + sum.bullets.map(b => '<li>' + esc(b) + '</li>').join('') + '</ul>' +
          '<div class="summary-note">AI-generated from today\u2019s headlines · updated ' + (P.timeAgo(Date.parse(sum.at)) || 'recently') + '</div>' +
        '</div>';
    } catch (e) { box.innerHTML = ''; }
  }
  function renderHome() {
    if (_news.length) {
      // live feed is up — drop the server-rendered SEO block (R19)
      const ssr = document.getElementById('ssr-home'); if (ssr) ssr.remove();
      const li = pickLead(_news);
      const lb = $('#home-lead'); lb.innerHTML = ''; lb.appendChild(leadCard(_news[li]));
      // "Top 5 today": the lead plus four more (review item 4)
      // the next four cards, in card order; a story with no summary of its own
      // (a bare Hacker News thread) never sits here
      const pos = {}; _deckUrls.forEach((u, i) => { pos[u] = i; });
      const rest = _news.filter((s, i) => i !== li && goodExcerpt(s.brief || s.desc, 20) && !/^discussion on hacker news$/i.test((s.desc || '').trim()));
      rest.sort((a, b) => (pos[a.url] ?? 1e3) - (pos[b.url] ?? 1e3));
      // web review 21 Dec: the lead plus 9 more = today's top 10, under the date
      // Fresh stories (last 48 hours) first; older ones only fill an empty slot.
      const freshMs = Date.now() - 48 * 3600e3;
      const fresh = rest.filter(s => (P.storyMs(s) || 0) >= freshMs);
      const top9 = fresh.concat(rest.filter(s => (P.storyMs(s) || 0) < freshMs)).slice(0, 9);
      fill($('#home-top'), top9, s => storyCard(s));
      const hd = $('#home-date');
      if (hd) { try { hd.textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) {} }
      renderNewSince();
    }
    // Papers and tools moved off the home page (they live under Research and Tools).
    if (_papers.length && $('#home-research')) fill($('#home-research'), _papers.slice(0, 3), paperCard);
    renderLearnOne();
    const ht = $('#home-tools');
    if (ht && !ht.children.length) fill(ht, TOOLS.slice(0, 4), toolCard);
  }

  // ── "Learn one thing" (Dec 2026 review): a beginner lesson that changes
  //    each day, from our own Learn AI page and glossary, not a deep-dive blog.
  const LEARN_ONE = [
    ['Start here', 'Your first hour with AI at work', 'Four small steps with a free assistant and a real task from your day.', '/education#start-here'],
    ['Word of the day', 'What is generative AI?', 'AI that writes text, makes pictures or speaks, from a short request.', '/glossary/generative-ai'],
    ['Word of the day', 'What is a hallucination?', 'Why AI sometimes states things that are not true, and how to check.', '/glossary/hallucination'],
    ['Word of the day', 'What is a prompt?', 'How the way you ask changes the answer you get.', '/glossary/prompt-engineering'],
    ['Try a prompt', 'Rewrite an email in a clearer, kinder tone', 'A ready prompt you can paste into ChatGPT, Gemini or Claude.', '/prompts'],
    ['Word of the day', 'What is an AI agent?', 'AI that does a task step by step for you, not only answers.', '/glossary/ai-agent'],
    ['Word of the day', 'What is a large language model?', 'The kind of AI behind ChatGPT, Gemini and Claude, in plain words.', '/glossary/llm'],
    ['Word of the day', 'What is a token?', 'How AI tools count your words, and why it affects price and limits.', '/glossary/token'],
    ['Try a prompt', 'Turn meeting notes into a to-do list', 'A ready prompt for a job most of us do every week.', '/prompts'],
    ['Word of the day', 'What is AI bias?', 'How AI can treat people unfairly, and what to watch for at work.', '/glossary/ai-bias'],
    ['Word of the day', 'What is a context window?', 'How much an AI can keep in mind at once.', '/glossary/context-window'],
    ['Word of the day', 'What are guardrails?', 'The safety rules that stop AI tools from doing harm.', '/glossary/guardrails'],
  ];
  function renderLearnOne() {
    const box = $('#home-learn'); if (!box || box.dataset.done) return;
    const day = Math.floor(Date.now() / 864e5), it = LEARN_ONE[day % LEARN_ONE.length];
    box.dataset.done = '1';
    box.innerHTML = '<a class="learn-one" href="' + it[3] + '"><span class="lo-k">' + esc(it[0]) + '</span><b>' + esc(it[1]) + '</b><span class="lo-s">' + esc(it[2]) + '</span><span class="lo-go">Read it, about 2 minutes →</span></a>';
  }

  // ── "N new since your last visit" (review #3) — a small return-visit cue.
  //    The stamp updates once per browser session, so reloads keep the count.
  let _newSinceShown = false;
  function renderNewSince() {
    if (_newSinceShown || !_news.length) return;
    let last = 0;
    try { last = parseInt(localStorage.getItem('pai_last_visit') || '0', 10) || 0; } catch (e) {}
    try {
      if (!sessionStorage.getItem('pai_visit_stamped')) {
        sessionStorage.setItem('pai_visit_stamped', '1');
        localStorage.setItem('pai_last_visit', String(Date.now()));
      }
    } catch (e) {}
    if (!last || Date.now() - last < 30 * 60 * 1000) return;   // same sitting — skip
    const n = _news.filter(s => P.storyMs(s) > last).length;
    if (n < 3) return;
    const sub = document.querySelector('#view-home .sec-sub');
    if (!sub || sub.querySelector('.new-since')) return;
    const chip = el('span', 'new-since');
    chip.textContent = n + ' new since your last visit';
    sub.appendChild(chip);
    _newSinceShown = true;
  }

  // ── "FOR YOU" (review #5) — visible personalization from data we already
  //    have: topics inferred from saved (×3), liked (×2) and read (×1) titles.
  function topInterests() {
    try {
      const counts = {};
      // Explicit interests chosen in the first-run picker carry the most weight
      // so "For you" works immediately, before any reading history exists.
      chosenInterests().forEach(t => { if (t && t !== 'General') counts[t] = (counts[t] || 0) + 4; });
      const d = window.paiAccount ? window.paiAccount.getData() : null;
      if (d) {
        [['saved', 3], ['liked', 2], ['history', 1]].forEach(([k, w]) =>
          (d[k] || []).slice(0, 60).forEach(x => {
            const t = P.classifyTopic(x.title || '', '');
            if (t !== 'General') counts[t] = (counts[t] || 0) + w;
          }));
      }
      return Object.entries(counts).filter(([, n]) => n >= 3)
        .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
    } catch (e) { return []; }
  }
  // Topics chosen in the onboarding picker (localStorage).
  function chosenInterests() {
    try { return JSON.parse(localStorage.getItem('pai_interests') || '[]') || []; } catch (e) { return []; }
  }
  // Deterministic shuffle so the "refresh" control gives a different, stable
  // ordering each press (rather than re-rendering the same first 5).
  function shuffleSeeded(arr, seed) {
    let s = seed * 9301 + 49297; const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
    for (let m = arr.length; m;) { const i = Math.floor(rnd() * m--); const t = arr[m]; arr[m] = arr[i]; arr[i] = t; }
    return arr;
  }
  let _fyShuffle = 0;
  window.paiRefreshForYou = function () { _fyShuffle++; renderForYou(); };
  function renderForYou() {
    const panel = $('#foryou-panel'); if (!panel) return;
    const topics = topInterests();
    if (!topics.length) { panel.hidden = true; return; }
    const read = new Set((((window.paiAccount && window.paiAccount.getData()) || {}).history || []).map(x => x.url));
    let pool = _news.concat(_blogs).filter(s => topics.includes(s.topic) && !read.has(s.url));
    if (pool.length < 2) { panel.hidden = true; return; }
    panel.hidden = false;
    if (_fyShuffle > 0) pool = shuffleSeeded(pool.slice(), _fyShuffle);
    const show = pool.slice(0, 5);
    const refresh = $('#fy-refresh'); if (refresh) refresh.style.display = pool.length > 5 ? 'flex' : 'none';
    const note = $('#foryou-topics');
    if (note) note.textContent = 'Tuned to your interests · ' + topics.join(' · ');
    const box = $('#foryou-list'); if (!box) return;
    box.innerHTML = '';
    show.forEach(s => {
      const d = el('div', 'trend-item');
      d.innerHTML = '<div><h5>' + esc(s.title) + '</h5><span>' + esc(srcName(s)) + ' · ' + esc((P.topicLabel ? P.topicLabel(s.topic || '') : s.topic || '')) + '</span></div>';
      actionable(d, () => openModal(s), s.title);
      box.appendChild(d);
    });
  }

  // ── "RECENTLY READ" (retention) — re-open anything from your reading
  //    history. When the story is still in a loaded feed we reopen the full
  //    record (rich modal); otherwise a lightweight one. ──
  function findLoaded(url) {
    return _news.find(s => s.url === url) || _blogs.find(s => s.url === url) || _papers.find(p => p.url === url) || null;
  }
  function renderContinue() {
    const panel = $('#continue-panel'); if (!panel) return;
    const hist = (((window.paiAccount && window.paiAccount.getData()) || {}).history) || [];
    const seen = new Set(); const items = [];
    for (const h of hist) { if (!h || !h.url || seen.has(h.url)) continue; seen.add(h.url); items.push(h); if (items.length >= 4) break; }
    if (items.length < 2) { panel.hidden = true; return; }
    panel.hidden = false;
    const box = $('#continue-list'); if (!box) return;
    box.innerHTML = '';
    items.forEach(h => {
      const d = el('div', 'trend-item');
      d.innerHTML = '<div><h5>' + esc(h.title) + '</h5><span>' + esc(h.src || '') + '</span></div>';
      actionable(d, () => openModal(findLoaded(h.url) || { url: h.url, title: h.title, src: '', desc: '' }), h.title);
      box.appendChild(d);
    });
  }

  // ── RESEARCH ──────────────────────────────────────────
  async function loadResearch(cat) {
    _researchCat = cat || _researchCat;
    _limit.research = PAGE.research;
    renderResearchChips();
    skeleton($('#research-list'), 5);
    try { _papers = await P.fetchPapers(_researchCat); } catch (e) { _papers = []; }
    _loaded.research = true;
    archiveStories(_papers.map(p => ({ src: 'arxiv', title: p.title, url: p.url, desc: p.desc, topic: p.cat })), 'paper');
    renderResearch(); renderHome();
    if (_query) renderSearch();
  }
  function renderResearchChips() {
    const box = $('#research-chips'); box.innerHTML = '';
    const cats = [['all','All'],['cs.AI','AI'],['cs.LG','Machine Learning'],['cs.CL','NLP / LLM'],['cs.CV','Computer Vision'],['cs.RO','Robotics']];
    cats.forEach(([k, label]) => {
      const b = el('button', 'chip' + (k === _researchCat ? ' active' : ''));
      b.textContent = label; b.onclick = () => loadResearch(k);
      box.appendChild(b);
    });
  }
  function renderResearch() {
    fillPaged($('#research-list'), _papers.slice(), paperCard, 'research', renderResearch);
  }

  // ── DEEP DIVES (key was "learn" pre-R34; "#learn" links still work) ──
  async function loadDeepdives() {
    skeleton($('#deepdives-list'), 5);
    try { _blogs = await P.fetchBlogs(); } catch (e) { _blogs = []; }
    _loaded.deepdives = true;
    archiveStories(_blogs, 'blog');
    renderDeepdives(); renderHome(); renderForYou();
    if (_query) renderSearch();
  }
  function renderDeepdives() {
    const box = $('#deepdives-list'); box.innerHTML = '';
    const list = _blogs.slice();
    if (!list.length) { box.innerHTML = '<div class="empty">Nothing here yet — live feeds are catching up. Refresh in a moment.</div>'; return; }
    // promote stories that ship an image; they get the visual treatment
    let ordered = [...list.filter(s => s.image), ...list.filter(s => !s.image)];
    // web review 21 Dec: at most 2 posts per publisher before the rest, so one
    // busy blog never fills the page
    const per = {}, first = [], later = [];
    ordered.forEach(s => { const k = srcName(s); per[k] = (per[k] || 0) + 1; (per[k] <= 2 ? first : later).push(s); });
    ordered = first.concat(later);
    const lim = _limit.deepdives;
    const show = ordered.slice(0, lim);
    const grid = el('div', 'vis-grid');
    show.filter(s => s.image).forEach(s => grid.appendChild(visCard(s)));
    if (grid.children.length) box.appendChild(grid);
    show.filter(s => !s.image).forEach(s => box.appendChild(storyCard(s, { noThumb: true })));
    appendLoadMore(box, ordered.length > lim, 'deepdives', renderDeepdives);
  }

  // ── TOOLS ─────────────────────────────────────────────
  function renderTools() {
    const grid = $('#tools-grid'); grid.innerHTML = '';
    const list = TOOLS.filter(t => _toolCat === 'all' || t.cat === _toolCat);
    fillPaged(grid, list, toolCard, 'tools', renderTools);
  }
  window.filterTools = function (cat, btn) {
    _toolCat = cat; _limit.tools = PAGE.tools;
    document.querySelectorAll('#tools-filter .chip').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    renderTools();
  };

  // ── TRENDING (right rail) ─────────────────────────────
  function renderTrending() {
    const box = $('#trend-panel'); box.innerHTML = '';
    const top = _news.slice(0, 5);
    if (!top.length) { box.innerHTML = '<div class="empty" style="padding:18px">No data yet.</div>'; return; }
    top.forEach((s, i) => {
      const d = el('div', 'trend-item');
      d.innerHTML = `<span class="trend-num">${i + 1}</span><div><h5>${esc(s.title)}</h5><span>${esc(srcName(s))} · ${P.timeAgo(P.storyMs(s)) || ''}</span></div>`;
      actionable(d, () => openModal(s), s.title);
      box.appendChild(d);
    });
  }

  // ── MOST-READ TODAY (task #8, 2026-07-09) — what readers actually opened,
  //    from bumpReadCount data (/stats popular map). Falls back to hidden
  //    panel when there's no overlap between counts and the current feed.
  function renderMostRead() {
    const panel = $('#mostread-panel'), box = $('#mostread-list');
    if (!panel || !box) return;
    // 19 Dec review, bug 10: a story in both news and blogs showed twice. One entry per story.
    const seenMR = new Set();
    const all = _news.concat(_blogs, _papers).filter(s => {
      const k = String(s.url || '').replace(/[?#].*$/, '').replace(/\/$/, '');
      if (!k || seenMR.has(k)) return false; seenMR.add(k); return true;
    });
    const hits = all
      .map(s => [_popular[s.url] || 0, s])
      .filter(x => x[0] > 0)
      .sort((a, b) => b[0] - a[0])
      .slice(0, 5);
    // One side list, not two near-identical ones: when enough readers have
    // opened stories today, show what they read; otherwise the top stories.
    const trendWrap = $('#trend-wrap');
    if (hits.length < 3) { panel.hidden = true; if (trendWrap) trendWrap.hidden = false; return; }
    panel.hidden = false;
    if (trendWrap) trendWrap.hidden = true;
    box.innerHTML = '';
    hits.forEach(([n, s], i) => {
      const d = el('div', 'trend-item');
      d.innerHTML = `<span class="trend-num">${i + 1}</span><div><h5>${esc(s.title)}</h5><span>${esc(srcName(s))}</span></div>`;
      actionable(d, () => openModal(s), s.title);
      box.appendChild(d);
    });
  }

  // ── SITE INDEX (task #1, 2026-07-09) — static pages search never saw:
  //    prompt library (50), glossary (16), learn paths (3), key pages.
  //    Keeps search truly site-wide without a server round-trip.
  const SITE_INDEX = [
    { u: '/prompts', t: 'Prompt library — 58 battle-tested prompts', d: 'Copy-paste prompts for writing, coding, learning, marketing and planning.', k: 'Page' },
    { u: '/glossary', t: 'AI glossary — plain-English definitions', d: 'LLM, RAG, tokens, fine-tuning and more, explained without jargon.', k: 'Page' },
    { u: '/education', t: 'Learn AI — curated learning paths', d: 'Three structured paths from beginner to research level.', k: 'Page' },
    { u: '/archive', t: 'Archive — every story we\u2019ve covered', d: 'Browse past news, papers and explainers by day and topic.', k: 'Page' },
    { u: '/methodology', t: 'Methodology — how we pick sources', d: 'Source list and editorial rules behind the feed.', k: 'Page' },
    { u: 'learn/use-ai-productively', t: 'Use AI productively (Beginner path)', d: 'Integrate AI into your daily work — no coding required. ~20 hrs, free.', k: 'Learn path' },
    { u: 'learn/build-ai-applications', t: 'Build AI applications (Intermediate path)', d: 'Ship products on AI APIs, fine-tuning and RAG. Python, ~60 hrs.', k: 'Learn path' },
    { u: 'learn/research-ai-systems', t: 'Research AI systems (Advanced path)', d: 'Read papers fluently, build GPT from scratch, follow the frontier. ~120 hrs.', k: 'Learn path' },
    ...[['llm','LLM (large language model)'],['transformer','Transformer'],['token','Token'],['embedding','Embedding'],['rag','RAG (retrieval-augmented generation)'],['fine-tuning','Fine-tuning'],['prompt-engineering','Prompt engineering'],['hallucination','Hallucination'],['context-window','Context window'],['temperature','Temperature'],['parameters','Parameters'],['inference','Inference'],['multimodal','Multimodal'],['agi','AGI'],['ai-agent','AI agent'],['chain-of-thought','Chain of thought'],['mixture-of-experts','Mixture of experts (MoE)'],['open-weights','Open weights'],['kv-cache','KV cache'],['reasoning-model','Reasoning model'],['diffusion-model','Diffusion model'],['speculative-decoding','Speculative decoding'],['mcp','MCP (Model Context Protocol)'],['quantization','Quantization'],['distillation','Distillation'],['rlhf','RLHF'],['prompt-injection','Prompt injection']].map(g => ({ u: 'glossary/' + g[0], t: g[1], d: 'Plain-English definition in the AI glossary.', k: 'Glossary' })),
    ...[['assumption-auditor','Assumption auditor'],['code-review-like-a-senior-engineer','Code review like a senior engineer'],['compare-anything-honestly','Compare anything, honestly'],['explain-it-three-ways','Explain it three ways'],['explain-unfamiliar-code','Explain unfamiliar code'],['feynman-technique-automated','Feynman technique, automated'],['first-draft-from-bullet-points','First draft from bullet points'],['inbox-triage-assistant','Inbox triage assistant'],['landing-page-copy-from-features','Landing page copy from features'],['learning-roadmap-for-any-topic','Learning roadmap for any topic'],['meeting-notes-decisions-actions','Meeting notes → decisions & actions'],['name-generator-with-filters','Name generator with filters'],['objection-mining','Objection mining'],['one-idea-five-channels','One idea, five channels'],['paper-deconstruction','Paper deconstruction'],['prerequisite-tree','Prerequisite tree'],['regex-with-receipts','Regex with receipts'],['rubber-duck-a-bug','Rubber-duck a bug'],['ruthless-editor','Ruthless editor'],['socratic-tutor-mode','Socratic tutor mode'],['spaced-repetition-card-writer','Spaced-repetition card writer'],['steelman-both-sides','Steelman both sides'],['subject-line-generator-with-a-twist','Subject line generator with a twist'],['weekly-review-interrogator','Weekly review interrogator'],['write-tests-first','Write tests first'],['resume-bullets-that-prove-impact','Resume bullets that prove impact'],['say-no-without-burning-the-bridge','Say no without burning the bridge'],['tone-transplant','Tone transplant'],['executive-summary-in-150-words','Executive summary in 150 words'],['commit-message-and-pr-description','Commit message and PR description'],['sql-from-plain-english','SQL from plain English'],['refactor-but-prove-nothing-broke','Refactor, but prove nothing broke'],['decode-this-error','Decode this error'],['honest-summarizer','Honest summarizer'],['pre-mortem','Pre-mortem'],['question-bank-for-an-expert-interview','Question bank for an expert interview'],['statistics-sanity-check','Statistics sanity check'],['customer-interview-script-that-wont-lie-to-you','Customer interview script that won\u2019t lie to you'],['seo-content-brief','SEO content brief'],['case-study-from-a-messy-customer-call','Case study from a messy customer call'],['ad-angles-matrix','Ad angles matrix'],['misconception-sweep','Misconception sweep'],['practice-problems-with-a-rubric','Practice problems with a rubric'],['book-gutting-read-it-smarter','Book gutting (read it smarter)'],['language-sparring-partner','Language sparring partner'],['brain-dump-action-plan','Brain dump → action plan'],['calendar-autopsy','Calendar autopsy'],['plan-today-like-a-realist','Plan today like a realist'],['delegation-brief','Delegation brief'],['right-size-this-decision','Right-size this decision'],['explain-this-slow-query','Explain this slow query'],['data-quality-checks-for-a-table','Data quality checks for a table'],['review-my-airflow-dag','Review my Airflow DAG'],['find-what-drives-warehouse-cost','Find what drives warehouse cost'],['write-up-a-failed-pipeline-run','Write up a failed pipeline run']].map(p => ({ u: 'prompt/' + p[0], t: p[1], d: 'Copy-paste prompt with usage notes in the prompt library.', k: 'Prompt' })),
  ];
  function siteHits(f) {
    if (f.source || f.topic || !f.words.length) return [];
    return SITE_INDEX.map(it => {
      const title = it.t.toLowerCase(), desc = (it.d + ' ' + it.k).toLowerCase();
      let score = 1;
      for (const w of f.words) {
        if (title.includes(w)) score += 3;
        else if (desc.includes(w)) score += 1;
        else return null;
      }
      return [score, it];
    }).filter(Boolean).sort((a, b) => b[0] - a[0]).map(x => x[1]);
  }
  function siteCard(it) {
    const a = el('a', 'site-hit');
    a.href = it.u;
    a.style.cssText = 'display:flex;align-items:center;gap:10px;padding:12px 14px;border:1px solid var(--border-soft);border-radius:12px;margin-bottom:8px;text-decoration:none;background:var(--card)';
    a.innerHTML = '<span style="flex:none;font-size:0.68rem;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:var(--accent);background:var(--accent-subtle);border-radius:6px;padding:3px 8px">' + esc(it.k) + '</span>'
      + '<span style="min-width:0"><span style="display:block;font-size:0.92rem;font-weight:500;color:var(--text)">' + esc(it.t) + '</span>'
      + '<span style="display:block;font-size:0.78rem;color:var(--text-3)">' + esc(it.d) + '</span></span>';
    return a;
  }

  // ── SEARCH v2 (review #4) — source:/topic: operators, ranked results
  //    (title > excerpt, boosted by recency and what readers actually open),
  //    plus lightweight suggestions under the search box. ─
  function parseQuery(raw) {
    const f = { words: [], source: '', topic: '' };
    (raw || '').toLowerCase().split(/\s+/).forEach(t => {
      if (t.startsWith('source:')) f.source = t.slice(7);
      else if (t.startsWith('topic:')) f.topic = t.slice(6);
      else if (t) f.words.push(t);
    });
    return f;
  }
  function scoreItem(s, f) {
    if (f.source) {
      const label = (srcName(s) || '').toLowerCase();
      if ((s.src || '').toLowerCase() !== f.source && !label.replace(/\s+/g, '').includes(f.source.replace(/\s+/g, ''))) return 0;
    }
    if (f.topic) {
      const t = (s.topic || s.cat || '').toLowerCase();
      if (!t.startsWith(f.topic)) return 0;
    }
    let score = 1;
    const title = (s.title || '').toLowerCase(), desc = (s.desc || '').toLowerCase();
    for (const w of f.words) {
      if (title.includes(w)) score += 3;
      else if (desc.includes(w)) score += 1;
      else return 0;                        // AND semantics across words
    }
    const age = Date.now() - P.storyMs(s);
    if (age > 0 && age < 24 * 3600e3) score *= 1.5;          // today
    else if (age > 0 && age < 7 * 24 * 3600e3) score *= 1.2; // this week
    score += Math.min(2, (_popular[s.url] || 0) * 0.2);      // reader signal
    return score;
  }
  function rankHits(list, f) {
    return list.map(s => [scoreItem(s, f), s]).filter(x => x[0] > 0)
      .sort((a, b) => b[0] - a[0]).map(x => x[1]);
  }
  // suggestions: operator shortcuts + matching headlines, under the box
  function renderSuggest(q) {
    const box = $('#search-suggest'); if (!box) return;
    if (!q || q.length < 2 || q.includes(':')) { box.classList.remove('open'); box.innerHTML = ''; return; }
    const sugg = [];
    newsTopics().slice(1).filter(t => t.toLowerCase().startsWith(q)).slice(0, 2)
      .forEach(t => sugg.push({ label: 'topic: ' + t, q: 'topic:' + t.toLowerCase() }));
    const srcs = {};
    _news.concat(_blogs).forEach(s => { if (s.src) srcs[s.src] = P.srcLabel(s.src); });
    Object.entries(srcs).filter(([, v]) => (v || '').toLowerCase().includes(q)).slice(0, 2)
      .forEach(([k, v]) => sugg.push({ label: 'source: ' + v, q: 'source:' + k }));
    const f = parseQuery(q);
    const titles = rankHits(_news.concat(_papers, _blogs), f).slice(0, 3);
    const site = siteHits(f).slice(0, 2);
    box.innerHTML = '';
    site.forEach(it => {
      const b = el('button', 'sg-item'); b.type = 'button';
      b.innerHTML = '<span style="flex:none;font-size:0.65rem;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--accent)">' + esc(it.k) + '</span><span>' + esc(it.t) + '</span>';
      b.onmousedown = (ev) => { ev.preventDefault(); location.href = it.u; };
      box.appendChild(b);
    });
    sugg.forEach(g => {
      const b = el('button', 'sg-op'); b.type = 'button'; b.textContent = g.label;
      b.onmousedown = (ev) => { ev.preventDefault(); const si = $('#pai-search'); if (si) si.value = g.q; onSearch(g.q); };
      box.appendChild(b);
    });
    titles.forEach(s => {
      const b = el('button', 'sg-item'); b.type = 'button';
      b.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" style="fill:var(--text-3);flex:none"><path d="M15.5 14h-.79l-.28-.27a6.5 6.5 0 1 0-.7.7l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0A4.5 4.5 0 1 1 14 9.5 4.49 4.49 0 0 1 9.5 14z"/></svg><span>' + esc(s.title) + '</span>';
      b.onmousedown = (ev) => { ev.preventDefault(); box.classList.remove('open'); openModal(s); };
      box.appendChild(b);
    });
    box.classList.toggle('open', !!(sugg.length || titles.length || site.length));
  }
  // review 21 Dec: a search has its own link (/home?q=...), so it can be shared
  // and a refresh keeps it. replaceState only, so Back still leaves search.
  let _qUrlT = 0;
  function setSearchUrl(q) {
    clearTimeout(_qUrlT);
    _qUrlT = setTimeout(() => {
      try {
        const u = new URL(location.href);
        const v = (q || '').trim();
        if (v) u.searchParams.set('q', v.slice(0, 200)); else u.searchParams.delete('q');
        if (v) u.hash = '';
        history.replaceState(history.state, '', u.pathname + u.search + u.hash);
      } catch (e) {}
    }, 400);
  }
  window.onSearch = function (q) {
    _query = (q || '').trim().toLowerCase();
    renderSuggest(_query);
    if (_query) {
      try {
        if (!sessionStorage.getItem('pai_ev_search')) { sessionStorage.setItem('pai_ev_search', '1'); P.event && P.event('search_used'); }
      } catch (e) {}
      if (_view !== 'search') _prevView = _view;
      showView('search');
      // make sure every dataset is loaded so results are complete
      if (!_loaded.research) loadResearch(_researchCat);
      if (!_loaded.deepdives) loadDeepdives();
      renderSearch();
      scheduleArchiveSearch(_query);
      setSearchUrl(q);
    } else if (_view === 'search') {
      setSearchUrl('');
      go(_prevView || 'home');
    }
  };
  function searchGroup(title, items, make, frag, count) {
    if (!items.length) return 0;
    const n = count || items.length;
    const d = el('div', 'sec-divider');
    d.innerHTML = `<div class="sec-row"><h2>${esc(title)}</h2><div class="line"></div><span style="font-size:0.8rem;color:var(--text-3)">${n} result${n === 1 ? '' : 's'}</span></div>`;
    frag.appendChild(d);
    items.slice(0, count ? items.length : 6).forEach(i => frag.appendChild(make(i)));
    return n;
  }

  // ── ARCHIVE + AI SEARCH (Dec 2026) — /api/search looks through the whole
  //    archive (not just what this page has loaded), understands questions
  //    and synonyms, and on request writes a short AI answer that cites the
  //    stories it used. Archive matches come after a short pause in typing;
  //    the AI answer comes on Enter, the "Ask AI" button, or a pause after a
  //    question of 3+ words, so half-typed words never use the AI. ──
  const _srv = { q: '', data: null, loading: false, ai: 'idle', more: false };
  const _srvMem = new Map();
  let _srvTimer = 0, _aiTimer = 0, _srvCtrl = null, _aiCtrl = null;
  function srvStory(r) {
    return { url: r.url, title: r.title, desc: r.desc, src: r.src, topic: r.topic || (r.type === 'paper' ? 'Research' : ''),
      image: r.image || '', why: r.why || '', ts: r.ts || 0, date: r.date };
  }
  function scheduleArchiveSearch(q) {
    clearTimeout(_srvTimer); clearTimeout(_aiTimer);
    const f = parseQuery(q);
    if (!q || q.length < 2 || f.source || f.topic) { _srv.q = ''; return; }
    if (_srv.q !== q) { _srv.q = q; _srv.data = null; _srv.ai = 'idle'; _srv.more = false; }
    _srvTimer = setTimeout(() => runArchiveSearch(q, false), 350);
    if (q.split(/\s+/).filter(Boolean).length >= 3) _aiTimer = setTimeout(() => window.paiAskAI(), 1600);
  }
  async function runArchiveSearch(q, ai) {
    const key = (ai ? '1|' : '0|') + q;
    // A plain archive search and an AI answer run side by side with their own
    // abort handles: a plain search used to cancel the AI answer a moment
    // after Enter, which left "Looking through 4,000 stories…" spinning.
    const prev = ai ? _aiCtrl : _srvCtrl;
    if (prev) try { prev.abort(); } catch (e) {}
    let data = _srvMem.get(key) || (!ai && _srvMem.get('1|' + q)) || null;
    if (!data) {
      _srv.loading = true; if (ai) _srv.ai = 'loading';
      if (_view === 'search' && _query === q) renderSearch();
      const ctrl = ('AbortController' in window) ? new AbortController() : null;
      if (ai) _aiCtrl = ctrl; else _srvCtrl = ctrl;
      try {
        const r = await fetch('/api/search?q=' + encodeURIComponent(q) + (ai ? '&ai=1' : ''), ctrl ? { signal: ctrl.signal } : {});
        data = await r.json();
        if (data && Array.isArray(data.results)) _srvMem.set(key, data);
      } catch (e) {
        if (e && e.name === 'AbortError') {
          if (ai && _srv.q === q && _srv.ai === 'loading') _srv.ai = 'idle';
          return;
        }
        data = null;
      }
    }
    if (_query !== q) return;
    _srv.q = q; _srv.loading = false;
    // a plain result that arrives after the AI answer must not wipe the answer
    if (data && !(!ai && _srv.ai === 'done' && _srv.data && _srv.data.answer && !data.answer)) _srv.data = data;
    if (ai) _srv.ai = data ? 'done' : 'failed';
    else if (data && data.answer) _srv.ai = 'done';
    if (_view === 'search') renderSearch();
  }
  window.paiAskAI = function () {
    clearTimeout(_aiTimer);
    const q = _query; const f = parseQuery(q);
    if (!q || q.length < 2 || f.source || f.topic) return;
    if (_srv.q === q && (_srv.ai === 'loading' || _srv.ai === 'done')) return;
    _srv.q = q;
    try { P.event && P.event('search_ai_ask'); } catch (e) {}
    runArchiveSearch(q, true);
  };
  window.paiSearchKey = function (value, input, ev) {
    if (!ev || ev.key !== 'Enter') return;
    if (input && input.blur) input.blur();
    window.paiAskAI();
  };
  const SPARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9z"/></svg>';
  function aiAnswerBox(srv) {
    const box = el('section', 'ai-answer');
    const state = srv ? srv.ai : 'idle';
    box.dataset.state = state;
    const data = srv && srv.data;
    const lab = from => from === 'web'
      ? 'Our stories don\u2019t cover this, so the AI wrote it from the web pages below. Check the sources.'
      : from === 'general'
        ? 'From the AI\u2019s general knowledge. Not checked against a source, and it may be out of date.'
        : 'Written with AI from PromptAI\u2019s stories. Check the sources.';
    const headFor = from => `<div class="ai-head">${SPARK}<span>${from === 'web' ? 'AI answer from the web' : 'AI answer'}</span><span class="ai-lab">${esc(lab(from))}</span></div>`;
    const head = headFor('stories');
    if (data && data.answer && data.answer.text) {
      const a = data.answer;
      box.dataset.from = a.from || 'stories';
      if (a.from === 'general') {
        box.innerHTML = headFor('general') + `<p class="ai-text">${esc(a.text)}</p>`;
        return box;
      }
      if (a.from === 'web' && Array.isArray(a.sources)) {
        const ws = a.sources;
        const safeUrl = u => /^https:\/\//i.test(u || '') ? u : '';
        const text = esc(a.text).replace(/\[(\d+)\]/g, (m, n) => { const w = ws[+n - 1]; return w && safeUrl(w.url) ? `<a class="ai-cite" href="${esc(safeUrl(w.url))}" target="_blank" rel="noopener nofollow" aria-label="Source ${n}: ${esc(w.title)}">${n}</a>` : ''; });
        const cites = (a.cites || []).filter(n => ws[n - 1] && safeUrl(ws[n - 1].url));
        box.innerHTML = headFor('web') + `<p class="ai-text">${text}</p>` +
          (cites.length ? `<ol class="ai-srcs">${cites.map(n => `<li value="${n}"><a class="ai-src" href="${esc(safeUrl(ws[n - 1].url))}" target="_blank" rel="noopener nofollow"><span class="ai-src-t">${esc(ws[n - 1].title)}</span><span class="ai-src-s">${esc(ws[n - 1].srcLabel)} \u2197</span></a></li>`).join('')}</ol>` : '');
        box.querySelectorAll('a.ai-cite, a.ai-src').forEach(x => { x.addEventListener('click', () => { try { P.event && P.event('search_web_source'); } catch (e) {} }); });
        return box;
      }
      // The server sends the cited stories in order, so the numbers start at 1.
      const res = Array.isArray(a.stories) && a.stories.length ? a.stories : (data.results || []);
      const text = esc(a.text).replace(/\[(\d+)\]/g, (m, n) => res[+n - 1] ? `<button type="button" class="ai-cite" data-n="${n}" aria-label="Source ${n}: ${esc(res[+n - 1].title)}">${n}</button>` : '');
      const cites = (a.cites || []).filter(n => res[n - 1]);
      box.innerHTML = head + `<p class="ai-text">${text}</p>` +
        (cites.length ? `<ol class="ai-srcs">${cites.map(n => `<li value="${n}"><button type="button" class="ai-src" data-n="${n}"><span class="ai-src-t">${esc(res[n - 1].title)}</span><span class="ai-src-s">${esc(res[n - 1].srcLabel || P.srcLabel(res[n - 1].src))}</span></button></li>`).join('')}</ol>` : '');
      box.querySelectorAll('[data-n]').forEach(b => { b.onclick = () => { const r = res[+b.dataset.n - 1]; if (r) openModal(srvStory(r)); }; });
      return box;
    }
    if (state === 'loading') {
      box.innerHTML = head.replace(/<span class="ai-lab">[\s\S]*?<\/span>/, '') + `<p class="ai-wait"><span class="ai-dot"></span>Looking through ${data && data.searched ? data.searched.toLocaleString('en-IN') : 'our'} stories, and the web if needed, for a short answer\u2026</p>`;
      // Show it is moving (Dec 2026 review): an answer takes about 10 seconds.
      const w = box.querySelector('.ai-wait'), t0 = Date.now();
      const steps = [[4000, 'Found matching stories. Reading them\u2026'], [9000, 'Writing your short answer\u2026']];
      steps.forEach(([ms, txt]) => setTimeout(() => { if (w && w.isConnected) w.innerHTML = '<span class="ai-dot"></span>' + txt; }, ms));
      return box;
    }
    if (state === 'done' || state === 'failed') {
      const note = (data && data.note) || (state === 'failed' ? 'The AI answer isn\u2019t available right now. Here are the matching stories.' : 'No story answers this directly. Here are the closest matches.');
      box.innerHTML = head.replace(/<span class="ai-lab">[\s\S]*?<\/span>/, '') + `<p class="ai-wait">${esc(note)}</p>`;
      return box;
    }
    box.innerHTML = `<button type="button" class="ai-ask">${SPARK}<span><strong>Ask AI</strong> for a short answer, from our stories or the web</span><span class="sum-cue-arr" aria-hidden="true">\u2192</span></button>`;
    box.querySelector('.ai-ask').onclick = () => window.paiAskAI();
    return box;
  }
  // "What is X?" searches show our own glossary definition first (web review 21 Dec).
  let _gloss = null, _glossLoading = false;
  function glossTerm(q) {
    let t = String(q || '').toLowerCase().trim().replace(/[?.!]+$/, '')
      .replace(/^(what\s*(is|are|'s|’s|does)|define|definition of|meaning of|explain)\s+/, '')
      .replace(/\s+(mean|means)(\s+in\s+ai)?$/, '')
      .replace(/^(an?|the)\s+/, '').replace(/\s+in\s+ai$/, '').replace(/[()]/g, '').trim();
    return t;
  }
  function glossMatch(q, defs) {
    const t = glossTerm(q); if (!t || !defs) return null;
    const alt = t.replace(/s$/, '');
    return defs.find(d => d.k.includes(t) || d.k.includes(alt)) || null;
  }
  window.PAI_gloss = { glossTerm, glossMatch };
  function glossBox() {
    if (!_gloss) {
      if (!_glossLoading) {
        _glossLoading = true;
        fetch('/glossary-defs.json').then(r => r.ok ? r.json() : []).catch(() => [])
          .then(d => { _gloss = Array.isArray(d) ? d : []; if (_query && glossMatch(_query, _gloss)) renderSearch(); });
      }
      return null;
    }
    const g = glossMatch(_query, _gloss); if (!g) return null;
    const box = el('section', 'gloss-def');
    box.innerHTML = `<p class="gloss-k">Definition</p><h2>${esc(g.n)}</h2><p>${esc(g.d)}</p>` +
      `<a class="gloss-more" href="${esc(g.u)}">Read the full definition in our glossary</a>`;
    return box;
  }

  function renderSearch() {
    const box = $('#search-list'); if (!box) return;
    const label = $('#search-q'); if (label) label.textContent = _query;
    box.innerHTML = '';
    if (!_query) return;
    const frag = document.createDocumentFragment();
    let total = 0;
    const f = parseQuery(_query);
    const srv = _srv.q === _query ? _srv : null;
    const shown = new Set();
    const gb = glossBox(); if (gb) { frag.appendChild(gb); total += 1; }
    if (!f.source && !f.topic) {
      // with our own definition on top, an AI answer shows only when it has one
      if (!gb || (srv && srv.data && srv.data.answer)) frag.appendChild(aiAnswerBox(srv));
      if (srv && srv.data && srv.data.results && srv.data.results.length) {
        // everyday news and guides first, research papers after them
        const raw = srv.data.results;
        const list = raw.filter(r => r.type !== 'paper').concat(raw.filter(r => r.type === 'paper'));
        list.forEach(r => shown.add(r.url));
        total += searchGroup('From our archive',
          list.slice(0, srv.more ? 24 : 8), r => storyCard(srvStory(r), { noThumb: !r.image }), frag, list.length);
        if (list.length > 8 && !srv.more) {
          const w = el('div', 'load-more-wrap');
          const b = el('button', 'load-more'); b.type = 'button'; b.textContent = 'Show ' + Math.min(16, list.length - 8) + ' more matches';
          b.onclick = () => { _srv.more = true; renderSearch(); };
          w.appendChild(b); frag.appendChild(w);
        }
      }
    }
    const notShown = arr => arr.filter(x => !shown.has(x.url));
    total += searchGroup('On PromptAI — prompts, glossary & guides', siteHits(f), siteCard, frag);
    total += searchGroup(shown.size ? 'Also in today\u2019s feed' : 'News', notShown(rankHits(_news, f)), s => storyCard(s), frag);
    total += searchGroup('Deep dives & explainers', notShown(rankHits(_blogs, f)), s => storyCard(s, { noThumb: true }), frag);
    total += searchGroup('Research papers', notShown(rankHits(_papers, f)), paperCard, frag);
    const toolHits = (f.source || f.topic || !f.words.length) ? [] : TOOLS.filter(t => {
      const txt = (t.name + ' ' + t.desc + ' ' + t.tag).toLowerCase();
      return f.words.every(w => txt.includes(w));
    });
    if (toolHits.length) {
      const d = el('div', 'sec-divider');
      d.innerHTML = `<div class="sec-row"><h2>Tools</h2><div class="line"></div><span style="font-size:0.8rem;color:var(--text-3)">${toolHits.length} result${toolHits.length === 1 ? '' : 's'}</span></div>`;
      frag.appendChild(d);
      const grid = el('div', 'tools-grid');
      toolHits.slice(0, 6).forEach(t => grid.appendChild(toolCard(t)));
      frag.appendChild(grid);
      total += toolHits.length;
    }
    // Search speed (19 Dec review): today's matches show at once; a quiet line says the archive is still coming.
    if (total && srv && srv.loading) {
      const n = el('div', 'search-more-note'); n.textContent = 'Still looking through older stories\u2026';
      n.style.cssText = 'font-size:0.85rem;color:var(--text-3);margin:0.5rem 0 0.75rem';
      frag.insertBefore(n, frag.children[1] || null);
    }
    box.appendChild(frag);
    const loading = !_loaded.news || !_loaded.research || !_loaded.deepdives || (srv && srv.loading);
    if (!total && !(srv && srv.data && srv.data.answer)) {
      const keep = box.querySelector('.ai-answer');
      box.innerHTML = loading
        ? '<div class="empty">Searching the live feeds…</div>'
        : '<div class="empty">No matches for “' + esc(_query) + '”. Try other words, or ask a question like <em>how are banks using AI agents?</em> Search covers our whole archive of news, papers and explainers, plus our prompts, glossary and tools.</div>';
      if (keep && !loading) box.insertBefore(keep, box.firstChild);
    }
  }
  window.clearSearch = function () {
    const si = $('#pai-search'); if (si) si.value = '';
    onSearch('');
  };

  // ── NAV ───────────────────────────────────────────────
  const VIEWS = ['home', 'news', 'research', 'deepdives', 'tools'];
  const VIEW_ALIASES = { learn: 'deepdives' }; // old links keep working
  function showView(view) {
    _view = view;
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const target = $('#view-' + view); if (target) target.classList.add('active');
    document.querySelectorAll('.tab[data-nav]').forEach(r => {
      const active = r.dataset.nav === view;
      r.classList.toggle('active', active);
      if (active) r.setAttribute('aria-current', 'true');
      else r.removeAttribute('aria-current');
    });
    // keep the active tab visible on narrow screens (no scrollIntoView — it
    // can scroll ancestors; nudge the tab strip's own scrollLeft instead)
    const tabsEl = $('#tabs'), at = document.querySelector('.tab.active[data-nav]');
    if (tabsEl && at) {
      const want = at.offsetLeft - 60;
      if (want < tabsEl.scrollLeft || at.offsetLeft + at.offsetWidth > tabsEl.scrollLeft + tabsEl.clientWidth) {
        tabsEl.scrollLeft = Math.max(0, want);
      }
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  // R27: each section lives at its own URL (#news, #research …) so Back
  // works, sections are linkable, and a refresh keeps your place.
  let _navFromUrl = false;
  window.go = function (view) {
    // navigating away from search clears the query
    if (_query) { _query = ''; const si = $('#pai-search'); if (si) si.value = ''; }
    clearTimeout(_qUrlT);
    if (/[?&]q=/.test(location.search)) { try { const u = new URL(location.href); u.searchParams.delete('q'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); } catch (e) {} }
    showView(view);
    if (view === 'research' && !_loaded.research) loadResearch('all');
    if (view === 'deepdives' && !_loaded.deepdives) loadDeepdives();
    if (view === 'tools') renderTools();
    if (!_navFromUrl && VIEWS.includes(view)) {
      const target = view === 'home'
        ? location.pathname + location.search
        : '#' + view;
      const current = location.hash || '';
      if ((view === 'home' && current) || (view !== 'home' && current !== target)) {
        try { history.pushState(null, '', target); } catch (e) { location.hash = view; }
      }
    }
  };
  function applyLocation() {
    let h = (location.hash || '').replace('#', '');
    h = VIEW_ALIASES[h] || h;
    const v = VIEWS.includes(h) ? h : 'home';
    if (v !== _view) { _navFromUrl = true; go(v); _navFromUrl = false; }
  }
  window.addEventListener('popstate', applyLocation);
  window.addEventListener('hashchange', applyLocation);
  window.toggleRail = function () {};

  // ── MODAL ─────────────────────────────────────────────
  let _modalUrl = '', _shareUrl = '';
  let _modalBackTo = '';
  let _modalStory = null;
  let _modalOpener = null; // focus returns here on close (a11y)
  // "Up next" — rank the loaded feeds against the story you're reading so the
  // modal can offer 2-3 related reads. Scores topic + source + title-keyword
  // overlap + recency, de-prioritises what you've already opened, and
  // backfills with the freshest news so the rail is never half-empty.
  function relatedStories(cur, n) {
    n = n || 3;
    const read = new Set((((window.paiAccount && window.paiAccount.getData()) || {}).history || []).map(x => x.url));
    const tok = t => new Set((t || '').toLowerCase().match(/[a-z]{4,}/g) || []);
    const curTok = tok(cur.title);
    const curTopic = cur.topic || cur.cat || '';
    const pool = _news.concat(_blogs, _papers);
    const seen = new Set([cur.url]);
    const scored = [];
    for (const s of pool) {
      if (!s.url || seen.has(s.url)) continue;
      seen.add(s.url);
      let score = 0;
      const sTopic = s.topic || s.cat || '';
      if (curTopic && sTopic && curTopic === sTopic) score += 4;
      if (cur.src && s.src && cur.src === s.src) score += 2;
      let overlap = 0; for (const w of tok(s.title)) if (curTok.has(w)) overlap++;
      score += Math.min(3, overlap);
      const age = Date.now() - P.storyMs(s);
      if (age > 0 && age < 24 * 3600e3) score += 1.5;
      else if (age > 0 && age < 7 * 24 * 3600e3) score += 0.8;
      score += Math.min(1.5, (_popular[s.url] || 0) * 0.15);
      if (read.has(s.url)) score -= 1.2;          // seen it — rank lower, don't drop
      if (score > 0.4) scored.push([score, s]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    const top = scored.slice(0, n).map(x => x[1]);
    const have = new Set(top.map(x => x.url).concat([cur.url]));
    // backfill pass 1: freshest UNREAD news. pass 2 (last resort): any fresh
    // news incl. already-read — a returning reader still gets a full rail.
    for (const allowRead of [false, true]) {
      if (top.length >= n) break;
      for (const s of _news) {
        if (top.length >= n) break;
        if (!s.url || have.has(s.url)) continue;
        if (!allowRead && read.has(s.url)) continue;
        have.add(s.url); top.push(s);
      }
    }
    return top;
  }
  function renderModalNext(cur) {
    const box = $('#m-next'); if (!box) return;
    const rel = relatedStories(cur, 3);
    if (rel.length < 2) { box.style.display = 'none'; box.innerHTML = ''; return; }
    box.style.display = 'block';
    box.innerHTML = '<div class="m-next-h">Up next</div>';
    const list = el('div', 'm-next-list');
    rel.forEach(s => {
      const d = el('div', 'm-next-item');
      const topic = (s.topic && s.topic !== 'General') ? ' · ' + esc((P.topicLabel ? P.topicLabel(s.topic) : s.topic)) : (s.cat ? ' · ' + esc(s.cat) : '');
      d.innerHTML = '<img src="' + P.srcFavicon(s.src, s.url) + '" alt="" loading="lazy" data-onerror="hide"/>' +
        '<div><h5>' + esc(s.title) + '</h5><span>' + esc(srcName(s)) + topic + '</span></div>';
      actionable(d, () => { P.event && P.event('next_story'); openModal(s); }, s.title);
      list.appendChild(d);
    });
    box.appendChild(list);
  }
  // 21 Dec web review, item 2: each open story gets its own address
  // (?story=...) and a step in the browser's history, so Back closes the
  // story and the address can be copied or shared. A story opened from
  // "Up next" replaces that step instead of adding another.
  function storyAddr(s) {
    return location.pathname + '?story=' + encodeURIComponent(s.url) + '&t=' + encodeURIComponent(String(s.title || '').slice(0, 200)) + '&src=' + encodeURIComponent(s.src || '') + location.hash;
  }
  window.openModal = function (s, opt) {
    try {
      const wasOpen = $('#modal').classList.contains('open');
      if (!(opt && opt.noPush) && s && /^https?:/.test(s.url || '')) {
        if (wasOpen && history.state && history.state.paiModal) history.replaceState({ paiModal: 1 }, '', storyAddr(s));
        else if (!wasOpen) history.pushState({ paiModal: 1 }, '', storyAddr(s));
      }
    } catch (e) {}
    if (!$('#modal').classList.contains('open')) _modalOpener = document.activeElement;
    _modalUrl = s.url;
    _modalStory = s;
    P.bumpReadCount(s.url);
    P.event && P.event('modal_open');
    if (window.paiAccount) window.paiAccount.record('history', { url: s.url, title: s.title, src: srcName(s) });
    // Story sheet (review item 5): the topic sits in the top bar; the source
    // is named once, last and small, under the buttons.
    $('#m-src').textContent = (s.topic && s.topic !== 'General') ? (P.topicLabel ? P.topicLabel(s.topic) : s.topic) : 'Story';
    const pill = $('#m-pill'); if (pill) pill.style.display = 'none';
    $('#m-title').textContent = s.title;
    const _ms = P.storyMs(s); const time = P.timeAgo(_ms);
    $('#m-meta').innerHTML = time ? `<time datetime="${_ms ? new Date(_ms).toISOString() : ''}">${time}</time>` : '';
    { const w = $('#m-why'), wt = $('#m-why-t'); if (w && wt) { wt.textContent = s.why || ''; w.hidden = !s.why; } }
    $('#m-text').innerHTML = s.brief ? '<p>' + esc(s.brief) + '</p>'
      : (goodExcerpt(s.desc, 80) ? esc(goodExcerpt(s.desc, 80)) : 'The full AI summary will appear here.');
    $('#m-note').innerHTML = `Based on reporting by <strong>${esc(srcName(s))}</strong> (${P.domainOf(s.url)}).` + (s.orig ? `<br>Original headline: ${esc(s.orig)}` : '');
    $('#m-read').href = s.url;
    $('#m-read').textContent = `Read the original at ${srcName(s)} ↗`;
    // Share our own story page, so friends land on PromptAI (Dec 2026 review).
    _shareUrl = 'https://promptai.in/home?story=' + encodeURIComponent(s.url) + '&t=' + encodeURIComponent(String(s.title || '').slice(0, 200)) + '&src=' + encodeURIComponent(s.src || '');
    const su = encodeURIComponent(_shareUrl), st = encodeURIComponent(s.title + ' via PromptAI');
    $('#m-x').href = `https://twitter.com/intent/tweet?url=${su}&text=${st}`;
    $('#m-li').href = `https://www.linkedin.com/sharing/share-offsite/?url=${su}`;
    { const wa = $('#m-wa'); if (wa) wa.href = `https://wa.me/?text=${st}%20${su}`; const tg = $('#m-tg'); if (tg) tg.href = `https://t.me/share/url?url=${su}&text=${st}`; }
    // One way to share: the phone's own share menu where there is one,
    // otherwise the row of share buttons plus Copy link.
    { const _cl = document.querySelector('#m-copy .lbl'), _row = document.querySelector('.modal-social');
      if (navigator.share) { if (_row) _row.style.display = 'none'; if (_cl) _cl.textContent = 'Share'; }
      else { if (_row) _row.style.display = ''; if (_cl) _cl.textContent = 'Copy link'; } }
    // save / like state (R28)
    const ms = $('#m-save'), ml = $('#m-like');
    if (ms) { const on = inList('saved', s.url); ms.classList.toggle('on', on); ms.setAttribute('aria-pressed', on); ms.onclick = () => { window.paiToggle('saved', ms, s); ms.setAttribute('aria-pressed', ms.classList.contains('on')); }; }
    if (ml) { const on = inList('liked', s.url); ml.classList.toggle('on', on); ml.setAttribute('aria-pressed', on); ml.onclick = () => { window.paiToggle('liked', ml, s); ml.setAttribute('aria-pressed', ml.classList.contains('on')); }; }
    // "Explain this paper" — AI explainer for arXiv items (R30)
    const ex = $('#m-explain');
    if (ex) {
      ex.innerHTML = '';
      ex.style.display = 'none';
      if (s.src === 'arxiv') {
        ex.style.display = 'block';
        const b = el('button', 'explain-btn');
        b.innerHTML = '✨ Explain this paper';
        b.onclick = () => explainPaper(s, ex);
        ex.appendChild(b);
      }
    }
    // The 60-word brief, when the feed has one, is the story; otherwise the AI summary.
    if (s.brief) { const n = $('#m-note'); if (n) n.innerHTML = `AI summary · source: <strong>${esc(srcName(s))}</strong>` + (s.orig ? `<br>Original headline: ${esc(s.orig)}` : ''); }
    else loadModalSummary(s); // ~100-word AI summary for any item (news, research, blogs…)
    renderModalNext(s);  // "Up next" — related reads to keep the session going
    renderContinue();    // reflect this open in the "Recently read" rail
    $('#modal').classList.add('open'); document.body.style.overflow = 'hidden';
    $('#modal').scrollTop = 0; // switching from an "Up next" pick starts at the top
    const x = document.querySelector('#modal .modal-x'); if (x) x.focus();
  };
  // AI summary in the modal. Most top stories, deep dives and papers have
  // one written ahead of time (/api/warm-summaries), so it shows at once.
  // Otherwise a clear "loading" line sits on top of the source's own text
  // until the summary arrives (usually ~5 s); on failure the text stays.
  const _sumCache = new Map();
  function showSummary(s, summary) {
    $('#m-text').innerHTML = summary.split(/\n\s*\n/).map(p => plainMd(p).trim()).filter(Boolean).map(p => '<p>' + esc(p) + '</p>').join('') || esc(plainMd(summary));
    const note = $('#m-note');
    if (note) note.innerHTML = `AI summary, may miss nuance · source: <strong>${esc(srcName(s))}</strong>`;
  }
  async function loadModalSummary(s) {
    if (!s || !s.url || !/^https?:/.test(s.url)) return;
    const note = $('#m-note'), text = $('#m-text');
    const fallbackNote = `Based on reporting by <strong>${esc(srcName(s))}</strong> (${P.domainOf(s.url)}).`;
    if (_sumCache.has(s.url)) { showSummary(s, _sumCache.get(s.url)); return; }
    let wait = null, slow = null;
    let preview = '';
    if (text) {
      // Make it obvious the short source text is only a preview: label it,
      // dim it, and show placeholder lines where the full summary will go.
      preview = text.innerHTML;
      text.innerHTML = '<div class="sum-preview"><span class="sum-preview-lbl">Short preview from ' + esc(P.domainOf(s.url)) + '</span><div class="sum-preview-t">' + preview + '</div></div>'
        + '<div class="sum-skel" aria-hidden="true"><i></i><i></i><i></i><i></i></div>';
      wait = el('div', 'sum-wait');
      wait.setAttribute('role', 'status');
      wait.innerHTML = '<span class="sum-spin" aria-hidden="true"></span><span class="sum-wait-t">Full AI summary is loading. Please wait about 5 seconds…</span>';
      text.insertBefore(wait, text.firstChild);
      slow = setTimeout(() => { const t = wait.querySelector('.sum-wait-t'); if (t) t.textContent = 'Still writing the full summary. Almost there…'; }, 9000);
    }
    if (note) note.innerHTML = `Source: <strong>${P.domainOf(s.url)}</strong>`;
    const done = () => { clearTimeout(slow); if (text && wait) text.innerHTML = preview; };
    const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 30000);
    try {
      const r = await fetch('/api/summarize', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
        body: JSON.stringify({ url: s.url, title: s.title, desc: s.desc || '' }),
      });
      const d = await r.json().catch(() => null);
      clearTimeout(to);
      if (d && d.summary) _sumCache.set(s.url, d.summary);
      if (_modalUrl !== s.url) return; // a different story was opened meanwhile
      done();
      if (d && d.summary) showSummary(s, d.summary);
      else if (note) note.innerHTML = fallbackNote;
    } catch (e) {
      clearTimeout(to);
      if (_modalUrl === s.url) { done(); if (note) note.innerHTML = fallbackNote; }
    }
  }
  async function explainPaper(s, box) {
    P.event && P.event('explain_click');
    box.innerHTML = '<div class="explain-loading">Reading the abstract…</div>';
    try {
      const r = await fetch('/api/explain', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: s.url, title: s.title, desc: s.desc || '' }),
      });
      const d = await r.json();
      if (d && d.explanation) {
        const html = esc(d.explanation)
          .replace(/(What it does:|Why it matters:|In plain English:)/g, '<strong>$1</strong>')
          .replace(/\n+/g, '<br/>');
        box.innerHTML = '<div class="explain-out">' + html + '<div class="explain-note">AI-generated from the abstract — check the paper for details.</div></div>';
      } else {
        box.innerHTML = '<div class="explain-loading">Explainer isn\u2019t available right now — open the paper below.</div>';
      }
    } catch (e) {
      box.innerHTML = '<div class="explain-loading">Explainer isn\u2019t available right now — open the paper below.</div>';
    }
  }
  window.closeModal = function (fromPop) {
    if (!$('#modal').classList.contains('open')) return;
    if (fromPop !== true && history.state && history.state.paiModal) { try { history.back(); return; } catch (e) {} }
    $('#modal').classList.remove('open'); document.body.style.overflow = '';
    if (_modalBackTo) { _modalBackTo = ''; _modalOpener = null; try { history.back(); return; } catch (e) {} }
    if (_modalOpener && _modalOpener.focus) { try { _modalOpener.focus(); } catch (e) {} }
    _modalOpener = null;
  };
  window.addEventListener('popstate', () => {
    if ($('#modal').classList.contains('open') && !(history.state && history.state.paiModal)) window.closeModal(true);
  });
  window.copyLink = function () {
    const lbl = document.querySelector('#m-copy .lbl');
    const url = _shareUrl || _modalUrl, title = (_modalStory && _modalStory.title) || document.title;
    if (navigator.share) {
      navigator.share({ title: title, url: url }).then(() => { P.event && P.event('web_share'); }).catch(() => {});
      return;
    }
    navigator.clipboard.writeText(url).then(() => { if (lbl) { lbl.textContent = 'Link copied'; setTimeout(() => { lbl.textContent = navigator.share ? 'Share' : 'Copy link'; }, 1800); } }).catch(() => toast('Copy failed'));
  };
  // n / → opens the first "Up next" related read (keeps the session going)
  document.addEventListener('keydown', e => {
    if (!$('#modal').classList.contains('open') || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
    if (e.key === 'n' || e.key === 'ArrowRight') { const first = document.querySelector('#m-next .m-next-item'); if (first) { e.preventDefault(); first.click(); } }
    else if (e.key === 's') { const b = $('#m-save'); if (b) { e.preventDefault(); b.click(); } }
    else if (e.key === 'l') { const b = $('#m-like'); if (b) { e.preventDefault(); b.click(); } }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); window.closeSheet && window.closeSheet(); $('#theme-menu').classList.remove('open'); $('#sub-menu').classList.remove('open'); $('#lang-menu').classList.remove('open'); const sg = $('#search-suggest'); if (sg) sg.classList.remove('open'); } });
  // "/" focuses the search box from anywhere (power-user shortcut). Ignored
  // while typing in a field, and won't fire with a modifier held.
  document.addEventListener('keydown', e => {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
    const s = $('#pai-search'); if (s) { e.preventDefault(); s.focus(); s.select && s.select(); }
  });

  // ── NEWSLETTER ────────────────────────────────────────
  // ── FOCUS TRAP (R25) — Tab cycles inside open modal / sheet ──
  function trapFocus(e) {
    if (e.key !== 'Tab') return;
    const containers = [];
    const m = $('#modal'); if (m && m.classList.contains('open')) containers.push(m.querySelector('.modal'));
    const sh = $('#sheet'); if (sh && sh.classList.contains('open')) containers.push(sh);
    const box = containers[containers.length - 1];
    if (!box) return;
    const focusables = [...box.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter(n => n.offsetParent !== null);
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && (document.activeElement === first || !box.contains(document.activeElement))) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !box.contains(document.activeElement))) {
      e.preventDefault(); first.focus();
    }
  }
  document.addEventListener('keydown', trapFocus, true);

  window.doSubscribe = function (e) {
    e.preventDefault();
    const email = $('#promo-email').value.trim();
    if (!email) return false;
    const pf = document.querySelector('input[name="promo-freq"]:checked');
    const freq = pf ? pf.value : 'daily';
    toast('Subscribing…');
    P.event && P.event('subscribe_submit');
    P.subscribe(email, freq).then(r => {
      if (r && (r.ok || r.success || r.status === 'ok' || r.subscribed)) {
        P.event && P.event('subscribe_success');
        toast(r.message || '✓ Subscribed! Check your inbox.');
      }
      else toast('✓ Thanks — you’re on the list.');
      $('#promo-email').value = '';
    }).catch(() => toast('Saved — we’ll be in touch.'));
    return false;
  };

  // ── LANGUAGE (Google Translate driven by our popover) ─────────
  window.toggleLangMenu = function (e) {
    e.stopPropagation();
    const m = $('#lang-menu'); m.classList.toggle('open');
    $('#theme-menu').classList.remove('open'); $('#sub-menu').classList.remove('open');
  };
  document.addEventListener('click', e => { if (!e.target.closest('#lang-menu') && !e.target.closest('#lang-btn')) $('#lang-menu').classList.remove('open'); });
  window.setLang = function (code) {
    try { localStorage.setItem('pai_lang', code); } catch (e) {}
    document.querySelectorAll('.lang-opt').forEach(o => o.classList.toggle('active', o.dataset.lang === code));
    $('#lang-menu') && $('#lang-menu').classList.remove('open');
    if (window.paiSetLang) window.paiSetLang(code); else location.reload();
  };
  function markActiveLang() {
    let cur = 'en'; try { cur = localStorage.getItem('pai_lang') || 'en'; } catch (e) {}
    document.querySelectorAll('.lang-opt').forEach(o => o.classList.toggle('active', o.dataset.lang === cur));
  }

  window.toggleThemeMenu = function (e) { e.stopPropagation(); $('#theme-menu').classList.toggle('open'); $('#sub-menu').classList.remove('open'); $('#lang-menu').classList.remove('open'); };
  document.addEventListener('click', e => { if (!e.target.closest('#theme-menu') && !e.target.closest('[data-act="toggleThemeMenu"]')) $('#theme-menu').classList.remove('open'); });

  // ── SUBSCRIBE POPOVER (top bar) ────────────────────
  window.toggleSubscribe = function (e) {
    e.stopPropagation();
    const m = $('#sub-menu'); m.classList.toggle('open'); $('#theme-menu').classList.remove('open');
    if (m.classList.contains('open')) { const i = $('#top-email'); if (i) setTimeout(() => i.focus(), 30); }
  };
  document.addEventListener('click', e => { if (!e.target.closest('#sub-menu') && !e.target.closest('#subscribe-btn')) $('#sub-menu').classList.remove('open'); });
  window.doTopSubscribe = function (e) {
    e.preventDefault();
    const input = $('#top-email'), email = (input && input.value || '').trim();
    if (!email) return false;
    const fr = document.querySelector('input[name="sub-freq"]:checked');
    const freq = fr ? fr.value : 'daily';
    P.event && P.event('subscribe_submit');
    P.subscribe(email, freq).then(r => {
      if (r && (r.ok || r.success || r.status === 'ok' || r.subscribed)) {
        P.event && P.event('subscribe_success');
        toast(r.message || '✓ Subscribed! Check your inbox.');
      }
      else toast('✓ Thanks — you’re on the list.');
      if (input) input.value = '';
    }).catch(() => toast('Saved — we’ll be in touch.'));
    $('#sub-menu').classList.remove('open');
    return false;
  };
  // R29: light themes + dark + follow-system (default = follow system)
  function systemDark() { try { return matchMedia('(prefers-color-scheme: dark)').matches; } catch (e) { return false; } }
  function applyTheme(t) {
    const eff = (!t || t === 'auto') ? (systemDark() ? 'dark' : 'default') : t;
    if (eff === 'default') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', eff);
    const THEME_BG = { 'default':'#ffffff', 'promptai':'#f3f6fc', 'slate':'#f7f5f1', 'dark':'#17181c' };
    let mc = document.querySelector('meta[name="theme-color"]');
    if (!mc) { mc = document.createElement('meta'); mc.setAttribute('name', 'theme-color'); document.head.appendChild(mc); }
    mc.setAttribute('content', THEME_BG[eff] || '#ffffff');
    document.querySelectorAll('.theme-opt').forEach(o => o.classList.toggle('active', (o.dataset.theme || '') === t));
  }
  window.applyPaiTheme = applyTheme;
  window.setTheme = function (t) {
    try { localStorage.setItem('pai_theme', t); } catch (e) {}
    applyTheme(t);
  };
  try {
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      let s = 'slate'; try { s = localStorage.getItem('pai_theme') || 'slate'; } catch (e) {}
      if (s === 'auto') applyTheme('auto');
    });
  } catch (e) {}

  // mobile: magnifier button reveals the search bar under the top bar
  window.toggleMobileSearch = function (e) {
    if (e) e.stopPropagation();
    const tb = document.querySelector('.topbar'); if (!tb) return;
    tb.classList.toggle('search-open');
    if (tb.classList.contains('search-open')) { const i = $('#pai-search'); if (i) setTimeout(() => i.focus(), 30); }
  };

  // ── TOAST ─────────────────────────────────────────────
  let _toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(_toastT); _toastT = setTimeout(() => t.classList.remove('show'), 2600); }
  window.toast = toast;

  // ── FIRST-RUN INTEREST PICKER (review #5/#10) ─────────
  // Shown once. Seeds "For you" instantly so new readers don't face a cold,
  // un-personalised feed. Choices persist in localStorage ('pai_interests').
  const ONB_TOPICS = ['LLMs', 'Agents', 'Business', 'Tools', 'Policy', 'Security', 'Science', 'Research', 'Vision', 'Robotics'];
  let _onbSel = [];
  function paiMaybeOnboard() {
    let done = false, has = false;
    try {
      done = !!localStorage.getItem('pai_onboarded');
      has = (JSON.parse(localStorage.getItem('pai_interests') || '[]') || []).length > 0;
    } catch (e) {}
    if (done || has) return;
    // One welcome only (Dec 2026 review): the language choice and swipe guide
    // greet a new reader, so the topic picker waits until the 3rd day they
    // open the full site.
    let days = [];
    try { days = JSON.parse(localStorage.getItem('pai_home_days') || '[]') || []; } catch (e) {}
    const today = new Date().toISOString().slice(0, 10);
    if (days.indexOf(today) < 0) { days.push(today); days = days.slice(-30); try { localStorage.setItem('pai_home_days', JSON.stringify(days)); } catch (e) {} }
    if (days.length < 3) return;
    const box = $('#onb-topics'); if (!box) return;
    box.innerHTML = '';
    _onbSel = [];
    ONB_TOPICS.forEach(t => {
      const b = el('button', 'onb-chip'); b.type = 'button'; b.textContent = (P.topicLabel ? P.topicLabel(t) : t);
      b.setAttribute('aria-pressed', 'false');
      b.onclick = () => {
        const on = b.classList.toggle('sel');
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (on) _onbSel.push(t); else _onbSel = _onbSel.filter(x => x !== t);
        const save = $('#onb-save'); if (save) save.disabled = _onbSel.length === 0;
      };
      box.appendChild(b);
    });
    const save = $('#onb-save'); if (save) save.disabled = true;
    $('#onboard').classList.add('open');
  }
  function paiCloseOnboard() {
    try { localStorage.setItem('pai_onboarded', '1'); } catch (e) {}
    const o = $('#onboard'); if (o) o.classList.remove('open');
  }
  window.paiSkipOnboard = function () { paiCloseOnboard(); P.event && P.event('onboard_skip'); };
  window.paiSaveOnboard = function () {
    try { localStorage.setItem('pai_interests', JSON.stringify(_onbSel)); } catch (e) {}
    paiCloseOnboard();
    P.event && P.event('onboard_save');
    renderForYou();
    if (_onbSel.length) toast('✨ Your feed is tuned to ' + _onbSel.slice(0, 3).map(t => (P.topicLabel ? P.topicLabel(t) : t)).join(', '));
  };

  // ── READING STREAK (review #10) — a quiet return cue. ─
  function renderStreak() {
    try {
      const today = new Date().toISOString().slice(0, 10);
      let s = {}; try { s = JSON.parse(localStorage.getItem('pai_streak') || '{}') || {}; } catch (e) {}
      if (s.last !== today) {
        const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
        s.n = (s.last === y) ? (s.n || 0) + 1 : 1;
        s.last = today;
        try { localStorage.setItem('pai_streak', JSON.stringify(s)); } catch (e) {}
      }
      if ((s.n || 0) >= 2) {
        const panel = $('#stats-panel');
        if (panel && !panel.querySelector('.streak-row')) {
          const row = el('div', 'stat-row streak-row');
          row.innerHTML = '<span class="k">Your reading streak</span><span class="v">' + s.n + ' day' + (s.n === 1 ? '' : 's') + '</span>';
          panel.insertBefore(row, panel.firstChild);
        }
      }
    } catch (e) {}
  }

  // ── COUNTERS ──────────────────────────────────────────
  function fmt(n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n); }
  // Content stats, not vanity visitor counters (R33).
  async function loadStats() {
    // still record the visit (ops data) — we just don't display it anymore
    try { P.syncStats(); } catch (e) {}
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    let stories = 0, papers = 0;
    try {
      const r = await fetch('/archive-data?limit=4000');
      const d = await r.json();
      if (d && !d.offline && Array.isArray(d.items)) {
        d.items.forEach(i => {
          if ((i.savedAt || 0) >= weekAgo) {
            if (i.type === 'paper') papers++; else stories++;
          }
        });
      }
    } catch (e) {}
    if (!stories && !papers) {
      // preview / cold KV — fall back to what's loaded in this session
      stories = _news.length + _blogs.length; papers = _papers.length;
    }
    // Count the sources that actually have items today, not every source we
    // know a name for (some are listed but have no feed).
    let sources = 0;
    try {
      const p = await P.loadPayload();
      const set0 = new Set();
      ['news', 'blogs', 'papers'].forEach(k => ((p && p[k]) || []).forEach(s => { if (s && s.src) set0.add(s.src); }));
      sources = set0.size;
    } catch (e) {}
    if (!sources) sources = new Set([..._news, ..._blogs, ..._papers].map(s => s && s.src).filter(Boolean)).size;
    const set = (id, v) => { const n = $(id); if (n) n.textContent = v; };
    if (stories) set('#stat-stories', fmt(stories));
    if (papers) set('#stat-papers', fmt(papers));
    if (sources) set('#stat-sources', String(sources));
    // The subscriber count is no longer published (review item 3, Dec 2026).
  }

  // ── RAIL SUBSCRIBE (mirrors the right-rail promo; always visible) ──
  window.doRailSubscribe = function (e) {
    e.preventDefault();
    const input = $('#rail-email');
    const email = (input && input.value || '').trim();
    if (!email) return false;
    P.event && P.event('subscribe_submit');
    P.subscribe(email).then(r => {
      if (r && (r.ok || r.success || r.status === 'ok' || r.subscribed)) {
        P.event && P.event('subscribe_success');
        toast(r.message || '✓ Subscribed! Check your inbox.');
      }
      else toast('✓ Thanks — you’re on the list.');
      if (input) input.value = '';
    }).catch(() => toast('Saved — we’ll be in touch.'));
    return false;
  };

  // ── BOOT ──────────────────────────────────────────────
  // ── ?story= deep link (Dec 2026): the daily email links each story to its
  //    AI summary here, with the original source last. Opens the story's
  //    summary window once the feed has loaded. A story that isn't in the
  //    loaded feed opens only when its address is on the named source's own
  //    site, so a crafted link can't put made-up text under our name. ──
  function openStoryFromUrl() {
    let u = '', t = '', src = '';
    try {
      const q = new URLSearchParams(location.search);
      u = q.get('story') || ''; t = (q.get('t') || '').slice(0, 300); src = (q.get('src') || '').slice(0, 40);
    } catch (e) { return; }
    if (!/^https:\/\//i.test(u)) return;
    const open = (s) => {
      try { P.event && P.event('email_story_open'); } catch (e) {}
      window.openModal(s, { noPush: true });
      // round 3 test (15 Dec 2026): a story opened from another PromptAI page
      // (an issue, a topic, the archive) closes back to that page, not to this one.
      try {
        const ref = document.referrer ? new URL(document.referrer) : null;
        _modalBackTo = (ref && ref.origin === location.origin && ref.pathname !== location.pathname && history.length > 1) ? ref.href : '';
      } catch (e) { _modalBackTo = ''; }
      // Drop the parameters so a reload or a shared link doesn't reopen it.
      try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
    };
    let s = findLoaded(u);
    if (s) return open(s);
    let dom = '';
    try { dom = new URL(P.srcFavicon(src) || 'https://x.invalid/').searchParams.get('domain') || ''; } catch (e) {}
    const host = P.domainOf(u);
    // 19 Dec review, bugs 11 and 12: a story opened from a link alone had only the
    // link's short title and no "Why it matters". Open it at once, then fill in the
    // full title, summary and why line from PromptAI's own story archive when it has them.
    const enrich = () => {
      if (!t) return;
      fetch('/api/search?q=' + encodeURIComponent(t.slice(0, 120)))
        .then(r => r.ok ? r.json() : null)
        .then(d => {
          const hit = d && (d.results || []).find(x => x && x.url === u);
          if (!hit || _modalUrl !== u || !$('#modal').classList.contains('open')) return;
          if (_modalStory) Object.assign(_modalStory, { title: hit.title || t, why: hit.why || '', desc: hit.desc || '' });
          if (hit.title && hit.title.length > t.length) $('#m-title').textContent = hit.title;
          const w = $('#m-why'), wt = $('#m-why-t');
          if (hit.why && w && wt) { wt.textContent = hit.why; w.hidden = false; }
        }).catch(() => {});
    };
    if (dom && t && (host === dom || host.endsWith('.' + dom))) { open({ url: u, title: t, src, desc: '', topic: '' }); enrich(); return; }
    // Older stories from past issues and the archive (Hacker News items and
    // the like): open only if PromptAI's own story archive holds that link,
    // and use the archive's own title and text.
    if (!t) return;
    fetch('/api/search?q=' + encodeURIComponent(t.slice(0, 120)))
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        const hit = d && (d.results || []).find(x => x && x.url === u);
        if (hit) open({ url: hit.url, title: hit.title, src: hit.src, desc: hit.desc || '', topic: hit.topic || '', why: hit.why || '' });
      }).catch(() => {});
  }
  function boot() {
    let saved = 'slate'; // unified site-wide default — matches pai-chrome.js + the swipe deck (was 'auto', which made the homepage differ from every other page)
    try { saved = localStorage.getItem('pai_theme') || 'slate'; } catch (e) {}
    applyPaiTheme(saved);
    markActiveLang();
    // hide search suggestions when the box loses focus
    const si0 = $('#pai-search');
    if (si0) si0.addEventListener('blur', () => setTimeout(() => { const b = $('#search-suggest'); if (b) b.classList.remove('open'); }, 150));
    // Example questions when the box is empty (Dec 2026 review), so a new
    // reader sees they can ask a full question and get an AI answer.
    const EXAMPLES = ['Will AI change my job?', 'What is ChatGPT?', 'Free AI tools for Excel', 'Is my data safe with AI apps?'];
    const showExamples = () => {
      const box = $('#search-suggest'); if (!box || (si0 && si0.value.trim())) return;
      box.innerHTML = '<div class="sg-hint">Try asking</div>';
      EXAMPLES.forEach(q => {
        const b = el('button', 'sg-op sg-ex'); b.type = 'button'; b.textContent = q;
        b.onmousedown = (ev) => { ev.preventDefault(); if (si0) si0.value = q; box.classList.remove('open'); onSearch(q); };
        box.appendChild(b);
      });
      box.classList.add('open');
    };
    if (si0) { si0.addEventListener('focus', showExamples); si0.addEventListener('input', () => { if (!si0.value.trim()) showExamples(); }); }
    // rail sources
    const railSrc = $('#rail-sources');
    if (railSrc) [['tc','techcrunch.com'],['openai','openai.com'],['hf','huggingface.co'],['google','research.google'],['arxiv','arxiv.org'],['hn','ycombinator.com']]
      .forEach(([src, dom]) => {
        const d = el('div', 'rail-src');
        d.innerHTML = `<img src="${favicon(dom)}" alt="" data-onerror="hide"/> ${P.srcLabel(src)}`;
        railSrc.appendChild(d);
      });
    renderTools();
    loadToolsJson(); // R35 — tools.json with lastReviewed dates
    renderSummary(); // R30 — "Today in 60 seconds"
    renderStreak();  // review #10 — return-visit streak cue
    renderContinue(); // "Recently read" rail
    paiMaybeOnboard(); // review #5/#10 — first-run interest picker
    // honor a #view hash (links from education.html / archive.html land on the right tab)
    let h = (location.hash || '').replace('#', '');
    h = VIEW_ALIASES[h] || h;
    if (VIEWS.includes(h)) go(h);
    // apply a search handed off from another page's top-bar search
    try {
      const pq = sessionStorage.getItem('pai_pending_search');
      if (pq) { sessionStorage.removeItem('pai_pending_search'); const si = $('#pai-search'); if (si) si.value = pq; onSearch(pq); window.paiAskAI(); }
    } catch (e) {}
    // honour a ?q= query param so the homepage SearchAction (schema.org) and
    // shared search URLs run search in-app (one unified search surface).
    try {
      const qp = new URLSearchParams(location.search).get('q');
      if (qp) { const si = $('#pai-search'); if (si) si.value = qp; onSearch(qp); window.paiAskAI(); }
      // ?find=1 (Search in the phone More menu): open the search box ready to type
      else if (new URLSearchParams(location.search).get('find') === '1') {
        const tb = document.querySelector('.topbar');
        if (tb && matchMedia('(max-width:640px)').matches) { if (!tb.classList.contains('search-open')) window.toggleMobileSearch(); }
        else { const si = $('#pai-search'); if (si) setTimeout(() => si.focus(), 60); }
      }
    } catch (e) {}
    loadNews().then(openStoryFromUrl, openStoryFromUrl);
    loadStats();
    // home sections load as you scroll toward them (research → blogs → tools)
    if ('IntersectionObserver' in window) {
      const lazy = [
        ['#home-research', () => { if (!_loaded.research) loadResearch('all'); }],
        ['#home-learn',    () => { if (!_loaded.deepdives) loadDeepdives(); }],
      ];
      lazy.forEach(([sel, fn]) => {
        const elx = $(sel); if (!elx) return;
        const io = new IntersectionObserver(entries => {
          entries.forEach(en => { if (en.isIntersecting) { io.disconnect(); fn(); } });
        }, { rootMargin: '400px 0px' });
        io.observe(elx);
      });
      // fallback warms (also keeps search results complete)
      setTimeout(() => { if (!_loaded.research) loadResearch('all'); }, 6000);
      setTimeout(() => { if (!_loaded.deepdives) loadDeepdives(); }, 8000);
    } else {
      setTimeout(() => { if (!_loaded.research) loadResearch('all'); }, 1200);
      setTimeout(() => { if (!_loaded.deepdives) loadDeepdives(); }, 2200);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
