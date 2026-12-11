/**
 * MeasureControl - draw lines/polygons and measure their length and area.
 *
 * Adapted from https://github.com/jdsantos/maplibre-gl-measures for Mapbox GL JS.
 * Uses the globally loaded MapboxDraw (@mapbox/mapbox-gl-draw) and turf (@turf/turf).
 */

import { trackEvent } from './analytics.js';
import { button } from './console/find-rows.js';

const DRAW_LABELS_SOURCE_ID = 'source-draw-labels';
const DRAW_LABELS_LAYER_ID = 'layer-draw-labels';
const DRAW_NODES_SOURCE_ID = 'source-draw-nodes';
const DRAW_NODES_LAYER_ID = 'layer-draw-nodes';
const EMPTY_DATA = { type: 'FeatureCollection', features: [] };

const lengthUnits = { m: 1, km: 1000, mi: 1609.344, ft: 0.3048 };
const areaUnits = { m2: 1, ha: 10000, km2: 1000000, ac: 4046.8564224, mi2: 2589988.110336, ft2: 0.092903 };

export class MeasureControl {
    constructor(options = {}) {
        this.options = {
            units: 'metric',
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
            style: {},
            ...options
        };

        const s = this.options.style;
        this._drawCtrl = new MapboxDraw({
            displayControlsDefault: false,
            styles: [
                {
                    id: 'gl-draw-line',
                    type: 'line',
                    filter: ['all', ['==', '$type', 'LineString'], ['!=', 'mode', 'static']],
                    layout: { 'line-cap': 'round', 'line-join': 'round' },
                    paint: {
                        'line-color': s?.lengthMeasurement?.lineColor ?? '#D20C0C',
                        'line-dasharray': [0.2, 2],
                        'line-width': s?.lengthMeasurement?.lineWidth ?? 2
                    }
                },
                {
                    id: 'gl-draw-polygon-fill',
                    type: 'fill',
                    filter: ['all', ['==', '$type', 'Polygon'], ['!=', 'mode', 'static']],
                    paint: {
                        'fill-color': s?.areaMeasurement?.fillColor ?? '#D20C0C',
                        'fill-outline-color': s?.areaMeasurement?.fillOutlineColor ?? '#D20C0C',
                        'fill-opacity': s?.areaMeasurement?.fillOpacity ?? 0.1
                    }
                },
                {
                    id: 'gl-draw-polygon-stroke-active',
                    type: 'line',
                    filter: ['all', ['==', '$type', 'Polygon'], ['!=', 'mode', 'static']],
                    layout: { 'line-cap': 'round', 'line-join': 'round' },
                    paint: {
                        'line-color': s?.areaMeasurement?.fillOutlineColor ?? '#D20C0C',
                        'line-dasharray': [0.2, 2],
                        'line-width': s?.areaMeasurement?.lineWidth ?? 2
                    }
                },
                {
                    id: 'gl-draw-polygon-and-line-vertex-halo-active',
                    type: 'circle',
                    filter: ['all', ['==', 'meta', 'vertex'], ['==', '$type', 'Point'], ['!=', 'mode', 'static']],
                    paint: {
                        'circle-radius': (s?.common?.midPointRadius ?? 3) + 2,
                        'circle-color': s?.common?.midPointHaloColor ?? '#FFF'
                    }
                },
                {
                    id: 'gl-draw-polygon-and-line-vertex-active',
                    type: 'circle',
                    filter: ['all', ['==', 'meta', 'vertex'], ['==', '$type', 'Point'], ['!=', 'mode', 'static']],
                    paint: {
                        'circle-radius': s?.common?.midPointRadius ?? 3,
                        'circle-color': s?.common?.midPointColor ?? '#fbb03b'
                    }
                },
                {
                    id: 'gl-draw-line-static',
                    type: 'line',
                    filter: ['all', ['==', '$type', 'LineString'], ['==', 'mode', 'static']],
                    layout: { 'line-cap': 'round', 'line-join': 'round' },
                    paint: {
                        'line-color': s?.lengthMeasurement?.lineColor ?? '#D20C0C',
                        'line-width': s?.lengthMeasurement?.lineWidth ?? 3
                    }
                },
                {
                    id: 'gl-draw-polygon-fill-static',
                    type: 'fill',
                    filter: ['all', ['==', '$type', 'Polygon'], ['==', 'mode', 'static']],
                    paint: {
                        'fill-color': s?.areaMeasurement?.fillColor ?? '#D20C0C',
                        'fill-outline-color': s?.areaMeasurement?.fillOutlineColor ?? '#D20C0C',
                        'fill-opacity': s?.areaMeasurement?.fillOpacity ?? 0.1
                    }
                },
                {
                    id: 'gl-draw-polygon-stroke-static',
                    type: 'line',
                    filter: ['all', ['==', '$type', 'Polygon'], ['==', 'mode', 'static']],
                    layout: { 'line-cap': 'round', 'line-join': 'round' },
                    paint: {
                        'line-color': s?.areaMeasurement?.fillOutlineColor ?? '#D20C0C',
                        'line-width': s?.areaMeasurement?.lineWidth ?? 2
                    }
                }
            ]
        });
    }

