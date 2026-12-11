import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { buildAtlasMetadata } from '../atlas-metadata.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const configDir = path.join(rootDir, 'config');
const manifestPath = path.join(configDir, '_atlas-index.json');

/**
 * config/_atlas-index.json replaces 17 eager config fetches (521 KB) with one
 * 16 KB file, so the app knows every atlas at startup while loading only the
 * configs it needs. The risk is drift: a manifest that disagrees with the
 * configs would give the switcher a stale name, or hand
 * findBestAtlasForPoint a stale bbox and send a visitor to the wrong atlas.
 *
 * The manifest is generated, not committed, so regenerate it here rather than
 * depending on whatever happens to be on disk.
 */
describe('atlas metadata manifest', () => {
    let manifest;
    let atlasIds;

    beforeAll(() => {
        execFileSync(
            process.execPath,
            ['--no-warnings=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/build-atlas-index.mjs'],
            { cwd: rootDir, stdio: 'pipe' }
        );
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        atlasIds = fs
            .readdirSync(configDir)
            .filter((f) => f.endsWith('.atlas.json'))
            .map((f) => f.replace(/\.atlas\.json$/, ''))
            .sort();
    });

    it('covers every local atlas config', () => {
        const missing = atlasIds.filter((id) => !(id in manifest));
        expect(
            missing,
            `config/*.atlas.json files with no manifest entry — they would vanish ` +
            `from the atlas switcher and from location-based atlas selection: ${missing.join(', ')}`
        ).toEqual([]);
    });

    it('is built by the same function the registry uses, not a second copy', () => {
        // The real drift risk is two implementations of the metadata record,
        // not a stale file: the manifest is generated during the build, so it
        // cannot lag the configs. Comparing a regenerated manifest against
        // buildAtlasMetadata() would be circular — both sides would move
        // together — so assert the structural guarantee instead.
        const script = fs.readFileSync(
            path.join(rootDir, 'scripts/build-atlas-index.mjs'), 'utf8'
        );
        expect(
            /import\s*\{[^}]*buildAtlasMetadata[^}]*\}\s*from\s*['"][^'"]*atlas-metadata\.js['"]/.test(script),
            'scripts/build-atlas-index.mjs must import buildAtlasMetadata from ' +
            'js/atlas-metadata.js so the manifest and the registry cannot disagree.'
        ).toBe(true);

        const registry = fs.readFileSync(path.join(rootDir, 'js/layer-registry.js'), 'utf8');
        expect(
            /buildAtlasMetadata\(/.test(registry),
            'js/layer-registry.js must build atlas metadata through ' +
            'buildAtlasMetadata() rather than its own object literal.'
        ).toBe(true);
    });

    it('gives every atlas a bbox, so location-based selection can place a point', () => {
        // findBestAtlasForPoint skips any atlas without a bbox, so a missing
        // one silently removes that atlas from the splash's location pick.
        const noBbox = atlasIds.filter((id) => !manifest[id]?.bbox);
        expect(
            noBbox,
            `atlases with no derivable bbox (needs a top-level bbox, map.bounds, ` +
            `or a geojson outline): ${noBbox.join(', ')}`
        ).toEqual([]);
    });

    it('carries the fields the app reads before an atlas is loaded', () => {
        // A deferred atlas is represented only by its manifest entry, so these
        // must be present or a consumer reads undefined.
        const required = ['url', 'isExternal', 'name', 'color', 'bbox', 'map', 'geojson'];
        const gaps = [];
        for (const id of atlasIds) {
            for (const key of required) {
                if (!(key in manifest[id])) gaps.push(`${id}.${key}`);
            }
        }
        expect(gaps, `missing manifest fields: ${gaps.join(', ')}`).toEqual([]);
    });

    it('stays far smaller than the configs it defers', () => {
        const manifestSize = fs.statSync(manifestPath).size;
        const configSize = atlasIds.reduce(
            (sum, id) => sum + fs.statSync(path.join(configDir, `${id}.atlas.json`)).size,
            0
        );
        // The whole point is that metadata is a small fraction of the configs.
        // If this ratio collapses, something large (a layers array, a big
        // geojson) has leaked into the metadata record.
        expect(
            manifestSize,
            `manifest is ${(manifestSize / 1024).toFixed(0)} KB against ` +
            `${(configSize / 1024).toFixed(0)} KB of configs — something large has ` +
            `leaked into buildAtlasMetadata()`
        ).toBeLessThan(configSize / 4);
    });
});
