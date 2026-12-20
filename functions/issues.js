// functions/issues.js
// GET /issues — crawlable index of every published briefing issue (R21).
// Linked from subscribe forms as the "read a sample issue" target (R32).

import { pageShell, htmlResponse, plain } from './lib/page.js';
import { esc } from './lib/feedlib.js';
import { readIssueIndex } from './lib/issueindex.js';
import { badLead } from './lib/deck.js';

function shortDay(d) {
  try { return new Date(d + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }); } catch (e) { return d; }
}
function monthName(d) {
  try { return new Date(d + 'T12:00:00Z').toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }); } catch (e) { return d.slice(0, 7); }
}
// Issues grouped by month, newest first (review item 6).
function groupedList(days, leads) {
  // Round 2 test (15 Dec 2026): a Show HN lead, or the same lead as the day
  // before, reads as a dull or repeated issue; show the date instead.
  const asc = days.slice().sort();
  const shown = {};
  asc.forEach((d, i) => { const l = leads[d]; shown[d] = l && !badLead(l, i ? leads[asc[i - 1]] : '') ? l : ''; });
  leads = shown;
  const groups = [];
  days.forEach(d => {
    const m = d.slice(0, 7);
    if (!groups.length || groups[groups.length - 1].m !== m) groups.push({ m, label: monthName(d), days: [] });
    groups[groups.length - 1].days.push(d);
  });
  return groups.map(g => `<h2 class="month">${esc(g.label)}</h2><ul class="issue-list">${g.days.map(d =>
    `<li><span class="d">${esc(shortDay(d))}</span><a href="/issue/${d}">${leads[d] ? esc(plain(leads[d])) : 'The day\u2019s top AI stories'}</a></li>`).join('')}</ul>`).join('');
}

function prettyDate(d) {
  try {
    return new Date(d + 'T12:00:00Z').toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  } catch (e) { return d; }
}

export async function onRequest(context) {
  const { env } = context;
  let days = [];
  const leads = {};
  if (env.STATS) {
    try {
      // One stored list instead of a KV list call per visit (lib/issueindex.js).
      const idx = await readIssueIndex(env.STATS);
      days.push(...idx.days);
      Object.assign(leads, idx.leads);
      // Some older issues were saved before their headline was kept in the
      // index, so the list showed "AI briefing, <date>". Read those issues'
      // lead story once (ordinary reads, capped) and save them into the index
      // with one write, so later visits need no extra reads.
      const missing = idx.days.filter(d => !leads[d]).slice(-20);
      if (missing.length) {
        let found = 0;
        for (const d of missing) {
          try {
            const it = JSON.parse(await env.STATS.get('issue:' + d) || 'null');
            const t = it && it.news && it.news[0] && it.news[0].title;
            if (t) { leads[d] = String(t).slice(0, 140); found++; }
          } catch (e) {}
        }
        if (found) {
          try {
            const fresh = JSON.parse(await env.STATS.get('meta:issueIndex') || 'null');
            if (fresh && Array.isArray(fresh.days)) {
              fresh.leads = Object.assign({}, leads, fresh.leads || {});
              await env.STATS.put('meta:issueIndex', JSON.stringify(fresh));
            }
          } catch (e) {}
        }
      }
    } catch (e) {}
  }
  days = days.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse();

  const body = `
    <h1>Past issues</h1>
    <p class="lede">Every PromptAI daily briefing, the same one subscribers get by email. Tap a day to read it.</p>
    <div class="topics">
      ${/* 19 Dec review, bug 14: the plain topic names used on the cards, not LLMs or Agents */
        [['LLMs', 'AI models'], ['Agents', 'AI assistants'], ['Business', 'Business and money'], ['Tools', 'Tools and apps'], ['Policy', 'Rules and safety'], ['Security', 'Scams and security'], ['Science', 'Health and science'], ['Research', 'Research'], ['Vision', 'Images, video and voice'], ['Robotics', 'Robots']]
          .map(([t, l]) => `<a href="/topic/${t.toLowerCase()}">${l}</a>`).join('')}
    </div>
    ${days.length
      ? groupedList(days, leads)
      : '<p class="lede">The first issue lands soon. Subscribe below to get it in your inbox.</p>'}`;

  const html = pageShell({
    title: 'Briefing issues',
    description: 'The PromptAI daily AI briefing, issue by issue — AI news, research papers and deep dives, archived and readable on the web.',
    canonical: 'https://promptai.in/issues',
    breadcrumbs: [{ label: 'Home', href: '/' }, { label: 'Past issues' }],
    body,
  });
  return htmlResponse(html, 1800);
}
