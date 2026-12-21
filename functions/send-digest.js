// functions/send-digest.js
// Cloudflare Pages Function — builds a PromptAI briefing email
// (5 news + 5 blogs + 1 research paper) from live feeds and sends it via Resend.
//
// v2 — IMAGE-LED "Netflix-grade" briefing:
//   • Pulls a thumbnail/hero image from each feed item (media:content,
//     media:thumbnail, enclosure, <img> in content:encoded/description, etc.)
//   • Cinematic hero for the top story, poster-thumbnail cards for the rest.
//   • Always degrades gracefully to a branded gradient poster when a feed
//     gives no usable image — so the layout never looks broken.
//
// Two ways it's used:
//   1. Recurring send to ALL subscribers. While testing we run it HOURLY:
//        GET  https://promptai.in/send-digest?key=YOUR_CRON_SECRET
//      Schedule it every hour with a free scheduler (cron-job.org) or a
//      Cloudflare Worker Cron Trigger hitting this URL.  Change the frequency
//      later just by changing the schedule — no code change needed.
//   2. Single send to one new subscriber (called by subscribe.js on signup):
//        GET  https://promptai.in/send-digest?key=YOUR_CRON_SECRET&to=user@example.com
//
// Required (Pages → Settings → Functions):
//   KV binding   SUBSCRIBERS
//   Secret       RESEND_API_KEY     (from resend.com)
//   Variable     FROM_EMAIL         e.g.  PromptAI <hello@promptai.in>
//   Secret       CRON_SECRET        any long random string

