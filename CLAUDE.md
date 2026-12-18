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

## Where things live (architecture step 2, 18 Dec 2026)
- `site/`: the website itself, exactly what Cloudflare publishes (pages,
  pai-*.js, sw.js, images, _headers, _redirects, editors-take.json,
  sponsor.json). Cloudflare's build output directory is `site`.
- `functions/`: the server code (Pages Functions). It must stay at the top,
  not inside site/.
- `tests/`, `tools/`, `android/`, notes (*.md): never published.
A file added at the top is no longer on the website: put new pages and
scripts in site/.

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

## How a change goes live (check before live, 18 Dec 2026)
Pradeep's rules: changes go to `main` only (no pull requests), and before
every push to main, copy main to the next free `backup-vNNN` branch. Never
delete a backup branch.
1. Commit, run `node tests/run.mjs`, and push the commit to the preview
   branch `next` first: `git push --force origin HEAD:next` (`next` is only a
   preview, so forcing it is fine).
2. Cloudflare builds it at https://next.prompt-ai-git.pages.dev and CI runs
   the same checks on `next`. Look at the preview (and the CI run). If either
   is wrong, fix it and push to `next` again; main hasn't changed.
3. Copy main to the next free backup branch, then move main to the very same
   commit: `git push origin <commit>:main` (a fast-forward). Check
   https://promptai.in after Cloudflare finishes.
The preview has no KV bindings (STATS, SUBSCRIBERS, USERS), so its /api/feeds
answers "offline" and pages there show no live cards: it shows that the code
builds and the server files load, not today's stories. Don't point the
preview at the live KV; check the stories on promptai.in after step 3.
Preview builds and backup branches also use Cloudflare's 500 builds a month,
so batch small changes into one push.

## Free limits (limit guard, 18 Dec 2026)
The free plan allows 1,000 KV writes and 1,000 KV lists a day for the whole
account, and Resend sends 100 emails a day. Every KV write, delete and list
is counted by kind of key (functions/lib/kvguard.js, wired in
_middleware.js); see today's numbers at https://promptai.in/health?kv=1.
Never add a KV write or list that runs on every reader request: use the
edge-cache counters in functions/lib/edge.js (edgeCount, underDailyCap,
bufferCounters). Call Resend only through resendFetch (functions/lib/
mailguard.js): after Resend refuses for the day's quota, all sending stops
until midnight UTC.

## Deploy target
- Repo: `pradeepsarathe/Prompt-AI-Git`
- Host: Cloudflare Pages (auto-deploy on push to default branch)
- Requires `STATS` KV namespace binding for visitor/read counters.

## Open punch list
See `NEXT_SESSION.md` for the current to-do list.
