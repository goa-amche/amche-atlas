import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const globalsPath = path.join(rootDir, 'js/vendor/globals.js');

function jsFiles(dir) {
    const out = [];
    (function walk(d) {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
            if (entry.name.startsWith('.') || entry.name === 'tests' || entry.name === 'vendor') continue;
            const full = path.join(d, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.js')) out.push(full);
        }
    })(dir);
    return out;
}

/**
 * window.turf is assembled from named @turf imports so Rollup can drop the
 * rest of the library (540 KB -> ~150 KB). The cost of that is that a
 * `turf.somethingElse()` call site added later would not fail at build time —
 * it would throw a TypeError at runtime, on whatever rare path uses it.
 */
describe('vendor globals', () => {
    const src = fs.readFileSync(globalsPath, 'utf8');

    const exposed = new Set(
        (src.match(/window\.turf\s*=\s*\{([\s\S]*?)\};/)?.[1] ?? '')
            .split(',')
            .map((line) => line.split(':')[0].trim())
            .filter((name) => /^[a-zA-Z][a-zA-Z0-9]*$/.test(name))
    );

    const used = new Map();
    for (const f of jsFiles(path.join(rootDir, 'js'))) {
        const text = fs.readFileSync(f, 'utf8');
        for (const m of text.matchAll(/\bturf\.([a-zA-Z][a-zA-Z0-9]*)\s*\(/g)) {
            if (!used.has(m[1])) used.set(m[1], path.relative(rootDir, f));
        }
    }

    it('exposes every turf function the app calls', () => {
        const missing = [...used.entries()]
            .filter(([fn]) => !exposed.has(fn))
            .map(([fn, where]) => `turf.${fn}() called in ${where}`);

        expect(
            missing,
            'These turf functions are called but not exposed on window.turf in\n' +
            'js/vendor/globals.js. They will throw a TypeError at runtime.\n' +
            'Import each and add it to the object:\n  ' + missing.join('\n  ')
        ).toEqual([]);
    });

    it('does not expose turf functions nothing calls', () => {
        const unused = [...exposed].filter((fn) => !used.has(fn));
        expect(
            unused,
            `Exposed but never called — drop from js/vendor/globals.js to keep the bundle lean: ${unused.join(', ')}`
        ).toEqual([]);
    });

    it('is imported first in the page entry, before anything using the globals', () => {
        const entry = fs.readFileSync(path.join(rootDir, 'js/index.js'), 'utf8');
        const imports = [...entry.matchAll(/^import\s+[^;]*?['"]([^'"]+)['"];/gm)].map((m) => m[1]);
        expect(
            imports[0],
            'js/vendor/globals.js must be the first import in js/index.js so window.$, ' +
            'window.turf and window.marked exist before any other module evaluates.'
        ).toBe('./vendor/globals.js');
    });

    it('index.html no longer loads jquery, turf or marked from a CDN', () => {
        const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
        const leftovers = ['jquery', '@turf/turf', 'marked@']
            .filter((lib) => html.includes(`cdn.jsdelivr.net/npm/${lib}`));
        expect(leftovers, `still loaded from the CDN: ${leftovers.join(', ')}`).toEqual([]);
    });
});