// ── feed sources — single shared module (R2) ────────────────────────
import { resendFetch, mailStopped, STOPPED_MESSAGE } from './lib/mailguard.js';
import { DIGEST_NEWS_FEEDS as NEWS_FEEDS, DIGEST_BLOG_FEEDS as BLOG_FEEDS, DIGEST_PAPER_FEEDS as PAPER_FEEDS, SRC_META, STRICT_FEED_URLS } from './lib/sources.js';
import { fetchFeedItems as libFetchFeedItems, withTimeout, truncate, domainOf, unsubscribeUrl, isNotNews, cleanBlurb, isAiStory, readFeedPayload } from './lib/feedlib.js';
import { promptOfTheWeek } from './lib/promptpicks.js';

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  // ── auth ──
  // Preferred: Authorization: Bearer <CRON_SECRET> (query strings end up in
  // logs/history). ?key= still works for existing cron-job.org schedules —
  // migrate it when convenient.
  const authz = request.headers.get('Authorization') || '';
  const presentedKey = authz.startsWith('Bearer ')
    ? authz.slice(7).trim()
    : (url.searchParams.get('key') || '');
  if (!env.CRON_SECRET || presentedKey !== env.CRON_SECRET) {
    return json({ error: 'Unauthorized' }, 401);
  }
  if (!env.RESEND_API_KEY || !env.FROM_EMAIL) {
    return json({ error: 'Email not configured (RESEND_API_KEY / FROM_EMAIL)' }, 503);
  }

  // Limit guard (18 Dec 2026): once Resend has refused for the day's limit,
  // don't take a lock, list subscribers or try again until tomorrow (UTC).
  {
    const stop = await mailStopped();
    if (stop) return json({ skipped: true, reason: STOPPED_MESSAGE, stoppedAt: stop.at });
  }

  // Everything below is wrapped so a feed/Resend hiccup returns readable JSON
  // instead of an opaque Cloudflare 502.
  try {
  // ── IDEMPOTENCY GUARD (2026-07-06 fix: users got 5 identical briefings) ──
  // This function is slow (feed fetch + batch send), so cron services time
  // out and RETRY — each retry re-sent the digest to everyone. Two guards:
  //   1. sent-marker: one bulk send per day per frequency (?force=1 overrides)
  //   2. running-lock: 15-min KV lock kills rapid-fire retries even same-day
  // Single ?to= sends (new-subscriber welcome) are exempt.
  const guardFreq = (url.searchParams.get('freq') || 'all').trim().toLowerCase();
  const guardSingle = (url.searchParams.get('to') || '').trim();
  const force = url.searchParams.get('force') === '1';
  if (!guardSingle && env.SUBSCRIBERS) {
    const day = new Date().toISOString().slice(0, 10);
    const sentKey = 'meta:digestSent:' + guardFreq + ':' + day;
    const lockKey = 'meta:digestLock:' + guardFreq;
    if (!force) {
      const already = await env.SUBSCRIBERS.get(sentKey);
      if (already) return json({ skipped: true, reason: 'Already sent today (' + already + '). Add &force=1 to resend.', day });
    }
    const lock = await env.SUBSCRIBERS.get(lockKey);
    if (lock) return json({ skipped: true, reason: 'A send started ' + lock + ' and is still within the 15-min lock window (cron retry?).' });
    await env.SUBSCRIBERS.put(lockKey, new Date().toISOString(), { expirationTtl: 900 });
  }

  // ── content: 5 news + 5 blogs + 1 paper ──
  // Dec 2026: the email now carries the same lead story, "Today in 60
  // seconds" and "Why it matters" lines as the site (from the feed refresh's
  // saved payload). The direct feed pull is only a fallback when that payload
  // is missing or more than 6 hours old.
  const content = await briefingContent(env);
  if (content.news.length + content.blogs.length === 0 && !content.paper) {
    return json({ error: 'No content available right now (all feeds failed)' }, 200);
  }

  const dateStr = briefingDate();
  const headline = content.news[0]?.title || content.blogs[0]?.title || 'Latest in AI';
  const subject = briefingSubject(headline, content.news.length + content.blogs.length);

  // Sponsor box (review item 25): SPONSOR_HTML in Cloudflare settings still
  // wins; otherwise /sponsor.json, only when it says "enabled": true.
  let sponsorHtml = env.SPONSOR_HTML || '';
  if (!sponsorHtml && env.ASSETS) {
    try {
      const r = await env.ASSETS.fetch(new URL('/sponsor.json', request.url));
      if (r.ok) sponsorHtml = sponsorBoxHtml(await r.json());
    } catch (e) {}
  }
  // Editor's take (from /editors-take.json, while it is within its showDays).
  const take = await editorsTake(env, request.url);

  // ── recipients: either one ?to= address, or every subscriber ──
  const single = (url.searchParams.get('to') || '').trim().toLowerCase();
  let emails;
  if (single) {
    emails = [single];
  } else {
    if (!env.SUBSCRIBERS) return json({ error: 'No SUBSCRIBERS KV binding' }, 503);
    emails = [];
    let cursor;
    do {
      const page = await env.SUBSCRIBERS.list({ cursor, limit: 1000 });
      page.keys.forEach(k => emails.push(k.name));
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
  }
  // Never treat bookkeeping keys as subscribers: rate limits ("rl:"),
  // unconfirmed double-opt-in signups ("pending:"), ops metadata ("meta:").
  emails = emails.filter(e => e && !e.startsWith('rl:') && !e.startsWith('pending:') && !e.startsWith('meta:'));

  // ── Frequency filter (review #3/#8) ──
  //   ?freq=daily  → only subscribers who chose the daily briefing
  //   ?freq=weekly → weekly subscribers (the default for everyone who never chose)
  //   no ?freq=    → everyone (legacy behaviour; existing cron keeps working)
  // Cron setup: keep the Tuesday schedule and add &freq=weekly to it, then add
  // a daily schedule with &freq=daily.
  const wantFreq = (url.searchParams.get('freq') || '').trim().toLowerCase();
  if (!single && (wantFreq === 'daily' || wantFreq === 'weekly') && env.SUBSCRIBERS) {
    const keep = [];
    for (let i = 0; i < emails.length; i += 50) {
      const chunk = emails.slice(i, i + 50);
      const recs = await Promise.all(chunk.map(e => env.SUBSCRIBERS.get(e).catch(() => null)));
      recs.forEach((raw, k) => {
        let f = 'weekly';
        try { const d = JSON.parse(raw || '{}'); if (d.frequency === 'daily') f = 'daily'; } catch (e) {}
        if (f === wantFreq) keep.push(chunk[k]);
      });
    }
    emails = keep;
  }
  if (emails.length === 0) return json({ sent: 0, message: 'No subscribers yet' + (wantFreq ? ' for freq=' + wantFreq : '') });

  // Snapshot today's issue so it's readable (and rankable) on the web at
  // /issue/<date> — also the "read on the web" target in the email (R21/R39).
  const issueDate = new Date().toISOString().slice(0, 10);
  // The feed refresh (every 30 min) already keeps today's issue with its AI
  // summary, so only write one here when none exists yet. Overwriting it used
  // to drop the summary and the lead headline the /issues list reads.
  if (env.STATS && !single) {
    try {
      if (!(await env.STATS.get('issue:' + issueDate))) {
        const pickF = (s) => ({ title: s.title, url: s.link, desc: (s.desc || '').slice(0, 240), src: s.src, topic: '' });
        const snap = {
          date: issueDate, generatedAt: new Date().toISOString(), summary: null,
          news: content.news.map(pickF), blogs: content.blogs.map(pickF),
          paper: content.paper ? pickF(content.paper) : null,
        };
        const lead = (snap.news[0] && snap.news[0].title) || (snap.blogs[0] && snap.blogs[0].title) || '';
        await env.STATS.put('issue:' + issueDate, JSON.stringify(snap), {
          metadata: { lead: String(lead).slice(0, 140), n: snap.news.length + snap.blogs.length + (snap.paper ? 1 : 0) },
        });
      }
    } catch (e) { /* non-fatal */ }
  }

  // ── Resume a send that stopped part-way (review item 27, Dec 2026) ──
  // Resend allows 100 emails a day on the free plan, shared with welcome and
  // confirmation mails. If a batch fails (quota reached, Resend down), the day
  // used to be marked "sent" anyway, so the people in the failed batch never
  // got that day's briefing. Now the addresses already sent are kept in
  // meta:digestProgress:<freq>:<day>, the day is marked sent only when
  // everyone got it, and a later run the same day sends only to the rest.
  const progressKey = 'meta:digestProgress:' + guardFreq + ':' + issueDate;
  let alreadySent = new Set();
  if (!single && !force && env.SUBSCRIBERS) {
    try {
      const pr = JSON.parse((await env.SUBSCRIBERS.get(progressKey)) || 'null');
      if (pr && Array.isArray(pr.sent)) alreadySent = new Set(pr.sent);
    } catch (e) {}
  }
  const recipientsTotal = emails.length;
  const todo = alreadySent.size ? emails.filter(e => !alreadySent.has(e)) : emails;

  // ── send via Resend BATCH (≤100 personalized emails per request) ──
  // One HTTP request per 100 recipients keeps us under Resend's "2 requests/sec"
  // limit (the per-email loop tripped a 429). A short pause between batches
  // covers the case of >200 subscribers.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let sent = 0;
  let lastResendError = null;
  const sentNow = [];
  for (let i = 0; i < todo.length; i += 100) {
    const chunk = todo.slice(i, i + 100);
    const batch = await Promise.all(chunk.map(async (email) => {
      // HMAC-signed unsubscribe link (R17) — anyone WITHOUT the secret can
      // no longer unsubscribe arbitrary addresses.
      const unsub = await unsubscribeUrl(env, email);
      return {
        from: env.FROM_EMAIL,
        to: [email],
        subject,
        html: digestHtml({ ...content, dateStr, email, unsubUrl: unsub, issueDate, sponsorHtml, take }),
        // Plain-text alternative — HTML-only mail scores worse with spam filters.
        text: digestText({ ...content, dateStr, email, unsubUrl: unsub, issueDate, take }),
        // One-click unsubscribe — now required by Gmail/Yahoo for bulk senders and
        // a meaningful inbox-placement signal.
        headers: {
          'List-Unsubscribe': '<' + unsub + '>',
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      };
    }));
    try {
      const r = await resendFetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify(batch),
      });
      if (r.ok) { sent += chunk.length; sentNow.push(...chunk); }
      else lastResendError = (await r.text()).slice(0, 300);
    } catch (e) { lastResendError = e.message; }
    // A failed batch almost always means the daily limit was reached, so the
    // next batches would fail too: stop and leave the rest for a later run.
    if (lastResendError) break;
    if (i + 100 < todo.length) await sleep(600); // stay under 2 req/sec
  }
  const remaining = todo.length - sent;

  // ── last-run health report (read it back any time at meta:lastRun) ──
  // Surfaces silent failures: dead feeds (0 items), Resend errors, send counts.
  if (env.SUBSCRIBERS) {
    try {
      // Mark today's bulk send done so cron retries can't double-send (24h TTL).
      // Only when every recipient got today's issue.
      if (!guardSingle && remaining === 0) {
        await env.SUBSCRIBERS.put('meta:digestSent:' + guardFreq + ':' + issueDate,
          new Date().toISOString(), { expirationTtl: 60 * 60 * 24 });
      }
      // Part-way: remember who already got it, so a later run skips them.
      if (!guardSingle && sent > 0 && remaining > 0) {
        await env.SUBSCRIBERS.put(progressKey, JSON.stringify({
          at: new Date().toISOString(), sent: [...alreadySent, ...sentNow],
        }), { expirationTtl: 60 * 60 * 36 });
      }
      // A send that stopped short releases its lock, so a retry can finish it.
      if (!guardSingle && remaining > 0) {
        // (shortened to KV's 60-second minimum rather than deleted)
        try { await env.SUBSCRIBERS.put('meta:digestLock:' + guardFreq, 'released ' + new Date().toISOString(), { expirationTtl: 60 }); } catch (e) {}
      }
      await env.SUBSCRIBERS.put('meta:lastRun', JSON.stringify({
        at: new Date().toISOString(),
        recipients: recipientsTotal, alreadySent: alreadySent.size, sent, remaining, subject, lastResendError,
        counts: { news: content.news.length, blogs: content.blogs.length, paper: content.paper ? 1 : 0 },
        contentFrom: content.from || 'feeds', take: take ? take.date : null,
      }));
      // Send history for the private stats page (/dashboard, 21 Dec 2026):
      // the last 60 bulk runs, counts and headlines only (no addresses).
      // One extra write per bulk run.
      if (!guardSingle) {
        let log = [];
        try { log = JSON.parse((await env.SUBSCRIBERS.get('meta:sendLog')) || '[]') || []; } catch (e) { log = []; }
        if (!Array.isArray(log)) log = [];
        log.unshift({
          at: new Date().toISOString(), freq: guardFreq, recipients: recipientsTotal,
          alreadySent: alreadySent.size, sent, remaining, subject,
          stories: [...content.news, ...content.blogs].slice(0, 6).map(s => String(s.title || '').slice(0, 140)),
          error: lastResendError ? String(lastResendError).slice(0, 200) : null,
        });
        await env.SUBSCRIBERS.put('meta:sendLog', JSON.stringify(log.slice(0, 60)));
      }
    } catch (e) { /* non-fatal */ }
  }

  return json({ success: remaining === 0, recipients: recipientsTotal, alreadySent: alreadySent.size, sent, remaining, subject, lastResendError,
    counts: { news: content.news.length, blogs: content.blogs.length, paper: content.paper ? 1 : 0 } });
  } catch (err) {
    return json({ error: 'send-digest crashed', detail: String(err && err.message || err) }, 200);
  }
}

