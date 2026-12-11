---
name: perf-budget
description: Measure and gate amche-atlas page load performance. Use before and after any change touching index.html, vite.config.mjs, js/index.js, the CDN script tags, css/, or an overlay tool page (map-inspector/map-browser/map-export/map-information/map-creator) — and whenever asked to check if the app got faster or slower, or to record/compare a perf baseline.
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

## Baseline captured 2026-12-11 (dev branch, pre-optimisation, median of 3)

| Page | Requests | KB | CLS | app errors |
|---|---|---|---|---|
| index (pinned) | 427 (320–427) | 12365 | 0.124 | 0 |
| map-export | 82 | 487 | 0.022 | 0 |
| map-creator | 104 | 1434 | 0.012 | 0 |
| privacy | 220 | 1281 | **1.037** | 0 |
| streetview | 4 | 8 | 0 | 0 |
| map-export-layout | 3 | 72 | 0 | 0 |

Standing problems this is meant to drive down:

- Main entry chunk is **1,132 kB raw / 368 kB gzip**, a single eager chunk.
- **~230 of index's requests are Shoelace** self-loading from jsdelivr.
- Tailwind ships a **runtime CSS compiler**: `@tailwindcss/browser@4` on
  `index.html` (280 kB) and the **v3** `cdn.tailwindcss.com` Play CDN on 8
  other pages (398 kB each) — two Tailwind majors in one app.
- `privacy.html` CLS is **1.04**, ten times the "good" threshold.
- The GL renderer (Mapbox GL or MapLibre GL) is chosen at runtime from a CDN
  URL via `?renderer=`, so it cannot be bundled. See `index.html`'s
  `RENDERER_ASSETS` block.

## When a change regresses the budget

Do not raise the budget. Find the cause: run with `--json`, diff the `groups`
and `byFrame` sections against the baseline to see which bucket grew, and
check `duplicateFetches` first — a new duplicate fetch is the most common
cause and the cheapest to fix.
