import { readTotal } from './lib/totals.js';
// functions/dashboard-data.js
// GET /dashboard-data?key=CRON_SECRET&days=30
//   (or Authorization: Bearer CRON_SECRET)
//
// Authed JSON feed for the founder dashboard (dashboard.html). Aggregates the
// counters that already exist in the STATS + SUBSCRIBERS KV namespaces into a
// single response so the dashboard can render KPIs, a growth chart, the
// subscribe funnel and top stories without N client round-trips.
//
// Reads only — never mutates. noindex-equivalent (not linked anywhere public;
// gated by CRON_SECRET, the same secret /metrics uses).
//
// Sources:
//   v:total, v:day:YYYY-MM-DD      → visitors (all-time + per day)
//   a:total, a:day:YYYY-MM-DD      → article reads (all-time + per day)
//   e:YYYY-MM-DD:<name>            → funnel events (POST /stats action=event)
//   ev:YYYY-MM-DD:<name>           → beacon events (/api/event, read by /metrics)
//   popular                        → per-URL read map (top stories)
//   SUBSCRIBERS keys               → active subscriber count

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    },
  });

// event names written by POST /stats {action:'event'} (functions/stats.js)
const E_EVENTS = ['modal_open', 'subscribe_submit', 'subscribe_success', 'sample_issue_click', 'explain_click', 'search_used'];
// event names written by the /api/event beacon (read by functions/metrics.js)
const EV_EVENTS = ['story_open', 'paper_explain', 'subscribe_click', 'subscribe_success', 'prompt_copy', 'share_click', 'sample_click', 'push_click'];

const num = (raw) => { const n = parseInt(raw || '0', 10); return Number.isFinite(n) ? n : 0; };
const dayStr = (offset) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') return json({}, 204);

  // ── auth (same secret as /metrics) ──
  const authz = request.headers.get('Authorization') || '';
  const key = authz.startsWith('Bearer ') ? authz.slice(7).trim() : (url.searchParams.get('key') || '');
  if (!env.CRON_SECRET || key !== env.CRON_SECRET) {
    return json({ error: 'Unauthorized' }, 401);
  }
  if (!env.STATS) return json({ error: 'No STATS KV binding' }, 503);

  const kv = env.STATS;
  const days = Math.max(7, Math.min(90, parseInt(url.searchParams.get('days') || '30', 10) || 30));

  // oldest → newest list of date strings
  const dates = [];
  for (let i = days - 1; i >= 0; i--) dates.push(dayStr(i));

  const get = (k) => kv.get(k).then(num).catch(() => 0);

  try {
    // ── all-time totals + per-day series (visits, reads) ──
    // Totals are stored as { n, through } (lib/totals.js); add today's count on top.
    const todayD = new Date().toISOString().slice(0, 10);
    const [vToday, aToday] = await Promise.all([get('v:day:' + todayD), get('a:day:' + todayD)]);
    const [visitorsTotal, readsTotal] = await Promise.all([
      readTotal(kv, 'v:total', 'v:day:', vToday).catch(() => 0),
      readTotal(kv, 'a:total', 'a:day:', aToday).catch(() => 0),
    ]);

    const series = await Promise.all(dates.map(async (d) => {
      const [visits, reads] = await Promise.all([get('v:day:' + d), get('a:day:' + d)]);
      return { date: d, visits, reads };
    }));

    // ── event aggregation window — capped to bound the number of KV reads per
    //    invocation. Workers allow ~1000 subrequests; 90 days × 14 event keys
    //    would blow that ("Too many API requests"). The growth chart still
    //    spans the full range; event/funnel totals use at most the last 30 days.
    const eventWindowDays = Math.min(days, 30);
    const eventDates = dates.slice(dates.length - eventWindowDays);

    const eTotals = {};
    await Promise.all(E_EVENTS.map(async (n) => {
      let sum = 0;
      await Promise.all(eventDates.map(async (d) => { sum += await get('e:' + d + ':' + n); }));
      eTotals[n] = sum;
    }));

    const evTotals = {};
    await Promise.all(EV_EVENTS.map(async (n) => {
      let sum = 0;
      await Promise.all(eventDates.map(async (d) => { sum += await get('ev:' + d + ':' + n); }));
      evTotals[n] = sum;
    }));

    // ── top stories (per-URL popularity map) ──
    let topStories = [];
    try {
      const pop = JSON.parse((await kv.get('popular')) || '{}') || {};
      topStories = Object.entries(pop)
        .map(([u, n]) => ({ url: u, reads: n }))
        .sort((a, b) => b.reads - a.reads)
        .slice(0, 12);
    } catch (e) {}

    // ── subscriber count (SUBSCRIBERS KV, name-only list) ──
    let subscribers = 0, subscribersApprox = false;
    if (env.SUBSCRIBERS) {
      let cursor, pages = 0;
      do {
        const page = await env.SUBSCRIBERS.list({ cursor, limit: 1000 });
        for (const k of page.keys) {
          const n = k.name;
          if (n.startsWith('pending:') || n.startsWith('rl:') || n.startsWith('meta:')) continue;
          subscribers++;
        }
        cursor = page.list_complete ? null : page.cursor;
        if (++pages >= 20) { if (cursor) subscribersApprox = true; break; }
      } while (cursor);
    }

    // ── derived funnel (prefer whichever family has data) ──
    const opens = Math.max(evTotals.story_open || 0, eTotals.modal_open || 0);
    const subClicks = Math.max(evTotals.subscribe_click || 0, eTotals.subscribe_submit || 0);
    const subDone = Math.max(evTotals.subscribe_success || 0, eTotals.subscribe_success || 0);

    const readsToday = series.length ? series[series.length - 1].reads : 0;
    const visitorsToday = series.length ? series[series.length - 1].visits : 0;

    // days-live = distinct visit-day buckets that have any traffic in-window,
    // plus a floor from all-time (some buckets may have aged out of the window)
    const activeDays = series.filter((r) => r.visits > 0 || r.reads > 0).length;

    return json({
      ok: true,
      generatedAt: new Date().toISOString(),
      rangeDays: days,
      totals: {
        visitors: visitorsTotal,
        visitorsToday,
        readsTotal,
        readsToday,
        subscribers,
        subscribersApprox,
        activeDays,
        readsPerVisitor: visitorsTotal > 0 ? Math.round((readsTotal / visitorsTotal) * 100) / 100 : 0,
      },
      series,
      eventWindowDays,
      eventTotals: eTotals,
      beaconTotals: evTotals,
      funnel: { opens, subClicks, subDone },
      topStories,
    });
  } catch (err) {
    return json({ error: 'Server error', detail: err.message }, 500);
  }
}
