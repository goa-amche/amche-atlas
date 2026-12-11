#!/usr/bin/env node
/**
 * Cold-cache load measurement for a built page.
 *
 * Measures what a first-time visitor actually pays: every network request
 * (including those made by the overlay tool iframes), paint timings, layout
 * shift and console errors. Always run against `vite preview` (the production
 * build), never the dev server — the dev server serves ~250 unbundled modules
 * and its numbers mean nothing.
 *
 *   node scripts/perf-harness.mjs --url http://localhost:4036/
 *   node scripts/perf-harness.mjs --page index --json
 *   node scripts/perf-harness.mjs --all --save-baseline
 *
 * Exits non-zero when a budget in perf-budget.json is exceeded, so this can
 * gate a phase or a CI job.
 */

import { chromium } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_PATH = path.join(ROOT, 'scripts', 'perf-baseline.json');
const BUDGET_PATH = path.join(ROOT, 'scripts', 'perf-budget.json');

// Pages worth tracking. map-export, map-creator and streetview are separate
// documents the main app loads into iframes, so each carries its own CSS/JS
// payload and is measured on its own as well as via index's iframe traffic.
// Keep this in sync with the root *.html files that actually exist — a stale
// entry here is caught by the dist guard in measurePage() rather than
// silently measuring the preview server's index.html fallback.
const PAGES = {
    // Pinned atlas, layer set and camera. Without this the splash screen and
    // the geolocation lookup pick a different viewport each run, which changes
    // how many map tiles are fetched and makes the request count swing by
    // hundreds — useless for before/after comparison.
    index: '/?atlas=goa&layers=mapbox-satellite#12/15.305/73.971',
    'map-export': '/map-export.html',
    'map-creator': '/map-creator.html',
    streetview: '/streetview.html',
    'map-export-layout': '/map-export-layout.html',
    privacy: '/privacy.html',
};

function parseArgs(argv) {
    const args = { settle: 14000, pages: [], url: null, runs: 1 };
    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--url') args.url = argv[++i];
        else if (a === '--page') args.pages.push(argv[++i]);
        else if (a === '--all') args.pages = Object.keys(PAGES);
        else if (a === '--settle') args.settle = Number(argv[++i]);
        else if (a === '--base') args.base = argv[++i];
        else if (a === '--json') args.json = true;
        else if (a === '--save-baseline') args.saveBaseline = true;
        else if (a === '--no-budget') args.noBudget = true;
        else if (a === '--allow-geoip') args.allowGeoip = true;
        else if (a === '--runs') args.runs = Math.max(1, Number(argv[++i]) || 1);
    }
    if (!args.pages.length && !args.url) args.pages = ['index'];
    return args;
}

const GROUPS = {
    shoelace: (u) => u.includes('shoelace'),
    tailwindRuntime: (u) => u.includes('tailwindcss.com') || u.includes('tailwindcss/browser'),
    cdn: (u) => u.includes('jsdelivr.net') || u.includes('unpkg.com') || u.includes('cdnjs'),
    appBundle: (u) => u.includes('/assets/vite/'),
    appCss: (u) => /\/css\/.*\.css/.test(u),
    config: (u) => u.includes('/config/'),
    mapboxApi: (u) => u.includes('api.mapbox.com'),
    fonts: (u) => u.includes('fonts.googleapis.com') || u.includes('fonts.gstatic.com'),
};

// Startup is bistable: the splash screen races GPS against a GeoIP lookup
// (Cloudflare trace + ipapi.co) and, when one resolves in time, switches the
// atlas to the visitor's region (js/splash-screen-manager.js →
// applyLocationBasedAtlas). That changes the layer set, so the tile and UI
// request counts land in one of two very different states — measured at 325
// vs 496 requests for the same pinned URL. Blocking the GeoIP endpoints makes
// the pinned ?atlas= authoritative and the measurement repeatable. Mapbox
// telemetry is blocked for the same reason: it is retried a varying number of
// times and is not part of the payload being optimised.
const NONDETERMINISTIC_HOSTS = [
    '**://ipapi.co/**',
    '**://*.cloudflare.com/cdn-cgi/trace**',
    '**://cloudflare.com/cdn-cgi/trace**',
    '**://events.mapbox.com/**',
];