    onAdd(map) {
        this._map = map;
        this._map.addControl(this._drawCtrl, 'top-left');
        // MapboxDraw renders an empty control group (displayControlsDefault: false);
        // it is hidden via the `.mapboxgl-ctrl-group:empty` rule in css/styles.css.
        this._initControl();
        this._registerEvents();
        this._recreateSourceAndLayers();
        // Start collapsed: measurements hidden until the control is toggled on.
        this._setMeasurementsVisible(false);
        return this._container;
    }

    onRemove() {
        try {
            if (this._map.getLayer(DRAW_LABELS_LAYER_ID)) this._map.removeLayer(DRAW_LABELS_LAYER_ID);
            if (this._map.getLayer(DRAW_NODES_LAYER_ID)) this._map.removeLayer(DRAW_NODES_LAYER_ID);
            if (this._map.getSource(DRAW_LABELS_SOURCE_ID)) this._map.removeSource(DRAW_LABELS_SOURCE_ID);
            if (this._map.getSource(DRAW_NODES_SOURCE_ID)) this._map.removeSource(DRAW_NODES_SOURCE_ID);
            this._map.removeControl(this._drawCtrl);
        } catch (e) { /* ignore */ }
        if (this._container?.parentNode) this._container.parentNode.removeChild(this._container);
        this._map = undefined;
    }

    _initControl() {
        this._expanded = false;
        this._container = document.createElement('div');
        this._container.className = 'mapboxgl-ctrl mapboxgl-ctrl-group maplibregl-measures';

        // Single toggle button; expands to reveal the measure tools.
        this._toggleBtn = button('measure-toggle-btn', 'rulers', 'Measure distance and area');
        this._toggleBtn.addEventListener('click', () => this._toggleTools());
        this._container.appendChild(this._toggleBtn);

        // Sub-tools, hidden until the control is toggled on.
        this._toolsContainer = document.createElement('div');
        this._toolsContainer.className = 'measure-tools';
        this._container.appendChild(this._toolsContainer);

        this._initDrawBtn(this._drawCtrl.modes.DRAW_LINE_STRING);
        this._initDrawBtn(this._drawCtrl.modes.DRAW_POLYGON);
        this._initClearBtn();
    }

    _toggleTools() {
        this._expanded = !this._expanded;
        this._toolsContainer.classList.toggle('measure-tools--open', this._expanded);
        this._toggleBtn.classList.toggle('active', this._expanded);
        if (this._expanded) {
            trackEvent('measure_use');
            // Reveal existing measurements and activate line measurement by default.
            this._setMeasurementsVisible(true);
            const lineMode = this._drawCtrl.modes.DRAW_LINE_STRING;
            try { this._drawCtrl.changeMode(lineMode); } catch (e) { /* ignore */ }
            this._setActiveMode(lineMode);
        } else {
            // Leave any active drawing mode and hide measurements when collapsing.
            try { this._drawCtrl.changeMode('simple_select'); } catch (e) { /* ignore */ }
            this._setActiveMode(null);
            this._setMeasurementsVisible(false);
        }
    }

