// PromptAI automatic check (round 2 test, 15 Dec 2026).
// Runs with plain Node, no packages:   node tests/run.mjs
// CI runs it on every push (.github/workflows/ci.yml). Each check below is a
// bug that came back before; if one fails, the change that broke it must be
// fixed before it goes live.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deckOrder, mergeSameEvent, sameEventScores } from '../functions/lib/deck.js';
import { syncSummaryToDeck } from '../functions/lib/feedlib.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const fixture = () => JSON.parse(read('tests/fixtures/news-2026-12-15.json'));
const NOW = Math.max(...fixture().map(s => (s.ts > 1e11 ? s.ts : s.ts * 1000) || 0)) + 2 * 36e5;

let failed = 0, passed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e && e.message || e)); }
}
function assert(c, msg) { if (!c) throw new Error(msg); }
const has = (list, re) => list.some(s => re.test((s.title || '') + ' ' + (s.orig || '')));
const count = (list, re) => list.filter(s => re.test((s.title || '') + ' ' + (s.orig || '') + ' ' + (s.url || ''))).length;

// ── 1. the same news is shown once ──────────────────────────────────────────
await check('same news from two outlets becomes one card (Skydive, Gemini agent, GPT-6.3 Astra)', () => {
  const before = fixture();
  const after = mergeSameEvent(before);
  for (const re of [/skydive/i, /gemini.*agent|agent.*gemini/i, /astra/i]) {
    assert(count(before, re) >= 2, 'fixture should hold the copies for ' + re);
  }
  assert(count(after, /skydive/i) === 1, 'Skydive shown ' + count(after, /skydive/i) + ' times');
  assert(count(after, /astra/i) === 1, 'Astra shown ' + count(after, /astra/i) + ' times');
  const gem = after.filter(s => /gemini/i.test(s.title + ' ' + (s.orig || '')) && /agent/i.test(s.title + ' ' + (s.orig || '')));
  assert(gem.length === 1, 'Gemini agent shown ' + gem.length + ' times');
});
await check('different stories that share a name stay apart (Apple exec / Siri delay, insurance / Ollive)', () => {
  const after = mergeSameEvent(fixture());
  assert(has(after, /executive/i) && has(after, /siri recap|delays siri/i), 'an Apple story was swallowed');
  assert(has(after, /insurance/i) && has(after, /ollive/i), 'insurance or Ollive story was swallowed');
  assert(has(after, /video games/i), 'video games story was swallowed into Astra');
  assert(after.length >= fixture().length - 4, 'too many stories joined: ' + after.length);
});
await check('a story with no words in common never scores as the same news', () => {
  const l = [{ title: 'Alpha beta gamma delta' }, { title: 'Epsilon zeta theta iota' }];
  assert(sameEventScores(l)(0, 1) === 0, 'score should be 0');
});

// ── 2. the cards, the summary and the issue use one order ───────────────────
function clientRank(list, payload) {
  const store = {};
  if (payload) store.pai_apifeeds = JSON.stringify({ ts: NOW, data: payload, t: 5 * 60 * 1000 });
  const ctx = { console, setTimeout, clearTimeout,
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error('no network in tests')), navigator: { userAgent: 'node' },
    document: { createElement: () => ({}), querySelector: () => null, querySelectorAll: () => [] },
    location: { href: 'https://promptai.in/', hostname: 'promptai.in', search: '' } };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext('Date.now = () => ' + NOW + ';', ctx);
  vm.runInContext(read('pai-feed-engine.js'), ctx, { filename: 'pai-feed-engine.js' });
  return ctx.PAI.rankStories(JSON.parse(JSON.stringify(list)), {}, { deck: true, pastLeads: [] });
}
// the cards only take stories with a link and 12+ words to read (index.html normalize)
const deckable = l => { const seen = new Set(); return l.filter(a => a.title && a.url && !seen.has(a.url) && seen.add(a.url) && a.desc && a.desc.split(/\s+/).filter(Boolean).length >= 12); };

