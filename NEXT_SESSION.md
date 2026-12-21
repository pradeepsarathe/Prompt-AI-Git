# NEXT SESSION

## Private stats page (21 Dec 2026)
- https://promptai.in/dashboard (data: /dashboard-data, Bearer password). Password = DASHBOARD_KEY
  (Cloudflare Pages setting, Pradeep set it 21 Dec), else CRON_SECRET. Never write the password in the repo:
  the repo is public.
- Traffic counters: functions/lib/traffic.js, edge-cache buffer saved to STATS `d:YYYY-MM-DD` at most every
  6 h per data centre. Bots are told apart by user agent only. Daily send log: SUBSCRIBERS `meta:sendLog`.

## State (2026-08-19) — R44: why-it-matters, story clustering, prompt playground
Three AI features, all on the EXISTING Workers AI + STATS KV bindings. No new
services, no new env vars, no new cron. Working tree only — push to deploy.

### 1. "Why it matters" (generated at cron time, not per reader)
- `functions/lib/feedlib.js` — `aiWhyItMatters()` writes ONE ≤28-word sentence on
  the consequence (returns null on a `SKIP` reply or an off-length answer, so a
  thin RSS blurb never produces filler). `attachWhy(env, kv, payload, cap)` walks
  the top 14 stories: cached whys are free KV reads, at most `cap` fresh
  generations per run, each cached 30 days under `why:<urlhash>`.
- `functions/api/refresh-feeds.js` — 8 fresh per cron tick; reported in the JSON
  response and the `meta:feedsLastRun` health breadcrumb. `why` also rides into
  the daily `issue:<date>` snapshot.
- `functions/api/feeds.js` — background rebuild reattaches cached whys + 3 fresh,
  so a late cron doesn't leave the deck bare.
- `index.html` — `.card-why` panel under the headline on every swipe card,
  `.r-why` block in the reader. Renders only when the field exists.

### 2. Story clustering / dedupe
- `functions/lib/feedlib.js` — `clusterStories()` groups headlines by token
  overlap (≥0.62, min 4 significant tokens), keeps the freshest as the lead,
  hangs the rest off it as `also: [{src,url,title}]`, and lifts a missing image
  or a substantially longer desc from a duplicate. Applied to news AND blogs
  inside `buildFeedPayload`, so `/api/feeds`, the archive, the issue pages and
  the Android app all inherit it.
- `index.html` — `+N sources` chip in the card tag row, "Also covered by" links
  in the reader.

### 3. Prompt playground (the 50 prompt pages now RUN)
- `functions/api/run-prompt.js` (NEW) — POST `{prompt, input, slug}` → Workers AI.
  Uncacheable by nature, so it's the strictest endpoint we have: 12 runs per IP
  per hour and it fails CLOSED if the KV limiter is unavailable.
- `pai-playground.js` (NEW) — self-wiring panel inserted after `.p-box` on any
  page with `#prompt-text`. Parses the `[BRACKETED]` placeholders into up to 3
  labelled textareas, substitutes them, shows the result with a copy button and
  an honest "small free model — check anything factual" disclosure.
- `pai-chrome.js` — appends a loader that pulls `pai-playground.js` in only on
  pages that have a prompt, resolving the path from its own `<script src>`.
  **Zero edits to the 50 prompt HTML files.**
- `sw.js` → **pai-v26** + `/pai-playground.js` precached (REQUIRED — cached JS
  changed).

### ⚠️ `index.html` in this working tree is AHEAD of git
The local file carries unpushed work from an earlier session (desktop swipe
affordances: "Drag left or press ←", "Z to undo" hint copy) that is NOT in
`pradeepsarathe/Prompt-AI-Git@main`. The R44 edits above were applied on TOP of
that local file, so pushing `index.html` ships both. Do not overwrite it from git.

### Verify after push
1. `/api/refresh-feeds?key=CRON_SECRET` → `why:{made,reused}` non-zero.
2. `/api/feeds` → top stories carry `why`, repeated stories carry `also`.
3. `/` → card shows "Why it matters" + `+N sources`; reader shows both.
4. `/prompt/honest-summarizer` → "Try it here" panel runs; 13th run in an hour
   returns the friendly 429 copy.

### Not done / follow-ups
- **`home.html` + `pai-google-ui.js` don't show `why` or `also` yet** — the
  full-site card renderer and story modal are in the 75KB UI engine and want
  their own pass. The data is already in the payload.
- Android app (`app-native/`) can drop the RSS fallback in favour of `why` +
  `also` whenever you want.
- Still open from the AI-features list: auto-growing glossary, listen-to-the-
  briefing (browser TTS), Ask-the-archive + semantic search (needs Vectorize),
  prompt critic, server-side Hindi summaries.

## Play Store (app-native/) — unchanged blockers
$25 Play Console account + ID verification · icon at 512/1024px · Google OAuth
client IDs into `app.json` · first AAB uploaded manually · 12 testers for 14 days
(start this the day you upload — it's the long pole).

## Earlier state (2026-08-08) — Android app: real summaries
`src/api.js` `toSixtyWords()` (whole-sentence card text) + `fetchSummary()`
against `/api/summarize` with an AsyncStorage mirror; `StoryScreen` shows the
~400-word summary with a loading state and AI disclosure, falls back to RSS text,
and the placeholder "WHY IT MATTERS" panel is gone.

## Earlier state (2026-06-15, latest 3) — Daily-default subscribe + 15-task front-end batch
Two pieces this session, all client-side (working tree only — push to deploy).

### A. Subscribe = Daily-first, identical on every page
Reported: subscribe control looked different across pages; wanted Daily default,
Weekly optional. Fixes:
- `index.html` (home top popover + "The Briefing" rail) reordered to **Daily
  checked first**, Weekly second; `pai-google-ui.js` submit fallbacks → `daily`.
- `pai-chrome.css` gained the missing `.news-promo .freq-row` white-on-blue
  treatment (was making the Weekly pill look broken on the blue rail panel).
- `education.html`/`archive.html` rail forms carry the Daily/Weekly control inline.
- `pai-chrome.js` `ensureSubMenu()` now **rebuilds ANY legacy popover** to the
  canonical daily-first markup unless Daily is already the checked default.

### B. 15 self-contained improvements (verified in preview)
Archive `?q=`/`?type=` deep-links · back-to-top · `theme-color` synced to theme ·
print stylesheet · prompts + glossary live search · unified footer ·
`aria-current` on the active tab · archive result count + clear-filters ·
prompts `?cat=` deep-link · sw precache additions · site-wide smooth scroll ·
404 quick-links. Bumped `sw.js` → `pai-v10` at the time.

## Older history
Retention & a11y batch (recently-read rail, For-you refresh, `/` focuses search,
skip links) · R34 funnel + Learn paths + CSP Report-Only · R33 welcome series +
win-back · R32 growth pack (50 prompts, Hindi hub, llms.txt).

## Remaining code blocks (need keys/binaries or deep UI work)
- CSP **enforce** + HttpOnly cookie sessions (refactor inline handlers first)
- Web push (needs VAPID keys)
- Self-hosted fonts (needs font binaries)
- D1 migration (long-term)