    _setActiveMode(mode) {
        this._toolsContainer.querySelectorAll('button[data-mode]').forEach((b) => {
            b.classList.toggle('active', b.dataset.mode === mode);
        });
    }

    _initDrawBtn(mode) {
        const isLine = mode === this._drawCtrl.modes.DRAW_LINE_STRING;
        const btn = isLine
            ? button('', 'bezier2', 'Measure distance')
            : button('', 'pentagon', 'Measure area');
        btn.dataset.mode = mode;
        btn.addEventListener('click', () => {
            this._drawCtrl.changeMode(mode);
            this._setActiveMode(mode);
        });
        this._toolsContainer.appendChild(btn);
    }

    _initClearBtn() {
        const btn = button('', 'trash', 'Clear measurements');
        btn.addEventListener('click', () => {
            this._drawCtrl.deleteAll();
            this._updateLabels();
        });
        this._toolsContainer.appendChild(btn);
    }

    _registerEvents() {
        this._map.on('draw.create', () => this._updateLabels());
        this._map.on('draw.update', () => this._updateLabels());
        this._map.on('draw.delete', () => this._updateLabels());
        this._map.on('draw.render', () => this._updateLabels());
        this._map.on('draw.modechange', (e) => this._setActiveMode(e.mode));
        // Re-add the labels source/layer if the style is reloaded, preserving
        // the current toggle visibility state.
        this._map.on('styledata', () => {
            this._recreateSourceAndLayers();
            this._setMeasurementsVisible(this._expanded);
        });
    }

    _setMeasurementsVisible(visible) {
        if (!this._map) return;
        const vis = visible ? 'visible' : 'none';
        const drawSources = ['mapbox-gl-draw-hot', 'mapbox-gl-draw-cold'];
        this._map.getStyle().layers.forEach((l) => {
            if (drawSources.includes(l.source)) {
                try { this._map.setLayoutProperty(l.id, 'visibility', vis); } catch (e) { /* ignore */ }
            }
        });
        [DRAW_NODES_LAYER_ID, DRAW_LABELS_LAYER_ID].forEach((id) => {
            if (this._map.getLayer(id)) {
                try { this._map.setLayoutProperty(id, 'visibility', vis); } catch (e) { /* ignore */ }
            }
        });
    }

    _recreateSourceAndLayers() {
        if (!this._map) return;
        const s = this.options.style;
        // Vertex node markers (added below the labels so labels stay on top).
        if (!this._map.getSource(DRAW_NODES_SOURCE_ID)) {
            this._map.addSource(DRAW_NODES_SOURCE_ID, { type: 'geojson', data: EMPTY_DATA });
        }
        if (!this._map.getLayer(DRAW_NODES_LAYER_ID)) {
            this._map.addLayer({
                id: DRAW_NODES_LAYER_ID,
                type: 'circle',
                source: DRAW_NODES_SOURCE_ID,
                paint: {
                    'circle-radius': s?.node?.radius ?? 4,
                    'circle-color': s?.node?.color ?? '#fff',
                    'circle-stroke-width': s?.node?.strokeWidth ?? 2,
                    'circle-stroke-color': s?.node?.strokeColor ?? '#D20C0C'
                }
            });
        }
        if (!this._map.getSource(DRAW_LABELS_SOURCE_ID)) {
            this._map.addSource(DRAW_LABELS_SOURCE_ID, { type: 'geojson', data: EMPTY_DATA });
        }
        if (!this._map.getLayer(DRAW_LABELS_LAYER_ID)) {
            this._map.addLayer({
                id: DRAW_LABELS_LAYER_ID,
                type: 'symbol',
                source: DRAW_LABELS_SOURCE_ID,
                layout: {
                    'text-font': [this.options?.style?.text?.font ?? 'Open Sans Bold'],
                    'text-field': ['get', 'measurement'],
                    'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
                    'text-radial-offset': this.options?.style?.text?.radialOffset ?? 0.5,
                    'text-justify': 'auto',
                    'text-letter-spacing': this.options?.style?.text?.letterSpacing ?? 0.05,
                    'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 10, 12, 13, 14, 14, 16, 18, 18]
                },
                paint: {
                    'text-color': this.options?.style?.text?.color ?? '#D20C0C',
                    'text-halo-color': this.options?.style?.text?.haloColor ?? '#fff',
                    'text-halo-width': this.options?.style?.text?.haloWidth ?? 2
                }
            });
        }
    }

