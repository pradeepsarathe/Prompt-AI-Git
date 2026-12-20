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

// ── story rules from the round 2 test (15 Dec 2026) ────────────────────────
// Kept word for word in step with deckRules in pai-feed-engine.js.
// promo:  a company's own customer story, holiday or gift post, or a "best
//         tools" list. These are adverts, not news, so they go last and never lead.
// jargon: a specialist story full of model sizes and benchmarks. The cards
//         leave it out.
// past:   a story that led one of the last two issues moves below the top 10.
export const VENDOR_BLOGS = ['databricks', 'cohere', 'langchain', 'mistral', 'perplexity'];
const PROMO_URL = /\/(customer-stories|customers|case-stud(y|ies)|success-stories|events?|webinars?)\//i;
const PROMO_TEXT = /\b(holiday|festive|christmas|santa|elf|elves|gift guide|season'?s greetings|customer story|case study|webinar|join us at|register now)\b|^(the )?(\d+ )?best\b.{0,40}\b(platforms|tools|apps|providers|services|software)\b|^top \d+\b/i;
const JARGON = /\b\d+(\.\d+)?\s?[bmt]\b(?! ?(dollars|users|people))|\bparameters?\b|\bmoe\b|mixture[- ]of[- ]experts|\bbenchmarks?\b|\bsota\b|\blora\b|quantiz|\bfine-?tun|\btokens? per second\b|\bablation|\binference (latency|throughput)\b/i;
export function isPromo(s) {
  if (!s) return false;
  if (VENDOR_BLOGS.includes(s.src)) return true;
  return PROMO_URL.test(s.url || '') || PROMO_TEXT.test(String(s.orig || s.title || '')) || PROMO_TEXT.test(String(s.desc || '').slice(0, 200));
}
export function isJargon(s) {
  const t = String(s.orig || s.title || '') + ' ' + String(s.desc || '');
  return (t.match(new RegExp(JARGON.source, 'gi')) || []).length >= 2;
}
// dev:    a story only software developers follow (a code library or tool
//         release, a GitHub project, a "ranking of N" list). It goes after
//         the everyday stories, just before the adverts (18 Dec 2026).
// thin:   a story with no 60-word brief whose blurb is a teaser or stops
//         mid-sentence waits behind the stories that have one, until its
//         brief is written (18 Dec 2026). Only when some story has a brief.
const DEV_URL = /^https?:\/\/(www\.)?(github\.com|gitlab\.com|huggingface\.co|pypi\.org|npmjs\.com|crates\.io)\//i;
const DEV_HEAD = /\branking of \d+\b|\b(ranking|ranked|leaderboard)\b.{0,40}\b(models|llms|tools|agents)\b|\bleaderboard\b|\bv?\d+\.\d+\.\d+\b/i;
const DEV_TEXT = /\b(sdk|apis?|cli|repo|repository|github|open[- ]source|library|libraries|framework|python|typescript|javascript|rust|golang|java|jvm|kotlin|npm|pip|compiler|runtime|type[- ]?safe|type checking|kubernetes|docker|devops|codebase|pull requests?|developers?|programmers?|coding agents?|dev tools?|endpoints?|long[- ]term support|self[- ]host\w*|open[- ]weights?|sandbox(ed)?)\b/gi;
const DEV_SRC = ['marktechpost'];
// 20 Dec review: a company's "how we built it" engineering post is developer reading.
const HOW_WE = /\bhow we (built|made|scaled|designed|trained)\b|\/how-we-(built|made|scaled|designed|trained)\b/i;
const TEASER = /\b(read more|continue reading|click here|find out (more|how|why|what)|here'?s (what|how|why)|subscribe to)\b|(\u2026|\.\.\.)\s*\]?\s*$/i;
export function isDev(s) {
  if (!s) return false;
  const head = String(s.orig || '') + ' ' + String(s.title || '');
  if (DEV_URL.test(s.url || '') || DEV_HEAD.test(head) || HOW_WE.test(head + ' ' + (s.url || ''))) return true;
  // a developer-news site counts once, and so does a version number in the headline
  const hits = ((head + ' ' + String(s.desc || '')).match(DEV_TEXT) || []).length
    + (DEV_SRC.includes(s.src) ? 2 : 0) + (/\b\d+\.\d{1,2}\b(?!%)/.test(head) ? 1 : 0);
  return hits >= 3;
}
export function isThin(s) {
  if (!s || s.brief) return false;
  const d = String(s.desc || '').replace(/\s+/g, ' ').trim();
  return TEASER.test(d) || !/[.!?"\u201d)]$/.test(d) || d.split(' ').filter(Boolean).length < 20;
}
// ── 20 Dec review (Pradeep picked all 13 fixes) ───────────────────────────
// podcast: a podcast or show episode. It is not news, so it never sits in
//          the top 10, and its card says Podcast.
// opinion: one writer's view (a column, review or essay). Its card says Opinion.
// company: a company's own blog post. Its card says From the company.
// maker:   the company a story is about. No company gets more than 2 of the
//          top 10 (on 20 Dec, 4 of the first 6 cards were about OpenAI).
// stale:   a story more than 2 days old never sits in the top 10.
// sources: news that several outlets covered comes before news only one has.
// promo:   adverts and customer stories leave the cards (Deep dives keeps them).
const PODCAST = /\/(podcasts?|episodes?)\/|\b(podcast|vergecast)\b|\bepisode \d+\b/i;
const OPINION_URL = /\/(opinions?|columns?|editorials?|commentary|op-?eds?|essays?)\//i;
const OPINION_HEAD = /^(opinion|op-ed|column|analysis|commentary|essay)\s*[:|-]|^(of course|why (we|you|i)\b|stop |it'?s time|we need|the case (for|against)|in defen[cs]e of|i (tried|used|asked|spent|tested)\b)/i;
export const COMPANY_SRC = ['openai', 'google', 'deepmind', 'anthropic', 'metaai', 'msr', 'hf', 'databricks', 'cohere', 'langchain', 'mistral', 'perplexity', 'wandb'];
export const NEWS_OUTLETS = ['tc', 'verge', 'venturebeat', 'ars', 'marktechpost', 'analytics', 'mit'];
const SRC_MAKER = { openai: 'openai', google: 'google', deepmind: 'google', anthropic: 'anthropic', metaai: 'meta', msr: 'microsoft' };
const MAKERS = [
  ['openai', /\b(openai|chatgpt|sora|gpt-?\d[\w.]*|codex|sam altman)\b/i],
  ['google', /\b(google|gemini|deepmind|alphabet|sundar pichai|waymo)\b/i],
  ['anthropic', /\b(anthropic|claude)\b/i],
  ['meta', /\b(meta|llama|zuckerberg)\b/i],
  ['microsoft', /\b(microsoft|copilot|satya nadella)\b/i],
  ['apple', /\b(apple|siri|iphone|tim cook)\b/i],
  ['amazon', /\b(amazon|aws|alexa)\b/i],
  ['nvidia', /\b(nvidia|jensen huang)\b/i],
  ['xai', /\b(xai|grok)\b/i],
];
export function isPodcast(s) {
  if (!s) return false;
  return s.kind === 'podcast' || PODCAST.test(String(s.url || '')) || PODCAST.test(String(s.orig || '') + ' ' + String(s.title || ''));
}
export function storyKind(s) {
  if (!s) return '';
  if (isPodcast(s)) return 'podcast';
  if (s.kind === 'opinion' || OPINION_URL.test(String(s.url || '')) || OPINION_HEAD.test(String(s.orig || s.title || ''))) return 'opinion';
  // nav review (20 Dec): a news outlet's story is never a company's own post,
  // even when the AI tag says so (The Verge's OpenAI maths story was labelled one)
  if (COMPANY_SRC.includes(s.src) || (s.kind === 'company' && !NEWS_OUTLETS.includes(s.src))) return 'company';
  return '';
}
export function makerOf(s) {
  if (!s) return '';
  if (SRC_MAKER[s.src]) return SRC_MAKER[s.src];
  const head = String(s.title || '') + ' ' + String(s.orig || '');
  for (const [name, re] of MAKERS) { if (re.test(head)) return name; }
  return '';
}
function capMakers(list, size, most) {
  const top = [], over = [], per = {};
  for (const s of list) {
    const m = makerOf(s);
    if (top.length >= size || (m && (per[m] || 0) >= most)) { over.push(s); continue; }
    if (m) per[m] = (per[m] || 0) + 1;
    top.push(s);
  }
  return { top, over };
}
function byCoverage(list, tier) {
  if (list.length < 3) return list;
  const one = s => (s.also && s.also.length ? 0 : 1);
  const rest = list.slice(1).map((s, i) => [s, i]).sort((a, b) => (tier(a[0]) - tier(b[0])) || (one(a[0]) - one(b[0])) || (a[1] - b[1])).map(x => x[0]);
  return [list[0]].concat(rest);
}
function isStale(s, now) {
  // nav review (20 Dec): read the date too, as the rest of the deck does; a
  // story with only a date string was never counted as old
  const t = ms(s);
  return !!t && now - t > 48 * 36e5;
}
export function deckRules(out, pastLeads, tier, now) {
  now = now || Date.now();
  const norm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const past = (pastLeads || []).map(norm).filter(Boolean);
  const ledBefore = s => past.includes(norm(s.title)) || (s.orig && past.includes(norm(s.orig)));
  let list = out.filter(s => s && !(tier(s) >= 2 && isJargon(s)));
  list = list.filter(s => !isPromo(s));
  const dev = list.filter(isDev);
  list = list.filter(s => !isDev(s));
  const briefs = list.some(s => s.brief);
  const thin = briefs ? list.filter(isThin) : [];
  list = list.filter(s => !thin.includes(s));
  const before = list.filter(ledBefore);
  list = list.filter(s => !ledBefore(s));
  const pods = list.filter(isPodcast);
  list = list.filter(s => !isPodcast(s));
  const old = list.filter(s => isStale(s, now));
  const capped = capMakers(byCoverage(list.filter(s => !old.includes(s)), tier), 10, 2);
  list = capped.top;
  // a quiet day: older stories, then a third story about one company, fill
  // the top 10 only when there are too few new ones
  // nav review (20 Dec): only stories from the last 3 days fill a quiet day
  const near = old.filter(s => now - ms(s) <= 72 * 36e5);
  while (list.length < 10 && near.length) { const x = near.shift(); old.splice(old.indexOf(x), 1); list.push(x); }
  // older stories come after the day's own, and yesterday's lead still stays below card 10
  list = list.concat(capped.over, old);
  const cut = Math.min(10, list.length);
  return list.slice(0, cut).concat(before, list.slice(cut), pods, thin, dev);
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
  return deckRules(out, pastLeads, tier, now);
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
      // 19 Dec review: one site's two different stories ("Jev 1.16 decision model" and
      // "Guardian 1 Decider, a decision model") were joined, hiding one and showing it as
      // "Also covered by". The same site is never a second source for its own story.
      if (s.src && s.src === lead.src && s.url !== lead.url) continue;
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

// ── past issue pages (round 2 test, 15 Dec 2026) ───────────────────────────
// Older issues were saved before the story rules above, so some lead with a
// "Show HN" post, two days in a row lead with the same story, and "Deep dives"
// held four Databricks posts. The issue page tidies what it shows; the saved
// issue is not changed (no storage writes).
const normLead = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// 19 Dec review, bug 14: job adverts ("X (YC F25) is hiring engineers"), coding hobby
// posts ("GPT-2 in pure CMake"), developer releases and adverts don't name a day well either.
const WEAK_LEAD = /\bis hiring\b|\bwe'?re hiring\b|\(YC [A-Z]\d{2}\)|\bin pure [A-Za-z+#]+\b|^implementation of\b|^AI briefing,/i;
export function badLead(title, prevLead) {
  const t = String(title || '');
  return SHOW_HN.test(t) || WEAK_LEAD.test(t) || isDev({ title: t }) || isPromo({ title: t, url: '' })
    || (!!prevLead && normLead(title) === normLead(prevLead));
}
export function tidyIssue(issue, prevLead) {
  const out = Object.assign({}, issue);
  const news = (issue.news || []).filter(Boolean);
  const good = news.filter(s => !SHOW_HN.test(s.title || '') && !isPromo(s));
  const weak = news.filter(s => SHOW_HN.test(s.title || '') || isPromo(s));
  if (good.length > 1 && badLead(good[0].title, prevLead)) good.push(good.shift());
  out.news = good.concat(weak);
  const per = {};
  out.blogs = (issue.blogs || []).filter(s => {
    if (!s || PROMO_URL.test(s.url || '') || PROMO_TEXT.test(String(s.title || ''))) return false;
    const k = s.src || '';
    per[k] = (per[k] || 0) + 1;
    return per[k] <= 1;
  }).slice(0, 4);
  return out;
}
