# PromptAI — 2026-07-10b · One-homepage consolidation

## Push to deploy (repo root of pradeepsarathe/Prompt-AI-Git)
1. **DELETE from the repo**: `swipe.html` and `promptai_google.html`
   (required — Cloudflare serves a static file over a redirect if both exist).
2. Replace **_redirects** with the copy here (adds 301s:
   /swipe.html + /swipe → /, /promptai_google.html → /home.html,
   /index_classic_backup.html → /).
3. Replace **404.html** (theme parity: defaults to slate like every other page,
   and syncs the theme-color meta — it was the last page still defaulting to
   'auto'/white).

No sw.js bump needed: 404.html isn't precached and HTML is network-first.

## Why this is safe
- No live page links to swipe.html or promptai_google.html (checked the whole
  repo — only working-notes docs mention them).
- swipe.html already carried canonical → / ; the 301 is the stronger, final fix.
- The deck (index.html) already reads the site-wide pai_theme with slate
  default, so deck/home theming is already unified — no code change needed.

## Verify post-deploy
- promptai.in/swipe.html → 301 → /
- promptai.in/promptai_google.html → 301 → /home.html
- promptai.in/some-missing-page → 404 page renders in slate (warm bg, teal)
