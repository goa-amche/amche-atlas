import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(rootDir, p), 'utf8');

/**
 * Returns the body of a class method, found by brace matching from its
 * signature, so a guard can assert what a specific method does rather than
 * what the whole file mentions.
 */
function methodBody(src, signature) {
    const start = src.indexOf(signature);
    if (start === -1) return null;
    const open = src.indexOf('{', start);
    if (open === -1) return null;

    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') {
            depth--;
            if (depth === 0) return src.slice(open + 1, i);
        }
    }
    return null;
}

/**
 * The cadastral plot table is a ~512 KB parquet footer fetched over HTTP range
 * requests. It used to load on every page load of an atlas with a
 * `cadastralSearch` block, for a survey search most visitors never open, and
 * it did so from two places at once: map-init's prewarmCadastral() and
 * CadastralSearchUI's constructor.
 *
 * It now loads when the user opens survey search. That is easy to undo by
 * accident — moving one call back into the constructor restores half a
 * megabyte to every page load, and nothing would fail, because the feature
 * still works either way. Hence these structural guards.
 */
describe('cadastral plot table loads lazily', () => {
    const ui = read('js/cadastral-search-ui.js');

    it('does not load the plot table from the UI constructor', () => {
        const ctor = methodBody(ui, 'constructor(');
        expect(ctor, 'could not locate the CadastralSearchUI constructor').not.toBeNull();
        expect(
            /_trackPlotsReady\s*\(/.test(ctor),
            'CadastralSearchUI\'s constructor must not call _trackPlotsReady(): that ' +
            'fetches the ~512 KB plot-table footer on page load, before the user has ' +
            'opened survey search. Trigger it from _setExpanded instead.'
        ).toBe(false);
    });

    it('loads the plot table when survey search is opened', () => {
        const setExpanded = methodBody(ui, '_setExpanded(expanded)');
        expect(setExpanded, 'could not locate _setExpanded').not.toBeNull();
        expect(
            /_trackPlotsReady\s*\(/.test(setExpanded),
            '_setExpanded must call _trackPlotsReady() when it expands, or opening ' +
            'survey search never starts the plot-table load and the field stays empty.'
        ).toBe(true);
    });

    it('keeps the village list eager, since it is 3 KB and labels the toggle', () => {
        const ctor = methodBody(ui, 'constructor(');
        expect(
            /_loadVillages\s*\(/.test(ctor),
            'the village list is small and the collapsed toggle reads from it, so it ' +
            'should still load with the page.'
        ).toBe(true);
    });

    it('is not prewarmed from the atlas-load path', () => {
        // Two call sites in js/map-init.js used to warm this at atlas load,
        // which is exactly the cost being avoided.
        const mapInit = read('js/map-init.js');
        expect(
            mapInit.match(/prewarm\w*Cadastral\w*\s*\(/g),
            'js/map-init.js must not prewarm cadastral data when an atlas loads — ' +
            'that is the page-load cost this change removed.'
        ).toBeNull();
    });
});
