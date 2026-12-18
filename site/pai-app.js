/* ════════════════════════════════════════════════════════════════════
   PromptAI — installable app helper (Dec 2026)
   • Registers the service worker on every page (offline + faster repeat
     visits), not only on /home.
   • "Install app": Android / Chrome / Edge get the browser's own install
     prompt; iPhone/iPad Safari gets the two-tap "Share → Add to Home
     Screen" steps (Safari has no install prompt).
   • A small, once-a-month install card on the swipe page and /home, shown
     only when the phone or browser can install and the reader has been
     on the page a little while. Never shown inside the installed app.
   • Any element with data-pai-install becomes an install button
     (used on /app). Elements with data-pai-installed show once installed.
   • /home#subscribe opens the subscribe box (the widget's button uses it).
   No storage writes on the server; only localStorage in the browser.
   ════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.__paiApp) return;
  window.__paiApp = true;

  var path = location.pathname;
  if (path.indexOf('/embed/') === 0) return; // the widget lives on other sites

  // ── service worker ───────────────────────────────────
  if ('serviceWorker' in navigator) {
    addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
  }

  var ua = navigator.userAgent || '';
  var isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // inside our own Android app (its WebView adds this to the user agent)
  var inAndroidApp = /PromptAIAndroid\//.test(ua);
  var isAndroid = /android/i.test(ua) && !inAndroidApp;
  // free Android app with the home-screen widget, built by GitHub (see .github/workflows/android.yml)
  var APK = 'https://github.com/pradeepsarathe/Prompt-AI-Git/releases/download/android-latest/promptai-widget-test.apk';
  window.paiApk = APK;
  var isIOSSafari = isIOS && /safari/i.test(ua) && !/crios|fxios|edgios|opios|gsa\//i.test(ua);
  function standalone() {
    try { if (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches) return true; } catch (e) {}
    return navigator.standalone === true;
  }
  var deferred = null; // the browser's saved install prompt
  var LS_DISMISS = 'pai_install_dismissed', LS_DONE = 'pai_installed', LS_VISITS = 'pai_app_visits';
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function track(name) { try { if (window.paiTrack) window.paiTrack(name); } catch (e) {} } // low-volume, allow-listed in /api/event

  function canInstall() { return !standalone() && (!!deferred || isIOSSafari); }

  // ── styles (scoped by the pai-ia- prefix) ────────────
  var css = '' +
    '.pai-ia{position:fixed;left:50%;bottom:16px;transform:translate(-50%,24px);z-index:400;width:min(420px,calc(100vw - 24px));' +
      'background:#fffdf9;color:#1c1917;border:1px solid #e5e1d8;border-radius:16px;box-shadow:0 10px 32px rgba(28,25,23,.18);' +
      'padding:14px 14px 12px;font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;opacity:0;transition:opacity .25s,transform .25s}' +
    '.pai-ia.show{opacity:1;transform:translate(-50%,0)}' +
    ':root[data-theme="dark"] .pai-ia{background:#1e1f23;color:#e8eaed;border-color:#2d2f33}' +
    '.pai-ia-row{display:flex;gap:12px;align-items:flex-start}' +
    '.pai-ia img{width:44px;height:44px;border-radius:11px;flex:none}' +
    '.pai-ia b{display:block;font-size:15px;margin-bottom:2px}' +
    '.pai-ia p{margin:0;color:inherit;opacity:.8;font-size:13px}' +
    '.pai-ia-btns{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}' +
    '.pai-ia button{font:inherit;font-size:13px;font-weight:600;border-radius:999px;padding:7px 14px;cursor:pointer;border:1px solid transparent}' +
    '.pai-ia .go{background:#0f766e;color:#fff}' +
    '.pai-ia .no{background:none;color:inherit;border-color:#e5e1d8}' +
    ':root[data-theme="dark"] .pai-ia .no{border-color:#3a3c42}' +
    '.pai-ia ol{margin:8px 0 0;padding-left:20px;font-size:13.5px}' +
    '.pai-ia ol li{margin:3px 0}' +
    '.pai-ia svg{width:15px;height:15px;vertical-align:-2px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}' +
    '@media (prefers-reduced-motion:reduce){.pai-ia{transition:none}}';
  function addCss() {
    if (document.getElementById('pai-ia-css')) return;
    var s = document.createElement('style'); s.id = 'pai-ia-css'; s.textContent = css; document.head.appendChild(s);
  }
  var SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';

  var card = null;
  function closeCard(remember) {
    if (!card) return;
    if (remember) ls(LS_DISMISS, String(Date.now()));
    var c = card; card = null; c.classList.remove('show');
    setTimeout(function () { if (c.parentNode) c.parentNode.removeChild(c); }, 300);
  }
  function showCard(iosSteps) {
    addCss();
    if (card) closeCard(false);
    card = document.createElement('div');
    try { sessionStorage.setItem('pai_asked', 'app'); window.dispatchEvent(new Event('pai:asked')); } catch (e) {}
    card.className = 'pai-ia'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Install PromptAI');
    var body = iosSteps
      ? '<b>Add PromptAI to your Home Screen</b><p>Two taps in Safari:</p>' +
        '<ol><li>Tap the Share button ' + SHARE_ICON + ' in Safari’s toolbar.</li><li>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li></ol>'
      : '<b>Get PromptAI as an app</b><p>Today’s AI brief in one tap from your home screen. Free, small, and works when the signal drops.</p>';
    card.innerHTML = '<div class="pai-ia-row"><img src="/icon-192.png?v=3" alt=""/><div>' + body + '</div></div>' +
      '<div class="pai-ia-btns">' + (iosSteps ? '<button class="no" data-x="close">Got it</button>'
        : '<button class="no" data-x="later">Not now</button><button class="go" data-x="install">Install</button>') + '</div>';
    card.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var x = b.getAttribute('data-x');
      if (x === 'install') install();
      else closeCard(x === 'later' || x === 'close');
    });
    document.body.appendChild(card);
    requestAnimationFrame(function () { requestAnimationFrame(function () { if (card) card.classList.add('show'); }); });
  }

  function install() {
    if (standalone()) return;
    if (deferred) {
      var p = deferred; deferred = null;
      p.prompt();
      (p.userChoice || Promise.resolve({})).then(function (r) {
        closeCard(!r || r.outcome !== 'accepted');
        });
      return;
    }
    if (isIOS) { showCard(true); track('app_ios_steps'); return; }
    // no prompt available (already installed, or a browser that can't install)
    if (window.toast) window.toast('Use your browser menu: “Install app” or “Add to Home screen”');
    else alertless();
  }
  function alertless() { showCard(false); var g = card && card.querySelector('.go'); if (g) g.style.display = 'none';
    var p = card && card.querySelector('p'); if (p) p.textContent = 'Open your browser menu and pick “Install app” or “Add to Home screen”.'; }
  window.paiInstall = install;

  // ── buttons on the page (data-pai-install) ───────────
  function syncButtons() {
    var inst = standalone() || ls(LS_DONE) === '1';
    document.querySelectorAll('[data-pai-install]').forEach(function (b) {
      if (!b.__paiBound) { b.__paiBound = true; b.addEventListener('click', function (e) { e.preventDefault(); install(); }); }
      b.hidden = standalone();
    });
    document.querySelectorAll('[data-pai-installed]').forEach(function (el) { el.hidden = !inst; });
    document.querySelectorAll('[data-pai-ios]').forEach(function (el) { el.hidden = !isIOS; });
    // 'Get the app' beside the follow buttons: not needed once it's installed
    // on Android phones it downloads the app straight from GitHub; hidden inside our own app
    document.querySelectorAll('.app-get').forEach(function (el) {
      el.style.display = (inst || inAndroidApp) ? 'none' : '';
      if (isAndroid) el.href = APK;
    });
    document.querySelectorAll('[data-pai-android]').forEach(function (el) { el.hidden = inAndroidApp; });
  }

  // ── the once-a-month card ────────────────────────────
  var isMain = path === '/' || path === '/index.html' || path === '/home' || path === '/home.html';
  var visits = (parseInt(ls(LS_VISITS) || '0', 10) || 0);
  try { if (!sessionStorage.getItem('pai_app_counted')) { sessionStorage.setItem('pai_app_counted', '1'); visits++; ls(LS_VISITS, String(visits)); } } catch (e) {}
  // true only when a pop-up is really on screen: dialogs on the full site
  // stay in the page with aria-modal while closed (hidden by CSS), so the
  // attribute alone isn't enough.
  function popupOpen() {
    var els = document.querySelectorAll('.modal.open, .reader.open, [aria-modal="true"]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.hidden || el.closest('[hidden]')) continue;
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue;
      var cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.opacity === '0') continue;
      return true;
    }
    return false;
  }
  function maybeCard() {
    if (!isMain || !canInstall() || card) return;
    if (ls(LS_DONE) === '1') return;
    // never in the same visit as the first-visit language card (pai-lang.js)
    try { if (sessionStorage.getItem('pai_lang_prompted')) return; } catch (e) {}
    // one ask per visit: not after the account offer or the in-deck email card
    try { if (sessionStorage.getItem('pai_asked')) return; } catch (e) {}
    var d = parseInt(ls(LS_DISMISS) || '0', 10) || 0;
    if (d && Date.now() - d < 30 * 864e5) return;
    if (popupOpen()) { setTimeout(maybeCard, 15000); return; }
    showCard(false);
  }

  addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    syncButtons();
  });
  addEventListener('appinstalled', function () {
    deferred = null; ls(LS_DONE, '1'); closeCard(false); syncButtons(); track('app_installed');
  });

  // buttons drawn later (the swipe deck's subscribe card) get the same Android link
  document.addEventListener('click', function (e) {
    if (e.target && e.target.closest && e.target.closest('.apk-btn')) { track('android_apk_click'); return; }
    var a = e.target && e.target.closest && e.target.closest('.app-get');
    if (!a) return;
    if (inAndroidApp) { e.preventDefault(); return; }
    if (isAndroid) { a.href = APK; track('android_apk_click'); }
  }, true);

  function ready() {
    syncButtons();
    // Not in the middle of reading (pre-launch test, 14 Dec 2026):
    // swipe page: when the reader reaches the end of today's cards;
    // /home: once they've scrolled most of the way down the page.
    // Still needs 20 s on the page (60 s on a first visit).
    var since = Date.now(), wait = visits >= 2 ? 20000 : 60000;
    function whenSettled() { var left = wait - (Date.now() - since); if (left > 0) setTimeout(maybeCard, left); else maybeCard(); }
    if (path === '/home' || path === '/home.html') {
      var onScroll = function () {
        var h = document.documentElement.scrollHeight - innerHeight;
        if (h > 0 && scrollY / h > 0.7) { removeEventListener('scroll', onScroll); whenSettled(); }
      };
      addEventListener('scroll', onScroll, { passive: true });
    } else {
      addEventListener('pai:deckdone', whenSettled, { once: true });
    }
    // the widget's "Get the daily brief" button (and older pages) link to /home#subscribe or #newsletter
    if (location.hash === '#subscribe' || location.hash === '#newsletter') {
      setTimeout(function () { var b = document.getElementById('subscribe-btn'); if (b) b.click(); }, 600);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
})();