// Labelled sponsor box for the email, from /sponsor.json. Empty unless enabled
// and complete, so a half-filled draft never goes out.
export function sponsorBoxHtml(sp) {
  if (!sp || sp.enabled !== true) return '';
  const url = String(sp.url || '');
  if (!/^https:\/\//.test(url) || !sp.name || !sp.line || /^\[/.test(String(sp.name))) return '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8eaed;border-radius:12px;"><tr><td style="padding:16px 20px;font-family:Helvetica,Arial,sans-serif;">
    <div style="font-size:10px;letter-spacing:1.6px;text-transform:uppercase;color:#80868b;font-weight:bold;">Sponsored</div>
    <a href="${esc(url)}" style="text-decoration:none;"><div style="font-family:Georgia,serif;font-size:17px;color:#202124;margin:6px 0 4px;font-weight:bold;">${esc(String(sp.name))}</div></a>
    <div style="font-size:13.5px;line-height:1.55;color:#5f6368;">${esc(String(sp.line))}</div>
    <a href="${esc(url)}" style="display:inline-block;margin-top:9px;font-size:13px;font-weight:bold;color:#1a73e8;text-decoration:none;">${esc(String(sp.cta || 'Learn more'))} →</a>
  </td></tr></table>`;
}

// Subject line: "PromptAI, Dec 11: <top headline>, plus 9 more".
// The headline is cut at a word boundary, never mid-word.
export function briefingSubject(headline, storyCount) {
  const day = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Kolkata' });
  let h = (headline || 'Latest in AI').replace(/\s+/g, ' ').trim();
  if (h.length > 70) {
    h = h.slice(0, 70);
    const cut = h.lastIndexOf(' ');
    h = (cut > 40 ? h.slice(0, cut) : h).replace(/[\s,;:—–-]+$/, '') + '…';
  }
  const more = (storyCount || 0) - 1;
  return `PromptAI, ${day}: ${h}${more > 0 ? `, plus ${more} more` : ''}`;
}

// ── feed fetch — shared machinery lives in lib/feedlib.js (R2) ──────
// Readable source name for the email ("TechCrunch", not the feed's long title).
function sourceLabel(feed, feedTitle) {
  const d = domainOf(feed);
  const hit = Object.values(SRC_META).find(m => d === m.domain || d.endsWith('.' + m.domain) || m.domain.endsWith('.' + d));
  return hit ? hit.label : (feedTitle || d);
}
function sourceKey(feed) {
  const d = domainOf(feed);
  const hit = Object.entries(SRC_META).find(([, m]) => d === m.domain || d.endsWith('.' + m.domain) || m.domain.endsWith('.' + d));
  return hit ? hit[0] : '';
}

async function fetchFeedItems(feed, take) {
  const items = await libFetchFeedItems(feed, take);
  // The digest templates expect { title, link, desc, img, src, date }.
  // Same pick rules as the site: no share-price stories, company notices or link-only blurbs.
  // The Verge and Ars Technica must pass the stricter AI check (see sources.js).
  const strict = STRICT_FEED_URLS.has(feed);
  return items.filter(i => !isNotNews(i.title, i.desc) && (!strict || isAiStory(i.title, i.desc))).map(i => ({
    title: i.title, link: i.link,
    desc: truncate(cleanBlurb(i.desc), 160),
    img: i.img || '', date: i.date,
    src: sourceLabel(feed, i.feedTitle),
    srcKey: sourceKey(feed),
  }));
}

// (fetchDirect / fetchViaRss2json / XML + image helpers / parseFeed /
//  withTimeout all moved to functions/lib/feedlib.js — shared with /api/feeds.)

async function mergeFeeds(feeds, perFeed, total) {
  const out = [];
  const settled = await Promise.allSettled(feeds.map(f => fetchFeedItems(f, perFeed)));
  settled.forEach(s => { if (s.status === 'fulfilled') out.push(...s.value); });
  const seen = new Set();
  return out
    .filter(b => b.link && !seen.has(b.link) && seen.add(b.link))
    .sort((a, b) => b.date - a.date)
    .slice(0, total);
}

// Pull everything the briefing needs. Each section is time-boxed so one slow
// feed can never hang the whole request (which was causing 502s).
export async function fetchDigestContent() {
  const [news, blogs, papers] = await Promise.all([
    withTimeout(mergeFeeds(NEWS_FEEDS, 5, 5), 9000, []),
    withTimeout(mergeFeeds(BLOG_FEEDS, 4, 40).then(b => capPerSource(b, 2, 5)), 9000, []),
    withTimeout(mergeFeeds(PAPER_FEEDS, 4, 1), 9000, []),
  ]);
  return { news, blogs, paper: papers[0] || null, from: 'feeds' };
}

// At most `per` items from one source, `total` in all (Dec 2026: 4 of 5
// deep dives in one email came from Hugging Face).
function capPerSource(list, per, total) {
  const n = {};
  return list.filter(b => { const k = b.srcKey || b.src || ''; n[k] = (n[k] || 0) + 1; return n[k] <= per; }).slice(0, total);
}

// arXiv's RSS puts "arXiv:2612.15599v1 Announce Type: new Abstract:" in front
// of every abstract. Readers don't need that.
export function cleanPaperDesc(d) {
  return String(d || '').replace(/^\s*arXiv:\S+\s+Announce Type:\s*\S+\s+Abstract:\s*/i, '').trim();
}

// The site's own saved feed (written by the 30-minute refresh): same lead
// story, "Today in 60 seconds" bullets and "Why it matters" lines as
// promptai.in. Null when it's missing or more than 6 hours old.
export async function siteDigestContent(env) {
  if (!env || !env.STATS) return null;
  const p = await readFeedPayload(env.STATS);
  if (!p || !Array.isArray(p.news) || !p.news.length) return null;
  const age = Date.now() - Date.parse(p.generatedAt || '');
  if (!(age >= -600000 && age < 6 * 3600 * 1000)) return null;
  const pick = (s) => ({
    title: s.title, link: s.url,
    desc: truncate(cleanBlurb(s.desc || ''), 160),
    img: s.image || '', date: s.ts ? new Date(s.ts) : null,
    src: (SRC_META[s.src] && SRC_META[s.src].label) || s.src || '',
    srcKey: s.src || '', why: s.why || '',
  });
  const usable = p.news.filter(s => s && s.title && /^https:\/\//i.test(s.url || ''));
  const lead = usable.find(s => s.top) || usable[0];
  if (!lead) return null;
  const news = [lead, ...usable.filter(s => s !== lead).slice(0, 4)].map(pick);
  const blogs = capPerSource((p.blogs || []).filter(s => s && s.title && /^https:\/\//i.test(s.url || '')).map(pick), 2, 5);
  const p0 = (p.papers || []).find(x => x && x.title && x.url);
  const paper = p0 ? Object.assign(pick(p0), { desc: truncate(cleanPaperDesc(p0.desc), 220), src: 'arXiv', srcKey: 'arxiv' }) : null;
  const bullets = (p.summary && Array.isArray(p.summary.bullets) ? p.summary.bullets : []).map(b => String(b).trim()).filter(Boolean).slice(0, 5);
  return { news, blogs, paper, summary: bullets.length ? bullets : null, from: 'site' };
}

// What the briefing sends: the site's content when fresh, else the feeds.
export async function briefingContent(env) {
  let c = null;
  try { c = await siteDigestContent(env); } catch (e) { c = null; }
  return c || fetchDigestContent();
}

// The date line in the email, in India time ("Sun, 13 Dec").
export function briefingDate(d) {
  return (d || new Date()).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}

// Editor's take for the email: /editors-take.json while within showDays
// (same rule as the home page box).
export async function editorsTake(env, baseUrl) {
  if (!env || !env.ASSETS) return null;
  try {
    const r = await env.ASSETS.fetch(new URL('/editors-take.json', baseUrl || 'https://promptai.in/'));
    if (!r.ok) return null;
    const t = await r.json();
    if (!t || !t.title || !t.date || !Array.isArray(t.paras) || !t.paras.length) return null;
    const d = new Date(t.date + 'T00:00:00+05:30');
    if (isNaN(d)) return null;
    const days = (Date.now() - d.getTime()) / 864e5;
    if (days < -1 || days > (t.showDays || 4)) return null;
    return t;
  } catch (e) { return null; }
}

// Story links in the email open the story's AI summary on promptai.in; the
// original source is linked last, quietly (his ask, 13 Dec).
const STORY_HOME = 'https://promptai.in/home';
export function storyLink(b) {
  if (!b || !b.link) return STORY_HOME;
  if (!b.srcKey) return b.link;
  return STORY_HOME + '?story=' + encodeURIComponent(b.link) + '&t=' + encodeURIComponent(String(b.title || '').slice(0, 200)) + '&src=' + encodeURIComponent(b.srcKey);
}

// Back-compat helper (some callers may still import this).
export async function fetchLatestBlogs() {
  return mergeFeeds(BLOG_FEEDS, 4, 8);
}

// ── email HTML ───────────────────────────────────────────────────────
const esc = s => (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Branded gradient posters used when a feed item has no image. Deterministic
// per-index so a given slot always looks consistent.
const POSTERS = [
  ['#1a73e8', '#174ea6', '◆'], ['#0f766e', '#134e4a', '▲'], ['#8430ce', '#4c1d95', '●'],
  ['#b06000', '#7c2d12', '✦'], ['#1967d2', '#0a1628', '❖'], ['#137333', '#064e3b', '■'],
];

// A 150×96 poster cell: real feed image if present, else gradient + glyph.
// Fallback uses a SOLID bgcolor base (Gmail/Outlook ignore CSS gradients) with
// the gradient layered on top for clients that support it.
function poster(item, i) {
  if (item && item.img) {
    return `<img src="${esc(item.img)}" width="150" height="96" alt="" style="display:block;width:150px;height:96px;border-radius:10px;object-fit:cover;border:0;outline:0;background:#f1f3f4;" />`;
  }
  const [a, b, g] = POSTERS[i % POSTERS.length];
  return `<div style="width:150px;height:96px;border-radius:10px;background:${a};background-image:linear-gradient(135deg,${a},${b});text-align:center;line-height:96px;font-family:Georgia,serif;font-size:30px;color:rgba(255,255,255,0.9);">${g}</div>`;
}

// "Why it matters" line, written by AI (labelled, per the site's standards).
function whyLine(b) {
  if (!b || !b.why) return '';
  return `<div style="font-size:12.5px;line-height:1.5;color:#3c4043;margin-top:6px;"><strong style="color:#0f766e;">Why it matters:</strong> ${esc(b.why)} <span style="font-size:10px;color:#80868b;">(AI)</span></div>`;
}

function itemRow(b, i) {
  const link = storyLink(b);
  const toSummary = link !== b.link;
  return `
    <tr><td style="padding:${i === 0 ? '16' : '18'}px 36px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td width="150" valign="top" style="padding-right:16px;"><a href="${esc(link)}" style="text-decoration:none;">${poster(b, i)}</a></td>
        <td valign="top" style="font-family:Helvetica,Arial,sans-serif;">
          <a href="${esc(link)}" style="text-decoration:none;"><div style="font-family:Georgia,serif;font-size:16px;font-weight:bold;line-height:1.35;color:#202124;">${esc(b.title)}</div></a>
          <div style="font-size:13px;line-height:1.55;color:#5f6368;margin-top:5px;">${esc(b.desc)}</div>
          ${whyLine(b)}
          <div style="font-size:11px;color:#80868b;margin-top:7px;"><a href="${esc(link)}" style="color:#1a73e8;text-decoration:none;font-weight:600;">${toSummary ? 'Read the AI summary →' : 'Read →'}</a>${toSummary ? ` &nbsp;·&nbsp; <a href="${esc(b.link)}" style="color:#9aa0a6;text-decoration:none;">${esc(b.src || 'Source')} ↗</a>` : ` &nbsp;·&nbsp; ${esc(b.src)}`}</div>
        </td>
      </tr></table>
    </td></tr>`;
}

// "Today in 60 seconds": the site's AI bullets for the day.
function sixtyBlock(bullets) {
  if (!bullets || !bullets.length) return '';
  const lis = bullets.map(b => `<tr><td valign="top" style="padding:0 10px 9px 0;font-size:14px;color:#0f766e;font-weight:bold;">•</td><td style="padding:0 0 9px;font-family:Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#202124;">${esc(b)}</td></tr>`).join('');
  return `
    <tr><td style="padding:22px 36px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f0fdfa" style="background:#f0fdfa;border:1px solid #ccfbf1;border-radius:14px;"><tr><td style="padding:18px 22px 10px;font-family:Helvetica,Arial,sans-serif;">
        <div style="font-size:11px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#0f766e;margin-bottom:12px;">⚡ &nbsp;Today in 60 seconds</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${lis}</table>
        <div style="font-size:11px;line-height:1.5;color:#80868b;padding:2px 0 6px;">AI-generated from today's headlines, as are the "Why it matters" lines below. Tap any story for its full AI summary.</div>
      </td></tr></table></td></tr>`;
}

// Editor's take box (from /editors-take.json), labelled with its own note.
function takeBlock(t) {
  if (!t) return '';
  const d = new Date(t.date + 'T00:00:00+05:30');
  const when = isNaN(d) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  const dos = (Array.isArray(t.takeaways) ? t.takeaways : []).slice(0, 3).map(x => `<li style="margin:0 0 6px;">${esc(String(x))}</li>`).join('');
  return `
    <tr><td style="padding:26px 36px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f7f5f1" style="background:#f7f5f1;border-left:4px solid #0f766e;border-radius:12px;"><tr><td style="padding:20px 22px;font-family:Helvetica,Arial,sans-serif;">
        <div style="font-size:11px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#0f766e;">✍️ &nbsp;Editor's take${when ? ' · ' + esc(when) : ''}</div>
        <div style="font-family:Georgia,serif;font-size:19px;line-height:1.3;color:#1c1917;font-weight:bold;margin:9px 0 8px;">${esc(t.title)}</div>
        <div style="font-size:13.5px;line-height:1.6;color:#3c4043;">${esc(t.paras[0])}</div>
        ${dos ? `<div style="font-size:12px;font-weight:bold;color:#1c1917;margin:12px 0 6px;">What this means for you</div><ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.55;color:#3c4043;">${dos}</ul>` : ''}
        <a href="https://promptai.in/home" style="display:inline-block;margin-top:12px;color:#0f766e;text-decoration:none;font-size:13px;font-weight:bold;">Read the full take →</a>
        ${t.note ? `<div style="font-size:11px;line-height:1.5;color:#80868b;margin-top:10px;">${esc(t.note)}</div>` : ''}
      </td></tr></table></td></tr>`;
}

function sectionHeader(kicker, meta) {
  return `
    <tr><td style="padding:30px 36px 4px;font-family:Helvetica,Arial,sans-serif;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td style="font-size:11px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#1a73e8;">${kicker}</td>
        <td align="right" style="font-size:11px;color:#80868b;">${meta || ''}</td>
      </tr></table>
      <div style="height:1px;background:#e8eaed;margin-top:12px;"></div></td></tr>`;
}

export function digestHtml({ news = [], blogs = [], paper = null, summary = null, take = null, dateStr, email, unsubUrl, issueDate, sponsorHtml }) {
  const unsub = unsubUrl || ('https://promptai.in/unsubscribe?email=' + encodeURIComponent(email || ''));
  const webUrl = issueDate ? ('https://promptai.in/issue/' + issueDate) : 'https://promptai.in';

  // Top story drives the hero; the rest fill the news list.
  const hero = news[0] || blogs[0] || null;
  const newsList = news[0] ? news.slice(1) : news;

  // Gmail/Outlook-safe STACKED hero: a real <img> on top (renders everywhere),
  // headline in a clean white block beneath — matches the briefing site's lead
  // card. When the top story has no image we drop in a branded gradient band
  // with a solid bgcolor fallback (Outlook ignores CSS gradients).
  // No picture: no image band at all (it used to be an empty blue band).
  const heroLink = hero ? storyLink(hero) : '';
  const heroToSummary = hero && heroLink !== hero.link;
  const heroImage = hero && hero.img
    ? `<a href="${esc(heroLink)}" style="text-decoration:none;"><img src="${esc(hero.img)}" width="600" alt="" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:0;" /></a>`
    : '';

  const heroBlock = hero ? `
    ${heroImage ? `<tr><td style="padding:22px 0 0;font-size:0;line-height:0;" bgcolor="#f1f3f4">${heroImage}</td></tr>` : ''}
    <tr><td style="padding:24px 36px 4px;font-family:Helvetica,Arial,sans-serif;" bgcolor="#ffffff">
      <div style="display:inline-block;background:#e8f0fe;color:#1967d2;font-size:10px;font-weight:bold;letter-spacing:1.6px;text-transform:uppercase;padding:6px 11px;border-radius:6px;">★ Today's top story</div>
      <a href="${esc(heroLink)}" style="text-decoration:none;"><div style="font-family:Georgia,serif;font-size:26px;line-height:1.22;color:#202124;margin:14px 0 8px;font-weight:bold;">${esc(hero.title)}</div></a>
      <div style="font-size:13.5px;line-height:1.6;color:#5f6368;">${esc(hero.desc)}</div>
      ${whyLine(hero)}
      <div style="margin-top:16px;">
        <a href="${esc(heroLink)}" style="font-family:Helvetica,Arial,sans-serif;font-size:13px;font-weight:bold;color:#ffffff;text-decoration:none;background:#1a73e8;padding:11px 20px;border-radius:8px;display:inline-block;">${heroToSummary ? 'Read the AI summary →' : 'Read it on ' + esc(hero.src || 'the source') + ' →'}</a>
      </div>
      ${heroToSummary ? `<div style="font-size:11px;color:#9aa0a6;margin-top:10px;">Original story at <a href="${esc(hero.link)}" style="color:#9aa0a6;text-decoration:underline;">${esc(hero.src || 'the source')}</a> ↗</div>` : ''}
    </td></tr>` : '';

  const newsRows = newsList.map((b, i) => itemRow(b, i)).join('');
  const blogRows = blogs.map((b, i) => itemRow(b, i)).join('');

  const paperBlock = paper ? `
    <tr><td style="padding:30px 36px 6px;font-family:Helvetica,Arial,sans-serif;">
      <div style="font-size:11px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#1a73e8;">📄 &nbsp;Research Paper of the Day</div></td></tr>
    <tr><td style="padding:8px 36px 4px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#e8f0fe" style="background:#e8f0fe;border:1px solid #d2e3fc;border-radius:14px;">
        <tr><td style="padding:22px 24px;font-family:Helvetica,Arial,sans-serif;">
          <div style="font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#1967d2;font-weight:bold;margin-bottom:8px;">${esc(paper.src || 'arXiv')}</div>
          <a href="${esc(storyLink(paper))}" style="text-decoration:none;"><div style="font-family:Georgia,serif;font-size:19px;line-height:1.3;color:#202124;margin-bottom:8px;">${esc(paper.title)}</div></a>
          <div style="font-size:13.5px;line-height:1.6;color:#5f6368;margin-bottom:14px;">${esc(truncate(cleanPaperDesc(paper.desc), 220))}</div>
          ${storyLink(paper) !== paper.link
            ? `<a href="${esc(storyLink(paper))}" style="font-size:13px;font-weight:bold;color:#1a73e8;text-decoration:none;">Read the AI summary →</a> &nbsp;<a href="${esc(paper.link)}" style="font-size:11px;color:#9aa0a6;text-decoration:none;">Paper on ${esc(paper.src || 'arXiv')} ↗</a>`
            : `<a href="${esc(paper.link)}" style="font-size:13px;font-weight:bold;color:#1a73e8;text-decoration:none;">Read the paper →</a>`}
        </td></tr>
      </table></td></tr>` : '';

  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/><meta name="x-apple-disable-message-reformatting"/><!--[if mso]><style>* { font-family: Helvetica, Arial, sans-serif !important; }</style><![endif]--></head>
  <body style="margin:0;padding:0;background:#f1f3f4;-webkit-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;height:0;width:0;">The 60-second AI brief for working professionals: today's top AI story, 5 headlines, one new paper and a prompt to try.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f3f4;"><tr><td align="center" style="padding:28px 14px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e8eaed;">

    <tr><td style="padding:22px 36px;border-bottom:1px solid #e8eaed;" bgcolor="#ffffff">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td style="font-family:Georgia,serif;font-size:19px;font-weight:bold;color:#202124;"><span style="display:inline-block;width:9px;height:9px;background:#1a73e8;border-radius:50%;margin-right:9px;vertical-align:middle;"></span>Prompt<span style="color:#1a73e8;">AI</span></td>
        <td align="right" style="font-family:Helvetica,Arial,sans-serif;font-size:10px;letter-spacing:1.8px;text-transform:uppercase;color:#80868b;">The Briefing · ${esc(dateStr) || ''}</td>
      </tr></table>
      <div style="font-family:Helvetica,Arial,sans-serif;font-size:12.5px;color:#5f6368;padding-top:8px;">The 60-second AI brief for working professionals.</div></td></tr>

    ${sixtyBlock(summary)}
    ${heroBlock}
    ${sponsorHtml ? `<tr><td style="padding:18px 36px 0;">${sponsorHtml}</td></tr>` : ''}
    ${newsRows ? sectionHeader('📰 &nbsp;Top AI News', `${newsList.length} stories`) + newsRows : ''}
    ${takeBlock(take)}
    ${blogRows ? sectionHeader('✍️ &nbsp;Blogs &amp; Deep Dives', 'Hand-picked') + blogRows : ''}
    ${paperBlock}

    ${(() => { const p = promptOfTheWeek(); return `
    <tr><td style="padding:26px 36px 4px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e8f0fe;border-radius:14px;"><tr>
        <td style="padding:20px 24px;font-family:Helvetica,Arial,sans-serif;">
          <div style="font-size:10px;letter-spacing:1.8px;text-transform:uppercase;color:#1a73e8;font-weight:bold;">🧰 &nbsp;Prompt of the week</div>
          <div style="font-family:Georgia,serif;font-size:19px;color:#202124;margin:7px 0 5px;">${esc(p.title)}</div>
          <div style="font-size:13.5px;line-height:1.6;color:#5f6368;">${esc(p.hook)}</div>
          <a href="https://promptai.in/prompt/${p.slug}" style="display:inline-block;margin-top:11px;color:#1a73e8;text-decoration:none;font-size:13px;font-weight:bold;">Copy this prompt →</a>
        </td>
      </tr></table></td></tr>`; })()}

    <tr><td align="center" style="padding:30px 36px 6px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#1a73e8;border-radius:10px;">
        <a href="https://promptai.in" style="display:inline-block;padding:15px 32px;font-family:Helvetica,Arial,sans-serif;font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none;">Open the live feed →</a>
      </td></tr></table></td></tr>
    <tr><td align="center" style="padding:12px 36px 4px;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#80868b;">The live site updates through the day, between briefings.</td></tr>

    <tr><td align="center" style="padding:18px 36px 0;font-family:Helvetica,Arial,sans-serif;font-size:12.5px;line-height:1.7;color:#5f6368;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e6f4ea;border-radius:12px;margin-bottom:14px;"><tr><td align="center" style="padding:16px 20px;font-family:Helvetica,Arial,sans-serif;font-size:13.5px;line-height:1.6;color:#202124;">
        <strong>Know a colleague who should read this?</strong><br/>Forward this email to them, or <a href="https://wa.me/?text=${encodeURIComponent('The 60-second AI brief for working professionals, free every day: https://promptai.in')}" style="color:#0a7d4f;text-decoration:none;font-weight:bold;">share PromptAI on WhatsApp →</a>
      </td></tr></table>
      📨 <strong>Forwarded this email?</strong> <a href="https://promptai.in/#newsletter" style="color:#1a73e8;text-decoration:none;font-weight:bold;">Get your own copy free →</a><br/>
      Found it useful? <a href="https://twitter.com/intent/tweet?url=${encodeURIComponent(webUrl)}&text=${encodeURIComponent("Today's AI briefing from @promptai_in")}" style="color:#1a73e8;text-decoration:none;font-weight:bold;">Share it on 𝕏</a> &nbsp;·&nbsp; <a href="${esc(webUrl)}" style="color:#1a73e8;text-decoration:none;font-weight:bold;">Read this issue on the web</a></td></tr>

    <tr><td align="center" style="padding:20px 36px 0;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#0a7d4f;border-radius:20px;">
        <a href="https://whatsapp.com/channel/0029Vb9aUVKHFxOxD51SiZ2s" style="display:inline-block;padding:11px 22px;font-family:Helvetica,Arial,sans-serif;font-size:13px;font-weight:bold;color:#ffffff;text-decoration:none;">Follow on WhatsApp →</a>
      </td><td width="10" style="width:10px;"></td><td style="background:#0a66c2;border-radius:20px;">
        <a href="https://www.linkedin.com/company/promptai-in" style="display:inline-block;padding:11px 22px;font-family:Helvetica,Arial,sans-serif;font-size:13px;font-weight:bold;color:#ffffff;text-decoration:none;">Follow on LinkedIn →</a>
      </td></tr></table>
      <div style="font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#80868b;padding-top:7px;">The 60-second AI brief, once a day, on WhatsApp and LinkedIn.</div></td></tr>

    <tr><td align="center" style="padding:14px 36px 0;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:#0f766e;border-radius:20px;">
        <a href="https://promptai.in/app?utm_source=email&amp;utm_medium=email&amp;utm_campaign=daily_brief" style="display:inline-block;padding:11px 22px;font-family:Helvetica,Arial,sans-serif;font-size:13px;font-weight:bold;color:#ffffff;text-decoration:none;">📲 Install the PromptAI app →</a>
      </td></tr></table>
      <div style="font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#80868b;padding-top:7px;">Free. Today's brief in one tap from your home screen.</div></td></tr>

    <tr><td align="center" style="padding:18px 36px 0;font-family:Helvetica,Arial,sans-serif;font-size:12px;color:#5f6368;">
      <a href="https://promptai.in/#news" style="color:#1a73e8;text-decoration:none;font-weight:bold;">News</a> &nbsp;·&nbsp;
      <a href="https://promptai.in/#research" style="color:#1a73e8;text-decoration:none;font-weight:bold;">Research</a> &nbsp;·&nbsp;
      <a href="https://promptai.in/education.html" style="color:#1a73e8;text-decoration:none;font-weight:bold;">Learn AI</a> &nbsp;·&nbsp;
      <a href="https://promptai.in/archive.html" style="color:#1a73e8;text-decoration:none;font-weight:bold;">Archive</a></td></tr>

    <tr><td style="padding:26px 36px 30px;border-top:1px solid #e8eaed;font-family:Helvetica,Arial,sans-serif;font-size:12px;line-height:1.7;color:#80868b;text-align:center;">
      <div style="font-family:Georgia,serif;font-size:15px;color:#202124;margin-bottom:6px;">PromptAI</div>
      You're getting this because you subscribed at promptai.in.<br/>
      <a href="${unsub}" style="color:#1a73e8;text-decoration:underline;">Unsubscribe</a> &nbsp;·&nbsp; <a href="${esc(webUrl)}" style="color:#1a73e8;text-decoration:underline;">Read on the web</a></td></tr>

  </table>
  <div style="font-family:Helvetica,Arial,sans-serif;font-size:11px;color:#9aa0a6;padding:16px 0 0;">© 2026 PromptAI · promptai.in</div>
  </td></tr></table>${email ? `<img src="https://promptai.in/e/open?e=${encodeURIComponent(email)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0;overflow:hidden;" />` : ''}</body></html>`;
}

// ── plain-text alternative ───────────────────────────────────────────
// A readable text/plain version of the briefing. Sent alongside the HTML so
// spam filters see a multipart message (HTML-only mail is penalised) and
// text-only / accessibility clients still get the full content.
export function digestText({ news = [], blogs = [], paper = null, summary = null, take = null, dateStr, email, unsubUrl, issueDate }) {
  const unsub = unsubUrl || ('https://promptai.in/unsubscribe?email=' + encodeURIComponent(email || ''));
  const webUrl = issueDate ? ('https://promptai.in/issue/' + issueDate) : 'https://promptai.in';
  const hero = news[0] || blogs[0] || null;
  const newsList = news[0] ? news.slice(1) : news;
  const lines = [];
  lines.push('PROMPTAI — THE BRIEFING' + (dateStr ? ' \u00b7 ' + dateStr : ''));
  lines.push('====================================');
  lines.push('');
  if (summary && summary.length) {
    lines.push('TODAY IN 60 SECONDS');
    summary.forEach(b => lines.push('* ' + b));
    lines.push('(AI-generated from today\'s headlines, as are the "Why it matters" lines below.)');
    lines.push('');
  }
  const links = (b, pad) => {
    const l = storyLink(b);
    if (l !== b.link) { lines.push(pad + 'AI summary: ' + l); lines.push(pad + 'Original' + (b.src ? ' (' + b.src + ')' : '') + ': ' + b.link); }
    else lines.push(pad + b.link + (b.src ? '  (' + b.src + ')' : ''));
  };
  if (hero) {
    lines.push("TODAY'S TOP STORY");
    lines.push(hero.title);
    if (hero.desc) lines.push(hero.desc);
    if (hero.why) lines.push('Why it matters (AI): ' + hero.why);
    links(hero, '');
    lines.push('');
  }
  const block = (label, items) => {
    if (!items || !items.length) return;
    lines.push(label);
    lines.push('------------------------------------');
    items.forEach((b) => {
      lines.push('* ' + b.title);
      if (b.why) lines.push('  Why it matters (AI): ' + b.why);
      links(b, '  ');
    });
    lines.push('');
  };
  block('TOP AI NEWS', newsList);
  if (take) {
    lines.push("EDITOR'S TAKE");
    lines.push('------------------------------------');
    lines.push(take.title);
    lines.push(take.paras[0]);
    (Array.isArray(take.takeaways) ? take.takeaways : []).slice(0, 3).forEach(x => lines.push('- ' + x));
    lines.push('Read the full take: https://promptai.in/home');
    if (take.note) lines.push(take.note);
    lines.push('');
  }
  block('BLOGS & DEEP DIVES', blogs);
  if (paper) {
    lines.push('RESEARCH PAPER OF THE DAY');
    lines.push('------------------------------------');
    lines.push(paper.title);
    const pd = truncate(cleanPaperDesc(paper.desc), 220);
    if (pd) lines.push(pd);
    links(paper, '');
    lines.push('');
  }
  const potw = promptOfTheWeek();
  lines.push('PROMPT OF THE WEEK');
  lines.push('------------------------------------');
  lines.push(potw.title + ' — ' + potw.hook);
  lines.push('Copy it: https://promptai.in/prompt/' + potw.slug);
  lines.push('');
  lines.push('Open the live feed: https://promptai.in');
  lines.push('Read this issue on the web: ' + webUrl);
  lines.push('Know a colleague who should read this? Forward this email to them.');
  lines.push('Forwarded this? Get your own copy: https://promptai.in/#newsletter');
  lines.push('Follow PromptAI on WhatsApp: https://whatsapp.com/channel/0029Vb9aUVKHFxOxD51SiZ2s');
  lines.push('Follow PromptAI on LinkedIn: https://www.linkedin.com/company/promptai-in');
  lines.push('Install the PromptAI app (free): https://promptai.in/app?utm_source=email&utm_medium=email&utm_campaign=daily_brief');
  lines.push('');
  lines.push("You're getting this because you subscribed at promptai.in.");
  lines.push('Unsubscribe: ' + unsub);
  return lines.join('\n');
}

// Back-compat alias for older imports.
export const blogDigestHtml = ({ blogs, dateStr, email }) => digestHtml({ blogs, dateStr, email });

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });
}
