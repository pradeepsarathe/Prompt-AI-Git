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

import { buildFeedPayload, mergeIntoArchive, readFeedPayload, FEEDS_KEY, aiStorySummary, attachWhyTopics, aiDiag, recentArchivedPapers } from '../lib/feedlib.js';
import { foldDailyTotals } from '../lib/totals.js';

// Same cache key derivation as /api/summarize — pre-warmed entries are hits there.
async function urlHash(u) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(u));
  return [...new Uint8Array(buf)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}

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

    // Older issues were saved without their lead headline in the key's
    // metadata, which the /issues list reads. Add it to 3 old issues per run
    // (one read + one write each) until all have it.
    // Once every issue has it, a marker stops this list call for good.
    try {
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

    // Pre-generate per-story AI summaries for the top stories (review quick
    // win): the first reader of a top story gets an instant summary instead
    // of a 2–5s wait. Cache key matches /api/summarize; capped per run so a
    // cron tick never burns the AI quota.
    let preSummaries = 0;
    if (env.AI) {
      try {
        const candidates = payload.news.slice(0, 12).filter(s => s.url && (s.desc || '').length >= 200);
        for (const s of candidates) {
          if (preSummaries >= 3) break; // keeps the run under Cloudflare's 50-call limit
          const key = 'sum:' + await urlHash(s.url);
          if (await env.STATS.get(key)) continue;
          const sum = await aiStorySummary(env, s.title, s.desc);
          if (sum) { await env.STATS.put(key, sum, { expirationTtl: 60 * 60 * 24 * 30 }); preSummaries++; }
        }
      } catch (e) { /* non-fatal — readers fall back to on-demand generation */ }
    }

    // Visitor and article-read totals: add finished days into the totals
    // once a day here, instead of one extra write on every visit and read.
    let totals = null;
    try { totals = await foldDailyTotals(env.STATS); } catch (e) {}

    // Health breadcrumb for /health (R9/R41) now rides inside the feed write
    // (meta.lastRun) instead of costing its own write every run.
    payload.meta.lastRun = {
      at: new Date().toISOString(), ms: Date.now() - startedAt, counts,
      summary: !!payload.summary, archive: arch, preSummaries, why, issueWritten,
    };
    await env.STATS.put(FEEDS_KEY, JSON.stringify(payload));

    return json({ success: true, ms: Date.now() - startedAt, counts, summary: !!payload.summary, archive: arch, issue: day, issueWritten, preSummaries, why, totals });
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
