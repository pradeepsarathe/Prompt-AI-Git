/* ════════════════════════════════════════════════════════════════════
   pai-lang.js — one language switch for every PromptAI page (2026-12-11)
   • Laptop/tablet: an "EN | हिं | 🌐" switch in the top bar — one tap
     for English or Hindi, the globe opens every language.
   • Phone: a single 🌐 button (keeps the top bar from overflowing) that
     opens a bottom sheet with EN / हिन्दी first.
   • Indian languages first, each written in its own script; no flags.
   • The choice is saved (localStorage pai_lang, same key as before), so
     one pick applies on every page.
   • Loads the existing translator (pai-translate.js) only when needed.
   Placement: replaces the old 🌐 #lang-btn where a page has one, else
   goes into .topbar-actions / the homepage app bar / the server-page
   header, else floats top-right.
   ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.__paiLang) return; window.__paiLang = true;

  var LANGS = [
    // code, native name, English name, short label, group
    ['en', 'English', 'English', 'EN', 'top'],
    ['hi', 'हिन्दी', 'Hindi', 'हिं', 'top'],
    ['mr', 'मराठी', 'Marathi', 'मरा', 'in'],
    ['bn', 'বাংলা', 'Bengali', 'বাং', 'in'],
    ['ta', 'தமிழ்', 'Tamil', 'தமி', 'in'],
    ['te', 'తెలుగు', 'Telugu', 'తెలు', 'in'],
    ['gu', 'ગુજરાતી', 'Gujarati', 'ગુજ', 'in'],
    ['kn', 'ಕನ್ನಡ', 'Kannada', 'ಕನ್ನ', 'in'],
    ['ml', 'മലയാളം', 'Malayalam', 'മല', 'in'],
    ['pa', 'ਪੰਜਾਬੀ', 'Punjabi', 'ਪੰਜ', 'in'],
    ['ur', 'اردو', 'Urdu', 'اردو', 'in'],
    ['es', 'Español', 'Spanish', 'ES', 'world'],
    ['fr', 'Français', 'French', 'FR', 'world'],
    ['pt', 'Português', 'Portuguese', 'PT', 'world'],
    ['ar', 'العربية', 'Arabic', 'عر', 'world'],
    ['zh-CN', '中文', 'Chinese', '中文', 'world'],
    ['ja', '日本語', 'Japanese', '日本', 'world'],
    ['ru', 'Русский', 'Russian', 'RU', 'world']
  ];
  function info(code) { for (var i = 0; i < LANGS.length; i++) if (LANGS[i][0] === code) return LANGS[i]; return LANGS[0]; }
  var cur = 'en';
  try { cur = localStorage.getItem('pai_lang') || 'en'; } catch (e) {}
  if (!LANGS.some(function (l) { return l[0] === cur; })) cur = 'en';

  /* ── styles (site colour tokens, with fallbacks for pages without them) ── */
  var css = '' +
    '.pl{display:inline-flex;align-items:center;flex:none;font-family:inherit;}' +
    '.pl-seg{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:18px;background:var(--bg-subtle,#f1f3f4);border:1px solid var(--border-soft,#e3e3e3);}' +
    '.pl-seg button{height:28px;min-width:34px;padding:0 10px;border:none;border-radius:15px;background:transparent;color:var(--text-2,#5f6368);font-weight:600;font-size:12.5px;line-height:1;font-family:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;}' +
    '.pl-seg button:hover{color:var(--accent,#0f766e);}' +
    '.pl-seg button[aria-pressed="true"]{background:var(--card,#fff);color:var(--accent,#0f766e);box-shadow:0 1px 3px rgba(0,0,0,.12);}' +
    '.pl-seg .pl-more svg{width:16px;height:16px;fill:currentColor;}' +
    '.pl-seg .pl-more .car{width:10px;height:10px;opacity:.7;}' +
    '.pl-pop{position:fixed;z-index:400;width:290px;max-height:min(70vh,520px);overflow-y:auto;background:var(--card,#fff);color:var(--text,#202124);border:1px solid var(--border-soft,#e3e3e3);border-radius:16px;box-shadow:0 14px 40px rgba(0,0,0,.18);padding:8px;font-family:inherit;}' +
    '.pl-pop[hidden]{display:none;}' +
    '.pl-pop h4{margin:8px 10px 6px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--text-3,#80868b);}' +
    '.pl-quick{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:2px 4px 6px;}' +
    '.pl-quick button{height:44px;border-radius:12px;border:1px solid var(--border-soft,#e3e3e3);background:var(--bg,#fafafa);color:var(--text,#202124);font-weight:600;font-size:15px;line-height:1;font-family:inherit;cursor:pointer;}' +
    '.pl-quick button[aria-pressed="true"]{border-color:var(--accent,#0f766e);color:var(--accent,#0f766e);background:color-mix(in srgb,var(--accent,#0f766e) 8%,var(--card,#fff));}' +
    '.pl-opt{display:flex;align-items:center;gap:10px;width:100%;min-height:40px;padding:8px 10px;border:none;border-radius:10px;background:none;color:var(--text,#202124);font-size:15px;line-height:1.2;font-family:inherit;text-align:left;cursor:pointer;}' +
    '.pl-opt:hover,.pl-opt:focus-visible{background:var(--bg-subtle,#f1f3f4);outline:none;}' +
    '.pl-opt .en{font-size:12px;color:var(--text-3,#80868b);}' +
    '.pl-opt .ck{margin-left:auto;color:var(--accent,#0f766e);font-weight:700;opacity:0;}' +
    '.pl-opt[aria-checked="true"]{color:var(--accent,#0f766e);font-weight:600;}' +
    '.pl-opt[aria-checked="true"] .ck{opacity:1;}' +
    '.pl-note{margin:8px 10px 4px;font-size:11.5px;line-height:1.45;color:var(--text-3,#80868b);}' +
    '.pl-float{position:fixed;top:12px;right:12px;z-index:300;}' +
    '.pl-dim{position:fixed;inset:0;z-index:399;background:rgba(0,0,0,.32);}' +
    '.pl-dim[hidden]{display:none;}' +
    /* phone: one globe button + bottom sheet */
    '@media (max-width:600px){' +
      '.pl-seg{padding:0;border:none;background:none;gap:0;}' +
      '.pl-seg .pl-q,.pl-seg .pl-more .car{display:none;}' +
      '.pl-seg .pl-more{position:relative;width:34px;min-width:34px;height:34px;padding:0;border-radius:50%;justify-content:center;background:var(--card,#fff);border:1px solid var(--border-soft,#e3e3e3);box-shadow:none;}' +
      '.pl-seg .pl-more[aria-pressed="true"]{box-shadow:none;}' +
      '.pl-seg .pl-more svg{width:17px;height:17px;}' +
      /* homepage app bar: keep the EN | हिं | 🌐 switch (compact) so first-time visitors
         can see the site comes in other languages; the globe still opens the bottom sheet */
      '.appbar .pl-seg{padding:2px;gap:1px;border:1px solid var(--border-soft,#e3e3e3);background:var(--bg-subtle,#f1f3f4);}' +
      '.appbar .pl-seg .pl-q{display:inline-flex;height:26px;min-width:0;padding:0 7px;font-size:12px;}' +
      '.appbar .pl-seg .pl-more{width:28px;min-width:28px;height:26px;border:none;border-radius:15px;background:transparent;}' +
      '.appbar .pl-seg .pl-more svg{width:16px;height:16px;}' +
      /* make room on full top bars: the Swipe shortcut goes icon-only on phones */
      '.topbar-actions .pl ~ .swipe-return{font-size:0;gap:0;padding-left:10px;padding-right:10px;}' +
      '.pl-seg .pl-more .lbl{position:absolute;right:-5px;bottom:-5px;font-size:9px;font-weight:700;line-height:1.25;padding:1px 4px;border-radius:8px;background:var(--accent,#0f766e);color:#fff;}' +
      '.pl-pop{left:0!important;right:0;top:auto!important;bottom:0;width:auto;max-height:78vh;border-radius:18px 18px 0 0;padding:10px 10px calc(14px + env(safe-area-inset-bottom));}' +
    '}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  /* ── translator: reuse it if the page has it, else load it on demand ── */
  var me = document.currentScript || document.querySelector('script[src*="pai-lang.js"]');
  var mySrc = me && me.getAttribute('src');
  var trSrc = mySrc ? mySrc.replace('pai-lang.js', 'pai-translate.js') : '/pai-translate.js';
  var trPromise = null;
  function translator() {
    if (window.paiSetLang) return Promise.resolve();
    if (trPromise) return trPromise;
    trPromise = new Promise(function (res) {
      var existing = document.querySelector('script[src*="pai-translate.js"]');
      if (existing) { existing.addEventListener('load', function () { res(); }); setTimeout(res, 3000); return; }
      var s = document.createElement('script'); s.src = trSrc; s.onload = function () { res(); }; s.onerror = function () { res(); };
      document.head.appendChild(s);
    });
    return trPromise;
  }

  function setLang(code) {
    if (code === cur) { closeMenu(); return; }
    try { localStorage.setItem('pai_lang', code); } catch (e) {}
    try { if (window.PAI && PAI.event) PAI.event('lang_' + code.toLowerCase()); } catch (e) {}
    if (code === 'en') { location.reload(); return; } // back to the original English
    cur = code; paint(); closeMenu();
    translator().then(function () { if (window.paiSetLang) window.paiSetLang(code); });
  }

  /* ── the switch ── */
  var GLOBE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zm6.93 6h-2.95a15.65 15.65 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.92 8zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2s.06 1.34.14 2zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.99 7.99 0 0 1 5.08 16zm2.95-8H5.08a7.99 7.99 0 0 1 4.33-3.56A15.65 15.65 0 0 0 8.03 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66c-.09-.66-.16-1.32-.16-2s.07-1.35.16-2h4.68c.09.65.16 1.32.16 2s-.07 1.34-.16 2zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56zM16.36 14c.08-.66.14-1.32.14-2s-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2z"/></svg>';
  var CARET = '<svg class="car" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg>';
  var wrap = document.createElement('div');
  wrap.className = 'pl'; wrap.setAttribute('data-no-translate', '');
  wrap.innerHTML = '<div class="pl-seg" role="group" aria-label="Language">' +
    '<button class="pl-q" data-l="en" title="English">EN</button>' +
    '<button class="pl-q" data-l="hi" title="हिन्दी (Hindi)">हिं</button>' +
    '<button class="pl-more" aria-haspopup="true" aria-expanded="false" title="All languages">' + GLOBE + '<span class="lbl"></span>' + CARET + '</button>' +
    '</div>';
  var more = wrap.querySelector('.pl-more');

  var dim = document.createElement('div'); dim.className = 'pl-dim'; dim.hidden = true;
  var pop = document.createElement('div');
  pop.className = 'pl-pop'; pop.hidden = true; pop.setAttribute('role', 'menu'); pop.setAttribute('aria-label', 'Choose language'); pop.setAttribute('data-no-translate', '');
  function optHTML(l) { return '<button class="pl-opt" role="menuitemradio" data-l="' + l[0] + '" lang="' + l[0] + '"><span>' + l[1] + '</span>' + (l[1] !== l[2] ? '<span class="en">' + l[2] + '</span>' : '') + '<span class="ck">✓</span></button>'; }
  pop.innerHTML = '<h4>Language</h4>' +
    '<div class="pl-quick"><button data-l="en">English</button><button data-l="hi" lang="hi">हिन्दी</button></div>' +
    '<h4>Indian languages</h4>' + LANGS.filter(function (l) { return l[4] === 'in'; }).map(optHTML).join('') +
    '<h4>Other languages</h4>' + LANGS.filter(function (l) { return l[4] === 'world'; }).map(optHTML).join('') +
    '<p class="pl-note">Machine-translated for reading. Source links stay in the original language. Choose English to switch back.</p>';

  function paint() {
    var i = info(cur), quick = cur === 'en' || cur === 'hi';
    wrap.querySelectorAll('.pl-q').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-l') === cur ? 'true' : 'false'); });
    more.setAttribute('aria-pressed', quick ? 'false' : 'true');
    more.querySelector('.lbl').textContent = i[3];
    // laptop: label only for languages beyond EN/हिं · phone: small badge whenever it isn't English
    // (on the homepage app bar the phone switch shows EN | हिं too, so it follows the laptop rule)
    more.querySelector('.lbl').style.display = ((narrow() && !wrap.closest('.appbar')) ? cur === 'en' : quick) ? 'none' : '';
    more.setAttribute('aria-label', 'Language: ' + i[2] + '. Choose language');
    pop.querySelectorAll('[data-l]').forEach(function (b) {
      var on = b.getAttribute('data-l') === cur;
      if (b.classList.contains('pl-opt')) b.setAttribute('aria-checked', on ? 'true' : 'false'); else b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function narrow() { return window.matchMedia && matchMedia('(max-width:600px)').matches; }
  function openMenu() {
    if (!pop.parentNode) { document.body.appendChild(dim); document.body.appendChild(pop); }
    pop.hidden = false; more.setAttribute('aria-expanded', 'true');
    if (narrow()) { dim.hidden = false; }
    else {
      var r = more.getBoundingClientRect(), w = 290;
      var left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
      pop.style.left = left + 'px'; pop.style.top = (r.bottom + 8) + 'px';
    }
    var a = pop.querySelector('[aria-checked="true"],[aria-pressed="true"]'); if (a) a.focus();
  }
  function closeMenu() { pop.hidden = true; dim.hidden = true; more.setAttribute('aria-expanded', 'false'); }

  wrap.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    if (b === more) { pop.hidden ? openMenu() : closeMenu(); return; }
    setLang(b.getAttribute('data-l'));
  });
  pop.addEventListener('click', function (e) { var b = e.target.closest('[data-l]'); if (b) { e.stopPropagation(); setLang(b.getAttribute('data-l')); } });
  dim.addEventListener('click', closeMenu);
  document.addEventListener('click', function (e) { if (!pop.hidden && !pop.contains(e.target) && !wrap.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !pop.hidden) { closeMenu(); more.focus(); } }, true);
  window.addEventListener('resize', function () { closeMenu(); paint(); });

  /* ── place it ── */
  function place() {
    // never translate the brand name
    document.querySelectorAll('.brand, .brand-text').forEach(function (el) { el.setAttribute('data-no-translate', ''); });
    var old = document.getElementById('lang-btn');
    if (old) {
      old.parentNode.insertBefore(wrap, old); old.style.display = 'none';
      var om = document.getElementById('lang-menu'); if (om) om.style.display = 'none';
    } else if (document.querySelector('.appbar #theme-btn')) {
      var t = document.querySelector('.appbar #theme-btn'); t.parentNode.insertBefore(wrap, t);
    } else if (document.querySelector('.topbar-actions')) {
      var ta = document.querySelector('.topbar-actions'); ta.insertBefore(wrap, ta.firstChild);
    } else if (document.querySelector('header.top, header.topbar')) {
      var h = document.querySelector('header.top, header.topbar'); wrap.style.marginLeft = 'auto'; h.appendChild(wrap);
    } else {
      wrap.classList.add('pl-float'); document.body.appendChild(wrap);
    }
    paint();
    if (cur !== 'en') translator(); // the translator applies the saved language when it loads
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', place); else place();
  window.paiLangOpen = openMenu;
})();
