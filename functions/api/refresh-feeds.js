// functions/api/refresh-feeds.js
// ═══════════════════════════════════════════════════════════════════
// GET/POST /api/refresh-feeds — the aggregation Worker's heartbeat (R1).
//
// Schedule this every 30 minutes with the same external cron service
// that triggers /send-digest (cron-job.org etc.):
//
//   URL:    https://promptai.in/api/refresh-feeds
//   Header: Authorization: Bearer <CRON_SECRET>
//
// Each run:
//   1. Fetches all sources server-side (lib/sources.js — R2)
//   2. Generates the "Today in 60 seconds" AI summary (R30, env.AI)
//   3. Writes the aggregated payload to KV → served by /api/feeds
//   4. Merges stories into the shared archive (single writer — R3)
//      with monthly segment rollover (R36)
//   5. Snapshots today's briefing → /issue/<YYYY-MM-DD> pages (R21/R39)
// ═══════════════════════════════════════════════════════════════════

import { buildFeedPayload, mergeIntoArchive, readFeedPayload, FEEDS_KEY, attachWhyTopics, aiDiag, recentArchivedPapers, plainFirst, syncSummaryToDeck } from '../lib/feedlib.js';
import { foldDailyTotals, refreshVisitDaysDaily } from '../lib/totals.js';
import { noteIssue, refreshIssueIndexDaily } from '../lib/issueindex.js';
import { warmCandidates } from './warm-summaries.js';
import { attachMedia, mediaCandidates } from '../lib/media.js';
import { updateSearchVectors } from '../lib/searchindex.js';

