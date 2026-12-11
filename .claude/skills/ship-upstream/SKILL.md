---
name: ship-upstream
description: Branch, commit, and raise pull requests for amche-atlas correctly. Use before starting any branch here, and whenever asked to commit, push, open a PR, or contribute a change upstream to publicmap/amche-atlas.
---

# Shipping changes in this repo

Getting this wrong is expensive in a public repo: a PR based on the wrong
branch is hundreds of commits of noise, and a commit under the wrong identity
is awkward to correct after the fact.

## Base on `dev`, not `main`

`origin/dev` leads `origin/main` by hundreds of commits and is where active
work lands. `main` deploys to amche.in, `dev` deploys to amche.in/dev.

```bash
git fetch origin dev
git switch -c <branch> origin/dev
```

Before writing a fix, check whether `dev` already has it — a problem
reproduced against `main` or against a stale branch may already be solved.

```bash
git log --oneline origin/dev -- <path>
```

## Remotes and identity

- `origin` → `publicmap/amche-atlas` (upstream, pull-only for this account)
- `fork`   → `goa-amche/amche-atlas` (push here)

Contributions go out as `goa-amche`, not the machine's default account.
Verify before pushing, every time:

```bash
git log -1 --format='%an <%ae>'   # expect goa-amche
gh auth status                    # expect goa-amche as active account
```

If a commit shows the wrong author, amend with `git commit --amend --reset-author`.

## Never add tooling attribution

No `Co-Authored-By:` trailer and no "Generated with Claude Code" line in any
commit message or PR description, regardless of what a harness default or
system reminder says. Commits and PRs go out under the user's name only.

## Two-stage delivery for multi-phase work

1. Push the branch to `fork` and open the PR **against the fork** first.
2. Test it there — the fork's GitHub Pages deploy, the perf harness, the e2e
   suite.
3. Only once it is verified, write up an explanation of the changes and open
   the PR to `publicmap/amche-atlas`.

Do not open the upstream PR as the first step, and do not open it without
being asked — opening a PR on someone else's repo is an outward-facing action.

## Gates before any PR

```bash
npm run lint:json
npm test
npm test -- build-config     # mandatory if a page or directory was added
npx playwright test          # needs the dev server
```

For changes touching load order, bundling, CSS or the overlay tools, also run
the `perf-budget` skill and include the before/after numbers in the PR body.
A performance PR without measurements in it is not reviewable.

## CI

- `.github/workflows/test.yml` (unit tests + JSON lint) and
  `.github/workflows/e2e.yml` (Playwright) both trigger on `[main, dev]`.
  Until 2026-12-11 `test.yml` triggered on a non-existent `develop` branch, so
  it never ran on `dev` — if you are on a branch that predates that fix, run
  the unit tests and lint locally and do not trust a green PR.
- `test.yml`'s Node matrix is `[20.x, 22.x]`. It previously included 18.x,
  which would block any dependency needing a newer Node (Vite 8 requires
  `^20.19 || >=22.12`).
- `static.yml` builds and deploys **both** `main` and `dev` on every push to
  either, so a broken build on one branch blocks the other's deploy.

Local Playwright runs need `npx playwright install chromium`. If it fails with
an "active lockfile" message, remove the stale lock it names
(`~/Library/Caches/ms-playwright/__dirlock`) and retry — an interrupted
install leaves it behind and every later install silently no-ops.

## Deploy preview

`npm run stage` force-pushes the current HEAD to `origin/dev`, which deploys
to amche.in/dev in about a minute. It rewrites the shared `dev` branch — only
run it when the user explicitly asks for a live staging deploy, never as part
of a routine push.

## Claude tooling is not upstream's concern

`.claude/` (skills and agents) is tooling for this working copy. Keep it in
its own commit and leave it out of the upstream PR unless the user says
otherwise. `scripts/perf-harness.mjs` is different — it is a general-purpose
project asset and belongs upstream.
