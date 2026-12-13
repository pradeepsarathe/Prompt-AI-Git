// functions/lib/totals.js
// Lifetime visitor and article-read totals without a storage write per visit.
//
// The free Cloudflare plan allows 1,000 storage writes a day. The totals used
// to be bumped on every visit and every article read (one extra write each).
// Now only the day counters (v:day:<date>, a:day:<date>) change during the day,
// and the totals keys hold { n, through }: the count for every day up to and
// including `through`. /api/refresh-feeds folds finished days in once a day.
//
// Old format (a plain number) is still read until the first fold converts it.

export const TOTALS = [
  ['v:total', 'v:day:'],
  ['a:total', 'a:day:'],
];

const DAY = 864e5;
export const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

export function parseTotal(raw) {
  if (raw && raw.trim().startsWith('{')) {
    try {
      const o = JSON.parse(raw);
      const n = Number(o.n);
      if (Number.isFinite(n) && /^\d{4}-\d{2}-\d{2}$/.test(o.through || '')) return { n, through: o.through };
    } catch (e) {}
  }
  const n = parseInt(raw || '0', 10);
  return { n: Number.isFinite(n) ? n : 0, through: null, legacy: true };
}

async function dayNum(kv, prefix, day) {
  const n = parseInt((await kv.get(prefix + day)) || '0', 10);
  return Number.isFinite(n) ? n : 0;
}

// Days after `through`, up to and including `until` (at most `cap` days).
function daysBetween(through, until, cap) {
  const out = [];
  let t = Date.parse(through + 'T00:00:00Z') + DAY;
  const end = Date.parse(until + 'T00:00:00Z');
  while (t <= end && out.length < cap) { out.push(isoDay(t)); t += DAY; }
  return out;
}

// Total shown to readers: folded days plus any days not folded yet
// (normally just today, whose count the caller already has).
export async function readTotal(kv, totalKey, prefix, todayCount) {
  const t = parseTotal(await kv.get(totalKey));
  if (t.legacy) return t.n; // until the first fold, the old number stands
  const today = isoDay(Date.now());
  let n = t.n;
  for (const d of daysBetween(t.through, today, 14)) {
    n += d === today ? (todayCount || 0) : await dayNum(kv, prefix, d);
  }
  return n;
}

// Called by /api/refresh-feeds. Writes each total at most once a day.
export async function foldDailyTotals(kv) {
  const now = Date.now();
  const today = isoDay(now);
  const yesterday = isoDay(now - DAY);
  const out = {};
  for (const [totalKey, prefix] of TOTALS) {
    const t = parseTotal(await kv.get(totalKey));
    let n, through;
    if (t.legacy) {
      // The old number already counts today's visits so far, so the folded
      // base (through yesterday) is that number minus today's day counter.
      n = Math.max(0, t.n - await dayNum(kv, prefix, today));
      through = yesterday;
    } else if (t.through < yesterday) {
      n = t.n;
      for (const d of daysBetween(t.through, yesterday, 60)) n += await dayNum(kv, prefix, d);
      through = yesterday;
    } else { out[totalKey] = 'up to date'; continue; }
    await kv.put(totalKey, JSON.stringify({ n, through }));
    out[totalKey] = { n, through };
  }
  return out;
}

// Days of visit history (how many v:day:<date> keys exist). Counting them needs
// a KV "list" call, and the free plan allows only 1,000 a day for the whole
// account, so /api/refresh-feeds counts once a day and stores the number in
// meta:visitDays = { n, on } (n counts days up to and including `on`).
export const VISIT_DAYS_KEY = 'meta:visitDays';

export async function countVisitDays(kv) {
  let days = 0, cursor;
  do {
    const page = await kv.list({ prefix: 'v:day:', cursor, limit: 1000 });
    days += page.keys.length;
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return days;
}

export async function refreshVisitDaysDaily(kv) {
  const today = isoDay(Date.now());
  try {
    const cur = JSON.parse(await kv.get(VISIT_DAYS_KEY) || 'null');
    if (cur && cur.on === today) return 'fresh';
  } catch (e) {}
  const n = await countVisitDays(kv);
  await kv.put(VISIT_DAYS_KEY, JSON.stringify({ n, on: today }));
  return { n, on: today };
}

// Readers: the stored count, plus today if it was stored on an earlier day
// and today already has visits. Falls back to one list call (saved) if missing.
export async function readVisitDays(kv, todayCount) {
  const today = isoDay(Date.now());
  try {
    const cur = JSON.parse(await kv.get(VISIT_DAYS_KEY) || 'null');
    if (cur && Number.isFinite(Number(cur.n))) {
      return Number(cur.n) + (cur.on < today && todayCount > 0 ? 1 : 0);
    }
  } catch (e) {}
  const n = await countVisitDays(kv);
  try { await kv.put(VISIT_DAYS_KEY, JSON.stringify({ n, on: today })); } catch (e) {}
  return n;
}
