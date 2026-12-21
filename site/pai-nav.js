/* ════════════════════════════════════════════════════════════════════
   PromptAI - phone navigation, Inshorts style (15 Dec 2026)
   Pradeep: "Make the site as much possible as inshorts app. And all other
   extra things we will have in the more icon just keep card option only in
   the app and mobile version."

   Phone mode (html.pai-ph) = a screen up to 640px wide, or the Android app,
   and never the laptop deck (html.desk).
     - The swipe cards page (/) is one screen: the card and a slim top bar
       with the logo and a "More" button. No bottom tabs, nothing below.
       Swiping right on the first card opens More (like Inshorts' Discover).
     - Every other page gets a slim bottom bar: Cards | More.
     - "More" opens one full-screen panel with everything else: search,
       saved stories, account, language, theme, the briefing, Learn,
       prompts, past issues, archive, topics, follow links and the rest.
     - The phone's Back button closes the panel.
   Laptops and tablets keep the full top bar and tabs. Not used inside
   the widget.
   ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.__paiNav) return;
  window.__paiNav = true;
  var path = location.pathname.replace(/\.html$/, '');
  if (path.indexOf('/embed/') === 0 || path === '/widget') return;
  var onSwipe = path === '/' || path === '/index';
  var onHome = path === '/home';
  var isApp = /PromptAIAndroid\//.test(navigator.userAgent);
  var root = document.documentElement;

  function phone() {
    if (root.classList.contains('desk')) return false;
    if (isApp) return true;
    try { return matchMedia('(max-width:640px)').matches; } catch (e) { return false; }
  }
  function setMode() { root.classList.toggle('pai-ph', phone()); }
  setMode();

  var I = function (d) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>'; };
  var ICON = {
    cards: I('M16 4H8a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h8a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3zm1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1z'),
    more: I('M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z'),
    web: I('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.93 6h-2.95a15.65 15.65 0 0 0-1.38-3.56A8.03 8.03 0 0 1 18.93 8zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14a8.2 8.2 0 0 1 0-4h3.38a16.5 16.5 0 0 0 0 4zm.81 2h2.95c.32 1.25.78 2.45 1.38 3.56A7.99 7.99 0 0 1 5.07 16zm2.95-8H5.07a7.99 7.99 0 0 1 4.33-3.56A15.65 15.65 0 0 0 8.02 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66a14.7 14.7 0 0 1 0-4h4.68a14.7 14.7 0 0 1 0 4zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95a8.03 8.03 0 0 1-4.33 3.56zM16.36 14a16.5 16.5 0 0 0 0-4h3.38a8.2 8.2 0 0 1 0 4z'),
    back: I('M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z'),
    search: I('M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z'),
    saved: I('M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2z'),
    user: I('M12 12a5 5 0 1 0-5-5 5 5 0 0 0 5 5zm0 2c-3.34 0-10 1.67-10 5v3h20v-3c0-3.33-6.66-5-10-5z'),
    theme: I('M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.39 5.39 0 0 1-4.4 2.26 5.4 5.4 0 0 1-5.4-5.4c0-1.81.89-3.41 2.26-4.4-.44-.06-.9-.1-1.36-.1z'),
    brief: I('M4 5h16v2H4zm0 4h10v2H4zm0 4h16v2H4zm0 4h10v2H4z'),
    learn: I('M12 3 1 9l11 6 9-4.91V17h2V9zM5 13.18v4L12 21l7-3.82v-4L12 17z'),
    prompt: I('M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM9.5 13.5 6 10l3.5-3.5 1.06 1.06L8.12 10l2.44 2.44zm5 0-1.06-1.06L15.88 10l-2.44-2.44L14.5 6.5 18 10z'),
    issues: I('M19 3h-1V1h-2v2H8V1H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 16H5V8h14zM7 10h5v5H7z'),
    archive: I('M20.54 5.23 19.15 3.55A1.45 1.45 0 0 0 18 3H6a1.49 1.49 0 0 0-1.16.55L3.46 5.23A2 2 0 0 0 3 6.5V19a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.5a2 2 0 0 0-.46-1.27zM12 17.5 6.5 12H10v-2h4v2h3.5zM5.12 5l.81-1h12l.94 1z'),
    deep: I('M3 5h7a3 3 0 0 1 3 3v12a2.5 2.5 0 0 0-2.5-2.5H3zm18 0h-7a3 3 0 0 0-3 3v12a2.5 2.5 0 0 1 2.5-2.5H21z'),
    book: I('M18 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM6 4h5v8l-2.5-1.5L6 12z'),
    app: I('M17 1H7a2 2 0 0 0-2 2v18a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V3a2 2 0 0 0-2-2zm0 18H7V5h10zm-5-1.5 3.5-3.5-1.4-1.4-1.1 1.1V8h-2v4.7l-1.1-1.1-1.4 1.4z'),
    share: I('M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7a3.3 3.3 0 0 0 0-1.4l7.05-4.11A3 3 0 1 0 15 5a3 3 0 0 0 .09.7L8.04 9.81a3 3 0 1 0 0 4.38l7.12 4.16a2.9 2.9 0 1 0 2.84-2.27z'),
    wa: I('M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.8 14.03c-.24.68-1.42 1.32-1.95 1.36-.5.05-.97.23-3.27-.68-2.77-1.09-4.52-3.93-4.66-4.11-.13-.18-1.11-1.48-1.11-2.82s.7-2 .95-2.27c.25-.27.54-.34.72-.34h.52c.17.01.39-.06.61.47.23.54.77 1.88.84 2.02.07.13.11.29.02.47-.09.18-.13.29-.27.45-.13.16-.28.35-.4.47-.13.13-.27.28-.12.55.16.27.7 1.15 1.5 1.86 1.03.92 1.9 1.2 2.17 1.34.27.13.43.11.59-.07.16-.18.68-.79.86-1.06.18-.27.36-.23.61-.13.25.09 1.58.75 1.85.88.27.14.45.2.52.32.07.11.07.66-.17 1.33z'),
    li: I('M20.45 20.45h-3.55v-5.57c0-1.33-.03-3.04-1.85-3.04-1.86 0-2.14 1.45-2.14 2.94v5.67H9.36V9h3.41v1.56h.05c.47-.9 1.63-1.85 3.36-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.12 2.06 2.06 0 0 1 0 4.12zM7.12 20.45H3.55V9h3.57v11.45z'),
    chev: '<svg class="go" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>'
  };

  var css =
    '.pai-bnav,.pai-more,.pai-more-bg{display:none}' +
    '@media print{.pai-bnav,.pai-more,.pai-more-bg,#more-btn{display:none!important}}' +
    /* ── phones and the app, every page except the cards page: Cards | More ── */
    'html.pai-ph.has-bnav body{padding-bottom:calc(58px + env(safe-area-inset-bottom))}' +
    'html.pai-ph.has-bnav .topbar .swipe-return,html.pai-ph.has-bnav .topbar [data-act="toggleThemeMenu"]{display:none!important}' +
    'html.pai-ph.has-bnav .tabs{display:none!important}' +
    'html.pai-ph.has-bnav #to-top{bottom:calc(72px + env(safe-area-inset-bottom))!important}' +
    'html.pai-ph.has-bnav #toast{bottom:calc(80px + env(safe-area-inset-bottom))!important}' +
    'html.pai-ph.has-bnav #offline-bar{bottom:calc(72px + env(safe-area-inset-bottom))!important}' +
    'html.pai-ph.has-bnav .pai-ia,html.pai-ph.has-bnav .fl-card{bottom:calc(70px + env(safe-area-inset-bottom))!important}' +
    '.pai-tmore{display:none}' +
    /* 21 Dec (Pradeep: "so many links don't work ... the more option ... became buggy"): every inner page now gets the
       same two labelled buttons at the top right, Cards and More, and the rest of the top bar folds into More */
    '.pai-tnav{display:none}' +
    'html.pai-ph.has-tnav .topbar{display:flex;align-items:center}' +
    'html.pai-ph.has-tnav .topbar > :not(.brand):not(.pai-tnav){display:none!important}' +
    'html.pai-ph .pai-tnav{display:flex;align-items:center;gap:6px;margin-left:auto;flex:none}' +
    'html.pai-ph .pai-tcards{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 13px 0 11px;border:1px solid var(--border,#d6d3cb);border-radius:17px;' +
      'background:var(--card,#fff);color:var(--text,#1c1917);font-size:.84rem;font-weight:600;text-decoration:none;-webkit-tap-highlight-color:transparent}' +
    'html.pai-ph .pai-tcards svg{width:18px;height:18px;fill:currentColor}' +
    'html.pai-ph .pai-tmore{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 13px 0 11px;margin-left:4px;border:1px solid var(--border,#d6d3cb);border-radius:17px;' +
      'background:var(--card,#fff);color:var(--text,#1c1917);font:inherit;font-size:.84rem;font-weight:600;cursor:pointer;-webkit-tap-highlight-color:transparent}' +
    'html.pai-ph .pai-tmore svg{width:18px;height:18px;fill:currentColor}' +
    'html.pai-ph.has-tnav .tabs,html.pai-ph.has-tnav .topbar-actions > :not(.swipe-return):not(.pai-tmore){display:none!important}' +
    'html.pai-ph.has-tnav .topbar .search-wrap{display:none!important}' +
    'html.pai-ph .pai-bnav{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:120;background:var(--card,#fff);' +
      'border-top:1px solid var(--border-soft,#e5e1d8);padding:3px 8px calc(3px + env(safe-area-inset-bottom));box-shadow:0 -2px 10px rgba(0,0,0,.05)}' +
    '.pai-bnav a,.pai-bnav button{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;' +
      'min-height:50px;border:0;background:none;color:var(--text-2,#57534e);font-size:11.5px;font-weight:600;line-height:1.1;font-family:inherit;' +
      'text-decoration:none;cursor:pointer;border-radius:10px;-webkit-tap-highlight-color:transparent}' +
    '.pai-bnav svg{width:22px;height:22px;fill:currentColor}' +
    /* ── the More panel: one full screen, slides in from the left like Inshorts' Discover ── */
    '.pai-more-bg.show{display:block;position:fixed;inset:0;z-index:240;background:rgba(0,0,0,.35)}' +
    '.pai-more{position:fixed;top:0;bottom:0;left:0;z-index:241;width:min(100vw,440px);background:var(--bg,#f7f5f1);color:var(--text,#1c1917);' +
      'overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;transform:translateX(-102%);visibility:hidden;' +
      'transition:transform .26s cubic-bezier(.22,1,.36,1),visibility 0s linear .26s;box-shadow:8px 0 40px rgba(0,0,0,.18);font-family:inherit;text-align:left}' +
    '.pai-more.ready{display:block}' +
    '.pai-more.show{transform:none;visibility:visible;transition:transform .26s cubic-bezier(.22,1,.36,1)}' +
    '@media (prefers-reduced-motion:reduce){.pai-more,.pai-more.show{transition:none}}' +
    '.pai-more .pm-top{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:6px;padding:calc(8px + env(safe-area-inset-top)) 10px 8px;' +
      'background:var(--bg,#f7f5f1);border-bottom:1px solid var(--border-soft,#e5e1d8)}' +
    '.pai-more .pm-top h2{flex:1;margin:0;padding:0;border:0;font-family:inherit;line-height:1.3;font-size:17px;font-weight:700;letter-spacing:-.2px;color:var(--text,#1c1917)}' +
    '.pai-more .pm-x{width:42px;height:42px;display:flex;align-items:center;justify-content:center;border:0;border-radius:50%;background:none;color:var(--text,#1c1917);cursor:pointer}' +
    '.pai-more .pm-x svg{width:22px;height:22px;fill:currentColor}' +
    '.pai-more .pm-body{padding:12px 14px calc(28px + env(safe-area-inset-bottom))}' +
    '.pai-more form{display:flex;align-items:center;gap:8px;height:46px;padding:0 6px 0 14px;margin:0 0 14px;border-radius:23px;' +
      'background:var(--card,#fff);border:1px solid var(--border,#d6d3cb)}' +
    '.pai-more form svg{width:20px;height:20px;fill:var(--text-3,#6f6a64);flex:none}' +
    '.pai-more form input{flex:1;min-width:0;height:44px;border:0;background:none;outline:none;font:inherit;font-size:15px;color:var(--text,#1c1917);-webkit-appearance:none;appearance:none}' +
    '.pai-more form button{height:34px;padding:0 14px;border:0;border-radius:17px;background:var(--accent,#0f766e);color:#fff;font:inherit;font-size:13.5px;font-weight:700;cursor:pointer}' +
    ':root[data-theme="dark"] .pai-more form button{color:#17181c}' +
    '.pai-more .pm-quick{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:6px}' +
    '.pai-more .pm-quick a,.pai-more .pm-quick button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:74px;padding:8px 4px;' +
      'border:1px solid var(--border-soft,#e5e1d8);border-radius:14px;background:var(--card,#fff);color:var(--text,#1c1917);font:inherit;font-size:12.5px;font-weight:600;' +
      'line-height:1.2;text-align:center;text-decoration:none;cursor:pointer;position:relative}' +
    '.pai-more .pm-quick svg{width:24px;height:24px;fill:var(--accent,#0f766e)}' +
    '.pai-more .pm-quick .n{position:absolute;top:6px;right:8px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--accent,#0f766e);color:#fff;font-size:11px;line-height:18px;font-weight:700}' +
    '.pai-more .pm-quick .n[hidden]{display:none}' +
    ':root[data-theme="dark"] .pai-more .pm-quick .n{color:#17181c}' +
    '.pai-more h3{padding:0;border:0;font-family:inherit;line-height:1.3;margin:18px 4px 8px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--text-3,#6f6a64)}' +
    '.pai-more .pm-list{background:var(--card,#fff);border:1px solid var(--border-soft,#e5e1d8);border-radius:14px;overflow:hidden}' +
    '.pai-more .pm-list a,.pai-more .pm-list button{display:flex;align-items:center;gap:12px;width:100%;min-height:54px;padding:8px 12px 8px 14px;border:0;' +
      'border-top:1px solid var(--border-soft,#e5e1d8);background:none;color:var(--text,#1c1917);font:inherit;font-size:15px;font-weight:600;line-height:1.25;text-align:left;text-decoration:none;cursor:pointer}' +
    '.pai-more .pm-list > :first-child{border-top:0}' +
    '.pai-more .pm-list svg{width:22px;height:22px;fill:var(--accent,#0f766e);flex:none}' +
    '.pai-more .pm-list span{flex:1;min-width:0}' +
    '.pai-more .pm-list small{display:block;margin-top:2px;font-size:12.5px;font-weight:400;color:var(--text-3,#6f6a64)}' +
    '.pai-more .pm-list svg.go{width:18px;height:18px;fill:var(--text-3,#6f6a64)}' +
    '.pai-more .pm-lang{display:flex;gap:8px}' +
    '.pai-more .pm-lang button{flex:1;min-width:0;height:42px;padding:0 6px;border:1px solid var(--border,#d6d3cb);border-radius:21px;background:var(--card,#fff);color:var(--text,#1c1917);font:inherit;font-size:14px;font-weight:600;cursor:pointer;white-space:nowrap}' +
    '.pai-more .pm-lang button[aria-pressed="true"]{background:var(--accent,#0f766e);border-color:var(--accent,#0f766e);color:#fff}' +
    ':root[data-theme="dark"] .pai-more .pm-lang button[aria-pressed="true"]{color:#17181c}' +
    '.pai-more .pm-chips{display:flex;flex-wrap:wrap;gap:8px}' +
    '.pai-more .pm-chips a[aria-current]{border-color:var(--accent,#0f766e);color:var(--accent,#0f766e);font-weight:600}' +
    '.pai-more .pm-chips a{display:inline-flex;align-items:center;height:38px;padding:0 15px;border-radius:19px;border:1px solid var(--border-soft,#e5e1d8);background:var(--card,#fff);' +
      'color:var(--text,#1c1917);font-size:14px;font-weight:600;text-decoration:none}' +
    '.pai-more .pm-follow{display:flex;flex-direction:column;gap:8px}' +
    '.pai-more .pm-follow a{display:flex;align-items:center;justify-content:center;gap:8px;height:46px;border-radius:23px;color:#fff;font-size:14.5px;font-weight:700;text-decoration:none}' +
    '.pai-more .pm-follow svg{width:20px;height:20px;fill:#fff}' +
    '.pai-more .pm-follow .wa{background:#128c4a}.pai-more .pm-follow .li{background:#0a66c2}' +
    '.pai-more .pm-follow .ap{background:var(--card,#fff);color:var(--accent,#0f766e);border:1px solid var(--accent,#0f766e)}.pai-more .pm-follow .ap svg{fill:var(--accent,#0f766e)}' +
    '.pai-more .pm-foot{display:flex;flex-wrap:wrap;gap:2px 16px;margin:20px 4px 0;font-size:13px}' +
    '.pai-more .pm-foot a{color:var(--text-2,#57534e);text-decoration:none;padding:7px 0}' +
    '.pai-more .pm-all{margin-top:18px}' +
    '.pai-more .pm-all > summary{display:flex;align-items:center;gap:12px;min-height:54px;padding:8px 12px 8px 14px;list-style:none;cursor:pointer;' +
      'background:var(--card,#fff);border:1px solid var(--border-soft,#e5e1d8);border-radius:14px;font-size:15px;font-weight:600;line-height:1.25;color:var(--text,#1c1917)}' +
    '.pai-more .pm-all > summary::-webkit-details-marker{display:none}' +
    '.pai-more .pm-all > summary svg{width:22px;height:22px;fill:var(--accent,#0f766e);flex:none}' +
    '.pai-more .pm-all > summary span{flex:1;min-width:0}' +
    '.pai-more .pm-all > summary small{display:block;margin-top:2px;font-size:12.5px;font-weight:400;color:var(--text-3,#6f6a64)}' +
    '.pai-more .pm-all > summary svg:last-child{width:18px;height:18px;fill:var(--text-3,#6f6a64);transition:transform .2s}' +
    '.pai-more .pm-all[open] > summary svg:last-child{transform:rotate(90deg)}' +
    '.pai-more .pm-promise{margin:14px 4px 0;font-size:12.5px;line-height:1.5;color:var(--text-3,#6f6a64)}' +
    'html.pai-more-open,html.pai-more-open body{overflow:hidden}';

  function build() {
    if (document.querySelector('.pai-more')) return;
    if (!document.querySelector(onSwipe ? '.appbar' : '.topbar')) return;
    var st = document.createElement('style'); st.id = 'pai-nav-css'; st.textContent = css; document.head.appendChild(st);

    /* ── nav review (20 Dec 2026), issue 5: More sits top right on every page, as
       on the cards page. Pages with no top-bar buttons keep the bottom bar. ── */
    /* 21 Dec: every inner page, the server-made ones (past issues, topics, Learn) and the prompt and glossary
       pages included, gets the same labelled Cards and More buttons in its top bar */
    var tBar = onSwipe ? null : document.querySelector('.topbar');
    if (tBar) {
      root.classList.add('has-tnav');
      var tn = document.createElement('div'); tn.className = 'pai-tnav';
      tn.innerHTML = '<a class="pai-tcards" href="/">' + ICON.cards + '<span>Cards</span></a>' +
        '<button type="button" class="pai-more-open pai-tmore" aria-haspopup="dialog" aria-expanded="false" aria-label="More: search, saved, language, learn and more">' +
        ICON.more + '<span>More</span></button>';
      tBar.appendChild(tn);
    } else if (!onSwipe) {
      root.classList.add('has-bnav');
      var nav = document.createElement('nav');
      nav.className = 'pai-bnav';
      nav.setAttribute('aria-label', 'Main');
      nav.innerHTML =
        '<a href="/">' + ICON.cards + 'Cards</a>' +
        '<button type="button" class="pai-more-open" aria-haspopup="dialog" aria-expanded="false">' + ICON.more + 'More</button>';
      document.body.appendChild(nav);
    }

    /* ── the panel ── */
    var standalone = false; try { standalone = matchMedia('(display-mode: standalone)').matches; } catch (e) {}
    var sec = function (h) { return onHome ? '#' + h : '/home#' + h; };
    var hasTheme = !!document.querySelector('[data-act="toggleThemeMenu"],#theme-btn');
    var row = function (href, icon, label, sub) {
      return '<a href="' + href + '">' + icon + '<span>' + label + (sub ? '<small>' + sub + '</small>' : '') + '</span>' + ICON.chev + '</a>';
    };
    function topicChips() {
      var cur = ''; try { cur = window.PAI_TOPIC || new URLSearchParams(location.search).get('topic') || ''; } catch (e) {}
      var T = [['Agents', 'AI assistants'], ['LLMs', 'AI models'], ['Tools', 'Tools and apps'], ['Business', 'Business and money'],
        ['Policy', 'Rules and safety'], ['Security', 'Scams and security'], ['Science', 'Health and science'], ['Research', 'Research']];
      var h = '<a href="/"' + (onSwipe && !cur ? ' aria-current="page"' : '') + '>All stories</a>';
      T.forEach(function (t) { h += '<a href="/?topic=' + t[0] + '"' + (cur === t[0] ? ' aria-current="page"' : '') + '>' + t[1] + '</a>'; });
      return h;
    }
    var bg = document.createElement('div'); bg.className = 'pai-more-bg';
    var sheet = document.createElement('div');
    sheet.className = 'pai-more';
    sheet.id = 'pai-more';
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-label', 'More from PromptAI');
    sheet.setAttribute('aria-hidden', 'true');
    sheet.innerHTML =
      '<div class="pm-top"><button type="button" class="pm-x" aria-label="' + (onSwipe ? 'Back to the stories' : 'Close the menu') + '">' + ICON.back + '</button><h2>More</h2></div>' +
      '<div class="pm-body">' +
        '<form action="/home" method="get" role="search"><label for="pm-q" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Search AI news</label>' +
          ICON.search + '<input id="pm-q" name="q" type="search" enterkeyhint="search" placeholder="Search AI news and topics" autocomplete="off"><button type="submit">Search</button></form>' +
        '<div class="pm-quick">' +
          '<a href="/?saved=1" data-more="saved">' + ICON.saved + 'Saved<span class="n" hidden></span></a>' +
          '<button type="button" data-more="account">' + ICON.user + '<span class="pm-acct">Sign in</span></button>' +
        '</div>' +
        '<h3>Read</h3><div class="pm-list">' +
          /* 19 Dec 2026, Pradeep: "we had deep dives that should all be listed here". They fell out of More with the topic chips on 18 Dec. */
          row(sec('deepdives'), ICON.deep, 'Deep dives', 'Longer reads and explainers') +
          /* 19 Dec (Pradeep: share the full website link in the app; "on swipe page show the full website on mobile browsers as well").
             nav review (20 Dec): this is now the one way to /home in More; the Briefing tile and "Today's full briefing" row went */
          '<a href="/home" data-act="track" data-arg="app_full_site_click">' + ICON.web + '<span>Full website: promptai.in<small>Today\u2019s briefing and every section</small></span>' + ICON.chev + '</a>' +
        '</div>' +
        '<h3>Topics</h3><div class="pm-chips">' +
          /* Inshorts plan item 10 (18 Dec 2026): a topic opens the cards on that topic alone, with the card labels */
          topicChips() +
        '</div>' +
        '<h3>Language</h3><div class="pm-lang"><button type="button" data-lang="en" data-no-translate>English</button><button type="button" data-lang="hi" lang="hi" data-no-translate>\u0939\u093f\u0928\u094d\u0926\u0940</button><button type="button" data-lang="more">Other</button></div>' +
        /* 20 Dec review, fix 10: More keeps the few things people use; everything else folds into one row */
        '<details class="pm-all"><summary>' + ICON.more + '<span>Everything else<small>Follow us, Learn AI, prompts, past issues and more</small></span>' + ICON.chev + '</summary>' +
        '<h3>Follow PromptAI</h3><div class="pm-follow">' +
          '<a class="wa" href="https://whatsapp.com/channel/0029Vb9aUVKHFxOxD51SiZ2s" target="_blank" rel="noopener" data-act="track" data-arg="whatsapp_follow_click">' + ICON.wa + '<span>Follow on WhatsApp</span></a>' +
          '<a class="li" href="https://www.linkedin.com/company/promptai-in" target="_blank" rel="noopener" data-act="track" data-arg="linkedin_follow_click">' + ICON.li + '<span>Follow on LinkedIn</span></a>' +
          ((isApp || standalone) ? '' : '<a class="ap" href="/app" data-act="track" data-arg="app_get_click">' + ICON.app + 'Get the app</a>') +
        '</div>' +
        '<h3>More to read</h3><div class="pm-list">' +
          /* 19 Dec review, bug 6: News, Tools and Research papers went missing from More on 18 Dec */
          row(sec('news'), ICON.issues, 'News', 'Every news story, newest first') +
          row(sec('tools'), ICON.app, 'Tools', 'New AI apps and tools to try') +
          row(sec('research'), ICON.book, 'Research papers', 'New papers in plain words') +
          row('/education', ICON.learn, 'Learn AI', 'A free path for beginners') +
          row('/prompts', ICON.prompt, 'Prompt library', 'Ready-to-use prompts') +
          row('/issues', ICON.issues, 'Past issues', 'Every day\u2019s brief') +
          row('/archive', ICON.archive, 'Archive', 'Older stories') +
          row('/glossary', ICON.book, 'Glossary', 'AI words in plain English') +
        '</div>' +
        '<div class="pm-list" style="margin-top:12px">' +
          /* round 3 test (15 Dec 2026): the three tiles are the same on every page; Dark or light is its own row where the page has themes */
          (hasTheme ? '<button type="button" data-more="theme">' + ICON.theme + '<span>Dark or light<small>Change how the page looks</small></span></button>' : '') +
          '<button type="button" data-more="share">' + ICON.share + '<span>Share PromptAI<small>Send it to a colleague</small></span></button>' +
        '</div>' +
        '<div class="pm-foot"><a href="/methodology">About and standards</a><a href="/contact">Contact us</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/feed.xml">RSS</a><a href="/widget">Widget</a></div>' +
        '</details>' +
        '<p class="pm-promise">PromptAI: the 60-second AI brief for working professionals. Free every day.</p>' +
      '</div>';
    document.body.appendChild(bg); document.body.appendChild(sheet);
    sheet.classList.add('ready');

    /* ── keep the little bits in step: saved count, account, language ── */
    function paint() {
      var n = 0;
      try {
        var c = document.getElementById('saved-count');
        if (c) n = parseInt(c.textContent, 10) || 0;
        else { var a = JSON.parse(localStorage.getItem('pai_swipe_saved') || '[]'); n = Array.isArray(a) ? a.length : 0; }
      } catch (e) {}
      var nb = sheet.querySelector('.pm-quick .n'); if (nb) { nb.textContent = n; nb.hidden = !n; }
      var ab = document.getElementById('avatar-btn');
      var signed = ab && ab.style.display !== 'none';
      var acct = sheet.querySelector('.pm-acct'); if (acct) acct.textContent = signed ? 'Your account' : 'Sign in';
      var lang = 'en'; try { lang = localStorage.getItem('pai_lang') || 'en'; } catch (e) {}
      var hasLang = !!document.querySelector('.pl .pl-q');
      sheet.querySelectorAll('.pm-lang').forEach(function (g) { g.style.display = hasLang ? '' : 'none'; if (g.previousElementSibling) g.previousElementSibling.style.display = hasLang ? '' : 'none'; });
      sheet.querySelectorAll('[data-lang]').forEach(function (b) {
        var l = b.getAttribute('data-lang');
        b.setAttribute('aria-pressed', (l === lang || (l === 'more' && lang !== 'en' && lang !== 'hi')) ? 'true' : 'false');
      });
    }

    /* ── open and close; the phone's Back button closes it too ── */
    var opener = null, pushed = false, pendingThen = null;
    var openBtns = function () { return document.querySelectorAll('.pai-more-open,#more-btn'); };
    function isOpen() { return sheet.classList.contains('show'); }
    function open() {
      if (isOpen()) return;
      opener = document.activeElement;
      paint();
      sheet.scrollTop = 0;
      bg.classList.add('show'); sheet.classList.add('show'); sheet.setAttribute('aria-hidden', 'false');
      root.classList.add('pai-more-open');
      openBtns().forEach(function (b) { b.setAttribute('aria-expanded', 'true'); });
      try { history.pushState({ paiMore: 1 }, ''); pushed = true; } catch (e) { pushed = false; }
      var x = sheet.querySelector('.pm-x');
      if (x) setTimeout(function () { try { x.focus({ preventScroll: true }); } catch (e) {} }, 30);
      try { if (window.PAI && PAI.event) PAI.event('more_open'); } catch (e) {}
    }
    function closeNow() {
      bg.classList.remove('show'); sheet.classList.remove('show'); sheet.setAttribute('aria-hidden', 'true');
      root.classList.remove('pai-more-open');
      openBtns().forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
      if (opener && opener.focus && document.contains(opener)) { try { opener.focus({ preventScroll: true }); } catch (e) {} }
      opener = null;
    }
    function runThen() { var t = pendingThen; pendingThen = null; if (t) setTimeout(t, 30); }
    // close, taking our history step back off so Back keeps working as before
    function close(then) {
      if (!isOpen()) { if (then) then(); return; }
      if (pushed && history.state && history.state.paiMore) {
        pushed = false; pendingThen = then || null; history.back();
        // if the browser does not fire popstate, close anyway
        setTimeout(function () { if (isOpen()) { closeNow(); runThen(); } }, 450);
      } else { pushed = false; closeNow(); if (then) then(); }
    }
    window.addEventListener('popstate', function () {
      if (isOpen()) { pushed = false; closeNow(); runThen(); }
    });
    /* 21 Dec (Pradeep: "so many links don't work"): going to another page from More used to step Back first and then
       load the page, which the app's browser could drop. Now the new page simply takes the place of the open menu in
       the history, so it always loads and Back still returns to the page you came from. */
    function leave(href) {
      var mine = pushed && history.state && history.state.paiMore;
      pushed = false; pendingThen = null;
      closeNow();
      try {
        if (href.charAt(0) === '#') { if (mine) location.replace(href); else location.hash = href; return; }
        if (mine) location.replace(href); else location.href = href;
      } catch (e) { location.href = href; }
    }
    window.PAI_moreLeave = leave;
    window.addEventListener('pageshow', function (e) { if (e.persisted && isOpen()) { pushed = false; closeNow(); } });
    window.PAI_openMore = open;
    window.PAI_closeMore = close;

    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.pai-more-open,#more-btn');
      if (b) { e.preventDefault(); open(); }
    });
    bg.addEventListener('click', function () { close(); });
    sheet.querySelector('.pm-x').addEventListener('click', function () { close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && isOpen()) close(); });

    // search: an empty box just puts the cursor in it
    // handled on the button and on Enter as well as on submit, so the search
    // runs even where the browser never fires the form's submit event
    var searching = false;
    function runSearch(e) {
      if (e) e.preventDefault();
      var inp = sheet.querySelector('#pm-q'), q = inp.value.trim();
      if (!q) { inp.focus(); return; }
      if (searching) return; searching = true;
      setTimeout(function () { searching = false; }, 1500);
      try { if (window.PAI && PAI.event) PAI.event('more_search'); } catch (er) {}
      var href = '/home?q=' + encodeURIComponent(q);
      leave(href);
    }
    sheet.querySelector('form').addEventListener('submit', runSearch);
    sheet.querySelector('form button[type=submit]').addEventListener('click', runSearch);
    sheet.querySelector('#pm-q').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing) runSearch(e);
    });

    sheet.addEventListener('click', function (e) {
      var t = e.target.closest('a,button');
      if (!t || t.classList.contains('pm-x') || t.getAttribute('type') === 'submit') return;
      var m = t.getAttribute('data-more'), l = t.getAttribute('data-lang');
      if (l) {
        e.preventDefault();
        close(function () {
          var w = document.querySelector('.pl');
          var btn = w && (l === 'more' ? w.querySelector('.pl-more') : w.querySelector('.pl-q[data-l="' + l + '"]'));
          if (btn) btn.click();
        });
        return;
      }
      if (m === 'theme') {
        e.preventDefault();
        close(function () { var b = document.querySelector('[data-act="toggleThemeMenu"]') || document.getElementById('theme-btn'); if (b) b.click(); });
        return;
      }
      if (m === 'saved' && onSwipe && document.getElementById('saved-btn')) {
        e.preventDefault(); close(function () { document.getElementById('saved-btn').click(); }); return;
      }
      if (m === 'account') {
        e.preventDefault();
        close(function () {
          var ab = document.getElementById('avatar-btn'), sbn = document.getElementById('signin-btn');
          if (typeof window.openSheet === 'function') window.openSheet();
          else if (ab && ab.style.display !== 'none') ab.click();
          else if (sbn) sbn.click();
          // 21 Dec: pages with no sign-in of their own (past issues, prompts, glossary, topics) did nothing here
          else location.href = '/?signin=1';
        });
        return;
      }
      if (m === 'share') {
        e.preventDefault();
        var text = 'The 60-second AI brief for working professionals, free every day: https://promptai.in';
        close(function () {
          try { if (window.PromptAIApp && window.PromptAIApp.share) { window.PromptAIApp.share(text); return; } } catch (er) {}
          if (navigator.share) { navigator.share({ title: 'PromptAI', text: text }).catch(function () {}); return; }
          window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener');
        });
        return;
      }
      // a link in this tab takes our Back step off first, so Back then works as before
      if (t.tagName === 'A' && t.target !== '_blank') {
        var href = t.getAttribute('href');
        if (!href || e.defaultPrevented) return;
        e.preventDefault();
        if (onHome && href === '/home' && typeof window.go === 'function') {
          var mine = pushed && history.state && history.state.paiMore;
          pushed = false; closeNow();
          try { if (mine) history.replaceState(null, '', '/home'); } catch (er) {}
          window.go('home'); window.scrollTo(0, 0); return;
        }
        leave(href);
      }
    });

    window.addEventListener('resize', function () {
      setMode();
      if (!root.classList.contains('pai-ph') && isOpen()) close();
    });
  }
  // Phones and the app: the cards are home, so the logo and the "Home" crumb lead back to them
  window.addEventListener('click', function (e) {
    if (!root.classList.contains('pai-ph') || onSwipe) return;
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a.brand, .crumbs a:first-child, nav[aria-label="Breadcrumb"] a:first-child') : null;
    if (!a || a.closest('.pai-more')) return;
    e.preventDefault(); e.stopPropagation();
    location.href = '/';
  }, true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
