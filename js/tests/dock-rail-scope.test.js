import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const src = fs.readFileSync(path.join(rootDir, 'js/map-marker-manager.js'), 'utf8');

/**
 * The docked marker column is positioned off the top-right tool rail. The
 * console's atlas browser mounts a *second* map (`.mini-map`, see
 * js/console/atlas-sources.js), and its control containers carry the very
 * same `*-ctrl-top-right` classes. A document-wide lookup can therefore
 * return that hidden 0x0 rail at left 0 instead of the real one, which
 * drives dockWidth to 0 and collapses the whole dock column onto the left
 * edge of the screen.
 *
 * Observed live: two matching containers, the atlas browser's at left 0 with
 * no children, the map's at the viewport edge. Which one `querySelector`
 * returns depends on whether the atlas browser has been built yet, so the
 * bug is intermittent — hence a guard rather than trusting review.
 */
describe('docked marker column finds the right tool rail', () => {
    it('looks the rail up inside the map container, not the whole document', () => {
        const docWide = /document\s*\.\s*querySelector\(\s*['"][^'"]*ctrl-top-right/;
        expect(
            docWide.test(src),
            'js/map-marker-manager.js must not resolve the top-right rail with a ' +
            'document-wide query: the console atlas browser\'s mini-map has a rail ' +
            'with the same classes. Use this._map.getContainer().querySelector(...).'
        ).toBe(false);

        expect(
            /getContainer\(\)[\s\S]{0,80}querySelector\(\s*['"][^'"]*ctrl-top-right/.test(src),
            'the rail lookup should be scoped with this._map.getContainer().querySelector(...)'
        ).toBe(true);
    });

    it('matches the MapLibre rail class too, since ?renderer=maplibre may omit the mapbox one', () => {
        const m = src.match(/getContainer\(\)[\s\S]{0,120}?querySelector\(\s*(['"])([^'"]+)\1/);
        expect(m, 'could not find the scoped rail lookup').not.toBeNull();
        expect(
            m[2].includes('maplibregl-ctrl-top-right'),
            `the rail selector is "${m?.[2]}" — it must also match ` +
            '.maplibregl-ctrl-top-right for the MapLibre renderer.'
        ).toBe(true);
    });
});
