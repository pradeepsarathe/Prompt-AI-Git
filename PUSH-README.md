# PromptAI — 2026-12-11 · Swipe homepage end screen + past issues, laptop homepage, language switch, Contact us

Copy everything in this folder (except PUSH-README.md, CHANGES.diff, FILES.txt) into the root of
`pradeepsarathe/Prompt-AI-Git` at the SAME paths, commit, push to `main`. The full list is in FILES.txt.
Built on git commit `1ad8d09`. Includes everything from the earlier 2026-12-11 bundles.

## New in this round (swipe homepage only — the full site is unchanged)
| File | Change |
|---|---|
| `index.html` | **End screen redesign** ("That's today's briefing"): stats (stories seen / saved / day streak), "Keep going · N more stories", links (saved stories, start over, full site), **Missed a day? Catch up** (last 3 issues, read ticks), Tomorrow's briefing signup (hidden for subscribers), Most read today (3), "How was today's briefing?" 👍/👎, About PromptAI + Contact us, Share today's briefing. Scrolls as one page; fixes the misaligned "Load more" button and the boxes-inside-boxes scrolling |
| `index.html` | **Past issues strip** under the deck: last 7 days with lead headline and read ticks, "All issues →" |
| `functions/api/issues-recent.js` | **NEW.** Read-only: last few `issue:<date>` snapshots → `{date, count, lead}`; cached 10 min |
| `functions/stats.js` | Counts `brief_up` / `brief_down` (the 👍/👎) |

## Earlier today (also in this bundle)
- **About PromptAI + Contact us:** `contact.html` (**NEW**), `functions/api/contact.js` (**NEW**), footer "Contact us" on 77 pages
  + `functions/lib/page.js`, About blocks on `home.html` / `archive.html` / `education.html` (+ phone version), `pai-chrome.css`,
  `functions/sitemap.js`.
- **Language switch:** `pai-lang.js` (**NEW**), `pai-chrome.js`, script line in `home.html`, `methodology.html`, `privacy.html`,
  `terms.html`, `404.html`, `functions/lib/page.js`; `_headers` allows `translate.googleapis.com`.
- **Laptop homepage:** one card, Skip / Undo / Read / Save below, ‹ Previous / Next › on hover, trackpad swipe, J/S/K keys.
- `sw.js`: `pai-v26` → `pai-v27`.

No new secrets. Optional: `CONTACT_EMAIL` env var to send contact messages to another inbox.

## Verify after deploy
1. promptai.in → swipe through every card → "That's today's briefing" screen with stats and Keep going.
2. Missed a day? shows the last 3 issues (needs the refresh job to have run on earlier days).
3. Scroll below the deck → Past issues strip → a card opens /issue/<date>.
4. 👍 or 👎 → thanks message; 👎 links to /contact.html?topic=feedback.
5. https://promptai.in/api/issues-recent → JSON list of recent issues.

## Roll back
Revert this commit.
