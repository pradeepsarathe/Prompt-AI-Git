# Deploy bundle — 2026-07-13b (inline-handler refactor → CSP prep)

Bumps `sw.js` → **pai-v25** (REQUIRED — nearly every cached asset changed).
Builds on deployed `pai-v24`. All client-side; no env/KV/cron changes.

## What this is
Every inline `on*=""` handler attribute on the site (635 across 79 files) is
replaced by `data-act` attributes + ONE tiny shared delegation module,
**`pai-actions.js` (NEW)**. This was the blocker for enforcing CSP
(the June-14 review's "one real security gap"). Handler functions themselves
are unchanged — markup now declares intent, the module dispatches:

- `data-act="fn"` (click) · `data-act-submit` · `data-act-input` ·
  `data-act-change` · `data-act-key`; `data-arg`/`data-val` pass arguments;
  `data-prevent` preserves `return false` semantics.
- `data-onerror="hide|remove|fallback|hidedisp"` replaces img onerror.
- `data-media-swap` replaces the font `onload="this.media='all'"` trick
  (module flips media once the sheet loads; 2.5s safety net).
- Delegation runs in the CAPTURE phase so menu toggles that call
  `stopPropagation()` still shield the document "click-outside-closes"
  listeners exactly as before.

## Files to push (82)
- **pai-actions.js** — NEW shared module (loaded first on every page).
- **pai-chrome.js** — generated popover/theme markup → data-act; close-handler
  selector `[onclick*=…]` → `[data-act=…]`.
- **pai-google-ui.js** — 10 img onerror → data-onerror; close-handler selector.
- **pai-account.js** — sheet markup (sign-in/reset/account) → data-act.
- **sw.js** — VERSION → pai-v25; precache += /pai-actions.js.
- **_headers** — Report-Only CSP now declares `script-src-attr 'none'` and
  drops `'unsafe-eval'` (validates the refactor in production before enforce).
- **10 root pages** — index, home, archive, education, glossary, prompts,
  prompts-hindi, methodology, privacy, terms (404.html had no handlers).
- **glossary/*.html (16) + prompt/*.html (50)** — chrome block + font link.

## Verify after deploy
1. `view-source:/sw.js` → `pai-v25`; view-source of any page → no `onclick=`.
2. Any page: theme menu opens, picks a theme, closes on outside click;
   Subscribe popover opens and submits (toast, no navigation).
3. `/archive.html` — type chips filter + highlight, search box filters,
   date jump works; `/education.html` — level chips.
4. `/home.html` — tabs switch, search suggests, story modal opens, ✕ and
   backdrop close it, Copy link works; sign-in sheet opens/closes.
5. `/` (swipe) — Sign in button opens the sheet.
6. Any `/prompt/<slug>` — `c` copies, ★ Save toggles, theme menu works.
7. Fonts still swap in (serif headings appear) — data-media-swap path.
8. DevTools console on any page: CSP Report-Only shows NO
   `script-src-attr` violations; `/metrics?key=CRON_SECRET` CSP table stays
   clean for ~1–2 weeks → then ENFORCE by renaming the header in `_headers`
   to `Content-Security-Policy`.