async function measure(browser, url, settle, { allowGeoip = false } = {}) {
    const ctx = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        // No geolocation permission: the GPS branch fails fast and
        // deterministically instead of waiting out its 5s cap.
        permissions: [],
    });
    const page = await ctx.newPage();

    const blocked = new Set();
    if (!allowGeoip) {
        for (const pattern of NONDETERMINISTIC_HOSTS) {
            await page.route(pattern, (route) => {
                blocked.add(route.request().url());
                return route.abort();
            });
        }
    }

    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

    const reqs = [];
    const errors = [];

    page.on('response', async (r) => {
        let size = 0;
        try { size = (await r.body()).length; } catch { /* opaque or aborted */ }
        const frame = r.request().frame();
        reqs.push({
            url: r.url(),
            status: r.status(),
            size,
            type: r.request().resourceType(),
            frame: frame ? (frame.url() || '').split('/').pop().split('?')[0] || 'main' : 'detached',
        });
    });
    page.on('requestfailed', (r) => {
        // Mapbox 403s on localhost come from the access token's domain
        // restriction, not from a code defect. Tag rather than hide them.
        errors.push({ kind: 'requestfailed', text: `${r.url().slice(0, 140)} ${r.failure()?.errorText || ''}` });
    });
    page.on('console', (m) => { if (m.type() === 'error') errors.push({ kind: 'console', text: m.text().slice(0, 200) }); });
    page.on('pageerror', (e) => errors.push({ kind: 'pageerror', text: String(e).slice(0, 200) }));

    await page.addInitScript(() => {
        window.__cls = 0;
        window.__lcp = 0;
        try {
            new PerformanceObserver((l) => {
                for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
            }).observe({ type: 'layout-shift', buffered: true });
            new PerformanceObserver((l) => {
                for (const e of l.getEntries()) window.__lcp = e.startTime;
            }).observe({ type: 'largest-contentful-paint', buffered: true });
        } catch { /* older engines */ }
    });

    await page.goto(url, { waitUntil: 'load', timeout: 60000 });
    await page.waitForTimeout(settle);

    const vitals = await page.evaluate(() => {
        const n = performance.getEntriesByType('navigation')[0] || {};
        const fcp = performance.getEntriesByType('paint').find((p) => p.name === 'first-contentful-paint');
        return {
            dcl: Math.round(n.domContentLoadedEventEnd || 0),
            load: Math.round(n.loadEventEnd || 0),
            fcp: fcp ? Math.round(fcp.startTime) : null,
            lcp: Math.round(window.__lcp || 0),
            cls: Number((window.__cls || 0).toFixed(4)),
        };
    });

    await ctx.close();

    const kb = (list) => Math.round(list.reduce((a, r) => a + r.size, 0) / 1024);
    const groups = {};
    for (const [name, pred] of Object.entries(GROUPS)) {
        const g = reqs.filter((r) => pred(r.url));
        groups[name] = { n: g.length, kb: kb(g) };
    }

    const dupes = {};
    for (const r of reqs) dupes[r.url] = (dupes[r.url] || 0) + 1;

    const byFrame = {};
    for (const r of reqs) byFrame[r.frame] = (byFrame[r.frame] || 0) + 1;

    // Classify out the noise caused by the Mapbox access token being
    // domain-restricted to amche.in: on localhost every tile/style/DEM request
    // 403s, and mapbox-gl then logs a minified error per failed tile. Those
    // errors name mapbox-gl.min.js or its blob worker rather than
    // api.mapbox.com, so matching on the host alone misses almost all of them.
    const blockedHostNames = ['ipapi.co', 'cloudflare.com/cdn-cgi/trace', 'events.mapbox.com'];
    const isHarnessBlocked = (e) =>
        blocked.size > 0 && (
            [...blocked].some((u) => e.text.includes(u.slice(0, 60))) ||
            blockedHostNames.some((h) => e.text.includes(h)) ||
            // The generic console companion to an aborted request carries no
            // URL, so it can only be matched by its text.
            e.text === 'Failed to load resource: net::ERR_FAILED'
        );

    const mapbox403 = reqs.some((r) => r.status === 403 && r.url.includes('api.mapbox.com'));
    const isMapboxTokenNoise = (e) =>
        e.text.includes('api.mapbox.com') ||
        (mapbox403 && (
            e.text.includes('mapbox-gl.min.js') ||
            e.text.includes('blob:') ||
            /status of 403/.test(e.text)
        ));
    const harnessBlockedErrors = errors.filter(isHarnessBlocked).length;
    const realErrors = errors.filter((e) => !isHarnessBlocked(e));
    const mapboxTokenErrors = realErrors.filter(isMapboxTokenNoise).length;
    const appErrors = realErrors.filter((e) => !isMapboxTokenNoise(e));

    return {
        url,
        vitals,
        requests: reqs.length,
        totalKB: kb(reqs),
        groups,
        byFrame,
        duplicateFetches: Object.entries(dupes)
            .filter(([, n]) => n > 1)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 15)
            .map(([u, n]) => ({ n, url: u.replace(/^https?:\/\//, '').slice(0, 110) })),
        errors: {
            total: errors.length,
            mapboxTokenRelated: mapboxTokenErrors,
            harnessBlocked: harnessBlockedErrors,
            // The number that should actually be driven to zero.
            appLevel: appErrors.length,
            samples: [...new Set(appErrors.map((e) => `${e.kind}: ${e.text}`))].slice(0, 10),
        },
    };
}


// `index`'s request count is bimodal — repeated runs of the identical pinned
// URL land at roughly 320 or roughly 425 requests. Blocking the GeoIP lookup
// removed part of the spread but not all of it, so something else in startup
// is still racing (tracked as a glitch-phase investigation, not a harness
// bug). Reporting the median of several runs keeps a gate from flapping; the
// spread is printed so a widening race is still visible.
function medianOf(runs) {
    const pick = (fn) => {
        const xs = runs.map(fn).filter((x) => typeof x === 'number' && !Number.isNaN(x)).sort((a, b) => a - b);
        if (!xs.length) return null;
        return xs[Math.floor(xs.length / 2)];
    };
    const base = runs[runs.length - 1];
    const out = JSON.parse(JSON.stringify(base));
    out.requests = pick((r) => r.requests);
    out.totalKB = pick((r) => r.totalKB);
    for (const k of ['dcl', 'load', 'fcp', 'lcp', 'cls']) out.vitals[k] = pick((r) => r.vitals[k]);
    for (const g of Object.keys(out.groups)) {
        out.groups[g] = { n: pick((r) => r.groups[g]?.n), kb: pick((r) => r.groups[g]?.kb) };
    }
    out.errors.appLevel = pick((r) => r.errors.appLevel);
    out.errors.mapboxTokenRelated = pick((r) => r.errors.mapboxTokenRelated);
    if (runs.length > 1) {
        const reqs = runs.map((r) => r.requests);
        out.spread = { runs: runs.length, requests: { min: Math.min(...reqs), max: Math.max(...reqs) } };
    }
    return out;
}

async function measurePage(browser, url, args) {
    const runs = [];
    for (let i = 0; i < args.runs; i++) {
        runs.push(await measure(browser, url, args.settle, { allowGeoip: args.allowGeoip }));
    }
    return medianOf(runs);
}

function printReport(name, m, baseline) {
    const b = baseline?.[name];
    const d = (cur, prev) => {
        if (prev === undefined || prev === null) return '';
        const diff = cur - prev;
        if (!diff) return '  (=)';
        const pct = prev ? ` ${diff > 0 ? '+' : ''}${Math.round((diff / prev) * 100)}%` : '';
        return `  (${diff > 0 ? '+' : ''}${diff}${pct})`;
    };

    console.log(`\n── ${name}  ${m.url}`);
    console.log(`   requests ${String(m.requests).padStart(4)}${d(m.requests, b?.requests)}` +
        (m.spread ? `   [${m.spread.runs} runs, ${m.spread.requests.min}-${m.spread.requests.max}]` : ''));
    console.log(`   totalKB  ${String(m.totalKB).padStart(4)}${d(m.totalKB, b?.totalKB)}`);
    console.log(`   fcp      ${String(m.vitals.fcp).padStart(4)}ms${d(m.vitals.fcp, b?.vitals?.fcp)}`);
    console.log(`   lcp      ${String(m.vitals.lcp).padStart(4)}ms${d(m.vitals.lcp, b?.vitals?.lcp)}`);
    console.log(`   cls      ${m.vitals.cls}${d(m.vitals.cls, b?.vitals?.cls)}`);
    console.log(`   errors   ${m.errors.appLevel} app-level (+${m.errors.mapboxTokenRelated} mapbox-token)${d(m.errors.appLevel, b?.errors?.appLevel)}`);
    const g = Object.entries(m.groups).filter(([, v]) => v.n);
    console.log('   breakdown:');
    for (const [k, v] of g.sort((a, b2) => b2[1].n - a[1].n)) {
        console.log(`     ${k.padEnd(16)} ${String(v.n).padStart(4)} req  ${String(v.kb).padStart(5)} KB${d(v.n, b?.groups?.[k]?.n)}`);
    }
    if (m.duplicateFetches.length) {
        console.log('   duplicate fetches:');
        for (const x of m.duplicateFetches.slice(0, 6)) console.log(`     ${x.n}x ${x.url}`);
    }
    if (m.errors.samples.length) {
        console.log('   error samples:');
        for (const s of m.errors.samples.slice(0, 5)) console.log(`     - ${s}`);
    }
}

function checkBudget(results, budget) {
    if (!budget) return [];
    const failures = [];
    for (const [name, m] of Object.entries(results)) {
        const limits = budget[name] || budget.default;
        if (!limits) continue;
        for (const [key, max] of Object.entries(limits)) {
            const actual = key.startsWith('vitals.')
                ? m.vitals[key.slice(7)]
                : key.startsWith('errors.')
                    ? m.errors[key.slice(7)]
                    : key.startsWith('groups.')
                        ? m.groups[key.split('.')[1]]?.[key.split('.')[2]]
                        : m[key];
            if (actual === undefined || actual === null) continue;
            if (actual > max) failures.push(`${name}: ${key} = ${actual} exceeds budget ${max}`);
        }
    }
    return failures;
}

const args = parseArgs(process.argv);
const base = args.base || 'http://localhost:4036';

const baseline = fs.existsSync(BASELINE_PATH)
    ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))
    : null;
