/**
 * Builds the per-atlas metadata record the app keeps for every atlas,
 * independently of that atlas's layers.
 *
 * Used from two places, which is the point: js/layer-registry.js builds the
 * record when it loads a full atlas config, and scripts/build-atlas-index.mjs
 * builds the same record at build time for config/_atlas-index.json. Sharing
 * one function means the manifest and a freshly-loaded config can't disagree
 * about an atlas's bbox, name or colour.
 *
 * Deliberately excludes `layers`: those are registered separately and are
 * what makes an atlas config large (521 KB across the 17 local atlases,
 * against 11.6 KB for every atlas's metadata combined). The split is what
 * lets the app know about every atlas at startup while fetching only the
 * configs it actually needs.
 *
 * Pure, with no DOM or network access, so the build script can import it
 * directly.
 */

/**
 * Bounding box as [west, south, east, north], from whichever of the three
 * shapes an atlas config uses, or null when it declares no extent.
 */
export function extractBbox(config) {
    // 1. Top-level bbox [west, south, east, north]
    if (config.bbox && Array.isArray(config.bbox) && config.bbox.length === 4) {
        return config.bbox;
    }

    // 2. map.bounds, which is [[west, south], [east, north]]
    if (config.map && config.map.bounds && Array.isArray(config.map.bounds)) {
        const bounds = config.map.bounds;
        if (bounds.length === 2 && Array.isArray(bounds[0]) && Array.isArray(bounds[1])) {
            const [sw, ne] = bounds;
            return [sw[0], sw[1], ne[0], ne[1]];
        }
    }

    // 3. The outline geojson, if the atlas ships one.
    if (config.geojson) {
        return extractBboxFromGeojson(config.geojson);
    }

    return null;
}

/** Bounding box of a GeoJSON outline's first feature. */
export function extractBboxFromGeojson(geojson) {
    if (!geojson || !geojson.features || geojson.features.length === 0) return null;

    const feature = geojson.features[0];
    if (!feature.geometry || !feature.geometry.coordinates) return null;

    // Polygon coordinates are [[[lon, lat], ...]]; take the outer ring.
    const coords = feature.geometry.coordinates[0];
    if (!coords || coords.length === 0) return null;

    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    coords.forEach(([lon, lat]) => {
        west = Math.min(west, lon);
        south = Math.min(south, lat);
        east = Math.max(east, lon);
        north = Math.max(north, lat);
    });

    return [west, south, east, north];
}

/**
 * The metadata record for one atlas.
 *
 * Every field the app reads about an atlas before (or without) loading its
 * layers lives here. Adding a field that callers read off getAtlasMetadata()
 * means adding it here, so the build-time manifest carries it too —
 * js/tests/atlas-manifest.test.js fails if the manifest and this function
 * disagree.
 *
 * @param {string} atlasId
 * @param {object} config  The parsed atlas config.
 * @param {{url?: string|null}} [opts]  Resolved URL the config came from.
 */
export function buildAtlasMetadata(atlasId, config, { url = null } = {}) {
    return {
        // Resolved URL the config was loaded from (external URL for cross-repo
        // atlases, local config/<id>.atlas.json otherwise). Lets other modules
        // re-fetch the correct source instead of assuming a local file.
        url: url || `config/${atlasId}.atlas.json`,
        // True for cross-repo atlases referenced by full URL in index's
        // `atlases` array. Used to exclude them from location-based
        // ?atlas auto-detection (see SplashScreenManager).
        isExternal: !!url && (url.startsWith('http://') || url.startsWith('https://')),
        color: config.color || '#2563eb',
        name: config.name || config.title || atlasId,
        map: config.map || null,
        areaOfInterest: config.areaOfInterest || '',
        description: config.description || '',
        // Credit for the atlas, and the attribution of any of its layers
        // that does not set its own (see _resolveLayer)
        attribution: config.attribution || '',
        bbox: extractBbox(config),
        geojson: config.geojson || null,
        tags: config.tags || [],
        icon: config.icon || null,
        headerImage: config.headerImage || null,
        // Atlas-level style/inspect defaults cascaded to every layer in this atlas
        // (see _resolveLayer). `stylePresets` is a named-preset dictionary that layers
        // may opt into via `stylePreset: "<name>"`.
        style: config.style || null,
        inspect: config.inspect || null,
        stylePresets: config.stylePresets || null,
        // Reusable values the atlas file declared, kept so style references
        // (`"$name"`) added at runtime can still be resolved - see js/style-references.js.
        constants: config.constants || null,
        cadastralSearch: config.cadastralSearch || null,
        // The atlas's own pins and routes (docs/API.md "Atlas-level markers
        // and routes"), loaded by a live switch through js/atlas-pins.js.
        markers: Array.isArray(config.markers) ? config.markers : null,
        routes: Array.isArray(config.routes) ? config.routes : null,
    };
}
