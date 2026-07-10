# PromptAI fixes — 2026-07-09

## Push to deploy
Push **pai-google-ui.js**, **home.html**, **index.html** and
**functions/weekly-report.js** to the repo root of
`pradeepsarathe/Prompt-AI-Git`, then bump `sw.js` VERSION (cached static assets
— bump is REQUIRED).

All other files in this folder (home.html, pai-chrome.*, pai-feed-engine.js,
pai-account.js, pai-metrics.js, pai-translate.js) are UNCHANGED repo copies,
included only so the preview runs. Do not push them.

## What changed — Task #1: site-wide search
Search previously covered only the live feed (news, papers, blogs) + tools.
It now also covers everything the site publishes as static pages:

- 50 prompt-library pages (`/prompt/<slug>`)
- 16 glossary terms (`/glossary/<slug>`)
- 3 Learn AI paths (`/learn/<slug>`)
- key pages (prompt library, glossary, Learn AI, archive, methodology)

Implementation: a compact `SITE_INDEX` inside pai-google-ui.js + `siteHits()`
scorer (same title>desc AND-semantics as feed search). Results render as a new
"On PromptAI — prompts, glossary & guides" group at the top of search results,
and the top 2 site hits appear in the autocomplete dropdown with a kind badge.

NOTE: SITE_INDEX is generated from functions/lib/promptslugs.js — when prompts
are added, add them here too (or regenerate).

## What changed — Task #8: "Most read today"
Surfaces what readers actually opened (bumpReadCount → /stats popular map):
- **home.html + pai-google-ui.js**: new right-rail panel under "Trending now"
  (top 5 by real read count, with counts). Hidden until ≥3 stories in the
  current feed have reads — no data slop on a fresh deploy.
- **index.html (swipe deck)**: second card on the done screen, top 4 most-read
  matched against today's pool; taps open the in-app reader. Same ≥3 rule.

## What changed — Task #7: growth funnel in the weekly report
functions/weekly-report.js now reports the full funnel instead of just modal
opens: visitors → modal opens (% of visitors) → submits → confirmed this week
(% of submits), plus list health: active · awaiting confirmation · engaged
(opened ≥1 briefing, from e/open.js's rec.opens) with a retained %.
One extra pass reads subscriber records in chunks of 50 — fine up to a few
thousand subscribers.

