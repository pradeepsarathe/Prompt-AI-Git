# Fixes — 2026-07-06 (from the July 6 Platform Review, issues #1–#10)

## Push to deploy
Copy `index.html` from this folder to the repo root of `pradeepsarathe/Prompt-AI-Git`
and push. **Then bump `sw.js` VERSION (pai-v10 → pai-v11)** — index.html is
network-first so it ships immediately, but do the bump anyway for consistency.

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
