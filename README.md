# Fixes — 2026-07-06 (from the July 6 Platform Review, issues #1–#10)

## Push to deploy
Copy these files to the repo root of `pradeepsarathe/Prompt-AI-Git` and push:
- `index.html` — all deck changes (see below)
- `pai-google-ui.js` — theme default fix: homepage booted with `auto` while every
  other page defaulted to `slate`, so the homepage sometimes looked different.
  Now `slate` everywhere; a user's theme choice (`pai_theme`) already applies site-wide.
- `functions/lib/feedlib.js` — **stale-content fix**: the server aggregator took
  each feed's latest N items regardless of date, so dormant sources pushed
  months-old posts ("170 days ago") into the site. Now filters news to ≤30 days
  and blogs to ≤90 days, and drops undated items. Takes effect on the next
  /api/refresh-feeds cron run (≤30 min); old items also age out of the archive's
  hot window naturally.
- `functions/send-digest.js` — **duplicate-email fix** (5× identical Monday
  digests): the send is slow, so cron services time out and RETRY, and every
  retry re-sent to all subscribers. Two guards added:
  1. per-day sent-marker in KV (`meta:digestSent:<freq>:<date>`, 24h TTL) —
     second call the same day returns `{skipped:true}`; override with `&force=1`
  2. 15-min running-lock (`meta:digestLock:<freq>`) — kills rapid-fire retries
     even before the first send finishes. Single `?to=` welcome sends exempt.
  ALSO: in cron-job.org, open the digest job → disable auto-retry and raise the
  timeout to max — the guards make retries harmless but the setting is the cause.
(`pai-feed-engine.js`, `pai-account.js`, `home.html`, `pai-chrome.js/.css` in this
folder are UNCHANGED repo copies, included only so the preview runs — no need to push.)
**Then bump `sw.js` VERSION (pai-v10 → pai-v11)** — pai-google-ui.js is a cached
static asset, so the bump is REQUIRED for returning users to get the theme fix.

## What changed in index.html
1. **SSR headlines now VISIBLE below the deck** (review #1 + SEO cloaking risk).
   `body` no longer `overflow:hidden`; the old off-screen `#ssr-home` aside is now a
   styled, scrollable `#below-fold` section: middleware-injected headlines +
   "Today in 60 seconds" + a site nav (Full site / Prompts / Learn / Glossary /
   Archive / Issues / Editorial standards / Privacy). Fixes desktop dead-end AND
   removes the hidden-text pattern.
2. **Third-party proxy scraping removed** (review #3). `fetchArticle` now fetches
   only through your own `/rss-proxy` (domain allow-list from `lib/sources.js`).
   allorigins.win / corsproxy.io are gone. Non-allow-listed articles gracefully
   fall back to "Read full article" (original site). Consider whether you want
   inline full-text at all long-term (500-word republication — legal review).
3. **In-deck subscribe card at position ~7** (review #4/#7 — conversion at the
   moment of highest engagement). Daily-default, double opt-in via existing
   `/subscribe`; fires `subscribe_click` / `subscribe_success` events (already on
   the /metrics funnel); sets `pai_subscribed` so subscribers never see it again;
   swipe past it works; typing in the email field never triggers a drag.
4. **"Sign in to sync saves"** ghost button on the done overlay (review #7 —
   activates the dormant account system at the loss-aversion moment).
5. **"Start over" now confirms** before wiping the day's progress (UX papercut).
6. **Progress bar a11y**: `role=progressbar` + `aria-valuenow` + "Card X of N"
   label (review #10-a11y). Keyboard bindings (←/→/Enter/Z) already existed.
7. **Account in the deck app bar**: signed out → person icon; signed in → avatar
   with your initial. Clicking opens the REAL account sheet in-page (sign in /
   create account / reset / saved-data lists) via `pai-account.js` + the sheet
   markup/styles now included in index.html — no more bouncing to the full site.
8. **Default 90% zoom** on the deck (`zoom:.9` on body) — denser layout, app
   still fills the viewport (dvh is unaffected by zoom).

## Already fixed in the repo (no change needed)
- `/metrics` already accepts `Authorization: Bearer <CRON_SECRET>` — stop using
  `?key=` in URLs; it still works but leaks into logs/history.
- `/metrics` already shows a subscribe funnel (review #10 partially done).

## Do manually (no code)
- **Repo hygiene (review #9):** these are deployed publicly and shouldn't be:
  `git rm -r uploads/ screenshots/ emails/img/hero-gap.png` and the working
  notes if you don't want them public: `PUSH_THESE.md DEPLOY_NOTES.md CHANGES.md
  ACTIONS_REQUIRED.md READ_ME_FIRST.md "PromptAI Full Platform Review - June 14.html"`.
  Keep NEXT_SESSION.md if you rely on it, but know it's world-readable.

## Deferred (strategic — need their own sessions / decisions)
- #2 Editorial voice: signed daily 60-second take (product decision + writing).
- #5 Unified /search endpoint + results page + autocomplete.
- #6 Inline-handler refactor → CSP enforce → HttpOnly cookie sessions.
- #8 Learn AI v2 (levels, progress via the unused `learning` account field).
- #1 (full) One-homepage consolidation: 301 swipe.html / promptai_google.html,
  unify theme between deck and home.html.
