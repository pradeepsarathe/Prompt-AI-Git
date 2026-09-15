# Push set — 2026-09-15 (R44)

Copy the CONTENTS of this folder to the repo root of
`pradeepsarathe/Prompt-AI-Git` (branch `main`), preserving paths.
Cloudflare Pages auto-deploys on push.

## Files (9)
NEW
- pai-playground.js
- functions/api/run-prompt.js

MODIFIED
- index.html                     (why panel, +N sources chip, also-covered-by, desktop swipe copy)
- functions/lib/feedlib.js       (aiWhyItMatters, attachWhy, clusterStories)
- functions/api/feeds.js         (reattach cached whys on background rebuild)
- functions/api/refresh-feeds.js (8 fresh whys per cron tick)
- pai-chrome.js                  (loads pai-playground.js on prompt pages only)
- sw.js                          (VERSION -> pai-v26, precache /pai-playground.js)
- NEXT_SESSION.md                (current state; NOTE: older history trimmed vs git)

NOT in this set (verified identical to git): pai-chrome.css, pai-google-ui.js, home.html

## No infra changes
No new KV namespaces, env vars, cron triggers or services.
Uses the existing Workers AI binding + STATS KV + CRON_SECRET.

## Verify after deploy
1. /api/refresh-feeds?key=CRON_SECRET  -> why:{made,reused} non-zero
2. /api/feeds                          -> top stories carry `why`; repeats carry `also`
3. /                                   -> card shows "Why it matters" + "+N sources"; reader shows both
4. /prompt/honest-summarizer           -> "Try it here" runs; 13th run in an hour returns the friendly 429