const MIN_GAP_MS = 55 * 60 * 1000; // one full refresh an hour

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export async function onRequest(context) {
  const { request } = context;
  let { env } = context;
  const url = new URL(request.url);

  const authz = request.headers.get('Authorization') || '';
  const presented = authz.startsWith('Bearer ') ? authz.slice(7).trim() : (url.searchParams.get('key') || '');
  if (!env.CRON_SECRET || presented !== env.CRON_SECRET) return json({ error: 'Unauthorized' }, 401);
  if (!env.STATS) return json({ error: 'No STATS KV binding' }, 503);

  const startedAt = Date.now();

  // Storage budget (15 Dec 2026): the free plan allows 1,000 KV writes a day
  // for the whole account, and writes ran out on 13 and 14 Dec. The external
  // cron still calls every 30 minutes, but a full refresh now runs at most
  // once every ~55 minutes, which halves every write (and AI call) below.
  // ?force=1 skips the gate for a manual run.
  if (url.searchParams.get('force') !== '1') {
    try {
      const prev = await readFeedPayload(env.STATS);
      const lastAt = prev && prev.meta && prev.meta.lastRun && Date.parse(prev.meta.lastRun.at);
      if (lastAt && Date.now() - lastAt < MIN_GAP_MS) {
        return json({ success: true, skipped: 'last full refresh ' + Math.round((Date.now() - lastAt) / 60000) + ' min ago' });
      }
    } catch (e) { /* run as normal */ }
  }

  // Count this run's KV writes so meta.lastRun shows where the budget goes.
  const tally = { n: 0, keys: {} };
  const realKv = env.STATS;
  const countingKv = new Proxy(realKv, {
    get(t, prop) {
      if (prop === 'put') return (k, ...rest) => {
        tally.n++; const fam = String(k).split(':')[0]; tally.keys[fam] = (tally.keys[fam] || 0) + 1;
        return t.put(k, ...rest);
      };
      const v = t[prop];
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  env = Object.assign({}, env, { STATS: countingKv });

  try {
    // The summary is made after the card order is known (syncSummaryToDeck below).
    const payload = await buildFeedPayload(env, { skipAI: true });
    aiDiag.ok = 0; aiDiag.errors.length = 0;
    const counts = { news: payload.news.length, blogs: payload.blogs.length, papers: payload.papers.length };
    if (counts.news + counts.blogs + counts.papers === 0) {
      return json({ error: 'All feeds failed — kept previous cache', counts }, 200);
    }

    const prevPayload = await readFeedPayload(env.STATS);

    // The subscriber count is no longer put in the public feed (review item 3,
    // Dec 2026). The private /health and /dashboard pages still show it.

    // "Why it matters" for the top stories — generated HERE, not per reader,
    // so it costs nothing at read time (one AI call per 10 new stories, max 2 per tick).
    if (!payload.papers || !payload.papers.length) {
      payload.papers = await recentArchivedPapers(env.STATS, 4, 30);
      if (payload.papers.length) payload.meta.papers = 'reused from the last few days';
    }
    const why = await attachWhyTopics(env, env.STATS, payload, 2, 1);
    // Swipe-card photos, video and 60-word summaries found by /api/warm-media
    // on earlier runs (one storage read, lib/media.js).
    let media = null;
    try { media = await attachMedia(env.STATS, payload); } catch (e) { media = 'failed'; }
    // Everyday stories first, in plain headlines (Dec 2026 review, idea 1 and 2).
    payload.news = plainFirst(payload.news);
    // A story that led yesterday's or the day before's issue doesn't lead
    // again (the swipe cards already did this; now the issue page, the email
    // and the Briefing page agree). Pre-launch test, 14 Dec 2026.
    let past = [];
    try { past = await pastIssueLeads(env.STATS, 2); } catch (e) {}
    try { avoidRepeatLead(payload.news, past); } catch (e) {}
    // Round 2 test (15 Dec 2026): the card order is worked out here once; the
    // summary, the issue page and the cards all follow it.
    let deck = [];
    try { deck = await syncSummaryToDeck(env, payload, prevPayload, past.flatMap(p => [p.title, p.orig]).filter(Boolean)); } catch (e) {}
    if (!payload.summary && prevPayload && prevPayload.summary) payload.summary = prevPayload.summary;
    // "Today in 60 seconds" opens with the lead card when one bullet is about it.
    try { leadBulletFirst(payload, deck[0]); } catch (e) {}
    payload.meta.ai = { binding: !!env.AI, ok: aiDiag.ok, errors: aiDiag.errors.slice() };

    // Storage budget (Dec 2026): the free plan allows 1,000 storage writes a
    // day and this runs 48 times a day, so every write below happens only when
    // something actually changed. The feed itself is still written every run,
    // because readers use its timestamp to decide whether it is fresh.
    const arch = await mergeIntoArchive(env.STATS, payload);

    // Daily issue snapshot — same-day runs overwrite, so the issue page
    // always shows the day's final state.
    const day = new Date().toISOString().slice(0, 10);
    const issue = {
      date: day,
      generatedAt: payload.generatedAt,
      summary: payload.summary,
      // the issue lists today's cards in card order (round 2 test)
      news: (deck.length >= 3 ? deck : payload.news).slice(0, 10).map(pickIssueFields),
      blogs: payload.blogs.slice(0, 5).map(pickIssueFields),
      paper: payload.papers[0] ? pickIssueFields(payload.papers[0]) : null,
    };
    let issueWritten = false;
    try {
      const prevRaw = await env.STATS.get('issue:' + day);
      const strip = (o) => JSON.stringify(Object.assign({}, o, { generatedAt: '' }));
      let same = false;
      if (prevRaw) { try { same = strip(JSON.parse(prevRaw)) === strip(issue); } catch (e) {} }
      if (!same) { await env.STATS.put('issue:' + day, JSON.stringify(issue), { metadata: issueMeta(issue) }); issueWritten = true; }
    } catch (e) { /* non-fatal */ }

    // Keep the stored list of issue days (meta:issueIndex) current, so pages
    // read one key instead of making a KV "list" call per visit. The free plan
    // allows only 1,000 list calls a day for the whole account (lib/issueindex.js).
    let issueIndex = null;
    try { if (issueWritten) issueIndex = await noteIssue(env.STATS, day, issueMeta(issue).lead); } catch (e) {}
    let indexStale = true;
    try {
      const cur = JSON.parse(await env.STATS.get('meta:issueIndex') || 'null');
      indexStale = !cur || cur.rebuiltOn !== new Date().toISOString().slice(0, 10);
    } catch (e) {}

    // Older issues were saved without their lead headline in the key's
    // metadata, which the /issues list reads. Add it to 3 old issues per day
    // (one read + one write each) until all have it.
    // Once every issue has it, a marker stops this list call for good.
    // Runs only on the first refresh of the day (UTC), not every 30 minutes.
    try {
      if (!indexStale) throw 0;
      if (await env.STATS.get('meta:issueMetaDone')) throw 0;
      let done = 0, missing = 0, cursor;
      do {
        const pg = await env.STATS.list({ prefix: 'issue:', cursor, limit: 1000 });
        missing += pg.keys.filter(k => !(k.metadata && k.metadata.lead !== undefined)).length;
        for (const k of pg.keys) {
          if (done >= 3) break;
          if (k.metadata && k.metadata.lead !== undefined) continue;
          const raw = await env.STATS.get(k.name);
          if (!raw) continue;
          let it; try { it = JSON.parse(raw); } catch (e) { continue; }
          await env.STATS.put(k.name, raw, { metadata: issueMeta(it) });
          done++;
        }
        cursor = (done < 3 && !pg.list_complete) ? pg.cursor : null;
      } while (cursor);
      if (missing === 0) await env.STATS.put('meta:issueMetaDone', new Date().toISOString());
    } catch (e) { /* non-fatal */ }
    try { if (indexStale) issueIndex = await refreshIssueIndexDaily(env.STATS); } catch (e) {}

    // Visitor and article-read totals: add finished days into the totals
    // once a day here, instead of one extra write on every visit and read.
    let totals = null;
    try { totals = await foldDailyTotals(env.STATS); } catch (e) {}
    try { const vd = await refreshVisitDaysDaily(env.STATS); if (totals) totals.visitDays = vd; } catch (e) {}

    // Per-story AI summaries are written ahead of time by /api/warm-summaries,
    // in its own run so this refresh stays inside Cloudflare's per-run limits.
    // If that call can't be made, readers still get a summary on open.
    // It gets the stories to warm in the request, so it can start before the
    // feed is saved, and its answer can go into this run's record.
    let warm = null;
    if (env.AI) {
      try {
        const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
        const r = await fetch(new URL('/api/warm-summaries', request.url).toString(), {
          method: 'POST', signal: ctrl.signal,
          headers: { Authorization: 'Bearer ' + env.CRON_SECRET, 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: warmCandidates(payload).map(s => ({ url: s.url, title: s.title, desc: (s.desc || '').slice(0, 2000) })) }),
        });
        clearTimeout(t);
        warm = r.status;
      } catch (e) { warm = 'failed'; }
    }

    // Photos, video and the 60-word card summary for new deck stories, in
    // their own run (/api/warm-media); they reach the feed on the next refresh.
    let warmMediaStatus = null;
    try {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
      const r = await fetch(new URL('/api/warm-media', request.url).toString(), {
        method: 'POST', signal: ctrl.signal,
        headers: { Authorization: 'Bearer ' + env.CRON_SECRET, 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: mediaCandidates(payload).map(s => ({ url: s.url, title: s.title, desc: (s.desc || '').slice(0, 2000), src: s.src, image: s.image || '', also: (s.also || []).slice(0, 3).map(o => ({ url: o.url, src: o.src })) })) }),
      });
      clearTimeout(t);
      warmMediaStatus = r.status;
    } catch (e) { warmMediaStatus = 'failed'; }

    // Health breadcrumb for /health (R9/R41) now rides inside the feed write
    // (meta.lastRun) instead of costing its own write every run.
    payload.meta.lastRun = {
      at: new Date().toISOString(), ms: Date.now() - startedAt, counts,
      summary: !!payload.summary, archive: arch, warm, why, issueWritten, media, warmMedia: warmMediaStatus,
      kvWrites: { n: tally.n + 1, keys: Object.assign({}, tally.keys, { feeds: (tally.keys.feeds || 0) + 1 }) },
    };
    await env.STATS.put(FEEDS_KEY, JSON.stringify(payload));

    // Search (Dec 2026): embed new archive stories so /api/search can match
    // by meaning. Runs after the answer is sent; writes at most every 2 hours
    // once the archive is filled (lib/searchindex.js).
    if (env.AI) context.waitUntil(updateSearchVectors(env).catch(() => null));

    return json({ success: true, kvWrites: tally.n, warm, ms: Date.now() - startedAt, counts, summary: !!payload.summary, archive: arch, issue: day, issueWritten, issueIndex, why, totals });
  } catch (err) {
    return json({ error: 'refresh-feeds crashed', detail: String(err && err.message || err) }, 200);
  }
}

function issueMeta(it) {
  const lead = (it.news && it.news[0] && it.news[0].title) || (it.blogs && it.blogs[0] && it.blogs[0].title) || '';
  return { lead: String(lead).slice(0, 140), n: (it.news || []).length + (it.blogs || []).length + (it.paper ? 1 : 0) };
}

const normT = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Leads of the last `n` issues before today: [{ url, title }].
async function pastIssueLeads(kv, n) {
  const out = [];
  for (let i = 1; i <= n; i++) {
    const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
    try {
      const raw = await kv.get('issue:' + d);
      const it = raw && JSON.parse(raw);
      const lead = it && it.news && it.news[0];
      if (lead) out.push({ url: lead.url || '', title: normT(lead.title), orig: normT(lead.orig) });
    } catch (e) {}
  }
  return out;
}

// If the first story led a recent issue (same link or same headline), the
// next story that didn't leads and the repeat moves to second place. The
// repeat loses its "top story" mark, so pages don't put it back on top.
function avoidRepeatLead(news, past) {
  if (!news || news.length < 2 || !past.length) return;
  const led = s => s && past.some(p => (p.url && p.url === s.url)
    || [normT(s.title), normT(s.orig)].some(t => t && (t === p.title || t === p.orig)));
  if (!led(news[0])) return;
  const j = news.findIndex((s, i) => i > 0 && !led(s));
  if (j < 0) return;
  const repeat = news.shift();
  if (repeat.top) { repeat.top = false; repeat.wasTop = true; }
  const next = news.splice(j - 1, 1)[0];
  news.unshift(next);
  news.splice(1, 0, repeat);
}

// Moves the "60 seconds" bullet that shares the most words with the lead
// headline to the top, so the Briefing page's lead and first bullet match.
function leadBulletFirst(payload, deckLead) {
  const b = payload.summary && payload.summary.bullets;
  const lead = deckLead || (payload.news && payload.news[0]);
  if (!Array.isArray(b) || b.length < 2 || !lead) return;
  const words = t => new Set(normT(t).split(' ').filter(w => w.length > 3));
  const lw = new Set([...words(lead.title), ...words(lead.orig), ...words(lead.desc).values()].slice(0, 80));
  let best = -1, bestN = 1; // at least two shared words
  b.forEach((x, i) => { let n = 0; words(x).forEach(w => { if (lw.has(w)) n++; }); if (n > bestN) { bestN = n; best = i; } });
  if (best > 0) b.unshift(b.splice(best, 1)[0]);
}

function pickIssueFields(s) {
  return { title: s.title, orig: s.orig || '', url: s.url, desc: (s.desc || '').slice(0, 240), src: s.src, topic: s.topic || s.cat || '', why: s.why || '' };
}
