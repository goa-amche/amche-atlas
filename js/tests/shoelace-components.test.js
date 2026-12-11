import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const SKIP_DIRS = new Set([
    'node_modules', 'dist', 'coverage', 'playwright-report', 'test-results',
    'data', '.git',
]);

function sourceFiles() {
    const out = [];
    (function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (/\.(html|js|mjs)$/.test(entry.name)) out.push(full);
        }
    })(rootDir);
    return out;
}

/**
 * Shoelace components are custom elements: an `<sl-foo>` whose module was
 * never imported does not throw, it renders as an inert unstyled tag. Nothing
 * else in the suite would catch that, so compare what the source uses against
 * what js/shoelace/components.js imports.
 */
describe('Shoelace components', () => {
    const files = sourceFiles();
    const bundlePath = path.join(rootDir, 'js/shoelace/components.js');
    const bundle = fs.readFileSync(bundlePath, 'utf8');

    const imported = new Set(
        [...bundle.matchAll(/dist\/components\/([a-z0-9-]+)\//g)].map((m) => `sl-${m[1]}`)
    );

    const used = new Map();
    const testDir = path.join(rootDir, 'js/tests');
    for (const f of files) {
        // The bundle lists them as import paths, and the tests (including this
        // one) name tags in prose and fixtures — neither is real page usage.
        if (f === bundlePath || f.startsWith(testDir)) continue;
        const src = fs.readFileSync(f, 'utf8');
        const hits = [
            ...[...src.matchAll(/<(sl-[a-z0-9-]+)/g)].map((m) => m[1]),
            ...[...src.matchAll(/createElement\(\s*['"](sl-[a-z0-9-]+)['"]/g)].map((m) => m[1]),
        ];
        for (const tag of hits) {
            if (!used.has(tag)) used.set(tag, path.relative(rootDir, f));
        }
    }

    it('imports every <sl-*> element the source uses', () => {
        const missing = [...used.entries()]
            .filter(([tag]) => !imported.has(tag))
            .map(([tag, where]) => `${tag} (first seen in ${where})`);

        expect(
            missing,
            'These Shoelace elements are used but not imported in js/shoelace/components.js.\n' +
            'They will render as inert unstyled tags at runtime. Add an import for each:\n  ' +
            missing.join('\n  ')
        ).toEqual([]);
    });

    it('does not import components nothing uses', () => {
        // Not a failure of correctness, but dead weight in every page's bundle.
        const unused = [...imported].filter((tag) => !used.has(tag));
        expect(
            unused,
            `Imported but unused — remove from js/shoelace/components.js: ${unused.join(', ')}`
        ).toEqual([]);
    });

    it('no page loads Shoelace from a CDN any more', () => {
        const offenders = files
            .filter((f) => f.endsWith('.html'))
            .filter((f) => /cdn\.jsdelivr\.net\/npm\/@shoelace-style/.test(fs.readFileSync(f, 'utf8')))
            .map((f) => path.relative(rootDir, f));

        expect(
            offenders,
            `These pages still pull Shoelace from jsdelivr instead of the bundle: ${offenders.join(', ')}`
        ).toEqual([]);
    });
});
