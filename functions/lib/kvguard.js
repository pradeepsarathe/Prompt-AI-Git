// functions/lib/kvguard.js
// Counts every KV write, delete and list, by kind of key, so we can see what
// uses the free plan's 1,000 writes a day (architecture step 7, 18 Dec 2026).
//
// Why: on 13 to 16 Dec Cloudflare mailed that the account went over the free
// KV write limit, but its mails don't say which writes. The feed refresh
// counts its own writes (meta.lastRun.kvWrites, about 6 a run); everything
// else (story summaries from reader taps, stats flushes, sign-ins, email
// marks) was invisible.
//
// How: _middleware.js calls guardEnv() on every request. It wraps the three
// KV bindings in a counting Proxy (once per isolate). Counts gather in
// isolate memory and are merged into one record per data centre per day in
// the free edge cache (no KV). Every 3 hours a data centre copies its record
// into ONE KV key, kvw:<day>:<colo>, so the totals survive the cache.
// /health?kv=1 shows today's numbers (counts only, never key names).
//
// It only counts. Nothing is ever blocked here; the caps live where the
// writes happen (summaries, explanations, stats flush, run-prompt).

const ORIGIN = 'https://promptai.in/__edge/';
const GUARDED = Symbol.for('pai.kvguard.v1');
const SNAPSHOT_MS = 3 * 60 * 60 * 1000;
export const TALLY_PREFIX = 'kvw:';

const isoDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

// In-isolate counts not yet merged into the edge record.
let pending = {};
let pendingN = 0;

// Kind of key: binding + first part of the key. Emails become "email" so no
// address is ever stored in the tally.
const STATS_KINDS = {
  'v': 'stats', 'a': 'stats', 'e': 'stats', 'ev': 'stats', 'popular': 'stats',
  'v:total': 'stats', 'a:total': 'stats',
};
export function kindOf(bind, key) {
  const k = String(key == null ? '' : key);
  if (k.includes('@')) return bind + ':email';
  const i = k.indexOf(':');
  let head = i === -1 ? k : k.slice(0, i);
  if (bind === 'STATS' && STATS_KINDS[head]) head = STATS_KINDS[head];
  if (head.length > 24) head = head.slice(0, 24);
  return bind + ':' + (head || '?');
}

function bump(kind, op) {
  const f = pending[kind] || (pending[kind] = { w: 0, d: 0, l: 0 });
  f[op] += 1;
  pendingN += 1;
}

function wrap(ns, bind) {
  return new Proxy(ns, {
    get(t, p) {
      if (p === GUARDED) return true;
      if (p === 'put') return (key, ...rest) => { bump(kindOf(bind, key), 'w'); return t.put(key, ...rest); };
      if (p === 'delete') return (key, ...rest) => { bump(kindOf(bind, key), 'd'); return t.delete(key, ...rest); };
      if (p === 'list') return (opts, ...rest) => { bump(kindOf(bind, (opts && opts.prefix) || ''), 'l'); return t.list(opts, ...rest); };
      const v = Reflect.get(t, p);
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

// Wrap STATS, SUBSCRIBERS and USERS on this env (once). Never throws.
export function guardEnv(env) {
  if (!env) return;
  for (const bind of ['STATS', 'SUBSCRIBERS', 'USERS']) {
    try {
      const ns = env[bind];
      if (!ns || ns[GUARDED]) continue;
      env[bind] = wrap(ns, bind);
    } catch (e) { /* a read-only env just means no counting */ }
  }
}

function cache() { try { return caches.default; } catch (e) { return null; } }
const tallyUrl = (day) => ORIGIN + 'kvtally-v1/' + day;

async function readEdge(c, day) {
  try { const r = await c.match(tallyUrl(day)); if (r) return await r.json(); } catch (e) {}
  return null;
}

function addInto(rec, counts) {
  rec.kinds = rec.kinds || {};
  for (const [k, f] of Object.entries(counts)) {
    const r = rec.kinds[k] || (rec.kinds[k] = { w: 0, d: 0, l: 0 });
    r.w += f.w; r.d += f.d; r.l += f.l;
  }
  rec.writes = Object.values(rec.kinds).reduce((s, f) => s + f.w + f.d, 0);
  rec.lists = Object.values(rec.kinds).reduce((s, f) => s + f.l, 0);
  return rec;
}

// Merge this isolate's counts into the data centre's record for today.
// Call it after the response (context.waitUntil). colo: request.cf.colo.
export async function flushTally(env, colo) {
  if (!pendingN) return;
  const counts = pending; pending = {}; pendingN = 0;
  const c = cache();
  if (!c) return;
  const day = isoDay();
  const now = Date.now();
  const rec = addInto((await readEdge(c, day)) || { day, colo: colo || '?', since: now, savedAt: 0 }, counts);
  let save = now - (rec.savedAt || 0) >= SNAPSHOT_MS;
  if (save) rec.savedAt = now;
  try {
    await c.put(tallyUrl(day), new Response(JSON.stringify(rec), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + 60 * 60 * 48 },
    }));
  } catch (e) { save = false; }
  if (save && env && env.STATS) {
    try { await env.STATS.put(TALLY_PREFIX + day + ':' + (colo || '?'), JSON.stringify(rec), { expirationTtl: 60 * 60 * 24 * 14 }); } catch (e) {}
  }
}

// Today's record for this data centre, including counts not merged yet.
export async function edgeTally() {
  const c = cache();
  const day = isoDay();
  const rec = (c && await readEdge(c, day)) || { day, kinds: {}, writes: 0, lists: 0 };
  return addInto(JSON.parse(JSON.stringify(rec)), pending);
}

// Writes and deletes counted so far today in this data centre.
export async function edgeWritesToday() {
  try { return (await edgeTally()).writes || 0; } catch (e) { return 0; }
}
