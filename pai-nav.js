/* ════════════════════════════════════════════════════════════════════
   PromptAI - phone navigation (Dec 2026 ease-of-use review)
   On phones the top bar had 6 round buttons and a row of 8 section tabs
   that ran off the screen. This file gives every full-site page the same
   calm layout on phones:
     - top bar: logo, search, language, Subscribe, account
     - a bottom bar with the 4 places a reader needs:
       Briefing (/home) | Cards (the swipe deck at /) | Learn | More
     - "More" opens a sheet with the other sections, the archive, past
       issues and the dark/light theme switch.
   Computers keep the full top bar and tabs. The swipe page (/) gets the
   same bar on phones too (round 2 review, 14 Dec), with Cards lit; its
   own Back / Next bar sits just above it. Not used inside the widget.
   ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.__paiNav) return;
  window.__paiNav = true;
  var path = location.pathname.replace(/\.html$/, '');
  if (path.indexOf('/embed/') === 0 || path === '/widget') return;
  var onSwipe = path === '/' || path === '/index';

  var ICON = {
    brief: '<svg viewBox="0 0 24 24"><path d="M4 5h16v2H4zm0 4h10v2H4zm0 4h16v2H4zm0 4h10v2H4z"/></svg>',
    cards: '<svg viewBox="0 0 24 24"><path d="M16 4H8a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3zm1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1z"/></svg>',
    learn: '<svg viewBox="0 0 24 24"><path d="M12 3 1 9l11 6 9-4.91V17h2V9zM5 13.18v4L12 21l7-3.82v-4L12 17z"/></svg>',
    more: '<svg viewBox="0 0 24 24"><path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z"/></svg>'
  };
  var here = onSwipe ? 'cards' : path === '/home' ? 'brief' : (path === '/education' || path.indexOf('/learn') === 0) ? 'learn' : '';

  var css =
    '.pai-bnav,.pai-more,.pai-more-bg{display:none}' +
    '@media print{.pai-bnav,.pai-more,.pai-more-bg{display:none!important}}' +
    '@media (max-width:640px){' +
      'html.has-bnav body{padding-bottom:calc(62px + env(safe-area-inset-bottom))}' +
      /* the top bar drops what moved into the bottom bar */
      'html.has-bnav .topbar .swipe-return,html.has-bnav .topbar [data-act="toggleThemeMenu"]{display:none!important}' +
      'html.has-bnav .tabs{display:none!important}' +
      /* swipe page: the card stops above the bar; account, theme and Full site move into More */
      'html.has-bnav .app{height:calc(100dvh / .9 - 62px - env(safe-area-inset-bottom))!important;padding-bottom:0!important}' +
      'html.has-bnav .appbar #signin-btn,html.has-bnav .appbar #avatar-btn,html.has-bnav .appbar #theme-btn,html.has-bnav .appbar #full-site{display:none!important}' +
      'html.has-bnav .acct-nudge,html.has-bnav .app ~ .pai-ia{bottom:calc(122px + env(safe-area-inset-bottom))!important}' +
      /* things that sit at the bottom of the screen move above the bar */
      'html.has-bnav #to-top{bottom:calc(76px + env(safe-area-inset-bottom))!important}' +
      'html.has-bnav #toast{bottom:calc(84px + env(safe-area-inset-bottom))!important}' +
      'html.has-bnav #offline-bar{bottom:calc(76px + env(safe-area-inset-bottom))!important}' +
      'html.has-bnav .pai-ia,html.has-bnav .fl-card{bottom:calc(74px + env(safe-area-inset-bottom))!important}' +
      '.pai-bnav{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:120;background:var(--card,#fff);' +
        'border-top:1px solid var(--border-soft,#e5e1d8);padding:4px 4px calc(4px + env(safe-area-inset-bottom));' +
        'box-shadow:0 -2px 10px rgba(0,0,0,.05)}' +
      '.pai-bnav a,.pai-bnav button{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;' +
        'min-height:52px;border:0;background:none;color:var(--text-2,#57534e);font-size:11.5px;font-weight:600;line-height:1.1;font-family:inherit;' +
        'text-decoration:none;cursor:pointer;border-radius:10px;-webkit-tap-highlight-color:transparent}' +
      '.pai-bnav svg{width:22px;height:22px;fill:currentColor}' +
      '.pai-bnav .on{color:var(--accent,#0f766e)}' +
      '.pai-more-bg.show{display:block;position:fixed;inset:0;z-index:121;background:rgba(0,0,0,.32)}' +
      '.pai-more.show{display:block;position:fixed;left:0;right:0;bottom:0;z-index:122;background:var(--card,#fff);color:var(--text,#1c1917);' +
        'border-radius:18px 18px 0 0;padding:14px 16px calc(18px + env(safe-area-inset-bottom));max-height:80vh;overflow-y:auto;' +
        'box-shadow:0 -8px 30px rgba(0,0,0,.18)}' +
      '.pai-more h4{margin:4px 4px 10px;font-size:13px;font-weight:700;color:var(--text-3,#6f6a64)}' +
      '.pai-more .grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}' +
      '.pai-more a,.pai-more button.row{display:flex;align-items:center;min-height:46px;padding:0 14px;border-radius:12px;' +
        'background:var(--bg-subtle,#edeae3);color:var(--text,#1c1917);font-size:14.5px;font-weight:600;line-height:1.2;font-family:inherit;' +
        'text-decoration:none;border:0;text-align:left;cursor:pointer}' +
      '.pai-more .wide{grid-column:1/-1}' +
      '.pai-more .close{float:right;border:0;background:none;font-size:22px;line-height:1;color:var(--text-2,#57534e);' +
        'width:40px;height:40px;margin:-8px -6px 0 0;cursor:pointer}' +
    '}';

  function build() {
    if (!document.querySelector(onSwipe ? '.appbar' : '.topbar') || document.querySelector('.pai-bnav')) return;
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    document.documentElement.classList.add('has-bnav');

    var onHome = path === '/home';
    var nav = document.createElement('nav');
    nav.className = 'pai-bnav';
    nav.setAttribute('aria-label', 'Main');
    nav.innerHTML =
      '<a href="/home"' + (here === 'brief' ? ' class="on" aria-current="page"' : '') + '>' + ICON.brief + 'Briefing</a>' +
      '<a href="/"' + (here === 'cards' ? ' class="on" aria-current="page"' : '') + '>' + ICON.cards + 'Cards</a>' +
      '<a href="/education"' + (here === 'learn' ? ' class="on" aria-current="page"' : '') + '>' + ICON.learn + 'Learn</a>' +
      '<button type="button" aria-haspopup="dialog" aria-expanded="false">' + ICON.more + 'More</button>';
    document.body.appendChild(nav);

    var bg = document.createElement('div'); bg.className = 'pai-more-bg';
    var sheet = document.createElement('div');
    sheet.className = 'pai-more'; sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-label', 'More from PromptAI');
    var sec = function (h, label) { return onHome ? '#' + h : '/home#' + h; };
    var hasTheme = !!document.querySelector('[data-act="toggleThemeMenu"],#theme-btn');
    var hasAcct = onSwipe && !!document.getElementById('signin-btn');
    sheet.innerHTML =
      '<button type="button" class="close" aria-label="Close">\u00d7</button><h4>More from PromptAI</h4>' +
      '<div class="grid">' +
        '<a href="/?saved=1" data-more="saved">Saved stories</a>' +
        '<a href="/home?find=1" data-more="search">Search</a>' +
        (onSwipe ? '<a href="/home">Full site</a>' : '') +
        (hasAcct ? '<button type="button" class="row" data-more="account">Your account</button>' : '') +
        '<a href="' + sec('news') + '">News</a>' +
        '<a href="' + sec('deepdives') + '">Deep dives</a>' +
        '<a href="' + sec('tools') + '">Tools</a>' +
        '<a href="/prompts">Prompts</a>' +
        '<a href="/issues">Past issues</a>' +
        '<a href="/archive">Archive</a>' +
        '<a href="' + sec('research') + '">Research papers</a>' +
        '<a href="/glossary">Glossary</a>' +
        (hasTheme ? '<button type="button" class="row wide" data-more="theme">Dark or light theme</button>' : '') +
        '<a class="wide" href="/app">Get the app</a>' +
      '</div>';
    document.body.appendChild(bg); document.body.appendChild(sheet);

    // On the briefing page itself, "Briefing" goes back to the top view without a reload.
    if (onHome) nav.querySelector('a[href="/home"]').addEventListener('click', function (e) {
      if (typeof window.go === 'function') { e.preventDefault(); window.go('home'); window.scrollTo(0, 0); }
    });
    if (onSwipe) nav.querySelector('a[href="/"]').addEventListener('click', function (e) {
      e.preventDefault(); var ov = document.getElementById('ov-done'); if (ov) ov.classList.remove('show', 'browse');
      var rc = document.getElementById('reader-close'); var rd = document.getElementById('reader');
      if (rd && rd.classList.contains('open') && rc) rc.click(); window.scrollTo(0, 0);
    });
    var moreBtn = nav.querySelector('button');
    function open() { bg.classList.add('show'); sheet.classList.add('show'); moreBtn.setAttribute('aria-expanded', 'true'); var c = sheet.querySelector('.close'); if (c) c.focus(); }
    function close() { bg.classList.remove('show'); sheet.classList.remove('show'); moreBtn.setAttribute('aria-expanded', 'false'); }
    moreBtn.addEventListener('click', open);
    bg.addEventListener('click', close);
    sheet.querySelector('.close').addEventListener('click', close);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    sheet.addEventListener('click', function (e) {
      var t = e.target.closest('a,button[data-more]'); if (!t) return;
      var m = t.getAttribute('data-more');
      if (m === 'theme') {
        close();
        var b = document.querySelector('[data-act="toggleThemeMenu"]') || document.getElementById('theme-btn');
        if (b) setTimeout(function () { b.click(); }, 30);
        return;
      }
      // already on the page that has it: open it in place
      if (m === 'saved' && onSwipe && document.getElementById('saved-btn')) { e.preventDefault(); close(); document.getElementById('saved-btn').click(); return; }
      if (m === 'search') {
        var sb = document.querySelector('[data-act="toggleMobileSearch"]');
        if (sb && typeof window.toggleMobileSearch === 'function') { e.preventDefault(); close(); setTimeout(function () { var tb = document.querySelector('.topbar'); if (!tb || !tb.classList.contains('search-open')) window.toggleMobileSearch(); window.scrollTo(0, 0); }, 30); return; }
      }
      if (m === 'account') {
        close();
        var ab = document.getElementById('avatar-btn'), sbn = document.getElementById('signin-btn');
        var use = (ab && ab.style.display !== 'none') ? ab : sbn;
        if (typeof window.openSheet === 'function') setTimeout(function () { window.openSheet(); }, 30);
        else if (use) setTimeout(function () { use.click(); }, 30);
        return;
      }
      close();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
