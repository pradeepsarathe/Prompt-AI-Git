// functions/lib/searchindex.js
// ═══════════════════════════════════════════════════════════════════
// The "meaning" half of PromptAI search (Dec 2026).
//
// Each story in the archive (arch:all) is turned into an embedding: a list
// of 384 numbers that places stories about the same idea close together,
// even when they use different words. Model: Workers AI bge-small-en-v1.5
// (free plan; embedding the whole 4,000-story archive costs well under 1,000
// of the 10,000 free daily "neurons", and new stories cost a few a day).
//
// Stored in ONE KV key, search:vec:
//   { model, dim, at, ids: [urlId...], vec: base64(int8 rows) }   (~2 MB)
// /api/refresh-feeds calls updateSearchVectors() on each 30-minute run.
// Storage budget (free plan: 1,000 KV writes a day): the key is written
// only when there are new stories to embed AND either 25+ are waiting
// (the first fill, 300 per run) or the last write is over 2 hours old.
// That is about 12 writes a day once the archive is filled. No list calls.
// ═══════════════════════════════════════════════════════════════════

import { quantize, packVectors, unpackVectors, urlId } from './searchlib.js';

export const VEC_KEY = 'search:vec';
export const EMBED_MODEL = '@cf/baai/bge-small-en-v1.5';
export const DIM = 384;
const BATCH = 100;          // texts per embedding call
const MAX_PER_RUN = 300;    // stories embedded per refresh
const TIME_BUDGET = 9000;   // ms
const MIN_GAP_MS = 2 * 3600e3;

export function embedText(it) {
  return (String(it.title || '') + '. ' + String(it.desc || '').replace(/\s+/g, ' ').slice(0, 400)).slice(0, 600);
}

export async function embed(env, texts) {
  const r = await env.AI.run(EMBED_MODEL, { text: texts });
  const rows = r && Array.isArray(r.data) ? r.data : null;
  if (!rows || rows.length !== texts.length) throw new Error('embedding answer had ' + (rows ? rows.length : 0) + ' rows for ' + texts.length);
  return rows;
}

export function readVecs(raw) {
  try {
    const o = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (o && Array.isArray(o.ids) && typeof o.vec === 'string' && o.dim === DIM) return o;
  } catch (e) {}
  return null;
}

export async function updateSearchVectors(env, opts) {
  opts = opts || {};
  if (!env.AI || !env.STATS) return 'skipped (no AI or KV)';
  const t0 = Date.now();
  let arch = [];
  try { arch = JSON.parse(await env.STATS.get('arch:all') || '[]'); } catch (e) { arch = []; }
  if (!Array.isArray(arch) || !arch.length) return 'no archive';
  const cur = readVecs(await env.STATS.get(VEC_KEY));

  const liveIds = new Set(arch.filter(i => i && i.url && i.title).map(i => urlId(i.url)));
  const ids = [], rows = [];
  if (cur) {
    const all = unpackVectors(cur.vec);
    cur.ids.forEach((id, r) => {
      if (!liveIds.has(id)) return;                       // story left the archive
      ids.push(id); rows.push(all.slice(r * DIM, (r + 1) * DIM));
    });
  }
  const have = new Set(ids);
  // newest first, so fresh stories are searchable by meaning straight away
  const todo = arch.filter(i => i && i.url && i.title && !have.has(urlId(i.url)))
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  if (!todo.length) return 'up to date (' + ids.length + ')';
  const age = cur ? Date.now() - Date.parse(cur.at || 0) : Infinity;
  if (cur && todo.length < 25 && age < MIN_GAP_MS) return 'waiting (' + todo.length + ' new stories)';

  let made = 0, err = '';
  for (let k = 0; k < todo.length && made < (opts.max || MAX_PER_RUN); k += BATCH) {
    if (Date.now() - t0 > (opts.budget || TIME_BUDGET)) break;
    const batch = todo.slice(k, k + BATCH);
    try {
      const vecs = await embed(env, batch.map(embedText));
      batch.forEach((it, j) => { ids.push(urlId(it.url)); rows.push(quantize(vecs[j])); });
      made += batch.length;
    } catch (e) { err = String(e && e.message || e).slice(0, 120); break; }
  }
  if (!made) return 'no new vectors' + (err ? ': ' + err : '');

  const left = todo.length - made;
  await env.STATS.put(VEC_KEY, JSON.stringify({ model: EMBED_MODEL, dim: DIM, at: new Date().toISOString(), ids, vec: packVectors(rows, DIM) }));
  return 'saved ' + ids.length + ' (' + made + ' new, ' + left + ' left)' + (err ? '; ' + err : '');
}
