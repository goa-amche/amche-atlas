---
name: perf-budget
description: Measure and gate amche-atlas page load performance. Use before and after any change touching index.html, vite.config.mjs, js/index.js, the CDN script tags, css/, or an overlay tool page (map-export/map-creator/streetview) — and whenever asked to check if the app got faster or slower, or to record/compare a perf baseline.
---

# Perf budget

The canonical way to answer "did this get faster?" in this repo. Impressions
are not evidence; the harness is.

## Rule: measure the production build, never the dev server

`npm run dev` serves ~250 unbundled ES modules. Its request count and FCP are
artifacts of Vite's dev transform and tell you nothing about what a user pays.
Every measurement goes through `vite preview`.

Note that `playwright.config.js` points `webServer` at `npm run dev`, so the
normal e2e suite is *not* a valid perf environment. That is why the harness is
a standalone script rather than a Playwright test.

## Procedure

```bash
npm run build
npx vite preview --port 4036 &                      # wait for it to answer
node scripts/perf-harness.mjs --page index --runs 3 # one page
node scripts/perf-harness.mjs --all --runs 3        # every tracked page
```

The harness runs cold-cache (CDP `Network.setCacheDisabled`), waits for the
map to settle, and reports requests, transfer KB, FCP/LCP/CLS, a grouped
breakdown (shoelace / tailwindRuntime / cdn / appBundle / config / mapboxApi),
duplicate fetches, per-iframe attribution, and console errors. It diffs
against `scripts/perf-baseline.json` and exits non-zero if
`scripts/perf-budget.json` is exceeded.

**Always pass `--runs 3` or more for `index`.** Its request count is bimodal
(~320 or ~427 for the identical pinned URL) because something in startup still
races after the GeoIP lookup is blocked. A single run flaps between the two
modes; the harness reports the median and prints the per-run spread.

To record a new reference point after an intentional, verified improvement:

```bash
node scripts/perf-harness.mjs --all --runs 3 --save-baseline
```

Only ever save a baseline better than or equal to the old one. A baseline is a
ratchet, not a diary — never record a regression to make the check pass. If a
regression is intentional and justified, say so explicitly and get the user's
agreement before moving the number.

## Reading the output honestly

- **`errors.appLevel` is the number that matters**, and it is 0 on every page
  today. Two categories are counted separately and excluded:
  `mapboxTokenRelated` (on localhost the Mapbox token is domain-restricted to
  amche.in, so every tile/style/DEM request 403s and mapbox-gl logs a minified
  error per tile) and `harnessBlocked` (requests the harness aborts for
  determinism). Never report either as an application bug, and never "fix"
  them locally.
- **The harness blocks GeoIP and telemetry by default** (`ipapi.co`,
  Cloudflare trace, `events.mapbox.com`) because the splash screen switches
  the atlas based on GeoIP, which changes the layer set and the tile count.
  Pass `--allow-geoip` to measure with them, accepting the variance.
- **`index` is measured at a pinned URL** (`?atlas=goa&layers=mapbox-satellite`
  plus a fixed hash). Changing that pin invalidates the baseline.
- **`byFrame`** attributes requests to the document that made them. `map-export`,
  `map-creator` and `streetview` are iframes the app preloads on map idle, so
  traffic charged to them is real cost the main app triggers.
- **`duplicateFetches`** catches the same URL fetched more than once.
- **Totals are local-network totals.** Valid for before/after on the same
  machine. Not a field LCP estimate; never quote them as what users in Goa
  experience.
- The harness falls back to system Chrome when Playwright's pinned Chromium is
  missing, and stamps the engine into the baseline. A mismatch prints a
  warning — re-record rather than trusting the deltas.

## Baseline (dev, after phases 0-6, median of 5, cold cache)

| Page | Requests | KB | CLS | app errors |
|---|---|---|---|---|
| index (pinned) | 94 | 7022 | 0.124 | 0 |
| map-creator | 50 | 1073 | 0.012 | 0 |
| map-export | 32 | 494 | 0.001 | 0 |
| privacy | 10 | 458 | 0.037 | 0 |
| streetview | 4 | 8 | 0 | 0 |
| map-export-layout | 3 | 72 | 0 | 0 |

Where it started, for context on what the budget is protecting:
index 427 requests / 12,365 KB; privacy 220 / 1,281 KB with CLS **1.037**;
map-export 82; map-creator 104.

What was removed to get here, so a regression is recognisable:

- **Runtime Tailwind compilers.** `@tailwindcss/browser@4` on index and the v3
  `cdn.tailwindcss.com` Play CDN on eight other pages, 280-398 KB each,
  compiling on every page load. Now one built stylesheet. The budget asserts
  `groups.tailwindRuntime.n: 0` — if that trips, a page has gone back to a CDN
  compiler.
- **Shoelace's autoloader**, which fetched a chunk per component (~250 requests
  on index). Now 20 explicit imports.
- **jQuery, Turf and marked** as CDN globals (660 KB raw). Now bundled, with
  Turf tree-shaken to the 16 functions in use.
- **17 eager atlas configs** (521 KB). Now a 16 KB build-time manifest plus
  on-demand loading; the budget asserts `groups.config.n <= 8`.

Still on the CDN deliberately: the GL renderer, selected at runtime via
`?renderer=` with an optional version pin, plus mapbox-gl-draw and
search-js-web, which couple to the renderer global.

## A note on index's stability

index was bimodal earlier in this work (109 vs ~220 requests on the identical
URL). It has not reproduced since the CDN dependencies were bundled, and an
A/B with GeoIP live showed the pre-manifest build equally stable, so the cause
is not established. Run index with `--runs 3` or more regardless; if a spread
returns, that is a real finding, not noise to average away.

## When a change regresses the budget

Do not raise the budget. Find the cause: run with `--json`, diff the `groups`
and `byFrame` sections against the baseline to see which bucket grew, and
check `duplicateFetches` first — a new duplicate fetch is the most common
cause and the cheapest to fix.
