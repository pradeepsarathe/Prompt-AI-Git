// functions/lib/page.js
// Shared shell for server-rendered pages (/issue/…, /issues, /topic/…).
// Lightweight, self-contained styling that mirrors the briefing's look —
// these pages are SEO landing pages first, so no JS is required to read
// them. (No onRequest — not a route.)

import { esc } from './feedlib.js';
import { SRC_META } from './sources.js';

// New logo (same mark as the rest of the site).
const LOGO = '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><rect x="1.5" y="1.5" width="29" height="29" rx="8" fill="var(--accent)"/><rect x="8" y="6" width="16" height="12.5" rx="6.25" fill="#fff"/><rect x="8" y="11" width="4.75" height="15" rx="2.375" fill="#fff"/><rect x="14.5" y="9.75" width="6" height="2" rx="1" fill="var(--accent)"/><rect x="14.5" y="13.25" width="3.75" height="2" rx="1" fill="var(--accent)"/></svg>';

// Readable source name: "TechCrunch", not "tc". Hacker News links name the publisher.
export function srcName(s) {
  const k = String((s && s.src) || '');
  let host = '';
  try { host = new URL(s.url).hostname.replace(/^www\./, ''); } catch (e) {}
  if (k === 'hn' && host && host !== 'news.ycombinator.com') return host;
  if (SRC_META[k]) return SRC_META[k].label;
  if (k) return k.charAt(0).toUpperCase() + k.slice(1);
  return host;
}

