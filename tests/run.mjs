// PromptAI automatic check (round 2 test, 15 Dec 2026).
// Runs with plain Node, no packages:   node tests/run.mjs
// CI runs it on every push (.github/workflows/ci.yml). Each check below is a
// bug that came back before; if one fails, the change that broke it must be
// fixed before it goes live.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deckOrder, mergeSameEvent, sameEventScores, isPromo, isJargon, isDev, isThin, tidyIssue, badLead, storyKind, makerOf } from '../functions/lib/deck.js';
import { syncSummaryToDeck, plainHeadline, vagueWhy, bulletsInDeckOrder } from '../functions/lib/feedlib.js';
import { renumberAnswer, answerPrompt } from '../functions/lib/searchlib.js';
import { wholeBlurb } from '../functions/api/search.js';
import { widgetContent, sourceName, cardLink } from '../functions/api/widget.js';
import { guardEnv, kindOf, edgeTally } from '../functions/lib/kvguard.js';
import { isQuotaError } from '../functions/lib/mailguard.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// The website's files live in site/ (architecture step 2, 18 Dec 2026);
// server code, tests and the Android app stay at the top.
const SITE = path.join(ROOT, 'site');
const read = f => fs.readFileSync(fs.existsSync(path.join(SITE, f)) ? path.join(SITE, f) : path.join(ROOT, f), 'utf8');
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
function clientRank(list, payload, pastLeads) {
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
  return ctx.PAI.rankStories(JSON.parse(JSON.stringify(list)), {}, { deck: true, pastLeads: pastLeads || [] });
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
  assert(/function startWith[\s\S]{0,2200}resume\(\)/.test(html), 'startWith does not call resume()');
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

// ── 5. story rules (round 2 test, problems 14 to 20) ────────────────────────
const PAST = ['Apple delays Siri Recap and Live Rewind features'];
const mk = (o) => Object.assign({ src: 'tc', ez: 4, why: 'It changes how people at work use AI tools every day.', ts: NOW - 36e5,
  desc: 'A plain story about an AI product that many people at work use every day, explained in simple words for everyone.' }, o);
const extra = () => [
  mk({ title: 'Aleph Alpha releases an 11.9B MoE model with 0.65B active parameters', url: 'https://example.com/aleph', ez: 2,
    desc: 'The 11.9B mixture-of-experts model has 0.65B active parameters and beats benchmarks for its size, the company says in a long post.' }),
  mk({ title: 'Indian startup brings AI tutors to schools in Pune', url: 'https://example.com/india-tutor', ez: 3, ts: NOW - 30 * 36e5 }),
];
const fullDeck = () => mergeSameEvent(fixture().concat(extra()));

await check('adverts and company customer stories never lead and stay out of the top 5 (holiday promo, Ollive, best-platforms list)', () => {
  const out = deckOrder(JSON.parse(JSON.stringify(fullDeck())), PAST, NOW);
  const top5 = out.slice(0, 5);
  assert(!top5.some(isPromo), 'an advert is in the top 5: ' + top5.filter(isPromo).map(s => s.title).join(' / '));
  for (const re of [/holiday/i, /ollive/i, /best inference/i]) {
    const i = out.findIndex(s => re.test(s.title + ' ' + (s.orig || '')));
    assert(i < 0 || i >= out.length - 4, re + ' is at card ' + (i + 1) + ' of ' + out.length);
  }
});
await check('specialist jargon cards are left out (Aleph Alpha 11.9B MoE)', () => {
  const out = deckOrder(JSON.parse(JSON.stringify(fullDeck())), PAST, NOW);
  assert(!out.some(s => /aleph/i.test(s.title)), 'jargon card still in the deck');
  assert(isJargon(extra()[0]), 'jargon test misses the Aleph Alpha story');
  assert(!isJargon(mk({ title: 'OpenAI lets ChatGPT book tables', url: 'x' })), 'plain story marked as jargon');
});
await check('yesterday’s lead moves below the first 10 cards (Apple delays Siri)', () => {
  const out = deckOrder(JSON.parse(JSON.stringify(fullDeck())), PAST, NOW);
  const i = out.findIndex(s => /delays siri/i.test(s.title + ' ' + (s.orig || '')));
  assert(i >= 10, 'past lead is card ' + (i + 1));
});
await check('worldwide: an India story gets no special place in the cards (19 Dec)', () => {
  const out = deckOrder(JSON.parse(JSON.stringify(fullDeck())), PAST, NOW);
  const i = out.findIndex(s => /pune/i.test(s.title));
  const plain = fullDeck().map(s => /pune/i.test(s.title) ? Object.assign({}, s, { title: 'Startup brings AI tutors to schools in Lyon' }) : s);
  const out2 = deckOrder(JSON.parse(JSON.stringify(plain)), PAST, NOW);
  const k = out2.findIndex(s => /lyon/i.test(s.title));
  assert(i === k, 'India story is card ' + (i + 1) + ' but the same story without India is card ' + (k + 1));
  for (const n of ['functions/lib/deck.js', 'site/pai-feed-engine.js']) assert(!/isIndia|INDIA/.test(read(n)), n + ' still has the India rule');
});
await check('server and phone still agree with all the story rules on', () => {
  const news = fullDeck();
  const server = deckOrder(JSON.parse(JSON.stringify(news)), PAST, NOW).map(s => s.url);
  const phone = clientRank(deckable(news), null, PAST).map(s => s.url);
  const i = server.findIndex((u, k) => u !== phone[k]);
  assert(server.length === phone.length && i < 0, 'differ at card ' + (i + 1) + ': ' + server[i] + ' / ' + phone[i]);
});
await check('past issue pages: no Show HN lead, no lead repeated from the day before, one deep dive per company blog', () => {
  const iss = { news: [{ title: 'Show HN: my agent', url: 'a' }, { title: 'Same lead', url: 'b' }, { title: 'Fresh news', url: 'c' }],
    blogs: [1, 2, 3, 4].map(n => ({ src: 'databricks', title: 'Post ' + n, url: 'https://databricks.com/blog/' + n }))
      .concat([{ src: 'openai', title: 'How Ollive uses us', url: 'https://openai.com/customer-stories/ollive' }, { src: 'hf', title: 'A guide', url: 'h' }]) };
  const t = tidyIssue(iss, 'Same lead');
  assert(t.news[0].title === 'Fresh news', 'lead is ' + t.news[0].title);
  assert(t.blogs.filter(b => b.src === 'databricks').length === 1, 'Databricks deep dives: ' + t.blogs.filter(b => b.src === 'databricks').length);
  assert(!t.blogs.some(b => /customer-stories/.test(b.url)), 'customer story kept in deep dives');
  assert(badLead('Show HN: x', '') && badLead('Same', 'same') && !badLead('New', 'Old'), 'badLead wrong');
});

// ── 6. screen, search and wording fixes (round 2 test, problems 6 to 21) ───
const ui = read('pai-google-ui.js'), fe = read('pai-feed-engine.js'), tr = read('pai-translate.js');
await check('card count leaves out the email card, and "saved" counts today’s saved stories', () => {
  assert(/'Story '\+Math\.max\(1,sPos\)\+' of '\+sTot/.test(html), 'progress label still counts the email card');
  assert(/savedToday=ARTICLES\.filter\(function\(a\)\{return a&&!a\._sub&&isSaved\(a\.url\)/.test(html), 'end screen saved count not from saved stories');
});
await check('topic names and job titles are right (Business, CEO kept)', () => {
  assert(!/Jobs and money/.test(fe), '"Jobs and money" label still used');
  assert(plainHeadline('Apple CEO says he uses AI tools daily', 'Apple executive says he uses AI tools daily') === '', 'headline that drops CEO was kept');
  assert(plainHeadline('Apple CEO says he uses AI tools daily', 'Apple CEO says he uses AI every day') !== '', 'good headline was dropped');
});
await check('logo and Home links go to the cards', () => {
  assert(/class="brand"[^>]*href="\/"|href="\/"[^>]*class="brand"/.test(read('home.html')), 'home.html logo does not go to /');
  assert(!/label: 'Home', href: '\/home'/.test(read('functions/issue/[date].js') + read('functions/issues.js') + read('functions/topic/[tag].js') + read('functions/lib/page.js')), 'a Home crumb still goes to /home');
});
await check('full home page: lead has the photo and brief, no Hacker News thread without a summary', () => {
  assert(/s\.brief \? P\.summarizeContent\(s\.brief/.test(ui), 'lead does not use the brief');
  assert(/discussion on hacker news/i.test(ui.slice(ui.indexOf('function renderHome'), ui.indexOf('function renderHome') + 1500)), 'home top does not skip bare Hacker News threads');
});
await check('end screen wording and Read again go back to the top, photos have a loading shimmer', () => {
  assert(!/Come back tomorrow/i.test(html), '"Come back tomorrow" still shown');
  assert(/window\.scrollTo\(0,0\)/.test(html), 'Read again does not scroll to the top');
  assert(/function preloadPics\(/.test(html) && /@keyframes picload/.test(html), 'no photo preload or loading shimmer');
});
await check('search answer numbers its sources from 1 and adds no India note (worldwide, 19 Dec)', () => {
  const items = [{ title: 'A' }, { title: 'B' }, { title: 'C' }];
  const r = renumberAnswer({ text: 'First fact here today. [2] Second fact here today. [3][2]', cites: [2, 3] }, items);
  assert(/\[1\]/.test(r.text) && !/\[3\]/.test(r.text), 'numbers not from 1: ' + r.text);
  assert(r.picked[0].title === 'B' && r.picked[1].title === 'C', 'wrong stories sent with the answer');
  assert(!/applies in India/.test(read('functions/lib/searchlib.js')) && !/placeNote/.test(read('functions/api/search.js')), 'search answers still add an India note');
  assert(/a\.stories/.test(ui), 'page does not use the stories sent with the answer');
});
await check('a why line never says "the listed regions", and names no one country (worldwide, 19 Dec)', () => {
  const s = { title: 'Google launches new Gemini agent in select countries', desc: 'Available in the US and UK.', why: 'If you live in the listed regions, you can try it now.' };
  vagueWhy(s);
  assert(!/listed regions/i.test(s.why) && !/India/.test(s.why) && /some countries/.test(s.why), 'why line: ' + s.why);
  assert(!/available in India yet/.test(read('functions/lib/feedlib.js')), 'India why line still in the code');
});
await check('Hindi: source names stay in English and "Read at" keeps the name and arrow together', () => {
  assert(/'TechCrunch'/.test(tr) && /'The Verge'/.test(tr), 'source names not kept');
  assert(/'Read at': /.test(tr) && /<span data-no-translate>'\+esc\(srcName\(a\)\)\+' ↗<\/span>/.test(html), 'Read at not split for Hindi');
  assert(/योगिनी/.test(tr) && /'Prompt library': 'प्रॉम्प्ट लाइब्रेरी'/.test(tr) && /'Other': 'अन्य'/.test(tr), 'Hindi word fixes missing');
  assert(/function fixHints\(/.test(tr), 'search box hint not translated');
  assert(!/class="pm-lang" data-no-translate/.test(read('pai-nav.js')), '"Other" in the More menu cannot be translated');
});

await check('every page asks for the same script version, so phones load new files together', () => {
  const vers = new Set();
  for (const f of fs.readdirSync(SITE).filter(f => f.endsWith('.html'))) {
    for (const m of read(f).matchAll(/pai-(?:lang|translate|nav|app|metrics|google-ui)\.js\?v=(\w+)/g)) vers.add(m[1]);
  }
  for (const m of read('sw.js').matchAll(/pai-[a-z-]+\.js\?v=(\w+)/g)) vers.add(m[1]);
  assert(vers.size === 1, 'versions in use: ' + [...vers].join(', '));
  // round 3 test: the app, metrics and briefing scripts carry the version too
  for (const f of fs.readdirSync(SITE).filter(f => f.endsWith('.html'))) {
    assert(!/src="\/?pai-(?:app|metrics|google-ui)\.js"/.test(read(f)), f + ' loads a script with no version');
  }
});

// ── round 3 test (15 Dec 2026): navigation and jumps ───────────────────────
await check('round 3: the end screen has a way back to the last story (button, swipe right, left arrow, Back)', () => {
  assert(/id="done-back"/.test(html), 'no Back to the last story button');
  assert(/function backFromDone\(/.test(html) && /PAI_backFromDone/.test(html), 'no backFromDone');
  assert(/pushLayer\('done'\)/.test(html), 'end screen is not a Back step');
});
await check('round 3: coming back opens the card you were on, not the next one', () => {
  assert(/state\.at=cur\.url/.test(html), 'persist does not remember the current story');
  assert(/state\.at/.test(html.slice(html.indexOf('function resume('))), 'resume does not use the remembered story');
});
await check('round 3: every card keeps the label line and the same photo height on phones, so the headline does not jump', () => {
  assert(/card-kicker blank/.test(html), 'no blank label line for cards without a topic label');
  assert(/html:not\(\.desk\) \.swipe-card \.card-pic,html:not\(\.desk\) \.swipe-card \.card-pic\.nopic\{flex:0 0 auto;height:/.test(html), 'photo height is not fixed on phones');
  assert(/html:not\(\.desk\) \.swipe-card\{bottom:0;/.test(html), 'card does not fill the space on phones');
  assert(/html:not\(\.desk\) \.swipe-card \.card-content\.ins\{flex:0 1 auto;/.test(html) && /html:not\(\.desk\) \.swipe-card \.card-strip\{margin:6px 14px 14px;/.test(html), 'Why it matters is not right under the text on phones');
  assert((html.match(/class="stamp read" aria-hidden="true"/g) || []).length >= 2, 'BACK and NEXT stamps are read out');
});
await check('round 3: a story opened from another page goes back there, and /home#section shows that section first', () => {
  const g = read('pai-google-ui.js'), h = read('home.html');
  assert(/_modalBackTo/.test(g) && /history\.back\(\)/.test(g.slice(g.indexOf('closeModal'))), 'story sheet does not go back to the page it came from');
  assert(/\['news','research','deepdives','tools'\]\.indexOf\(h\)/.test(h), 'no early section switch on /home');
});
await check('round 3: one way to move on laptops, the day count follows Read more, ?saved=1 is cleared', () => {
  assert(/html\.desk \.hover-btns\{display:none!important;\}/.test(html), 'hover arrows still show');
  const r = html.slice(html.indexOf('function render(){'), html.indexOf('function render(){') + 800);
  assert(/paintDayLine\(/.test(r), 'day line not repainted in render');
  assert(/#ov-done\.show\{animation:none;\}/.test(html), 'end screen still slides');
  assert(/history\.replaceState\(history\.state,'',location\.pathname\+location\.hash\)/.test(html), '?saved=1 stays in the address');
});
await check('round 3: links use clean addresses, More menu tiles are the same everywhere, headline list follows the cards', () => {
  for (const f of fs.readdirSync(SITE).filter(f => f.endsWith('.html'))) {
    assert(!/href="\/?(?:contact|privacy|terms|prompts|education|archive|methodology|glossary|home|index)\.html/.test(read(f)), f + ' still links to a .html address');
  }
  const nav = read('pai-nav.js');
  assert(!/hasTheme \? '<button type="button" data-more="theme">' \+ ICON\.theme \+ 'Dark or light<\/button>' :/.test(nav), 'third tile still changes per page');
  assert(/inDeckOrder\(payload\)/.test(read('functions/_middleware.js')), 'headline list ignores the card order');
  assert(/href="#signin"[^>]*id="sync-saves-link"/.test(html), 'Sign in to sync saves leaves the page');
});
await check('round 3: a cut-off summary ends on a whole sentence', () => {
  assert(/function wholeSentences\(/.test(html), 'no wholeSentences');
});
await check('every inline script in home.html parses', () => {
  const h = read('home.html');
  const scripts = [...h.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  scripts.forEach((s, k) => { try { new vm.Script(s); } catch (e) { throw new Error('script ' + (k + 1) + ': ' + e.message); } });
});

// ── app 0.5.6 widget (15 Dec 2026) ─────────────────────────────────────────
await check('phone widget: same stories, same order as the cards, with photo, time and card link', () => {
  const news = mergeSameEvent(fixture());
  const order = deckOrder(news, [], NOW).map(s => s.url);
  news[3].pics = [{ u: 'https://example.com/a.jpg', s: 'x' }];
  const w = widgetContent({ news, deckOrder: order, generatedAt: new Date(NOW).toISOString() });
  assert(w && w.lead && w.top.length >= 3, 'no lead or too few stories');
  const got = [w.lead].concat(w.top).map(x => decodeURIComponent(x.card.split('?card=')[1]));
  assert(got.join('|') === order.slice(0, got.length).join('|'), 'widget order differs from the cards');
  assert(w.lead.card.startsWith('https://promptai.in/?card='), 'card link not on the cards page');
  const withPic = [w.lead].concat(w.top).find(x => x.img);
  if (order.indexOf(news[3].url) < got.length) assert(withPic && withPic.img === 'https://example.com/a.jpg', 'photo missing');
  assert([w.lead].concat(w.top).every(x => typeof x.ts === 'number'), 'time missing');
});
await check('phone widget: a Hacker News link is named by its site, never "Hacker News"', () => {
  assert(sourceName({ src: 'hn', url: 'https://openai.com/index/x' }) === 'OpenAI', 'openai.com not named OpenAI');
  assert(sourceName({ src: 'hn', url: 'https://simonwillison.net/2026/x' }) === 'simonwillison.net', 'blog not named by its site');
  assert(sourceName({ src: 'tc', url: 'https://techcrunch.com/x' }) === 'TechCrunch', 'TechCrunch label');
  assert(cardLink({ url: 'https://a.com/x?y=1' }) === 'https://promptai.in/?card=' + encodeURIComponent('https://a.com/x?y=1'), 'card link encoding');
});
await check('phone widget: the cards page opens the tapped story (?card=)', () => {
  assert(/function openCardFromLink\(\)/.test(html) && /if\(openCardFromLink\(\)\)fresh=0;/.test(html), 'cards page ignores ?card=');
});
await check('phone widget: only views a home-screen widget allows, no scrolling list', () => {
  const dir = 'android/app/src/main/res/layout/';
  const ok = new Set(['LinearLayout', 'FrameLayout', 'RelativeLayout', 'TextView', 'ImageView', 'ImageButton', 'ProgressBar', 'include', 'merge']);
  for (const f of fs.readdirSync(path.join(ROOT, dir)).filter(f => /^widget_/.test(f))) {
    const tags = [...read(dir + f).matchAll(/<([A-Za-z][\w.]*)[\s>]/g)].map(m => m[1]).filter(t => t !== 'xml');
    for (const t of tags) assert(ok.has(t), f + ' uses ' + t + ', which a widget cannot show');
  }
});

await check('phone widget: one top story with its photo on top and two headlines, measured text, no stuck "updating" line', () => {
  const rows = read('android/app/src/main/res/layout/widget_rows.xml');
  for (let i = 1; i <= 2; i++) assert(rows.includes('@+id/row' + i + '_title'), 'headline ' + i + ' missing');
  assert(!rows.includes('@+id/row3'), 'more than two headlines under the top story');
  const main = read('android/app/src/main/res/layout/widget_main.xml');
  assert(main.indexOf('@+id/lead_photo') < main.indexOf('@+id/lead_title'), 'photo is not above the headline');
  assert(/android:id="@\+id\/lead_box"[\s\S]*?layout_weight="1"/.test(main), 'photo does not take the room left, widget can leave a gap');
  const java = read('android/app/src/main/java/com/promptai/app/BriefWidget.java');
  assert(/StaticLayout/.test(java), 'widget guesses text length instead of measuring it');
  assert(/MAX_ROWS = 2;/.test(java), 'widget not set to two headlines');
  assert(!/updating/i.test(read('android/app/src/main/res/values/strings.xml').match(/updating_at[^<]*/)?.[0] || '') && !/updating_at/.test(java), 'header can still get stuck on updating');
});

// ── 4. code loads ─────────────────────────────────────────────────────────
await check('every inline script in index.html parses', () => {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert(scripts.length, 'no inline scripts found');
  scripts.forEach((s, k) => { try { new vm.Script(s); } catch (e) { throw new Error('script ' + (k + 1) + ': ' + e.message); } });
});

// Round 4 test (16 Dec 2026): the widget's ?card= code took the name of the
// code that opens a card's AI summary, so tapping a card opened nothing.
await check('no function name is declared twice in one script (card tap opens the summary)', () => {
  const files = fs.readdirSync(SITE).filter(f => /\.html$/.test(f) || /^pai-.*\.js$/.test(f));
  for (const f of files) {
    const t = read(f);
    const parts = /\.html$/.test(f) ? [...t.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]) : [t];
    parts.forEach((s, k) => {
      const seen = {};
      for (const m of s.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
        assert(!seen[m[1]], f + ' script ' + (k + 1) + ' declares ' + m[1] + '() twice');
        seen[m[1]] = 1;
      }
    });
  }
  assert(/function openCard\(cardEl,a\)/.test(html), 'card summary opener missing');
});

// 17 Dec 2026: after a swipe back on a phone, the card fades in and the next card
// showed through it, so two stories appeared on top of each other.
await check('phones: cards behind stay hidden while a card slides in', () => {
  assert(/function slide\(cls\)\{[^\n]*deck\.classList\.add\('sliding'\)[^\n]*deck\.classList\.remove\('sliding'\)/.test(html), 'slide() no longer marks the deck while a card slides in');
  assert(/\.deck\.sliding \.swipe-card\.pos-1[^{]*\{visibility:hidden;\}/.test(html), 'cards behind are not hidden during the slide-in');
});

// Architecture step 1 (18 Dec 2026): a function that imports a name another
// file doesn't export only fails on Cloudflare, after it is live. Loading
// every function file here catches it before the push.
await check('every server function file loads (no missing import or export)', async () => {
  const walk = d => fs.readdirSync(path.join(ROOT, d)).flatMap(f => { const p = d + '/' + f; return fs.statSync(path.join(ROOT, p)).isDirectory() ? walk(p) : (p.endsWith('.js') ? [p] : []); });
  const bad = [];
  for (const f of walk('functions')) {
    try { await import(pathToFileURL(path.join(ROOT, f)).href); } catch (e) { bad.push(f + ': ' + e.message); }
  }
  assert(!bad.length, bad.join('\n     '));
});

// Architecture step 3 (18 Dec 2026): the ?v= cache number is the same for
// every script in every page and in sw.js (tools/bump-version.mjs sets it).
await check('one cache number for every script in every page and in sw.js', async () => {
  const { htmlFiles, currentStamp } = await import('../tools/bump-version.mjs');
  const stamp = currentStamp();
  assert(stamp, 'sw.js has no pai-app.js?v= number');
  const bad = [];
  for (const f of [...htmlFiles(), path.join(SITE, 'sw.js'), path.join(ROOT, 'functions', 'lib', 'page.js')]) {
    const t = fs.readFileSync(f, 'utf8');
    for (const m of t.matchAll(/pai-[a-z-]+\.(?:js|css)\?v=([A-Za-z0-9]+)/g)) if (m[1] !== stamp) bad.push(path.relative(ROOT, f) + ': ' + m[0]);
    for (const m of t.matchAll(/["'(]\/?(?:\.\.\/)*(pai-[a-z-]+\.(?:js|css))[?"']/g)) {
      if (!fs.existsSync(path.join(SITE, m[1]))) bad.push(path.relative(ROOT, f) + ' loads missing ' + m[1]);
    }
  }
  assert(!bad.length, bad.slice(0, 8).join('\n     ') + (bad.length > 8 ? '\n     … ' + (bad.length - 8) + ' more' : '') + '\n     run: node tools/bump-version.mjs');
});

// Architecture step 6 (18 Dec 2026): when /api/feeds can't be reached, the
// cards come from the last copy the browser saved, never from outside proxies.
await check('no outside proxies; a failed feed call shows the last saved copy', async () => {
  const eng = read('pai-feed-engine.js');
  for (const host of ['allorigins', 'corsproxy', 'rss2json.com/v1']) assert(!eng.includes(host + (host.includes('/') ? '' : '.')), 'pai-feed-engine.js still calls ' + host);
  const store = { pai_apifeeds: JSON.stringify({ ts: Date.now() - 3 * 864e5, t: 300000, data: { news: [{ title: 'Saved story', url: 'https://example.com/a', src: 'tc' }], papers: [] } }) };
  const ctx = {
    console, setTimeout, clearTimeout, AbortController, URL, Promise, Date, Math, JSON,
    localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    fetch: async () => { throw new Error('offline'); },
    document: { addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; } },
    navigator: { onLine: false }, location: { href: 'https://promptai.in/', search: '', hostname: 'promptai.in' },
  };
  ctx.window = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(eng, ctx);
  const P = ctx.PAI || ctx.window.PAI;
  assert(P && P.fetchTech, 'feed engine did not load');
  const tech = await P.fetchTech();
  assert(tech.length === 1 && tech[0].title === 'Saved story', 'offline cards were not the saved copy (' + tech.length + ')');
  assert(store.pai_apifeeds, 'the saved copy was thrown away');
});

// ── Limit guard (architecture step 7, 18 Dec 2026) ─────────────────────────
// 13 to 16 Dec: the free plan's 1,000 KV writes a day ran out with no way to
// see which writes; after Resend's 100 emails a day, every run tried again.
await check('limit guard: every KV write, delete and list is counted by kind, never by key or email', async () => {
  const store = new Map();
  const fake = { async put(k, v) { store.set(k, v); }, async get(k) { return store.get(k) || null; }, async delete(k) { store.delete(k); }, async list() { return { keys: [], list_complete: true }; } };
  const env = { STATS: fake, SUBSCRIBERS: { ...fake } };
  guardEnv(env); guardEnv(env); // a second call must not count twice
  const before = (await edgeTally()).writes;
  await env.STATS.put('sum2:abc', 'x');
  await env.STATS.put('e:2026-12-18:card_save', '1');
  await env.SUBSCRIBERS.put('someone@example.com', '{}');
  await env.SUBSCRIBERS.delete('pending:someone@example.com');
  await env.STATS.list({ prefix: 'issue:' });
  assert(await env.STATS.get('sum2:abc') === 'x', 'a counted write must still be saved');
  // the feed refresh wraps STATS in its own counter; ours must still count
  const outer = new Proxy(env.STATS, { get(t, p) { return p === 'put' ? (k, ...r) => t.put(k, ...r) : t[p]; } });
  await outer.put('feeds', '{}');
  const t = await edgeTally();
  assert(t.writes - before === 5, 'expected 5 writes and deletes, counted ' + (t.writes - before));
  assert(t.kinds['STATS:sum2'] && t.kinds['STATS:stats'] && t.kinds['STATS:feeds'], 'kinds missing: ' + Object.keys(t.kinds).join(', '));
  assert(t.kinds['STATS:issue'].l >= 1, 'list not counted');
  assert(!JSON.stringify(t).includes('@'), 'an email address got into the tally');
  assert(kindOf('SUBSCRIBERS', 'a@b.in') === 'SUBSCRIBERS:email', 'email kind');
});

await check('limit guard: emails stop for the day only on the daily quota, not the per-second limit', () => {
  assert(isQuotaError(429, '{"name":"daily_quota_exceeded","message":"You have reached your daily email sending quota."}'), 'daily quota not recognised');
  assert(!isQuotaError(429, '{"name":"rate_limit_exceeded","message":"Too many requests. You can only make 2 requests per second."}'), 'per-second limit would stop the whole day');
  assert(!isQuotaError(422, '{"name":"validation_error"}'), 'a bad address would stop the whole day');
});

await check('limit guard: every Resend call goes through the mail stop, and big senders stop after a refusal', () => {
  const files = [];
  const walk = d => { for (const f of fs.readdirSync(path.join(ROOT, d))) { const p = d + '/' + f; if (fs.statSync(path.join(ROOT, p)).isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
  walk('functions');
  for (const f of files) {
    if (f.endsWith('lib/mailguard.js')) continue;
    const t = read(f);
    assert(!/[^.\w]fetch\(\s*['"`]https:\/\/api\.resend\.com/.test(t), f + ' calls Resend directly');
  }
  for (const f of ['functions/send-digest.js', 'functions/welcome-series.js', 'functions/winback.js']) {
    assert(/await mailStopped\(\)/.test(read(f)), f + ' does not check the day\'s mail stop first');
    assert(/if \(lastResendError\) break;/.test(read(f)), f + ' keeps trying after a refused batch');
  }
});

await check('limit guard: reader taps can\'t use up KV writes (summaries capped, run limit in edge cache)', () => {
  assert(/underDailyCap\('sum-save'/.test(read('functions/api/summarize.js')) && /\{ store \}/.test(read('functions/api/summarize.js')), 'summary saves from taps are not capped');
  assert(/opts\.store !== false/.test(read('functions/lib/summary.js')), 'makeSummary ignores the store flag');
  assert(/underDailyCap\('explain-save'/.test(read('functions/api/explain.js')), 'explanation saves are not capped');
  assert(!/STATS\.put/.test(read('functions/api/run-prompt.js')), 'run-prompt writes KV on every run again');
  assert(/edgeWritesToday\(\)\) < STATS_FLUSH_WAIT_AT/.test(read('functions/lib/edge.js')), 'stats flush no longer waits on a busy day');
  assert(/guardEnv\(context\.env\)/.test(read('functions/_middleware.js')), 'middleware no longer counts KV use');
});

// ── 8. Inshorts review, batches 1 and 2 (18 Dec 2026) ──────────────────────
await check('batch 1: a quick flick moves to the next card, not only a long drag', () => {
  assert(/var flick=e\.type==='pointerup'&&Math\.abs\(dx\)>40&&Math\.abs\(vx\)>0\.45/.test(html), 'no quick-flick rule in attachDrag');
  assert(/if\(Math\.abs\(dx\)>105\|\|flick\)\{decide\(/.test(html), 'flick does not move the card on');
});
await check('batch 1: Back closes the summary and saved list on laptops too; the end screen step stays phone-only', () => {
  assert(/function layerOK\(n\)\{return phLayers\|\|n==='reader'\|\|n==='saved';\}/.test(html), 'summary is still a phone-only Back step');
  assert(/function pushLayer\(n\)\{if\(!layerOK\(n\)/.test(html) && /function popLayer\(n\)\{if\(!layerOK\(n\)/.test(html), 'push/pop do not use layerOK');
  assert(/else if\(phLayers&&ovDone\.classList\.contains\('show'\)/.test(html), 'laptop Back could leave the end screen');
});
await check('batch 1: a shared story opens as its card, and an old one goes on to its story sheet', () => {
  assert(/function storyLink\(a\)\{return 'https:\/\/promptai\.in\/\?card='/.test(html), 'share link still opens /home');
  assert(/if\(j<0\)\{if\(wt&&[^\n]*location\.replace\('\/home\?story='/.test(html), 'a story no longer in the cards is lost');
  assert(/q\.delete\('t'\);q\.delete\('src'\)/.test(html), 'share address is not cleaned after opening');
});
await check('batch 1: the end screen says "saved today" and the progress bar has no step for the email card', () => {
  assert(/<span>saved today<\/span>/.test(html), 'end screen still says "saved" next to the all-time saved list');
  assert(/if\(ARTICLES\[i\]&&\(ARTICLES\[i\]\._sub\|\|ARTICLES\[i\]\._extra\)\)continue;\s*var b=document\.createElement\('i'\)/.test(html), 'progress bar counts the email card');
});
await check('batch 1: "Today in 60 seconds" starts with card 1 and follows the card order', () => {
  const cards = [
    { title: 'Commerce Secretary Howard Lutnick supports Nvidia CEO Jensen Huang', brief: 'Commerce Secretary Howard Lutnick told senators he knows of no way Nvidia chief Jensen Huang put national security at risk. Senators had asked about chip smuggling.' },
    { title: 'Claude desktop app now allows voice dictation into other applications', desc: 'Anthropic beta lets Claude type what you say into other apps.' },
    { title: 'Banks like Citibank and JPMorgan Chase may not cover AI agent errors', desc: 'Banks warn customers about giving AI agents account access.' },
    { title: 'OpenAI Astra model can uncover private information from visual data', desc: 'Claims say the model reads private details from images.' },
  ];
  const b = ['The Claude desktop app now lets you speak aloud to have the AI type text into your other programs.',
    'OpenAI Astra model can potentially uncover private information like PINs from visual data.',
    'Banks like JPMorgan Chase warned they may not cover losses caused by AI agent errors.',
    'A new method helps AI models use less memory on small devices.'];
  const out = bulletsInDeckOrder(b, cards);
  assert(out.length === 4, 'should keep 4 bullets, got ' + out.length);
  assert(/^Commerce Secretary Howard Lutnick told senators/.test(out[0]), 'first bullet is not about card 1: ' + out[0]);
  assert(/Claude/.test(out[1]) && /Banks/.test(out[2]) && /Astra/.test(out[3]), 'bullets not in card order: ' + out.join(' | '));
  const kept = bulletsInDeckOrder([b[2], 'Lutnick defended Nvidia chief Jensen Huang before senators.'], cards);
  assert(/Lutnick/.test(kept[0]) && kept.length === 2, 'a bullet about card 1 should move first, not be added twice');
  assert(!/leadBulletFirst\(/.test(read('functions/api/refresh-feeds.js')), 'old lead-bullet step still reorders after the card order');
});
const devNews = () => {
  const now = NOW - 3 * 36e5, ts = now / 1000;
  const every = (t, d, extra) => Object.assign({ title: t, orig: t, url: 'https://www.theverge.com/x/' + t.length + t.slice(0, 5).replace(/\W/g, ''), src: 'verge', ts, ez: 4, why: 'It changes how people use AI at work.', desc: d, brief: d }, extra || {});
  return [
    every('TypeSafe AI releases Jev 1.16 with HIPAA support and new workspaces', 'TypeSafe AI shipped Jev 1.16, a decision model release with long-term support, HIPAA support, new workspaces and a US-only endpoint for teams.', { src: 'marktechpost', url: 'https://www.marktechpost.com/2026/12/17/typesafe-ai-jev-1-16/', brief: undefined }),
    every('Ranking of 10 AI decision models for 2026', 'A ranked comparison of ten decision models on speed, cost and open weights for teams picking one this year.', { src: 'marktechpost', url: 'https://www.marktechpost.com/2026/12/16/best-ai-decision-models/' }),
    every('CopilotKit releases OpenBot open-source workspace for enterprise AI agents', 'An open-source, self-hostable agent workspace gives each bot its own sandboxed computer, with an SDK and a CLI for developers.', { src: 'marktechpost', url: 'https://www.marktechpost.com/2026/12/17/copilotkit-openbot/' }),
    every('A tiny agent framework on GitHub', 'A new Python project lets anyone run small agents on a laptop and share them with friends easily today.', { src: 'hn', url: 'https://github.com/someone/tiny-agents' }),
    every('Banks like Citibank and JPMorgan Chase may not cover AI agent errors', 'Major banks have warned customers that they may not cover losses if they let AI agents use their bank accounts to shop or pay.'),
    every('Claude desktop app now allows voice dictation into other applications', 'A beta feature lets Claude type what you say straight into other apps on Windows, Mac and Linux with one keyboard shortcut.'),
    every('Commerce Secretary Howard Lutnick supports Nvidia CEO Jensen Huang', 'Lutnick told senators he knows of no way Huang put national security at risk, amid claims that chips were smuggled.', { src: 'tc', url: 'https://techcrunch.com/2026/12/17/lutnick/' }),
    every('Gemini 3.5 Pro arrives in the Gemini app for everyone', 'Google is rolling out its newest Gemini model to everyone who uses the Gemini app on phones and the web this week.', { src: 'tc', url: 'https://techcrunch.com/2026/12/17/gemini-35/' }),
  ];
};
await check('batch 2: developer-only stories, "Ranking of N" lists and GitHub projects go after the everyday cards', () => {
  const l = devNews();
  ['TypeSafe', 'Ranking of 10', 'CopilotKit', 'GitHub'].forEach(k => assert(isDev(l.find(s => s.title.includes(k))), k + ' story is not marked as developer-only'));
  ['Banks', 'Claude desktop', 'Lutnick', 'Gemini 3.5'].forEach(k => assert(!isDev(l.find(s => s.title.includes(k))), k + ' story is wrongly marked as developer-only'));
  const order = deckOrder(JSON.parse(JSON.stringify(l)), [], NOW).map(s => s.title);
  assert(order.slice(0, 4).every(t => /Banks|Claude desktop|Lutnick|Gemini 3\.5/.test(t)), 'developer stories are not last: ' + order.join(' | '));
  const phone = clientRank(deckable(l), null).map(s => s.title);
  assert(JSON.stringify(phone) === JSON.stringify(order), 'server and phone disagree with developer stories');
  assert(!mergeSameEvent(fixture()).some(isDev), 'an everyday fixture story is marked developer-only');
});
await check('batch 2: a story with only a teaser or a cut blurb waits behind the stories that have a brief', () => {
  const l = devNews().filter(s => !isDev(s));
  const teaser = Object.assign({}, l[0], { title: 'Perplexity raises money at a big valuation from Nvidia', orig: 'Perplexity raises money at a big valuation from Nvidia', url: 'https://techcrunch.com/2026/12/17/perplexity/', brief: undefined, desc: 'Perplexity’s pivot to enterprise AI is working, and investors say the company will keep growing next year…', ts: NOW / 1000 });
  assert(isThin(teaser) && !isThin(l[0]), 'teaser rule wrong');
  const order = deckOrder([teaser].concat(JSON.parse(JSON.stringify(l))), [], NOW).map(s => s.title);
  assert(order[order.length - 1] === teaser.title, 'teaser card not held back: ' + order.join(' | '));
  const noBriefs = l.map(s => Object.assign({}, s, { brief: undefined }));
  const o2 = deckOrder([teaser].concat(noBriefs), [], NOW).map(s => s.title);
  assert(o2[0] === teaser.title || o2.indexOf(teaser.title) < o2.length - 1, 'with no briefs at all, nothing should be held back');
  const phone = clientRank(deckable([teaser].concat(JSON.parse(JSON.stringify(l)))), null).map(s => s.title);
  assert(JSON.stringify(phone) === JSON.stringify(order), 'server and phone disagree on held-back stories');
});
await check('batch 2: every card with a photo has the topic line ("AI news" when there is no topic)', () => {
  assert(/\(!noPic\?'<span class="card-kicker">'\+kickerHTML\(a,a\.src==='arxiv'\?'Research':'AI news'\)/.test(html) && /function kickerHTML\(a,fallback\)\{\s*var t=topicOf\(a\)\|\|fallback/.test(html), 'a card with a photo can still lose its topic line');
});

// ── 9. Inshorts review, batch 3 (18 Dec 2026) ──────────────────────────────
await check('batch 3: card photos load through the image resizer, with the publisher photo as the backup', () => {
  assert(/function rsImg\(u\)\{return 'https:\/\/images\.weserv\.nl\/\?url='/.test(html), 'no resizer for card photos');
  assert(/src="'\+esc\(rsImg\(p\.u\)\)\+'" data-raw="'\+esc\(p\.u\)\+'"/.test(html), 'card photo does not use the resizer with a backup');
  assert(/var raw=im\.getAttribute\('data-raw'\);if\(raw\)\{im\.removeAttribute\('data-raw'\);[^\n]*im\.src=raw;return;\}/.test(html), 'a failed resized photo does not fall back to the publisher photo');
});
await check('batch 3: a topic in More opens the cards on that topic alone, and never moves the day\'s saved place', () => {
  const nav = read('pai-nav.js');
  assert(/'<a href="\/\?topic=' \+ t\[0\]/.test(nav), 'More topics do not open topic cards');
  const chips = nav.slice(nav.indexOf("'<h3>Topics</h3>"), nav.indexOf("'<h3>Follow PromptAI</h3>"));
  assert(chips && !/sec\(/.test(chips), 'More still sends topics to the full site');
  assert(/function persist\(\)\{if\(TOPIC\)return;/.test(html), 'a topic view overwrites the day\'s saved place');
  assert(/var only=list\.filter\(function\(a\)\{return a&&a\.topic===TOPIC;\}\)/.test(html), 'topic view does not filter the cards');
  assert(/No '\+miss\+' stories today/.test(html), 'an empty topic leaves a blank deck');
});

// ── 10. New logo (19 Dec 2026, speech-bubble P) ─────────────────────────────
await check('logo: no page still shows the old >_ mark, and the icons carry the new cache number', () => {
  const walk = (d) => fs.readdirSync(d).flatMap(f => { const q = path.join(d, f); return fs.statSync(q).isDirectory() ? walk(q) : [q]; });
  const files = walk(path.join(ROOT, 'site')).concat(walk(path.join(ROOT, 'functions'))).filter(f => /\.(html|js|css)$/.test(f));
  const old = files.filter(f => fs.readFileSync(f, 'utf8').includes('M9.5 10.5 14.5 16l-5 5.5'));
  assert(!old.length, 'old >_ logo still in ' + old.slice(0, 3).join(', '));
  assert(!/icon-(?:192|512)\.png\?v=3/.test(fs.readFileSync(path.join(ROOT, 'site/manifest.webmanifest'), 'utf8')), 'manifest still points at the old icon files');
});

await check('logo: the Android app icon and widget header use the new mark, not the old >_', () => {
  const fg = read('android/app/src/main/res/drawable/ic_launcher_foreground.xml');
  const lg = read('android/app/src/main/res/drawable/ic_logo.xml');
  assert(!/M37,40L50,54L37,68/.test(fg) && /Speech-bubble P/.test(fg), 'app icon still shows the old >_ mark');
  assert(!/M9\.5,10\.5L14\.5,16/.test(lg), 'widget header logo still shows the old >_ mark');
});

// ── 11. Endless cards (19 Dec 2026, Pradeep: stories should constantly come) ──
await check('cards keep coming: every story is in the deck from the start and more load quietly near the end', () => {
  assert(/function startWith[\s\S]{0,2000}shown=POOL\.length;/.test(html), 'deck still stops after 10 stories');
  assert(!/shown=Math\.min\(shown\+8/.test(html), 'stories still come 8 at a time behind a button');
  const r = html.slice(html.indexOf('function render(){'), html.indexOf('function render(){') + 2000);
  assert(/topUp\(\)/.test(r), 'render does not top up the deck');
  assert(/function topUp\(\)\{[\s\S]{0,200}fetchMore\(true\)/.test(html), 'more stories do not load by themselves near the end');
});

await check('cards keep coming: the top progress bar is hidden (screen readers still get it), the count stays', () => {
  assert(/\.prog-row \.progress\{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect\(0 0 0 0\)/.test(html), 'the dotted progress bar still shows at the top');
  assert(/role','progressbar'/.test(html), 'progress bar removed for screen readers too');
});

// ── 11. Deep dives back in More (19 Dec 2026) ───────────────────────────────
await check('More lists Deep dives under Read, opening the full Deep dives list', () => {
  const nav = read('pai-nav.js');
  const readList = nav.slice(nav.indexOf("'<h3>Read</h3>"), nav.indexOf("'<h3>Topics</h3>"));
  assert(/row\(sec\('deepdives'\), ICON\.deep, 'Deep dives'/.test(readList), 'no Deep dives row in More > Read');
  assert(/var sec = function \(h\) \{ return onHome \? '#' \+ h : '\/home#' \+ h; \};/.test(nav), 'Deep dives row does not open /home#deepdives');
  assert(/id="view-deepdives"/.test(read('home.html')), 'the Deep dives list page is gone from home.html');
});

// ── 12. Review fixes (19 Dec 2026, Pradeep: "Let's fix all") ─────────────────
await check('review fix: a link from a WhatsApp, LinkedIn or email post starts at card 1, not mid-deck', () => {
  assert(/var FROM_POST=\(function\(\)\{[\s\S]{0,200}whatsapp\|linkedin\|email\|newsletter/.test(html), 'post links do not mark where the reader came from');
  assert(/function fromPost\(\)\{state\.index=0;/.test(html), 'post links still resume mid-deck');
  assert(/var fresh=TOPIC_ON\?0:FROM_POST\?fromPost\(\):resume\(\);/.test(html), 'startWith does not start post links at card 1');
});

await check('review fix: a long day reads "today\u2019s top 10 · N in all", not 60 minutes', () => {
  assert(/today\\u2019s top 10 \\u00b7 '\+n\+' in all'/.test(html), 'day line does not lead with today\'s top 10');
  assert(!/about '\+Math\.max\(1,Math\.round\(n\*0\.3\)\)\+' min'/.test(html), 'day line still promises minutes next to the 60-second tagline');
});

await check('review fix: a topic view keeps ?topic= in the link and offers "All stories"', () => {
  assert(/className='topic-out';x\.textContent='All stories'/.test(html), 'no way back to all stories from a topic');
  assert(/if\(!TOPIC_ON\)\{[^}]*replaceState/.test(html) || !/TOPIC_ON[\s\S]{0,80}replaceState\(null,'',location\.pathname\)/.test(html), 'topic is wiped from the link on load');
});

await check('review fix: More lists News, Tools and Research papers next to Deep dives', () => {
  const nav = read('pai-nav.js');
  ['news', 'tools', 'research'].forEach(h => assert(new RegExp("row\\(sec\\('" + h + "'\\)").test(nav), 'More has no ' + h + ' row'));
});

await check('review fix: Most read shows each story once and no read counts', () => {
  const mr = ui.slice(ui.indexOf('function renderMostRead'), ui.indexOf('function renderMostRead') + 2500);
  assert(/seenMR/.test(mr), 'Most read does not drop repeats');
  assert(!/reads?\b[^']*'\s*\+\s*|toLocaleString\(\)\s*\+\s*' reads/.test(mr) || !/ reads/.test(mr), 'Most read still shows read counts');
});

await check('review fix: "Translated" shows only after the page has finished changing language', () => {
  assert(/function whenSettled\(maxMs\)/.test(tr), 'no wait for translation to settle');
  assert(/translatePage\(code\)\.then\(\(\) => whenSettled\(20000\)\)/.test(tr) || /whenSettled\(20000\)/.test(tr), 'toast does not wait for the page');
});

await check('review fix: no local .html links left on the site (emails aside)', () => {
  const walk = (d) => fs.readdirSync(d).flatMap(f => { const q = path.join(d, f); return fs.statSync(q).isDirectory() ? (f === 'emails' ? [] : walk(q)) : [q]; });
  const bad = walk(SITE).filter(f => /\.(html|js)$/.test(f)).filter(f => /href=["'](?!https?:|\/\/|mailto:|#)[^"']*\.html\b/.test(fs.readFileSync(f, 'utf8')));
  assert(!bad.length, 'old .html links in ' + bad.slice(0, 3).map(f => path.relative(SITE, f)).join(', '));
});

await check('review fix: header search on inner pages opens search results, not the swipe cards', () => {
  const ch = read('pai-chrome.js');
  assert(/location\.href = '\/home' \+ \(q \? '\?q=' \+ encodeURIComponent\(q\) : ''\)/.test(ch), 'header search does not go to /home?q=');
  assert(/new URLSearchParams\(location\.search\)\.get\('q'\)/.test(ui), '/home does not read ?q=');
  assert(/action="\/home" method="get" role="search"/.test(read('functions/lib/page.js')), 'issue and topic pages have no search box');
});

await check('review fix: two different stories from the same site are never joined as "Also covered by"', () => {
  const a = { title: 'Jev 1.16 decision model beats rivals on agent benchmarks', url: 'https://www.marktechpost.com/a', src: 'mtp', desc: 'A new decision model for AI agents was released today with open weights and benchmark results.', ts: NOW, topic: 'LLMs', ez: 3 };
  const b = { title: 'Perplexity Guardian 1 Decider, a decision model for AI agents', url: 'https://www.marktechpost.com/b', src: 'mtp', desc: 'A new decision model for AI agents was released today with open weights and benchmark results.', ts: NOW, topic: 'LLMs', ez: 3 };
  const out = mergeSameEvent([a, b]);
  assert(out.length === 2, 'two different marktechpost stories were joined into one card');
});

await check('review fix: hiring posts and "in pure C" code projects never lead the day', () => {
  assert(badLead('Acme (YC W24) is hiring founding engineers'), 'hiring post can lead');
  assert(badLead('A tiny transformer in pure C'), '"in pure C" project can lead');
  assert(!badLead('Google launches Gemini 4 for every Workspace user'), 'a normal story cannot lead');
});

await check('review fix: archive pages use plain topic names and never "AI briefing, <date>"', () => {
  const is = read('functions/issues.js');
  assert(/'Business', 'Business and money'/.test(is) && /'Agents', 'AI assistants'/.test(is), 'archive topic chips still use raw tags');
  assert(/The day\\u2019s top AI stories/.test(is), 'a day with no lead still shows "AI briefing, date"');
});

await check('review fix: why lines are written for the first 30 news stories, not 20', () => {
  assert(/\(payload\.news \|\| \[\]\)\.slice\(0, 30\)/.test(read('functions/lib/feedlib.js')), 'why window still 20');
});

await check('review fix: the offline bar holds no words while the reader is online', () => {
  assert(/b\.textContent = off \? 'You\\u2019re offline/.test(read('pai-chrome.js')), 'offline words always in the page');
});

await check('review fix: search shows today\'s matches at once while the archive is still loading', () => {
  assert(/if \(total && srv && srv\.loading\)/.test(ui), 'no early matches note while the archive loads');
});

await check('review fix: story links from Most read fill in the summary from the archive', () => {
  assert(/const enrich = \(\) =>/.test(ui) && /\/api\/search\?q=/.test(ui.slice(ui.indexOf('function openStoryFromUrl'))), 'shared story links open with no summary');
});

await check('review fix: the app download link is PromptAI.apk and the build publishes it', () => {
  assert(/android-latest\/PromptAI\.apk/.test(read('pai-app.js')) && /android-latest\/PromptAI\.apk/.test(read('app.html')), 'app link still uses the old file name');
  assert(/PromptAI\.apk/.test(read('.github/workflows/android.yml')), 'build does not publish PromptAI.apk');
});

await check('More shows a Full website button beside WhatsApp and LinkedIn in the app and in phone browsers, plus Get the app in browsers', () => {
  const nav = read('pai-nav.js');
  // 20 Dec review, fix 10: Full website sits in the main Read list; follows and Get the app fold under Everything else
  const readList = nav.slice(nav.indexOf("'<h3>Read</h3>"), nav.indexOf("'<h3>Topics</h3>"));
  assert(/href="\/home"[^>]*app_full_site_click[\s\S]{0,80}Full website: promptai\.in/.test(readList), 'Full website should show for everyone in More > Read');
  const f = nav.slice(nav.indexOf("'<h3>Follow PromptAI</h3>"), nav.indexOf("'<h3>Follow PromptAI</h3>") + 1200);
  assert(/\(\(isApp \|\| standalone\) \? '' : [^\n]*Get the app/.test(f), 'Get the app should show outside the app');
  assert(/'app_full_site_click'/.test(read('functions/api/event.js')), 'Full website taps are not counted');
});

await check('worldwide: the promise line no longer says "in India" anywhere', () => {
  const files = ['home.html', 'index.html', 'archive.html', 'education.html', 'app.html', 'manifest.webmanifest', 'pai-nav.js',
    'functions/send-digest.js', 'functions/lib/page.js', 'functions/lib/feedlib.js', 'functions/lib/searchlib.js', 'functions/lib/websearch.js'];
  for (const n of files) assert(!/(professionals|working people)( |%20)in( |%20)India/i.test(read(n)), n + ' still says "in India" in the promise line');
});

await check('swipe nudge: new readers on phones get one left-and-back nudge after 4 seconds, first 3 visits only, never after a swipe', () => {
  const i = html.indexOf("var VKEY='pai_nudge_visits'");
  assert(i > 0, 'the swipe nudge is missing');
  const js = html.slice(i, i + 3000);
  assert(/MAX_VISITS=3/.test(js) && /WAIT=4000/.test(js), 'nudge should wait 4 seconds and stop after 3 visits');
  assert(/localStorage\.getItem\('pai_hint_seen'\)/.test(js), 'nudge must stop once the reader has swiped');
  assert(/sessionStorage\.setItem\(VKEY/.test(js), 'a reload must not count as a new visit');
  assert(/classList\.add\('nudge'\)/.test(js) && /\.swipe-card\.pos-0\.nudge\{animation:paiNudge/.test(html), 'the first card should slide left and back');
  assert(/<span>Swipe for next<\/span>/.test(html), 'label should read "Swipe for next"');
  assert(!/pai_swipe_tip/.test(html) && !/setTimeout\(fire,5000\)/.test(html), 'the old 5-second tip should be gone, so only one hint shows');
  assert(/@keyframes paiNudge\{[^}]*translate:/.test(html), 'nudge must use translate, not transform, so it never fights the drag code');
});

// ── 20 Dec review (Pradeep: "All 13") ───────────────────────────────────────
const day20 = () => {
  const L = [];
  const o = (t, extra) => L.push(mk(Object.assign({ title: t, url: 'https://example.com/' + t.toLowerCase().replace(/[^a-z0-9]+/g, '-') }, extra || {})));
  o('OpenAI adds live video chat to ChatGPT', { top: true, ts: NOW - 2 * 36e5 });
  o('ChatGPT Skydive voice control comes to Windows', { src: 'verge' });
  o('OpenAI built a new system for ChatGPT to show smarter interfaces', { src: 'openai', url: 'https://openai.com/index/how-we-built-intelligent-ui' });
  o('Sam Altman says OpenAI will hire 500 people', { src: 'wired' });
  o('ChatGPT gets fifteen new voices', { src: 'ars' });
  o('Verge reporter reviews a year of AI news', { src: 'verge', url: 'https://www.theverge.com/podcast/1059120/ai-year-review' });
  o('FAA whistleblower says AI tool frustrates air traffic controllers', { src: 'wired' });
  o('EFF launches extension to remove AI summaries from search', { src: 'ars' });
  o('Meta data center needs seven new gas plants', { src: 'guardian', ts: NOW - 60 * 36e5 });
  o('Anthropic limits outside research on Claude', { src: 'venturebeat', also: [{ src: 'hn', url: 'https://example.com/hn1' }, { src: 'ic', url: 'https://example.com/ic1' }] });
  o('Nvidia shows a chip that cuts AI power use', { src: 'wired' });
  o('Google brings Gemini to more cars', { src: 'ars' });
  o('Apple tests an AI health coach', { src: 'guardian' });
  o('Hospitals use AI to read scans faster', { src: 'wired' });
  o('Schools set new rules for AI homework help', { src: 'guardian' });
  o('Bank of Example uses Codex: a customer story', { src: 'openai', url: 'https://openai.com/customer-stories/bank' });
  o('Of course AI cannot make GTA VI', { src: 'verge', url: 'https://www.theverge.com/entertainment/1059453/gta-6-ai' });
  return L;
};
await check('20 Dec review: no company gets more than 2 of the top 10, and engineering posts and adverts leave the top cards', () => {
  const out = deckOrder(JSON.parse(JSON.stringify(day20())), [], NOW);
  const top = out.slice(0, 10);
  const n = top.filter(s => makerOf(s) === 'openai').length;
  assert(n <= 2, n + ' OpenAI stories in the top 10: ' + top.filter(s => makerOf(s) === 'openai').map(s => s.title).join(' / '));
  assert(!top.some(s => /smarter interfaces/.test(s.title)), 'the "how we built" engineering post is in the top 10');
  assert(!out.some(s => /customer story/.test(s.title)), 'a customer story is still a card');
  assert(/live video chat/.test(out[0].title), 'the top story no longer leads');
});
await check('20 Dec review: podcasts and stories over 2 days old stay out of the top 10, news from several outlets comes first', () => {
  const out = deckOrder(JSON.parse(JSON.stringify(day20())), [], NOW);
  const at = re => out.findIndex(s => re.test(s.title));
  assert(at(/reviews a year/) >= 10, 'the podcast is card ' + (at(/reviews a year/) + 1));
  assert(at(/gas plants/) >= 10, 'the 2.5-day-old story is card ' + (at(/gas plants/) + 1));
  assert(at(/limits outside research/) === 1, 'the story three outlets covered is card ' + (at(/limits outside research/) + 1) + ', not card 2');
  const news = day20();
  const server = deckOrder(JSON.parse(JSON.stringify(news)), [], NOW).map(s => s.url);
  const phone = clientRank(deckable(news), null).map(s => s.url);
  assert(server.join() === phone.join(), 'server and phone disagree on the 20 Dec rules');
});
await check('20 Dec review: cards say Opinion, Podcast or From the company', () => {
  const L = day20(), k = re => storyKind(L.find(s => re.test(s.title)));
  assert(k(/GTA VI/) === 'opinion', 'the GTA column is not marked Opinion');
  assert(k(/reviews a year/) === 'podcast', 'the podcast is not marked Podcast');
  assert(k(/smarter interfaces/) === 'company', 'the OpenAI blog post is not marked From the company');
  assert(k(/FAA whistleblower/) === '', 'plain news got a label');
  assert(/storyKind/.test(fe) && /card-kind/.test(html), 'the cards do not show the label');
});

await check('20 Dec review: a marker card after today\'s top 10, and extra reads never raise the count', () => {
  assert(/var FINCARD=\{_sub:true,_fin:true/.test(html), 'no top 10 marker card');
  assert(/You\\u2019ve read today\\u2019s top 10/.test(html), 'the marker card does not say the top 10 is done');
  assert(/function placeFinCard\(\)\{[\s\S]{0,300}n===10\)\{POOL\.splice\(i\+1,0,FINCARD\)/.test(html), 'the marker is not placed after story 10');
  assert(/placeFinCard\(\);/.test(html.slice(html.indexOf('function startWith'))), 'startWith does not place the marker');
  assert(/function newsCount\(list\)\{return list\.filter\(function\(x\)\{return x&&!x\._sub&&!x\._extra;\}\)\.length;\}/.test(html), 'the count still includes extra reads');
  assert(!/paintDayLine\(ARTICLES\.filter\(function\(x\)\{return x&&!x\._sub;\}\)\.length\)/.test(html), 'a day line still counts extra reads');
  assert(/onExtra\?'Extra read'/.test(html), 'extra reads are not labelled in the count');
  assert(/_sub&&!ARTICLES\[state\.index\]\._fin\)\{try\{sessionStorage\.setItem\('pai_asked'/.test(html), 'the marker card counts as the email ask');
  assert(/if\(state\.index>=ARTICLES\.length\)\{if\(!noMoreFetch\)fetchMore\(true\);showDone\(\);return;\}/.test(html), 'a reader who reaches the end before extras load (laptop) never gets them');
});
await check('20 Dec review: only stories with a brief join the deck as extra reads', () => {
  assert(/var fresh=add\.filter\(function\(x\)\{return !have\[x\.url\]&&\(x\.brief\|\|x\.plain\)/.test(html), 'unbriefed blog and paper items still join the deck');
  assert(/fresh\.forEach\(function\(x\)\{x\._extra=true;\}\)/.test(html), 'extras are not marked');
  assert(/kickerHTML\(a,fallback\)\{\s*var t=topicOf\(a\)\|\|fallback,k=a&&a\._extra\?'Extra read'/.test(html), 'extra cards are not labelled Extra read');
});
await check('20 Dec review: emoji and tiny icons never show as a story photo', () => {
  const m = html.match(/var TINY_IMG=(\/.*\/i);/); assert(m, 'no tiny image rule');
  const re = eval(m[1]);
  assert(re.test('https://www.marktechpost.com/wp-content/plugins/emoji/play.png'), 'an emoji folder image passes');
  assert(re.test('https://s.w.org/images/core/emoji/15.0.3/72x72/1f399.png'), 'a WordPress emoji passes');
  assert(!re.test('https://cdn.vox-cdn.com/thumbor/abc/1200x800/photo.jpg'), 'a real photo is blocked');
  assert(/if\(im\.naturalWidth&&im\.naturalWidth<TINY_W\)\{dropPic\(im\);return;\}/.test(html), 'a tiny picture that loads is still shown');
});
await check('20 Dec review: the sign-up card asks once, with one button, and skips regular readers', () => {
  assert(/if\(visitDays>=3\)isSub=true;/.test(html), 'regular readers still get the sign-up card');
  assert(/var SUB_ASK=\/\^\(email\|newsletter\)\$\/\.test\(CAME_FROM\)\?'whatsapp':'email';/.test(html), 'the ask does not follow where the reader came from');
  const card = html.slice(html.indexOf('function subCardHTML'), html.indexOf('function finCardHTML'));
  assert(!/li-follow|app-get/.test(card), 'the sign-up card still has LinkedIn or Get the app buttons');
});
await check('20 Dec review: More keeps the main items and folds the rest under Everything else', () => {
  const nav = read('pai-nav.js');
  const top = nav.slice(nav.indexOf("'<div class=\"pm-quick\">"), nav.indexOf("'<details class=\"pm-all\">"));
  ['Deep dives', 'Full website', 'pm-chips', 'pm-lang', 'data-more="saved"', 'pm-q'].forEach(w => assert(top.includes(w) || nav.slice(0, nav.indexOf("'<details")).includes(w), 'More lost ' + w));
  ['Learn AI', 'Prompt library', 'Past issues', 'Follow on WhatsApp', 'Share PromptAI', 'pm-foot'].forEach(w => assert(!top.includes(w), w + ' is still in the short part of More'));
  assert(/Everything else/.test(nav) && /'Everything else':/.test(read('pai-translate.js')), 'no Everything else row, or no Hindi label for it');
});
await check('20 Dec review: laptops list today\'s top 10 beside the card, and a click opens that card', () => {
  assert(/<aside class="desk-list" id="desk-list"/.test(html), 'no list beside the card');
  assert(/function paintDeskList\(\)\{[\s\S]{0,1500}data-jump[\s\S]{0,400}n<10/.test(html), 'the list is not today\'s top 10');
  assert(/function jumpTo\(i\)\{/.test(html) && /closest\('\[data-jump\]'\)/.test(html), 'a click in the list does nothing');
  assert(/paintDeskList\(\);/.test(html.slice(html.indexOf('function render(){'))), 'the list does not follow the card');
  assert(/<span class="desk-tag"/.test(html), 'the laptop header is not one row');
  assert(/'desk_list_jump'/.test(read('functions/api/event.js')), 'list clicks are not counted');
});
await check('20 Dec review: search answers the question first and shows whole sentences', () => {
  const p = answerPrompt('Can I use ChatGPT video on my phone', [{ title: 't', desc: 'd', src: 's' }])[1].content;
  assert(/first sentence answers the reader's question directly/.test(p) && /start with Yes or No/.test(p), 'the answer step is not told to answer first');
  const b = wholeBlurb('OpenAI added live video to ChatGPT. You can point the camera and ask about what you see. ' + 'More words follow here. '.repeat(20), 300);
  assert(/[.!?]$/.test(b) && b.length <= 300, 'the blurb ends mid-sentence: ' + b.slice(-40));
  assert(/opts\.whole \? \(firstSentence\(s\.desc\)/.test(read('pai-google-ui.js')), 'search result rows still cut the text');
});
await check('20 Dec review: one promise, the 60-second brief, everywhere', () => {
  for (const f of ['home.html', 'archive.html', 'education.html', 'glossary.html', 'pai-chrome.js']) assert(!/5 headlines, 5 good reads/.test(read(f)), f + ' still promises 5 headlines and 5 good reads');
  assert(!/5 headlines, 5 good reads/.test(read('functions/subscribe.js')), 'the welcome email still promises 5 headlines');
});

await check('20 Dec review: card look B (steady height, source below Why it matters) is on for everyone', () => {
  const h = read('index.html');
  assert(/catch\(e\)\{\}h\.classList\.add\('look-b'\);\}\)\(\);/.test(h), 'look B is not on by default');
  assert(/html\.look-b:not\(\.desk\) \.swipe-card\{height:/.test(h), 'look B has no steady card height');
  // nav review item 6 (20 Dec): look C is a trial behind ?look=c only; the topic label must not be squeezed there
  assert(/look=c\\b\/\.test\(q\)\)sessionStorage\.setItem\('pai_look','c'\)/.test(h), 'look C cannot be turned on with ?look=c');
  assert(/if\(lk==='c'\)h\.classList\.add\('look-c'\)/.test(h) && !/h\.classList\.add\('look-c'\);\}\)\(\);/.test(h), 'look C is on by default (it needs his yes first)');
  assert(/html\.look-c \.swipe-card \.card-kicker[^{]*\{flex:none;height:auto;/.test(h), 'look C still lets the topic label shrink');
  assert(/html\.look-c:not\(\.desk\) \.swipe-card\{height:auto;min-height:/.test(h), 'look C card does not grow for long stories');
  assert(/\(LOOK_B\?'':metaH\)/.test(h) && /\(LOOK_B\?metaH:''\)/.test(h), 'look B does not move the source line below the strip');
});

// ── navigation and design review (20 Dec 2026; Pradeep: "All 8") ────────────
await check('nav review 1: one set of tabs on every page, the logo opens the cards, teal buttons', () => {
  assert(/<nav class="desk-tabs" aria-label="Sections">[\s\S]{0,300}>Cards<[\s\S]{0,200}>Briefing</.test(html), 'the laptop cards page has no section tabs');
  for (const f of ['home.html', 'archive.html', 'education.html', 'glossary.html', 'prompts.html', 'methodology.html', 'pai-chrome.js']) {
    const t = read(f);
    assert(!/Swipe<\/a>/.test(t), f + ' still has the old Swipe button');
    assert(/>Cards(<|')/.test(t), f + ' has no Cards tab');
    assert(!/class="brand" href="\/home"/.test(t), f + ': the logo still opens /home');
  }
  assert(!/#full-site\{[^}]*gradient/.test(html), 'the Briefing button is still a gradient');
  assert(!/\.swipe-return\s*\{[^}]*gradient/.test(read('pai-chrome.css')), 'the Cards button is still a gradient');
});
await check('nav review 2: opening a story on /home adds a history step, so Back closes it', () => {
  const g = read('pai-google-ui.js');
  assert(/history\.pushState\(\{\s*paiModal:\s*1\s*\}/.test(g), 'openModal adds no history step');
  assert(/addEventListener\('popstate'[\s\S]{0,200}closeModal\(true\)/.test(g), 'Back does not close the story');
  assert(/openModal\(s, \{ noPush: true \}\)/.test(g), 'a shared story link adds a second history step');
});
await check('nav review 3: a headline under the cards opens that card, and the laptop list skips the top 10', () => {
  assert(/#below-fold \.ssr-headlines a[\s\S]{0,300}jumpTo\(j\)/.test(html), 'a headline click does not open its card');
  assert(/function tidyBelowHeadlines\(\)/.test(html) && /try\{tidyBelowHeadlines\(\);\}/.test(html), 'the list under the laptop cards repeats the top 10');
});
await check('nav review 4: the area under the laptop cards is full width and past issues are plain links', () => {
  assert(/html\.desk #below-fold\{width:min\(100% - 32px/.test(html), 'the area under the laptop cards is still phone width');
  assert(/html\.desk \.pi-strip\{display:grid/.test(html), 'past issues are still cut off on laptops');
  assert(!/role="listitem" href="\/issue\//.test(html) && !/id="pi-strip" role="list"/.test(html), 'past issues still read as list items, not links');
});
await check('nav review 5: More opens /home once and sits top right on every page', () => {
  const nav = read('pai-nav.js');
  const panel = nav.slice(nav.indexOf("sheet.innerHTML ="), nav.indexOf("'<details class=\"pm-all\">"));
  assert((panel.match(/href="\/home"/g) || []).length === 1, 'More still has more than one way to /home');
  assert(/classList\.add\('has-tnav'\)/.test(nav) && /pai-more-open pai-tmore/.test(nav), 'More is not in the top bar on inner pages');
});
await check('nav review 7: the top-10 done card has next steps, and the laptop list goes past card 10', () => {
  assert(/data-cardact="fin-next"/.test(html) && /data-cardact="fin-brief"/.test(html), 'the done card has no buttons');
  assert(/act==='fin-next'\)\{ev\('fin_next'\);decide\('next'\)/.test(html), 'Keep reading does not move on');
  assert(/id="desk-ol2" class="more"/.test(html) && /counter-reset:dl 10/.test(html), 'the laptop list stops at card 10');
});
await check('nav review 8: a news outlet is never "From the company", old stories stay out of the top, old why lines are plain', () => {
  assert(storyKind({ src: 'verge', kind: 'company', title: 'OpenAI model solves a maths problem', url: 'https://www.theverge.com/ai/1' }) === '', 'a Verge story is labelled From the company');
  assert(storyKind({ src: 'openai', title: 'Our new model', url: 'https://openai.com/index/x' }) === 'company', 'a company post lost its label');
  const d = 'Twelve plain words about artificial intelligence at work for every reader here today now.';
  const fresh = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(n => ({ title: 'Fresh story number ' + n + ' about a new app', url: 'https://ex.com/f' + n, src: 'tc', desc: d, ez: 4, why: 'w', ts: NOW - n * 36e5 }));
  const old = { title: 'Week old story about phones', url: 'https://ex.com/old', src: 'ars', desc: d, ez: 5, why: 'w', date: new Date(NOW - 6 * 864e5).toUTCString() };
  const out = deckOrder(JSON.parse(JSON.stringify([old].concat(fresh))), [], NOW);
  assert(out.findIndex(s => s.url === old.url) >= 10, 'a 6-day-old story with only a date is in the top 10');
  const g = read('pai-google-ui.js');
  assert(/function plainWhy\(w\)/.test(g) && /plainWhy\(hit\.why\)/.test(g), '/home still shows "This means" why lines');
  assert(/vis-img'\)\) img\.outerHTML = '<div class="vis-ph"/.test(g), 'a failed Deep dives photo leaves a broken card');
});

// ── 21 Dec 2026, Pradeep: "so many links don't work also the more option is fully changed and became buggy /
//    Also moving to full site form swipe page doesn't work" ──
await check('21 Dec: a link in More loads its page straight away (no step Back first that the app can drop)', () => {
  const nav = read('pai-nav.js');
  assert(/function leave\(href\)/.test(nav) && /if \(mine\) location\.replace\(href\)/.test(nav), 'More links do not replace the open menu with the new page');
  assert(!/close\(function \(\) \{ location\.href = href; \}\)/.test(nav), 'a More link still steps Back before loading the page');
  assert(!/close\(function \(\) \{ location\.hash = href; \}\)/.test(nav), 'a section link in More still steps Back first');
  assert(/leave\(href\);\s*\}\s*sheet\.querySelector\('form'\)/.test(nav), 'search from More still steps Back first');
});
await check('21 Dec: every inner page has the same labelled Cards and More buttons at the top', () => {
  const nav = read('pai-nav.js');
  assert(/var tBar = onSwipe \? null : document\.querySelector\('\.topbar'\)/.test(nav), 'Cards and More only show on pages with top-bar buttons');
  assert(/class="pai-tcards" href="\/">' \+ ICON\.cards \+ '<span>Cards<\/span>/.test(nav), 'the Cards button has no label');
  assert(/has-tnav \.topbar > :not\(\.brand\):not\(\.pai-tnav\)\{display:none!important\}/.test(nav), 'the rest of the top bar still crowds the phone');
  const walk = d => fs.readdirSync(d).flatMap(f => { const p = path.join(d, f); return fs.statSync(p).isDirectory() ? walk(p) : (f.endsWith('.html') ? [p] : []); });
  const missing = walk(SITE).filter(p => /<header class="topbar/.test(fs.readFileSync(p, 'utf8')) && !/pai-nav\.js/.test(fs.readFileSync(p, 'utf8'))).map(p => path.relative(SITE, p)).filter(p => !/^(widget|embed|emails)\b/.test(p));
  assert(!missing.length, 'pages with no More menu: ' + missing.slice(0, 5).join(', ') + (missing.length > 5 ? ' and ' + (missing.length - 5) + ' more' : ''));
  assert(/pai-nav\.js/.test(read('functions/lib/page.js')), 'past issues, topics and Learn pages have no More menu');
});
await check('21 Dec: Sign in in More works on pages that have no sign-in of their own', () => {
  assert(/else location\.href = '\/\?signin=1';/.test(read('pai-nav.js')), 'Sign in in More does nothing on past issues, prompts and glossary pages');
  assert(/get\('signin'\) === '1'/.test(read('pai-account.js')) && /maybeSignInFromLink\(\); \}/.test(read('pai-account.js')), 'the cards page does not open sign-in for /?signin=1');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
