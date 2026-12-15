// ── The swipe-card order, worked out on the server (round 2 test, 15 Dec 2026) ──
//
// The cards, the "Today in 60 seconds" summary, the issue page and the email
// used to each pick their own order, so the summary talked about stories the
// cards never showed (Perplexity, Oracle) and the issue led with a different
// story. Now the server works out the card order once, saves it in the feed as
// `deckOrder`, and the summary and the issue page are built from it. The cards
// (pai-feed-engine.js rankStories with deck:true) follow `deckOrder` when the
// feed has it, and fall back to the same rules below when it doesn't.
//
// Keep these rules in step with rankStories in pai-feed-engine.js. The check in
// tests/run.mjs fails if the two ever give a different order.

const SHOW_HN = /^(show|ask|tell) hn\b/i;
const words = t => String(t || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).length;
const ms = s => {
  if (!s) return 0;
  if (s.ts && s.ts > 1e11) return s.ts;
  if (s.ts) return s.ts * 1000;
  if (s.time) return s.time * 1000;
  if (s.date) { const t = Date.parse(s.date); return Number.isFinite(t) ? t : 0; }
  return 0;
};
const normT = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Stories the cards can show: a headline, a link and at least 12 words to read.
export function deckCandidates(list) {
  const seen = new Set(), out = [];
  for (const a of list || []) {
    if (!a || !a.title || !a.url || seen.has(a.url)) continue;
    seen.add(a.url);
    if (!a.desc || words(a.desc) < 12) continue;
    out.push(a);
  }
  return out;
}

// pastLeads: the lead headlines of the last two issues before today.
// The day's top story leads only when it is an everyday story in plain words.
export function deckOrder(list, pastLeads, now) {
  now = now || Date.now();
  const plain = s => !!(s.why || s.orig);
  const tier = s => (!plain(s) ? 3 : s.ez >= 4 ? 0 : (s.ez === 3 || !s.ez) ? 1 : 2);
  const sorted = deckCandidates(list).filter(s => !SHOW_HN.test(s.title || '')).sort((a, b) => {
    const ta = tier(a), tb = tier(b);
    if (ta !== tb) return ta - tb;
    return ms(b) - ms(a);
  });
  const top = [], rest = [], per = {};
  sorted.forEach(s => {
    const k = s.src || '';
    if (top.length < 10 && (per[k] || 0) < 2) { top.push(s); per[k] = (per[k] || 0) + 1; }
    else rest.push(s);
  });
  let out = top.concat(rest);
  const FRESH = 48 * 36e5;
  const isFresh = s => { const m = ms(s); return !m || now - m <= FRESH; };
  const easy = out.filter(s => tier(s) <= 1), hard = out.filter(s => tier(s) > 1);
  const fresh = easy.filter(isFresh), old = easy.filter(s => !isFresh(s));
  while (fresh.length < 6 && old.length) fresh.push(old.shift());
  out = fresh.concat(old, hard);
  const past = (pastLeads || []).map(normT).filter(Boolean);
  const ti = out.findIndex(s => s && s.top);
  if (ti >= 0) {
    const t = out[ti];
    const ledBefore = past.includes(normT(t.title)) || (t.orig && past.includes(normT(t.orig)));
    const stale = ms(t) && now - ms(t) > 36 * 36e5;
    if (!ledBefore && !stale && tier(t) <= 1) { out.splice(ti, 1); out.unshift(t); }
  }
  return out;
}

// ── same event, different headline (round 2 test, 15 Dec 2026) ─────────────
// clusterStories joins headlines that share most of their words. Two outlets
// often word the same news very differently ("OpenAI claims ChatGPT will use
// your computer faster than you can with Skydive" / "OpenAI's Skydive offers
// high-speed voice-controlled computer use"), so the cards showed it twice.
// This pass compares the rare words of each headline and its web address
// (rare across today's stories, so "OpenAI" or "AI" count for little and
// "Skydive" or "Astra" count for a lot) and joins stories that share them.
const SAME_STOP = new Set(('about after again also among announces because been before being between could does during first from have into '
  + 'introduces introducing just launches like made make makes more most much new news other over said says should than that their them then '
  + 'there these they this those through today under until using what when where which while will with would your year years week inside only '
  + 'even still back best help helps since some such very well were another across around want wants getting gets take takes').split(' '));
const sameWords = s => String(s || '').toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9\s]/g, ' ')
  .split(/\s+/).filter(w => (w.length > 3 || /\d/.test(w)) && !SAME_STOP.has(w));
const slugOf = u => { try { return (new URL(u).pathname.split('/').filter(Boolean).pop() || '').replace(/[-_]+/g, ' '); } catch (e) { return ''; } };
const headWords = s => new Set([...sameWords(s.title), ...sameWords(s.orig), ...sameWords(slugOf(s.url))]);

export const SAME_EVENT_MIN = 0.3;

export function sameEventScores(list) {
  const heads = (list || []).map(headWords);
  const df = {};
  heads.forEach(h => h.forEach(w => { df[w] = (df[w] || 0) + 1; }));
  const n = heads.length;
  const idf = w => Math.log((n + 1) / ((df[w] || 0) + 0.5));
  return (i, j) => {
    const A = heads[i], B = heads[j];
    let sa = 0, sb = 0, sh = 0, shared = 0;
    A.forEach(w => { const x = idf(w); sa += x; if (B.has(w)) { sh += x; shared++; } });
    B.forEach(w => { sb += idf(w); });
    if (shared < 2 || !sa || !sb) return 0;
    return sh / Math.min(sa, sb);
  };
}

// Joins later copies into the earlier story (list is newest first), the same
// way clusterStories does: the copy goes into `also`, better photo and text
// are kept. Only stories within two days of each other are joined.
export function mergeSameEvent(list) {
  const items = (list || []).slice();
  const score = sameEventScores(items);
  const gone = new Set();
  for (let i = 0; i < items.length; i++) {
    if (gone.has(i)) continue;
    const lead = items[i];
    for (let j = i + 1; j < items.length; j++) {
      if (gone.has(j)) continue;
      const s = items[j];
      if (Math.abs(ms(lead) - ms(s)) > 48 * 36e5) continue;
      if (score(i, j) < SAME_EVENT_MIN) continue;
      gone.add(j);
      lead.also = lead.also || [];
      if (lead.also.length < 6 && s.url !== lead.url && !lead.also.some(x => x.url === s.url)) {
        lead.also.push({ src: s.src, url: s.url, title: s.orig || s.title });
      }
      (s.also || []).forEach(x => { if (lead.also.length < 6 && x.url !== lead.url && !lead.also.some(y => y.url === x.url)) lead.also.push(x); });
      if (!lead.image && s.image) lead.image = s.image;
      if ((s.desc || '').length > (lead.desc || '').length + 80) lead.desc = s.desc;
      if (s.top) lead.top = true;
    }
  }
  return items.filter((_, i) => !gone.has(i));
}