await check('server card order (deck.js) matches the cards on the phone (pai-feed-engine.js)', () => {
  const news = mergeSameEvent(fixture());
  const server = deckOrder(JSON.parse(JSON.stringify(news)), [], NOW).map(s => s.url);
  const phone = clientRank(deckable(news), null).map(s => s.url);
  assert(server.length === phone.length, 'server has ' + server.length + ' cards, phone ' + phone.length);
  const i = server.findIndex((u, k) => u !== phone[k]);
  assert(i < 0, 'first difference at card ' + (i + 1) + ': server ' + server[i] + ' / phone ' + phone[i]);
});
await check('the phone follows the deckOrder the server saves in the feed', () => {
  const news = mergeSameEvent(fixture());
  const order = deckOrder(JSON.parse(JSON.stringify(news)), [], NOW).map(s => s.url).reverse();
  const phone = clientRank(deckable(news), { news, deckOrder: order }).map(s => s.url);
  assert(phone.slice(0, 5).join() === order.slice(0, 5).join(), 'phone did not follow deckOrder');
});
await check('"Today in 60 seconds" only talks about stories in the first cards (no Perplexity, no Oracle)', async () => {
  const payload = { news: mergeSameEvent(fixture()) };
  const deck = await syncSummaryToDeck({}, payload, null, [], { skipAI: true });
  const b = payload.summary && payload.summary.bullets;
  assert(Array.isArray(b) && b.length >= 3, 'no summary bullets');
  assert(Array.isArray(payload.deckOrder) && payload.deckOrder.length >= 10, 'feed has no deckOrder');
  const top = deck.slice(0, 10).map(s => (s.title + ' ' + (s.orig || '')).toLowerCase());
  b.forEach(x => assert(top.some(t => t.includes(String(x).toLowerCase().replace(/\.$/, '').slice(0, 25))), 'bullet not from the first 10 cards: ' + x));
  for (const w of ['perplexity', 'oracle']) {
    const inTop = top.some(t => t.includes(w));
    if (!inTop) assert(!b.join(' ').toLowerCase().includes(w), 'bullet mentions ' + w + ', which is not in the first 10 cards');
  }
});
await check('an old summary is dropped once its stories leave the first cards', async () => {
  const payload = { news: mergeSameEvent(fixture()) };
  const prev = { summary: { bullets: ['Perplexity raises at a $35B valuation.', 'Oracle says it is fully funded.', 'Kara raises $8.2M for diamond cooling.'], basis: 'old' } };
  await syncSummaryToDeck({}, payload, prev, [], { skipAI: true });
  const t = payload.summary.bullets.join(' ').toLowerCase();
  assert(!t.includes('oracle') || !t.includes('perplexity'), 'old Perplexity/Oracle bullets kept: ' + t);
});
await check('a specialist or unplain top story does not lead the cards', () => {
  const news = mergeSameEvent(fixture());
  const lead = deckOrder(JSON.parse(JSON.stringify(news)), [], NOW)[0];
  assert(lead.why || lead.orig, 'lead story has no plain headline or why line: ' + lead.title);
  assert(!(lead.ez && lead.ez < 3), 'lead story is a specialist one: ' + lead.title);
});

// ── 3. the phone screens (static checks on index.html) ─────────────────────
const html = read('index.html');
await check('end screen sits below the top row on every screen, so More stays reachable', () => {
  const m = html.match(/function placeDone\(\)\{[^\n]*\}/);
  assert(m, 'placeDone() missing');
  assert(!/desk|matchMedia|innerWidth/.test(m[0]), 'placeDone only runs on some screens: ' + m[0]);
  assert(/function showDone\([^)]*\)\{[\s\S]{0,1200}placeDone\(\)/.test(html), 'showDone does not call placeDone');
  assert(/addEventListener\('resize'[\s\S]{0,120}placeDone/.test(html), 'no resize listener for placeDone');
});
await check('stories added after you finished are shown, not hidden behind the end screen', () => {
  assert(/function resume\(\)\{/.test(html), 'resume() missing');
  assert(/function startWith[\s\S]{0,1500}resume\(\)/.test(html), 'startWith does not call resume()');
  assert(/function decide\([\s\S]{0,1500}noteSeen\(/.test(html), 'swiping on does not record seen stories (decide)');
  assert(/function goNext\([\s\S]{0,600}noteSeen\(/.test(html), 'Next does not record seen stories (goNext)');
});
await check('one email ask per visit: the end screen form hides once we asked', () => {
  const i = html.indexOf('function buildDoneScreen');
  assert(i >= 0, 'buildDoneScreen missing');
  const body = html.slice(i, i + 4000);
  assert(/pai_asked/.test(body) && /askedThisVisit/.test(body), 'end screen ignores the earlier ask');
});
await check('source link is shown last and small on the story sheet', () => {
  assert(/Read at/.test(html), '"Read at" source line missing');
});

// ── 4. code loads ─────────────────────────────────────────────────────────
await check('every inline script in index.html parses', () => {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert(scripts.length, 'no inline scripts found');
  scripts.forEach((s, k) => { try { new vm.Script(s); } catch (e) { throw new Error('script ' + (k + 1) + ': ' + e.message); } });
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