export function pageShell({ title, description, canonical, body, breadcrumbs, jsonLd, scripts }) {
  const crumbs = (breadcrumbs || []).map((c, i) =>
    c.href ? `<a href="${esc(c.href)}">${esc(c.label)}</a>` : `<span aria-current="page">${esc(c.label)}</span>`
  ).join('<span class="sep">›</span>');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>${esc(title)} — PromptAI</title>
<meta name="description" content="${esc(description)}"/>
<link rel="canonical" href="${esc(canonical)}"/>
<meta property="og:type" content="article"/>
<meta property="og:url" content="${esc(canonical)}"/>
<meta property="og:site_name" content="PromptAI"/>
<meta property="og:title" content="${esc(title)} — PromptAI"/>
<meta property="og:description" content="${esc(description)}"/>
<meta property="og:image" content="https://promptai.in/og-image-v2.jpg?v=4"/>
<meta name="twitter:card" content="summary_large_image"/>
<link rel="alternate" type="application/rss+xml" title="PromptAI — AI Research Feed" href="/feed.xml"/>
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>` : ''}
${(breadcrumbs && breadcrumbs.length) ? `<script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: breadcrumbs.map((c, i) => Object.assign(
    { '@type': 'ListItem', position: i + 1, name: c.label },
    c.href ? { item: (c.href.startsWith('http') ? c.href : 'https://promptai.in' + c.href) } : {}
  )),
})}</script>` : ''}
<link rel="preconnect" href="https://fonts.googleapis.com"/>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>
<link href="https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700&family=Roboto+Serif:opsz,wght@8..144,400;8..144,500;8..144,600&display=swap" rel="stylesheet"/>
<style>
  :root{--accent:#0f766e;--accent-2:#0d5d57;--accent-subtle:#d8efe9;--bg:#f7f5f1;--bg-subtle:#edeae3;
    --text:#1c1917;--text-2:#57534e;--text-3:#6f6a64;--border-soft:#e5e1d8;--card:#fffefb;
    --serif:'Roboto Serif',Georgia,serif;}
  @media (prefers-color-scheme:dark){:root{--accent:#5fd0c0;--accent-2:#8fe0d4;--accent-subtle:#14332f;
    --bg:#17181c;--bg-subtle:#222327;--text:#e8eaed;--text-2:#a8adb3;--text-3:#969ba2;
    --border-soft:#2d2f33;--card:#1e1f24;}}
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:'Roboto',system-ui,sans-serif;background:var(--bg);color:var(--text);line-height:1.6;-webkit-font-smoothing:antialiased}
  a{color:var(--accent);text-decoration:none}
  a:hover{text-decoration:underline}
  .topbar{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--border-soft);padding:12px 20px;display:flex;align-items:center;gap:18px;z-index:10}
  .brand{font-family:var(--serif);font-size:1.25rem;font-weight:600;color:var(--text);display:flex;align-items:center;gap:9px}
  .brand:hover{text-decoration:none}
  .brand b{color:var(--accent);font-weight:600}
  .topbar nav{display:flex;gap:16px;font-size:.9rem;margin-left:auto;align-items:center}
  .topbar nav a{color:var(--text-2)}
  .topbar nav a.sub{background:var(--accent);color:#fff;padding:7px 14px;border-radius:999px;font-weight:600}
  .topbar nav a.sub:hover{text-decoration:none;background:var(--accent-2)}
  @media (max-width:640px){.topbar nav a:not(.sub){display:none}}
  /* 19 Dec review, bug 14: these pages had no search; phones search from More */
  .topbar .srch input{width:170px;padding:7px 12px;border:1px solid var(--border-soft);border-radius:999px;background:var(--card,#fff);color:var(--text);font:inherit;font-size:.85rem}
  @media (max-width:640px){.topbar .srch{display:none}}
  main{max-width:720px;margin:0 auto;padding:34px 20px 80px}
  .crumbs{font-size:.8rem;color:var(--text-3);display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px}
  .crumbs .sep{color:var(--text-3)}
  h1{font-family:var(--serif);font-size:2rem;line-height:1.2;font-weight:600;letter-spacing:-.4px;margin-bottom:8px}
  .lede{font-size:1rem;color:var(--text-2);margin-bottom:28px}
  h2{font-family:var(--serif);font-size:1.25rem;font-weight:600;margin:34px 0 6px;padding-top:22px;border-top:1px solid var(--border-soft)}
  .h2-sub{font-size:.82rem;color:var(--text-3);margin-bottom:14px}
  .story{padding:14px 0;border-bottom:1px solid var(--border-soft)}
  .story:last-child{border-bottom:none}
  .story h3{font-family:var(--serif);font-size:1.05rem;line-height:1.35;font-weight:500;margin:0 0 5px}
  .story h3 a{color:var(--text)}
  .story p{font-size:.9rem;color:var(--text-2)}
  .story p.why b{color:var(--accent);font-weight:600}
  .story .src{font-size:.74rem;color:var(--text-3);margin-top:6px}
  .story .src a{color:var(--text-3);text-decoration:underline;text-underline-offset:2px}
  .month{font-family:var(--serif);font-size:1.05rem;font-weight:600;margin:28px 0 4px;color:var(--text)}
  .summary{background:var(--accent-subtle);border-radius:14px;padding:20px 22px;margin:0 0 10px}
  .summary .k{font-size:.72rem;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--accent);margin-bottom:10px}
  .summary ul{list-style:none}
  .summary li{font-size:.95rem;line-height:1.55;padding:5px 0 5px 20px;position:relative}
  .summary li::before{content:'•';position:absolute;left:4px;color:var(--accent);font-weight:700}
  .summary .ai-note{font-size:.7rem;color:var(--text-3);margin-top:8px}
  .cta{background:var(--card);border:1px solid var(--border-soft);border-radius:14px;padding:22px;margin-top:40px;text-align:center}
  .cta h4{font-family:var(--serif);font-size:1.15rem;margin-bottom:6px}
  .cta p{font-size:.86rem;color:var(--text-2);margin-bottom:14px}
  .cta form{display:flex;gap:8px;flex-wrap:wrap;justify-content:center}
  .cta input{flex:1 1 220px;max-width:320px;min-height:44px;padding:0 14px;border-radius:10px;border:1px solid var(--border-soft);background:var(--bg);color:var(--text);font:inherit}
  .cta button,.cta a.btn{display:inline-flex;align-items:center;min-height:44px;background:var(--accent);color:#fff;padding:0 22px;border:0;border-radius:10px;font:inherit;font-weight:600;font-size:.9rem;cursor:pointer}
  .cta button:hover,.cta a.btn:hover{text-decoration:none;background:var(--accent-2)}
  .cta .msg{font-size:.85rem;color:var(--text-2);margin-top:10px;min-height:1.2em}
  .cta .wa{display:block;margin-top:10px;font-size:.85rem}
  .issue-list{list-style:none}
  .issue-list li{padding:13px 0;border-bottom:1px solid var(--border-soft);display:grid;grid-template-columns:92px 1fr;align-items:baseline;gap:14px}
  .issue-list .d{font-size:.8rem;color:var(--text-3)}
  @media (max-width:520px){.issue-list li{grid-template-columns:1fr;gap:4px}}
  .issue-list a{font-family:var(--serif);font-size:1rem;color:var(--text);font-weight:500}
  .topics{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0 4px}
  .topics a{font-size:.8rem;border:1px solid var(--border-soft);border-radius:16px;padding:5px 14px;color:var(--text-2)}
  .topics a:hover{background:var(--accent-subtle);color:var(--accent);text-decoration:none}
  footer{border-top:1px solid var(--border-soft);padding:24px 20px;font-size:.78rem;color:var(--text-3);display:flex;gap:18px;flex-wrap:wrap;max-width:720px;margin:0 auto}
  footer a{color:var(--text-2)}
</style>
<link rel="manifest" href="/manifest.webmanifest"/>
<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=4"/>
<meta name="apple-mobile-web-app-title" content="PromptAI"/>
</head>
<body>
<header class="topbar">
  <a class="brand" href="/" aria-label="PromptAI home" data-no-translate>${LOGO}<span>Prompt<b>AI</b></span></a>
  <nav aria-label="Site">
    <a href="/home">Briefing</a>
    <a href="/">Cards</a>
    <a href="/education">Learn AI</a>
    <a href="/issues">Past issues</a>
    <form class="srch" action="/home" method="get" role="search"><input name="q" type="search" placeholder="Search AI news" aria-label="Search AI news" autocomplete="off"/></form>
    <a class="sub" href="#get-briefing">Subscribe</a>
  </nav>
</header>
<main>
  ${crumbs ? `<nav class="crumbs" aria-label="Breadcrumb">${crumbs}</nav>` : ''}
  ${body}
  <div class="cta" id="get-briefing">
    <h4>Get the briefing</h4>
    <p>The 60-second AI brief for working professionals in India, in your inbox. Free.</p>
    <form id="cta-form"><input type="email" name="email" placeholder="you@example.com" aria-label="Email" required/><button type="submit">Subscribe free</button></form>
    <div class="msg" id="cta-msg" role="status"></div>
    <a class="wa" href="https://whatsapp.com/channel/0029Vb9aUVKHFxOxD51SiZ2s" target="_blank" rel="noopener">Or follow on WhatsApp</a>
  </div>
  <script>
  (function(){var f=document.getElementById('cta-form'),m=document.getElementById('cta-msg');if(!f)return;
    f.addEventListener('submit',function(e){e.preventDefault();var em=(f.email.value||'').trim();if(!em)return;m.textContent='Subscribing…';
      fetch('/subscribe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:em,frequency:'daily'})})
        .then(function(r){return r.json();}).then(function(d){m.textContent=(d&&d.message)||(d&&d.success?'You’re in! Your first briefing is on its way.':((d&&d.error)||'That did not work. Please try again.'));f.reset();})
        .catch(function(){m.textContent='That did not work. Please try again.';});});})();
  </script>
</main>
<footer>
  <span data-no-translate>© 2026 PromptAI · promptai.in</span>
  <a href="/contact">Contact us</a>
  <a href="/privacy">Privacy</a>
  <a href="/terms">Terms</a>
  <a href="/methodology">Editorial standards</a>
  <a href="/prompts">Prompts</a>
  <a href="/education">Learn AI</a>
  <a href="/archive">Archive</a>
  <a href="/issues">Issues</a>
  <a href="/feed.xml">RSS</a>
  <a href="/app">Get the app</a>
</footer>
<script src="/pai-metrics.js?v=20261219d" defer></script>
<script src="/pai-app.js?v=20261219d" defer></script>
<script src="/pai-lang.js?v=20261219d" defer></script>
<script src="/pai-nav.js?v=20261219d" defer></script>
${(scripts || []).map((s) => `<script src="${esc(s)}" defer></script>`).join('\n')}
</body>
</html>`;
}