const budget = !args.noBudget && fs.existsSync(BUDGET_PATH)
    ? JSON.parse(fs.readFileSync(BUDGET_PATH, 'utf8'))
    : null;

// Prefer Playwright's pinned Chromium for reproducible numbers. Fall back to
// the locally installed Chrome/Chromium channel so the harness still works
// before `npx playwright install` has finished — note in the output when it
// does, since engine versions are not comparable.
async function launch() {
    try {
        return { browser: await chromium.launch(), engine: 'playwright-chromium' };
    } catch (e) {
        for (const channel of ['chrome', 'chromium', 'msedge']) {
            try {
                return { browser: await chromium.launch({ channel }), engine: `channel:${channel}` };
            } catch { /* try next */ }
        }
        throw new Error(
            'No usable browser. Run `npx playwright install chromium`, or install Chrome.\n' +
            'Original error: ' + e.message
        );
    }
}

const { browser, engine } = await launch();
const browserVersion = browser.version();
const engineId = `${engine}@${browserVersion}`;

if (baseline?.__engine && baseline.__engine !== engineId) {
    console.error(
        `warning: baseline was recorded on ${baseline.__engine} but this run uses ${engineId}.\n` +
        '         Deltas below mix engine differences with real changes — re-record the\n' +
        '         baseline on this engine before trusting them.'
    );
} else if (engine !== 'playwright-chromium') {
    console.error(`note: using ${engineId} (Playwright's pinned Chromium is not installed)`);
}
const results = {};