    _updateLabels() {
        if (!this._map) return;
        let source = this._map.getSource(DRAW_LABELS_SOURCE_ID);
        if (!source) {
            this._recreateSourceAndLayers();
            source = this._map.getSource(DRAW_LABELS_SOURCE_ID);
        }
        if (source) source.setData(this._getDrawnFeatures());

        const nodeSource = this._map.getSource(DRAW_NODES_SOURCE_ID);
        if (nodeSource) nodeSource.setData(this._getNodeFeatures());
    }

    _getNodeFeatures() {
        const features = [];
        this._drawCtrl.getAll().features.forEach((feature) => {
            try {
                if (feature.geometry.type === 'LineString' || feature.geometry.type === 'Polygon') {
                    turf.explode(feature).features.forEach((p) => features.push(p));
                }
            } catch (e) { /* ignore malformed in-progress geometry */ }
        });
        return { type: 'FeatureCollection', features };
    }

    _getDrawnFeatures() {
        const features = [];
        const drawn = this._drawCtrl.getAll();
        drawn.features.forEach((feature) => {
            try {
                if (feature.geometry.type === 'Polygon') {
                    const centroid = turf.centroid(feature);
                    const perimeter = turf.length(turf.polygonToLine(feature)) * 1000; // km -> m
                    centroid.properties = {
                        measurement: `${this._formatArea(turf.area(feature))}\n${this._formatLength(perimeter)}`
                    };
                    features.push(centroid);
                } else if (feature.geometry.type === 'LineString') {
                    if (this.options?.showOnlyTotalLineLength) {
                        const centroid = turf.centroid(feature);
                        centroid.properties = { measurement: this._formatLength(turf.length(feature) * 1000) };
                        features.push(centroid);
                    } else {
                        turf.lineSegment(feature).features.forEach((segment) => {
                            const centroid = turf.centroid(segment);
                            centroid.properties = { measurement: this._formatLength(turf.length(segment) * 1000) };
                            features.push(centroid);
                        });
                    }
                }
            } catch (e) { /* ignore malformed in-progress geometry */ }
        });
        return { type: 'FeatureCollection', features };
    }

    _formatLength(meters) {
        const imperial = this.options?.units === 'imperial';
        let val, unit;
        if (imperial) {
            const ft = meters / lengthUnits.ft;
            if (ft < 5280) { val = ft; unit = 'ft'; }
            else { val = meters / lengthUnits.mi; unit = 'mi'; }
        } else {
            if (meters < 1000) { val = meters; unit = 'm'; }
            else { val = meters / lengthUnits.km; unit = 'km'; }
        }
        return `${this._localeNumber(val)} ${unit}`;
    }

    _formatArea(sqMeters) {
        const imperial = this.options?.units === 'imperial';
        let val, unit;
        if (imperial) {
            const ft2 = sqMeters / areaUnits.ft2;
            if (ft2 < 43560) { val = ft2; unit = 'ft²'; }
            else if (ft2 < 6272640) { val = sqMeters / areaUnits.ac; unit = 'ac'; }
            else { val = sqMeters / areaUnits.mi2; unit = 'mi²'; }
        } else {
            if (sqMeters < 10000) { val = sqMeters; unit = 'm²'; }
            else if (sqMeters < 1000000) { val = sqMeters / areaUnits.ha; unit = 'ha'; }
            else { val = sqMeters / areaUnits.km2; unit = 'km²'; }
        }
        return `${this._localeNumber(val)} ${unit}`;
    }

    _localeNumber(num) {
        return num.toLocaleString(undefined, {
            minimumFractionDigits: this.options.minimumFractionDigits,
            maximumFractionDigits: this.options.maximumFractionDigits
        });
    }
}