// Feeds sometimes send HTML entities like &nbsp; or &#8217; as text; turn them back into characters before escaping.
export function plain(t) {
  return String(t == null ? '' : t)
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (m, n) => { const c = Number(n); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m; })
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => { const c = parseInt(n, 16); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m; })
    .replace(/&(rsquo|lsquo);/g, "'").replace(/&(rdquo|ldquo|quot);/g, '"')
    .replace(/&(mdash|ndash);/g, '-').replace(/&hellip;/g, '...')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

// Company blogs: their posts are about the company's own product, so a topic
// label such as "Policy" read wrong on them (pre-launch test, 14 Dec 2026).
const NO_TOPIC_SRC = new Set(['databricks', 'cohere', 'langchain', 'marktechpost']);
// Summaries that say nothing about the story (Hacker News and Reddit items).
const EMPTY_DESC = /^\s*(discussion on hacker news|comments|article url|points?\b|\[link\]|submitted by)/i;

// Older saved issues can hold the same story twice (same link, or the same
// headline from two sources). Keep the first of each.
export function dedupeStories(list) {
  const seenU = new Set(), seenT = new Set(), out = [];
  for (const s of list || []) {
    if (!s || !s.title) continue;
    const u = String(s.url || '').replace(/[?#].*$/, '').replace(/\/$/, '').toLowerCase();
    const t = plain(s.title).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2).slice(0, 6).join(' ');
    if ((u && seenU.has(u)) || (t && seenT.has(t))) continue;
    if (u) seenU.add(u);
    if (t) seenT.add(t);
    out.push(s);
  }
  return out;
}

export function storyHref(s) {
  return '/home?story=' + encodeURIComponent(String(s.url || '')) + '&t=' + encodeURIComponent(plain(String(s.title || '')).slice(0, 200)) + '&src=' + encodeURIComponent(String(s.src || ''));
}

export function storyRow(s) {
  // Title, then why it matters (or the short summary), then the source last and small.
  const desc = s.desc && !EMPTY_DESC.test(plain(s.desc)) ? s.desc : '';
  const why = s.why ? `<p class="why"><b>Why it matters:</b> ${esc(plain(s.why))}</p>` : (desc ? `<p>${esc(plain(desc))}</p>` : '');
  const showTopic = s.topic && s.topic !== 'General' && !NO_TOPIC_SRC.has(String(s.src || '').toLowerCase());
  // The headline opens PromptAI's own story sheet (summary, why it matters);
  // the original source is the small link at the end (his rule, 13 Dec 2026).
  const srcLink = /^https:\/\//i.test(String(s.url || '')) ? `<a href="${esc(s.url)}" rel="noopener" target="_blank"><span>Read at</span> <span data-no-translate>${esc(srcName(s))} ↗</span></a>` : esc(srcName(s));
  const meta = [showTopic ? esc(s.topic) : '', srcLink].filter(Boolean).join(' · ');
  return `<article class="story">
    <h3><a href="${esc(storyHref(s))}">${esc(plain(s.title))}</a></h3>
    ${why}
    ${meta ? `<div class="src">${meta}</div>` : ''}
  </article>`;
}

export function htmlResponse(html, cacheSeconds) {
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': `public, max-age=${cacheSeconds || 900}`,
    },
  });
}

export function notFound(msg) {
  return new Response(pageShell({
    title: 'Not found',
    description: 'Page not found.',
    canonical: 'https://promptai.in/',
    breadcrumbs: [{ label: 'Home', href: '/' }, { label: 'Not found' }],
    body: `<h1>Not found</h1><p class="lede">${esc(msg || "This page doesn't exist (yet).")} <a href="/home">Back to the briefing →</a></p>`,
  }), { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