try {
    if (args.url) {
        results.adhoc = await measurePage(browser, args.url, args);
    } else {
        for (const name of args.pages) {
            const p = PAGES[name];
            if (!p) {
                console.error(`unknown page "${name}" — known: ${Object.keys(PAGES).join(', ')}`);
                process.exitCode = 2;
                continue;
            }
            // `vite preview` answers an unknown path with index.html, so a page
            // that has been renamed or deleted would otherwise be measured as
            // a duplicate of index and look fine. Refuse instead.
            if (p !== '/') {
                const built = path.join(ROOT, 'dist', p.replace(/^\//, '').split('?')[0].split('#')[0]);
                if (!fs.existsSync(built)) {
                    console.error(
                        `skipping "${name}": ${path.relative(ROOT, built)} does not exist.\n` +
                        '  The page was renamed or removed — update PAGES in this script.\n' +
                        '  (Measuring it anyway would silently report index.html\'s numbers.)'
                    );
                    process.exitCode = 2;
                    continue;
                }
            }
            results[name] = await measurePage(browser, base + p, args);
        }
    }
} finally {
    await browser.close();
}

if (args.json) {
    console.log(JSON.stringify(results, null, 2));
} else {
    for (const [name, m] of Object.entries(results)) printReport(name, m, baseline);
}

if (args.saveBaseline) {
    const merged = {
        ...(baseline || {}),
        ...results,
        __engine: engineId,
        __recorded: new Date().toISOString().slice(0, 10),
    };
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(merged, null, 2) + '\n');
    console.log(`\nbaseline written to ${path.relative(ROOT, BASELINE_PATH)} (engine ${engineId})`);
}

const failures = checkBudget(results, budget);
if (failures.length) {
    console.error('\nperf budget exceeded:');
    for (const f of failures) console.error('  ✗ ' + f);
    process.exit(1);
}
if (budget) console.log('\nperf budget: ok');
