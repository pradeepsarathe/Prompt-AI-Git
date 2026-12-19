// functions/issue/[date].js
// ═══════════════════════════════════════════════════════════════════
// GET /issue/2026-06-11 — server-rendered daily briefing issue (R21/R39).
//
// Issues are snapshotted to KV (issue:<YYYY-MM-DD>) by /api/refresh-feeds
// and by send-digest on send day. Fully crawlable: real HTML, canonical
// URL, NewsArticle-ish structured data — these are the rankable pages
// Googlebot never got from the JS-rendered homepage.
// /issue/latest redirects to the newest issue.
// ═══════════════════════════════════════════════════════════════════

import { pageShell, storyRow, htmlResponse, notFound, dedupeStories } from '../lib/page.js';
import { esc } from '../lib/feedlib.js';
import { readIssueIndex } from '../lib/issueindex.js';
import { tidyIssue } from '../lib/deck.js';

function prettyDate(d) {
  try {
    return new Date(d + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  } catch (e) { return d; }
}

export async function onRequest(context) {
  const { params, env, request } = context;
  if (!env.STATS) return notFound('Issue archive is not available right now.');

  let date = String(params.date || '').trim();

  // /issue/latest → 302 to the newest snapshot
  if (date === 'latest') {
    const days = (await readIssueIndex(env.STATS)).days.slice().reverse();
    if (!days.length) return notFound('No issues have been published yet.');
    return Response.redirect(new URL('/issue/' + days[0], request.url).toString(), 302);
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return notFound('Issues live at /issue/YYYY-MM-DD.');

  let issue = null;
  try { issue = JSON.parse(await env.STATS.get('issue:' + date) || 'null'); } catch (e) {}
  if (!issue) return notFound(`No issue was published on ${esc(date)}. Browse all issues at /issues.`);
  issue.news = dedupeStories(issue.news);

  // Neighbouring issues for prev/next navigation (older ← → newer) — gives the
  // daily corpus internal links so it compounds, and lets readers walk the run.
  let prevDate = null, nextDate = null;
  try {
    // One stored list instead of a KV list call per page view (lib/issueindex.js).
    const allDays = (await readIssueIndex(env.STATS)).days.slice();
    const idx = allDays.indexOf(date);
    if (idx > 0) prevDate = allDays[idx - 1];
    if (idx !== -1 && idx < allDays.length - 1) nextDate = allDays[idx + 1];
  } catch (e) { /* nav is optional */ }

  // Round 2 test (15 Dec 2026): no Show HN or advert leads, no lead repeated
  // from the day before, at most one deep dive per company blog.
  let prevLead = '';
  if (prevDate) {
    try {
      const prev = JSON.parse(await env.STATS.get('issue:' + prevDate, { cacheTtl: 3600 }) || 'null');
      const pn = prev && dedupeStories(prev.news || []);
      prevLead = pn && pn[0] ? pn[0].title : '';
    } catch (e) {}
  }
  issue = tidyIssue(issue, prevLead);

  const nice = prettyDate(date);
  const title = `AI Briefing — ${nice}`;
  const topTitles = (issue.news || []).slice(0, 3).map(s => s.title).join('; ');
  const description = `The PromptAI briefing for ${nice}: ${topTitles}`.slice(0, 158);

  const summaryBlock = issue.summary && issue.summary.bullets && issue.summary.bullets.length ? `
    <section class="summary">
      <div class="k">Today in 60 seconds</div>
      <ul>${issue.summary.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>
      <div class="ai-note">AI-generated from today's headlines — links below for the full stories.</div>
    </section>` : '';

  // Leave out deep dives that already appear in Top stories
  const seenUrls = new Set((issue.news || []).map(s => s && s.url).filter(Boolean));
  const deepDives = (issue.blogs || []).filter(s => s && !seenUrls.has(s.url));

  const body = `
    <h1>${esc(title)}</h1>
    <p class="lede">What mattered in AI on ${esc(nice)} — curated from ${5 + (issue.news || []).length}+ sources.</p>
    ${summaryBlock}
    <h2>Top stories</h2>
    ${(issue.news || []).map(storyRow).join('')}
    ${deepDives.length ? `<h2>Deep dives worth reading</h2>${deepDives.map(storyRow).join('')}` : ''}
    ${issue.paper ? `<h2>One research paper</h2>${storyRow(issue.paper)}` : ''}
    <nav aria-label="Issue navigation" style="margin-top:34px;padding-top:18px;border-top:1px solid var(--border-soft);display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;font-size:.9rem">
      <span>${prevDate ? `<a href="/issue/${prevDate}">← ${esc(prettyDate(prevDate))}</a>` : ''}</span>
      <span style="text-align:center"><a href="/issues">All past issues</a></span>
      <span>${nextDate ? `<a href="/issue/${nextDate}">${esc(prettyDate(nextDate))} →</a>` : ''}</span>
    </nav>
`;

  const html = pageShell({
    title,
    description,
    canonical: `https://promptai.in/issue/${date}`,
    breadcrumbs: [{ label: 'Home', href: '/' }, { label: 'Past issues', href: '/issues' }, { label: nice }],
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: title,
      datePublished: date,
      dateModified: date,
      url: `https://promptai.in/issue/${date}`,
      mainEntityOfPage: `https://promptai.in/issue/${date}`,
      image: ['https://promptai.in/og-image-v2.jpg?v=4'],
      author: { '@type': 'Organization', name: 'PromptAI', url: 'https://promptai.in/' },
      publisher: {
        '@type': 'Organization', name: 'PromptAI', url: 'https://promptai.in/',
        logo: { '@type': 'ImageObject', url: 'https://promptai.in/icon-512.png?v=4' },
      },
      isAccessibleForFree: true,
      description,
    },
    body,
  });
  return htmlResponse(html, 3600);
}
