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

import { buildFeedPayload, mergeIntoArchive, readFeedPayload, FEEDS_KEY, attachWhyTopics, aiDiag, recentArchivedPapers, plainFirst } from '../lib/feedlib.js';
import { foldDailyTotals, refreshVisitDaysDaily } from '../lib/totals.js';
import { noteIssue, refreshIssueIndexDaily } from '../lib/issueindex.js';
import { warmCandidates } from './warm-summaries.js';
import { attachMedia, mediaCandidates } from '../lib/media.js';
import { updateSearchVectors } from '../lib/searchindex.js';

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  const authz = request.headers.get('Authorization') || '';
  const presented = authz.startsWith('Bearer ') ? authz.slice(7).trim() : (url.searchParams.get('key') || '');
  if (!env.CRON_SECRET || presented !== env.CRON_SECRET) return json({ error: 'Unauthorized' }, 401);
  if (!env.STATS) return json({ error: 'No STATS KV binding' }, 503);

  const startedAt = Date.now();
  try {
    const payload = await buildFeedPayload(env, { skipAI: false });
    const counts = { news: payload.news.length, blogs: payload.blogs.length, papers: payload.papers.length };
    if (counts.news + counts.blogs + counts.papers === 0) {
      return json({ error: 'All feeds failed — kept previous cache', counts }, 200);
    }

    // Keep the previous summary if the AI binding is missing / timed out.
    if (!payload.summary) {
      const prev = await readFeedPayload(env.STATS);
      if (prev && prev.summary) payload.summary = prev.summary;
    }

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
      news: payload.news.slice(0, 10).map(pickIssueFields),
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
    };
    await env.STATS.put(FEEDS_KEY, JSON.stringify(payload));

    // Search (Dec 2026): embed new archive stories so /api/search can match
    // by meaning. Runs after the answer is sent; writes at most every 2 hours
    // once the archive is filled (lib/searchindex.js).
    if (env.AI) context.waitUntil(updateSearchVectors(env).catch(() => null));

    return json({ success: true, warm, ms: Date.now() - startedAt, counts, summary: !!payload.summary, archive: arch, issue: day, issueWritten, issueIndex, why, totals });
  } catch (err) {
    return json({ error: 'refresh-feeds crashed', detail: String(err && err.message || err) }, 200);
  }
}

function issueMeta(it) {
  const lead = (it.news && it.news[0] && it.news[0].title) || (it.blogs && it.blogs[0] && it.blogs[0].title) || '';
  return { lead: String(lead).slice(0, 140), n: (it.news || []).length + (it.blogs || []).length + (it.paper ? 1 : 0) };
}

function pickIssueFields(s) {
  return { title: s.title, url: s.url, desc: (s.desc || '').slice(0, 240), src: s.src, topic: s.topic || s.cat || '', why: s.why || '' };
}
