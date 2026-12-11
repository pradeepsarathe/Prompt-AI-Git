# PromptAI — 2026-12-11 · Laptop homepage + language switch on every page

Copy these files into the root of `pradeepsarathe/Prompt-AI-Git` at the SAME paths,
commit, push to `main`. Cloudflare Pages auto-deploys. Built on git commit `1ad8d09`.

| File | Change |
|---|---|
| `pai-lang.js` | **NEW.** The language switch (draws it, remembers the choice, loads the translator when needed) |
| `pai-chrome.js` | Loads `pai-lang.js`, so prompts, glossary, archive, education + all 50 prompt and 16 glossary pages get the switch with no HTML edits |
| `index.html` | Laptop homepage (one card, ‹ › arrows on hover) + language switch |
| `home.html`, `methodology.html`, `privacy.html`, `terms.html`, `404.html` | One `<script src="/pai-lang.js">` line each |
| `functions/lib/page.js` | Same line for the server-made pages (`/issue`, `/issues`, `/topic`, `/learn`) |
| `_headers` | Security policy now allows `translate.googleapis.com` (needed before you switch it to enforce) |
| `sw.js` | `pai-v26` → `pai-v27` so browsers pick up the changed scripts |

## Language switch
- Laptop/tablet: **EN | हिं | 🌐** in the top bar. One tap for English or Hindi; 🌐 opens all languages.
- Phone: a single 🌐 icon (a small badge like "हिं" shows when not English) opening a bottom sheet
  with English / हिन्दी first. On full top bars the "Swipe" shortcut becomes icon-only on phones to make room.
- Order: English, हिन्दी, then मराठी, বাংলা, தமிழ், తెలుగు, ગુજરાતી, ಕನ್ನಡ, മലയാളം, ਪੰਜਾਬੀ, اردو,
  then Español, Français, Português, العربية, 中文, 日本語, Русский. Native script, no flags.
- One pick applies on every page (same saved key `pai_lang` as before). "PromptAI" is never translated.
- Replaces the old 🌐 menu on home / archive / education.

## Laptop homepage (unchanged from the earlier bundle)
One card, Skip / Undo / Read / Save below, ‹ Previous / Next › on hover, trackpad swipe, J/S/K keys.

## Verify after deploy
1. promptai.in on a laptop → EN | हिं | 🌐 in the top bar; tap हिं → page turns Hindi.
2. Open /prompts.html → still Hindi; tap EN → back to English.
3. Phone: 🌐 opens a bottom sheet; no sideways scrolling on any page.

## Roll back
Revert this commit. No data or server changes.
