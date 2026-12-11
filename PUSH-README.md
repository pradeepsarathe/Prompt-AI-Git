# PromptAI — 2026-12-11 · Laptop homepage + language switch + Contact us + About on phones

Copy everything in this folder (except PUSH-README.md, CHANGES.diff, FILES.txt) into the root of
`pradeepsarathe/Prompt-AI-Git` at the SAME paths, commit, push to `main`. The full list is in FILES.txt.
Built on git commit `1ad8d09`. Includes everything from the earlier 2026-12-11 bundles.

## About PromptAI
| File | Change |
|---|---|
| `home.html`, `archive.html`, `education.html` | About PromptAI: the three description lines, then a divider and "Have feedback or an idea? [Contact us]". The same block also shows above the footer on phones/tablets (the side column is hidden below 1120px) |
| `index.html` | Same About card under the swipe deck (all devices), above the links. Label: "Scroll for headlines, About & Contact" |
| `pai-chrome.css` | Styles for the phone About block and the Contact us row (archive, education) |

## Contact us
| File | Change |
|---|---|
| `contact.html` | **NEW.** hello@promptai.in (Copy / Open email app) + message box with topics |
| `functions/api/contact.js` | **NEW.** Saves each message in STATS KV (180 days), emails it to hello@promptai.in via Resend, Reply-To = sender; 5/hour per visitor; spam trap |
| 77 pages + `functions/lib/page.js` | Footer link renamed "Contact us" and opens `/contact.html` (all other footer links unchanged) |
| `index.html` | Links under the deck match the full-site footer: + Contact us, Terms, RSS, Unsubscribe |
| `functions/sitemap.js`, `functions/stats.js` | `/contact.html` in the sitemap; `contact_sent` funnel count |

## Language switch
`pai-lang.js` (**NEW**), `pai-chrome.js`, one script line in `home.html`, `methodology.html`, `privacy.html`,
`terms.html`, `404.html`, `functions/lib/page.js`; `_headers` allows `translate.googleapis.com`.

## Laptop homepage
`index.html`: one card, Skip / Undo / Read / Save below, ‹ Previous / Next › on hover, trackpad swipe, J/S/K keys.
`sw.js`: `pai-v26` → `pai-v27`.

No new secrets. Optional: `CONTACT_EMAIL` env var to send messages to another inbox.

## Verify after deploy
1. Phone: promptai.in → scroll below the card → About card with "Contact us" button + all links.
2. Laptop: full site / archive → side column About shows the Contact us row; footer says "Contact us".
3. promptai.in/contact.html → send a test message → arrives at hello@promptai.in.
4. Laptop homepage: one card with ‹ › arrows; EN / हिं / 🌐 in the top bar.

## Roll back
Revert this commit.
