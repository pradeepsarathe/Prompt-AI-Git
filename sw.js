// sw.js — PromptAI service worker (R10; app update Dec 2026).
// Strategy:
//   • HTML + CSS + JS + /api/* + data endpoints → network-first (fresh content),
//     with cache fallback so the briefing still opens offline.
//   • images / fonts → stale-while-revalidate.
// CSS and JS are network-first so a deploy that changes the layout or shared
// chrome (e.g. the sticky top bar in pai-chrome.css, or the Swipe button that
// pai-chrome.js injects) takes effect on the SAME load instead of one load
// late — a stale cached stylesheet/script used to make those changes appear
// missing until a hard refresh.
//
// Dec 2026 (installable app):
//   • Pages are precached at their clean addresses (/home, not /home.html).
//     Cloudflare redirects /x.html → /x, and a cached *redirected* response
//     can't be used to open a page, so offline opening used to fail. Every
//     copy we keep is now a plain (non-redirected) response.
//   • Offline page lookups ignore the query string, so the app's start
//     address (/?utm_source=pwa) and shared links still open offline.
//   • The embeddable widget (/embed/*, /widget.js, /api/widget) is left to
//     the network: it runs on other people's sites.
// Bump VERSION whenever cached assets change shape (purges old caches on activate).
const VERSION = 'pai-v53';
const PAGES = ['/', '/home', '/archive', '/education', '/prompts', '/glossary', '/methodology', '/app'];
const ASSETS = [
  '/pai-feed-engine.js', '/pai-google-ui.js?v=20261216b', '/pai-account.js', '/pai-translate.js?v=20261216b', '/pai-playground.js',
  '/pai-chrome.css', '/pai-chrome.js', '/pai-actions.js', '/pai-metrics.js?v=20261216b', '/pai-learn.js', '/pai-lang.js?v=20261216b', '/pai-app.js?v=20261216b', '/pai-nav.js?v=20261216b',
  '/manifest.webmanifest', '/icon-192.png?v=3', '/icon-512.png?v=3', '/icon-maskable-192.png', '/apple-touch-icon.png',
];

// A response we can safely keep and hand back later: never a redirected one.
function clean(res) {
  if (!res || !res.redirected) return Promise.resolve(res);
  return res.blob().then(b => new Response(b, { status: res.status, statusText: res.statusText, headers: res.headers }));
}
function keep(cache, key, res) {
  return clean(res).then(c => cache.put(key, c)).catch(() => {});
}

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then(cache => Promise.all(
    PAGES.concat(ASSETS).map(u =>
      fetch(u, { cache: 'reload' }).then(res => (res.ok ? keep(cache, u, res) : null)).catch(() => null)
    )
  )));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // never intercept third parties
  // the widget runs inside other sites: always straight to the network
  if (url.pathname.startsWith('/embed/') || url.pathname === '/widget.js' || url.pathname === '/api/widget') return;
  // the app download (a large file): straight to the network, never kept in the cache
  if (url.pathname.startsWith('/download/')) return;

  const isData = url.pathname.startsWith('/api/') || url.pathname === '/archive-data'
    || url.pathname === '/stats' || url.pathname === '/feed';
  const isHTML = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  const isCode = req.destination === 'style' || req.destination === 'script'
    || /\.(css|js)$/.test(url.pathname);

  if (isData || isHTML || isCode) {
    // network-first
    e.respondWith(
      fetch(req).then(res => {
        if (res.ok) {
          const copy = res.clone();
          // keep pages under the address they finally landed on, without the query
          const key = isHTML ? new URL(res.url || req.url).pathname : req;
          caches.open(VERSION).then(c => keep(c, key, copy));
        }
        return res;
      }).catch(() => {
        if (!isHTML) return caches.match(req).then(hit => hit || Response.error());
        const path = url.pathname.replace(/\.html$/, '').replace(/\/index$/, '/') || '/';
        return caches.match(path)
          .then(hit => hit || caches.match(req, { ignoreSearch: true }))
          .then(hit => hit || caches.match('/'))
          .then(hit => hit || Response.error());
      })
    );
    return;
  }

  // static: stale-while-revalidate
  e.respondWith(
    caches.match(req).then(hit => {
      const refresh = fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => keep(c, req, copy)); }
        return res;
      }).catch(() => hit);
      return hit || refresh;
    })
  );
});
