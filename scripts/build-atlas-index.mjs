#!/usr/bin/env node
/**
 * Generates config/_atlas-index.json: one entry of metadata per local atlas.
 *
 * The app needs to know about every atlas at startup — the switcher lists
 * them, cross-atlas search spans them, and the splash screen picks one from
 * the visitor's location by testing each atlas's bbox. It used to get that by
 * fetching all 17 config files eagerly: 521 KB and 17 requests before the map
 * was usable.
 *
 * Nearly all of that weight is `layers`, which is only needed once an atlas
 * is actually in use. Every other field — name, colour, bbox, geojson outline,
 * style defaults, markers — is 11.6 KB for all 17 atlases combined. So the
 * metadata ships as one small manifest and the full configs load on demand
 * through LayerRegistry.ensureAtlasLoaded().
 *
 * Entries are built by buildAtlasMetadata() from js/atlas-metadata.js, the
 * same function the registry uses when it loads a config at runtime, so the
 * manifest cannot drift from what a freshly-loaded atlas would produce.
 *
 * Run by `npm run build:atlas-index`, which `npm run build` and `npm run dev`
 * both invoke. The output is generated, not committed.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildAtlasMetadata } from '../js/atlas-metadata.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_DIR = path.join(ROOT, 'config');
const OUT = path.join(CONFIG_DIR, '_atlas-index.json');

const files = fs
    .readdirSync(CONFIG_DIR)
    .filter((f) => f.endsWith('.atlas.json'))
    .sort();

const index = {};
const problems = [];

for (const file of files) {
    const atlasId = file.replace(/\.atlas\.json$/, '');
    let config;
    try {
        config = JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, file), 'utf8'));
    } catch (err) {
        // A malformed config must fail the build rather than silently drop an
        // atlas out of the switcher. `npm run lint:json` would catch it too,
        // but this runs first.
        problems.push(`${file}: ${err.message}`);
        continue;
    }
    index[atlasId] = buildAtlasMetadata(atlasId, config, { url: null });
}

if (problems.length) {
    console.error('build-atlas-index: could not parse these atlas configs:');
    for (const p of problems) console.error('  ' + p);
    process.exit(1);
}

// Only the local atlases are known at build time. Cross-repo atlases are
// referenced by full URL from index.atlas.json's `atlases` array and are
// fetched at runtime, so they are absent here by design.
const json = JSON.stringify(index) + '\n';
fs.writeFileSync(OUT, json);

const fullSize = files.reduce(
    (sum, f) => sum + fs.statSync(path.join(CONFIG_DIR, f)).size,
    0
);
console.log(
    `build-atlas-index: ${files.length} atlases -> ${path.relative(ROOT, OUT)} ` +
    `(${(json.length / 1024).toFixed(1)} KB, against ${(fullSize / 1024).toFixed(0)} KB of full configs)`
);
