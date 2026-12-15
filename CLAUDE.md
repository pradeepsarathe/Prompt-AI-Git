# Prompt AI — Project Instructions

## ALWAYS read the git code first
Before making any changes, **always read the actual code from the GitHub repo**
`pradeepsarathe/Prompt-AI-Git` (default branch). This repo is the **source of truth** —
it auto-deploys to production via Cloudflare Pages.

- Do NOT trust the local folder copies (`promptai-deploy/`, `promptai-latest/`,
  `promptai-site/`, `promptai-update/`, or even root-level files) as canonical — they
  can drift from what's actually deployed.
- Pull / read the live files from git first, base edits on those, then hand back changes
  to deploy into the repo.

## Run the automatic check before every push
`node tests/run.mjs` (plain Node, no packages, takes a second). It holds the
bugs that came back before: the same news shown twice, "Today in 60 seconds"
or the issue page talking about stories the cards don't show, the end screen
covering More on phones, new stories hidden after finishing, two email asks
in one visit. Don't push while it fails. CI runs it too, but CI runs after
Cloudflare has already deployed, so run it yourself first. When you fix a new
bug, add a check for it there. The card order rules live in two places
(functions/lib/deck.js and rankStories in pai-feed-engine.js); the check
fails if they drift apart.

## Deploy target
- Repo: `pradeepsarathe/Prompt-AI-Git`
- Host: Cloudflare Pages (auto-deploy on push to default branch)
- Requires `STATS` KV namespace binding for visitor/read counters.

## Open punch list
See `NEXT_SESSION.md` for the current to-do list.
