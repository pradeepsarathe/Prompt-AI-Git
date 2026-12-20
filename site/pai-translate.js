/* ════════════════════════════════════════════════════════════════════
   PromptAI — self-contained site translator
   Translates ALL visible text (static + live feed) into the chosen
   language via Google's public gtx endpoint (CORS-enabled), with a
   persistent cache and a MutationObserver for content loaded later.
   Exposes window.paiSetLang(code). No backend, no widget.
   ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var ENDPOINT = 'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=auto&tl=';
  var SKIP = { SCRIPT:1, STYLE:1, NOSCRIPT:1, CODE:1, PRE:1, TEXTAREA:1, OPTION:1 };
  var curLang = 'en';
  try { curLang = localStorage.getItem('pai_lang') || 'en'; } catch (e) {}
  var origMap = new WeakMap();   // textNode -> original English string
  var cache = {};                // lang -> { original: translated }
  // Strings whose translation failed (network error, blocked, empty answer).
  // Kept for this visit only, never saved, so a bad connection can't leave a
  // story stuck in English. Retried after FAIL_RETRY_MS.
  var failed = {};               // lang -> { original: time of failure }
  var FAIL_RETRY_MS = 60000;
  function markFail(lang, o) { (failed[lang] = failed[lang] || {})[o] = Date.now(); }
  function recentlyFailed(lang, o) { var f = failed[lang]; return !!(f && f[o] && Date.now() - f[o] < FAIL_RETRY_MS); }
  function good(t) { return typeof t === 'string' && t.trim().length > 0; }
  var observer = null, busy = false;

  // Round 2 review (14 Dec): names stay as they are, and buttons and menus
  // use fixed, natural Hindi words instead of machine guesses.
  var KEEP = ['PromptAI', 'ChatGPT', 'OpenAI', 'Anthropic', 'Claude', 'Gemini', 'Google', 'Microsoft', 'Copilot',
    'Nvidia', 'NVIDIA', 'DeepSeek', 'Meta', 'WhatsApp', 'LinkedIn', 'YouTube', 'Perplexity', 'Mistral', 'Hugging Face',
    'GitHub', 'Llama', 'TechCrunch', 'The Verge', 'VentureBeat', 'Ars Technica', 'MIT News', 'Hacker News', 'arXiv',
    'MarkTechPost', 'Databricks', 'Towards Data Science', 'Analytics Insight', 'Google AI', 'Microsoft Research', 'Mistral AI', 'Grok', 'xAI', 'Samsung', 'Apple', 'Amazon', 'AWS', 'Reliance', 'Jio',
    'Infosys', 'TCS', 'Wipro', 'Sarvam'];
  var KEEP_RE = new RegExp('(^|[^A-Za-z])(' + KEEP.map(function (k) { return k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); })
    .sort(function (a, b) { return b.length - a.length; }).join('|') + ')(?![A-Za-z])', 'g');
  function protect(s) {
    return s.replace(KEEP_RE, function (m, pre, name) { return pre + 'ZQX' + KEEP.indexOf(name) + 'XQZ'; });
  }
  function unprotect(s) {
    return String(s || '').replace(/Z\s*Q\s*X\s*(\d+)\s*X\s*Q\s*Z/gi, function (m, n) { return KEEP[+n] || m; });
  }
  var FIXED = {
    hi: {
      'Back': 'वापस', 'Next': 'अगला', 'Save': 'सेव करें', 'Saved': 'सेव किया', 'Read': 'पढ़ें', 'Share': 'शेयर करें',
      'Briefing': 'ब्रीफ़िंग', 'Cards': 'कार्ड', 'Learn': 'सीखें', 'More': 'और', 'Search': 'खोजें',
      'Saved stories': 'सेव की गई ख़बरें', 'Past issues': 'पिछले अंक', 'Archive': 'पुरानी ख़बरें', 'Full site': 'पूरी साइट', 'Full website': 'पूरी वेबसाइट', 'Today’s briefing': 'आज की ब्रीफ़िंग', 'Keep reading': 'पढ़ते रहें', 'Share PromptAI': 'PromptAI शेयर करें', 'More of today’s stories': 'आज की और ख़बरें',
      'News': 'ख़बरें', 'Deep dives': 'विस्तार से', 'Tools': 'टूल्स', 'Prompts': 'प्रॉम्प्ट', 'Glossary': 'शब्दकोश',
      'Research papers': 'रिसर्च पेपर', 'Get the app': 'ऐप पाएं', 'Your account': 'आपका अकाउंट', 'Sign in': 'साइन इन करें',
      'Why it matters': 'यह क्यों ज़रूरी है', 'In short': 'संक्षेप में', 'Why it matters:': 'यह क्यों ज़रूरी है:', 'Full AI summary': 'पूरा AI सारांश',
      'Today in AI': 'आज AI में', 'Top story': 'मुख्य ख़बर', 'TOP STORY': 'मुख्य ख़बर', 'Subscribe': 'सब्सक्राइब करें',
      'More from PromptAI': 'PromptAI पर और', 'Dark or light theme': 'डार्क या लाइट थीम', 'Prompt library': 'प्रॉम्प्ट लाइब्रेरी',
      'Ready-to-use prompts': 'तैयार प्रॉम्प्ट, सीधे इस्तेमाल करें', 'Other': 'अन्य', 'Read at': 'पूरी ख़बर पढ़ें:', 'Language': 'भाषा',
      'Search AI news': 'AI ख़बरें खोजें', 'Topics': 'विषय', 'Learn AI': 'AI सीखें',
      'Follow PromptAI': 'PromptAI को फ़ॉलो करें', 'Follow on WhatsApp': 'WhatsApp पर फ़ॉलो करें',
      'Follow on LinkedIn': 'LinkedIn पर फ़ॉलो करें', 'About and standards': 'हमारे बारे में',
      'Dark or light': 'डार्क या लाइट', 'Share PromptAI': 'PromptAI शेयर करें', 'AI words in plain English': 'AI शब्द, आसान भाषा में',
      'Longer reads and explainers': 'लंबे लेख और आसान व्याख्याएं',
      'Everything else': 'बाकी सब', 'More to read': 'और पढ़ें', 'Every section of PromptAI': 'PromptAI के सभी हिस्से',
      'Opinion': 'राय', 'Podcast': 'पॉडकास्ट', 'From the company': 'कंपनी की ओर से', 'Extra read': 'और पढ़ने को', 'Top 10 done': 'टॉप 10 पूरे',
      'You\u2019ve read today\u2019s top 10': 'आपने आज की टॉप 10 ख़बरें पढ़ लीं', 'Keep swiping for extra reads.': 'और पढ़ने के लिए स्वाइप करते रहें।',
      'Older stories': 'पिछले हफ़्तों की ख़बरें खोजें', 'Every day\u2019s brief': 'हर दिन का सार',
      'Every news story, newest first': 'सारी ख़बरें, सबसे नई पहले', 'New AI apps and tools to try': 'आज़माने के लिए नए AI ऐप और टूल',
      'New papers in plain words': 'नए रिसर्च पेपर, आसान शब्दों में', 'All stories': 'सारी ख़बरें'
    }
  };
  // Round 2 test (15 Dec 2026): a few words the machine gets wrong in AI news.
  var POLISH = {
    hi: [[/योगिनी/g, 'एल्फ़'], [/(प्रॉम्प्ट|AI)\s+संकेत/g, '$1 प्रॉम्प्ट'], [/संकेत (लाइब्रेरी|पुस्तकालय)/g, 'प्रॉम्प्ट लाइब्रेरी'],
      [/द वर्ज/g, 'The Verge'], [/टेकक्रंच/g, 'TechCrunch'], [/हैकर न्यूज़?/g, 'Hacker News']]
  };
  function polish(lang, t) {
    var p = POLISH[lang]; if (!p || typeof t !== 'string') return t;
    p.forEach(function (r) { t = t.replace(r[0], r[1]); });
    return t;
  }
  // The search box hint is an attribute, not text, so set it here.
  var HINTS = { hi: { 'Search AI news and topics': 'AI ख़बरें और विषय खोजें', 'Search AI news': 'AI ख़बरें खोजें', 'Search': 'खोजें' } };
  function fixHints(lang) {
    try {
      document.querySelectorAll('input[placeholder]').forEach(function (el) {
        if (!el.hasAttribute('data-ph-en')) el.setAttribute('data-ph-en', el.getAttribute('placeholder'));
        var en = el.getAttribute('data-ph-en'), f = HINTS[lang] && HINTS[lang][en];
        el.setAttribute('placeholder', f || en);
      });
    } catch (e) {}
  }
  // button captions drawn from data-cap (CSS text) are not text nodes, so set them here
  function fixCaps(lang) {
    try {
      document.querySelectorAll('[data-cap]').forEach(function (el) {
        if (!el.hasAttribute('data-cap-en')) el.setAttribute('data-cap-en', el.getAttribute('data-cap'));
        var en = el.getAttribute('data-cap-en'), f = FIXED[lang] && FIXED[lang][en];
        el.setAttribute('data-cap', f || en);
      });
    } catch (e) {}
  }

  function loadCache(lang) {
    if (cache[lang]) return cache[lang];
    try { localStorage.removeItem('pai_tr_' + lang); } catch (e) {}
    try { cache[lang] = JSON.parse(localStorage.getItem('pai_tr2_' + lang) || '{}'); } catch (e) { cache[lang] = {}; }
    var fx = FIXED[lang]; if (fx) Object.keys(fx).forEach(function (k) { cache[lang][k] = fx[k]; });
    // Clean entries saved by older versions when a translation failed: an
    // empty value, or a whole sentence "translated" to itself in English.
    var c = cache[lang], dropped = false;
    if (lang !== 'en') Object.keys(c).forEach(function (k) {
      var v = c[k];
      if (!good(v) || (v === k && k.length > 40)) { delete c[k]; dropped = true; }
    });
    if (dropped) saveCache(lang);
    return c;
  }
  function saveCache(lang) { try { localStorage.setItem('pai_tr2_' + lang, JSON.stringify(cache[lang])); } catch (e) {} }

  function translatable(s) {
    if (!s) return false;
    var t = s.trim();
    if (t.length < 2) return false;
    return /[A-Za-z\u00C0-\u024F]/.test(t);   // must contain latin letters
  }

  function collect(root) {
    var out = [];
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var p = node.parentNode;
        if (!p || SKIP[p.nodeName]) return NodeFilter.FILTER_REJECT;
        if (p.nodeName === 'svg' || (p.namespaceURI && p.namespaceURI.indexOf('svg') > -1)) return NodeFilter.FILTER_REJECT;
        if (p.closest && p.closest('[data-no-translate]')) return NodeFilter.FILTER_REJECT;
        if (!translatable(node.nodeValue)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var n; while ((n = walker.nextNode())) out.push(n);
    return out;
  }

  function fetchChunk(group, lang, c) {
    var q = group.map(protect).join('\n');
    return fetch(ENDPOINT + lang + '&q=' + encodeURIComponent(q))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var translated = unprotect((j[0] || []).map(function (x) { return x[0]; }).join(''));
        var parts = translated.split('\n');
        if (parts.length === group.length) {
          group.forEach(function (o, i) { if (good(parts[i])) c[o] = parts[i]; else markFail(lang, o); });
          return;
        }
        // counts mismatch → translate each individually
        return group.reduce(function (chain, o) {
          return chain.then(function () {
            if (o in c) return;
            return fetch(ENDPOINT + lang + '&q=' + encodeURIComponent(protect(o)))
              .then(function (r) { return r.json(); })
              .then(function (jj) {
                var t = unprotect((jj[0] || []).map(function (x) { return x[0]; }).join(''));
                if (good(t)) c[o] = t; else markFail(lang, o);
              })
              .catch(function () { markFail(lang, o); });
          });
        }, Promise.resolve());
      })
      .catch(function () { group.forEach(function (o) { if (!(o in c)) markFail(lang, o); }); });
  }

  function translateStrings(strings, lang) {
    var c = loadCache(lang);
    var seen = {}, need = [];
    strings.forEach(function (s) { if (!(s in c) && !seen[s] && !recentlyFailed(lang, s)) { seen[s] = 1; need.push(s); } });
    if (!need.length) return Promise.resolve(c);
    var chunks = [], cur = [], len = 0;
    need.forEach(function (s) {
      if (len + s.length > 1000 && cur.length) { chunks.push(cur); cur = []; len = 0; }
      cur.push(s); len += s.length + 1;
    });
    if (cur.length) chunks.push(cur);
    return chunks.reduce(function (chain, g) { return chain.then(function () { return fetchChunk(g, lang, c); }); }, Promise.resolve())
      .then(function () { saveCache(lang); return c; });
  }

  // 19 Dec review, bug 8: count the translations still on their way, so "Translated"
  // shows only once the cards that appeared meanwhile are in the new language too.
  var inflight = 0;
  function applyTo(nodes, lang) {
    if (!nodes.length) return Promise.resolve();
    inflight++;
    var done = function () { inflight = Math.max(0, inflight - 1); };
    return applyTo0(nodes, lang).then(done, function (e) { done(); throw e; });
  }
  function whenSettled(maxMs) {
    var t0 = Date.now(), quiet = 0;
    return new Promise(function (res) {
      (function tick() {
        quiet = inflight ? 0 : quiet + 1;
        if (quiet >= 3 || Date.now() - t0 > maxMs) return res();
        setTimeout(tick, 150);
      })();
    });
  }
  function applyTo0(nodes, lang) {
    var strings = nodes.map(function (n) {
      var o = origMap.get(n); if (o === undefined) { o = n.nodeValue; origMap.set(n, o); }
      return o.trim();
    });
    return translateStrings(strings, lang).then(function (c) {
      nodes.forEach(function (n) {
        var o = origMap.get(n), key = o.trim(), tr = c[key];
        if (tr && tr !== key) n.nodeValue = o.replace(key, polish(lang, tr));
      });
    });
  }

  // Apply what the cache already knows right away, inside the observer
  // callback, so a re-rendered card never paints in English first.
  // Returns the nodes the cache doesn't know yet.
  function cachedNow(nodes, lang) {
    var c = loadCache(lang), miss = [];
    nodes.forEach(function (n) {
      var o = origMap.get(n); if (o === undefined) { o = n.nodeValue; origMap.set(n, o); }
      var key = o.trim(), tr = c[key];
      if (good(tr)) { if (tr !== key) n.nodeValue = o.replace(key, polish(lang, tr)); }
      else if (!recentlyFailed(lang, key)) miss.push(n);
    });
    return miss;
  }

  // Story text the cache doesn't know yet stays hidden until its translation
  // arrives (at most 2.5 s), instead of flashing in English first.
  var HOLD_IN = '.swipe-card, .reader, #modal, .modal';
  (function () {
    var st = document.createElement('style');
    st.textContent = '.pai-trw:not(.stamp){opacity:.55;transition:opacity .2s;}';
    (document.head || document.documentElement).appendChild(st);
  })();
  function hold(nodes) {
    var els = [];
    nodes.forEach(function (n) {
      var p = n.parentElement;
      if (!p || !p.closest || !p.closest(HOLD_IN) || p.classList.contains('pai-trw')) return;
      // never fade in something that is meant to be invisible (the swipe stamps)
      try { if (getComputedStyle(p).opacity === '0') return; } catch (e) {}
      p.classList.add('pai-trw'); els.push(p);
    });
    if (els.length) setTimeout(function () { release(els); }, 2500);
    return els;
  }
  function release(els) { els.forEach(function (e) { e.classList.remove('pai-trw'); }); }

  function translateNodes(nodes, lang) {
    var miss = cachedNow(nodes, lang);
    if (!miss.length) return Promise.resolve();
    var held = hold(miss);
    return applyTo(miss, lang).then(function () { release(held); }, function () { release(held); });
  }

  function startObserver(lang) {
    if (observer) observer.disconnect();
    var pending = [];
    observer = new MutationObserver(function (muts) {
      var added = [];
      muts.forEach(function (m) {
        (m.addedNodes || []).forEach(function (node) {
          if (node.nodeType === 3) { if (translatable(node.nodeValue)) added.push(node); }
          else if (node.nodeType === 1) { added.push.apply(added, collect(node)); }
        });
      });
      if (!added.length) return;
      var miss = cachedNow(added, lang);
      if (!miss.length) return;
      hold(miss);
      pending.push.apply(pending, miss);
      clearTimeout(observer._t);
      observer._t = setTimeout(function () {
        var batch = pending; pending = [];
        var held = batch.map(function (n) { return n.parentElement; }).filter(function (e) { return e && e.classList.contains('pai-trw'); });
        applyTo(batch, lang).then(function () { release(held); }, function () { release(held); });
      }, 40);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function translatePage(lang) {
    if (!lang || lang === 'en') return Promise.resolve();
    if (busy) return Promise.resolve(); busy = true;
    document.documentElement.setAttribute('lang', lang);
    fixCaps(lang); fixHints(lang);
    startObserver(lang);   // watch first, so cards added while this runs are caught too
    return translateNodes(collect(document.body), lang).then(function () {
      busy = false;
      document.documentElement.classList.remove('pai-tr-boot');
    });
  }

  // Warm the cache for text that is about to appear (e.g. the next card's
  // article text), so it shows already translated.
  window.paiPrefetch = function (strings) {
    if (!curLang || curLang === 'en' || !strings || !strings.length) return;
    var list = strings.map(function (x) { return (x || '').trim(); }).filter(translatable);
    if (list.length) translateStrings(list, curLang);
  };

  // public API — called by the language popover (setLang → paiSetLang)
  window.paiSetLang = function (code) {
    try { localStorage.setItem('pai_lang', code); } catch (e) {}
    if (!code || code === 'en') { location.reload(); return; }   // revert = reload to original
    curLang = code;
    // Reflect the active language on the document so screen readers and search
    // engines announce/treat the content correctly (a11y + i18n correctness).
    try { document.documentElement.setAttribute('lang', code); } catch (e) {}
    if (window.toast) window.toast('Translating…');
    translatePage(code).then(function () { return whenSettled(20000); }).then(function () { if (window.toast) window.toast('✓ Translated'); });
  };

  function boot() {
    if (!curLang || curLang === 'en') document.documentElement.classList.remove('pai-tr-boot');
    if (curLang && curLang !== 'en') {
      try { document.documentElement.setAttribute('lang', curLang); } catch (e) {}
      translatePage(curLang);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
