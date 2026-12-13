// functions/lib/issueindex.js
// One stored list of published issue days, so pages don't need a storage
// "list" call on every visit.
//
// Why: Cloudflare's free plan allows only 1,000 KV list operations a day for
// the whole account. /issues, every /issue/<date> page (prev/next links), the
// sitemap and the swipe page's "Past issues" strip each used to run a list
// call per request, so crawlers alone could use the day's allowance and
// break every list call until 00:00 UTC (5:30 AM IST). Seen 13-14 Dec 2026.
//
// Now /api/refresh-feeds keeps one key, meta:issueIndex, up to date:
//   { days: ["YYYY-MM-DD", ...] (oldest first), leads: { day: headline }, at }
// Readers do one ordinary read of it. Only if the key is missing (first run)
// is a list call made, and the result is saved so it happens once.

const INDEX_KEY = 'meta:issueIndex';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

async function listIssues(kv) {
  const days = [], leads = {};
  let cursor;
  do {
    const page = await kv.list({ prefix: 'issue:', cursor, limit: 1000 });
    for (const k of page.keys) {
      const d = k.name.slice(6);
      if (!DAY_RE.test(d)) continue;
      days.push(d);
      if (k.metadata && k.metadata.lead) leads[d] = k.metadata.lead;
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  days.sort();
  const at = new Date().toISOString();
  return { days, leads, at, rebuiltOn: at.slice(0, 10) };
}

function parseIndex(raw) {
  try {
    const o = JSON.parse(raw || 'null');
    if (o && Array.isArray(o.days)) {
      return { days: o.days.filter(d => DAY_RE.test(d)).sort(), leads: o.leads || {}, at: o.at || '', rebuiltOn: o.rebuiltOn || '' };
    }
  } catch (e) {}
  return null;
}

// Readers: { days (oldest first), leads }. Never throws.
export async function readIssueIndex(kv) {
  if (!kv) return { days: [], leads: {} };
  try {
    const idx = parseIndex(await kv.get(INDEX_KEY));
    if (idx) return idx;
  } catch (e) {}
  // First time only: build it from a list call and save it.
  try {
    const built = await listIssues(kv);
    try { await kv.put(INDEX_KEY, JSON.stringify(built)); } catch (e) {}
    return built;
  } catch (e) { return { days: [], leads: {} }; }
}

// Writer (/api/refresh-feeds): add or update one day. Writes only when the day
// is new or its headline changed, so it costs at most a few writes a day.
export async function noteIssue(kv, day, lead) {
  if (!kv || !DAY_RE.test(day)) return 'skipped';
  const idx = await readIssueIndex(kv);
  const l = String(lead || '').slice(0, 140);
  const has = idx.days.includes(day);
  if (has && (idx.leads[day] || '') === l) return 'up to date';
  if (!has) { idx.days.push(day); idx.days.sort(); }
  if (l) idx.leads[day] = l;
  idx.at = new Date().toISOString();
  await kv.put(INDEX_KEY, JSON.stringify(idx));
  return has ? 'lead updated' : 'day added';
}

// Writer, once a day: rebuild from a list call so issues added or removed by
// any other route are picked up. One list + one write a day.
export async function refreshIssueIndexDaily(kv) {
  if (!kv) return 'skipped';
  const today = new Date().toISOString().slice(0, 10);
  const cur = parseIndex(await kv.get(INDEX_KEY));
  if (cur && cur.rebuiltOn === today) return 'fresh';
  await kv.put(INDEX_KEY, JSON.stringify(await listIssues(kv)));
  return 'rebuilt';
}
