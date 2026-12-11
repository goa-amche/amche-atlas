/**
 * jQuery, Turf and marked as globals, bundled instead of fetched from a CDN.
 *
 * These used to be three `<script defer>` tags from jsdelivr that set
 * `window.$`, `window.turf` and `window.marked` before the app's module graph
 * ran. Roughly 660 KB over three third-party round trips, of which Turf alone
 * was 540 KB -- for sixteen functions.
 *
 * The app calls them as globals from ~30 files, so this keeps the globals
 * rather than converting every call site; the win is bundling and, for Turf,
 * tree-shaking. Importing named functions from @turf/turf lets Rollup drop
 * the rest of the library.
 *
 * MUST be the first import in the page entry. ES module imports evaluate
 * depth-first in source order, so importing this first guarantees the globals
 * exist before any other module's top-level code runs. No module currently
 * uses them at import time (they are only called from functions), and no
 * inline script in index.html touches them, so this ordering is sufficient
 * rather than merely lucky -- but keep it first regardless.
 */

import $ from 'jquery';
import { marked } from 'marked';

import area from '@turf/area';
import bbox from '@turf/bbox';
import bboxPolygon from '@turf/bbox-polygon';
import booleanIntersects from '@turf/boolean-intersects';
import center from '@turf/center';
import centroid from '@turf/centroid';
import difference from '@turf/difference';
import distance from '@turf/distance';
import explode from '@turf/explode';
import length from '@turf/length';
import lineSegment from '@turf/line-segment';
import polygonToLine from '@turf/polygon-to-line';
import union from '@turf/union';
import { featureCollection, point, polygon } from '@turf/helpers';

window.$ = window.jQuery = $;
window.marked = marked;

/**
 * Only the functions the app calls. Adding a `turf.<fn>` call site means
 * adding it here too -- js/tests/vendor-globals.test.js scans for `turf.*`
 * usage and fails if one is missing, because an absent function would only
 * surface as a runtime TypeError on whatever rare path uses it.
 */
window.turf = {
    area,
    bbox,
    bboxPolygon,
    booleanIntersects,
    center,
    centroid,
    difference,
    distance,
    explode,
    featureCollection,
    length,
    lineSegment,
    point,
    polygon,
    polygonToLine,
    union,
};
