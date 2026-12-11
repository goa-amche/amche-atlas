---
name: overlay-control
description: Build or restyle an amche-atlas map overlay tool so it matches the rest of the UI — the map console (map-control-bar + js/console/*) and the mapboxgl controls (terrain-3d, time, measure, orientation, scale, streetview, settings-menu, attribution, search-box). Use when adding a control, changing a control's icon/size/colour/active state, or when asked to make the overlay tools look consistent.
---

# Overlay tool UI

The tools layered over the map are the most visible surface of the app. Treat
"match what is already there" as the default requirement, not a polish pass.

## The convention already exists — find it before inventing one

Dev consolidated most overlay UI into a **map console**: `js/map-control-bar.js`
plus `js/console/*` (`console-head.js`, `find-panel.js`, `share-locations.js`,
`atlas-groups.js`, `find-rows.js`). That code already encodes the intended
button contract, in a small helper:

```js
function button(className, iconName, title) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = className;
    node.title = title;
    node.setAttribute('aria-label', title);   // always
    if (iconName) {                            // always <sl-icon>, never raw SVG
        const glyph = document.createElement('sl-icon');
        glyph.name = iconName;
        node.appendChild(glyph);
    }
    return node;
}
```

Note it exists **twice** — `js/map-control-bar.js:38` and
`js/console/console-head.js:21` — as near-duplicates. If you need it a third
time, export one and import it rather than copying it again.

## Rules

1. **No geometry or colour literals in JS.** Button size, icon size, text and
   background colour belong in `css/styles.css`, keyed off the control's
   class. If a value must be set from JS it is a state class (`.active`), not
   a pixel count.
2. **One icon system: `<sl-icon>`.** Shoelace is already loaded. Raw `<svg>`
   blocks bring their own `fill` and padding and are exactly why the
   stragglers below look unlike their neighbours.
3. **Every button gets `type="button"`, `title` and `aria-label`.** The console
   helper does this; a new control without them is an accessibility regression.
4. **Check `css/styles.css` before adding a rule.** It is thousands of lines
   and already contains control styling; appending a near-duplicate selector is
   how it got that long.

## Known stragglers (surveyed 2026-12-11 on dev)

These have not been migrated to the console convention and are the actual
consistency work:

| File | What is off |
|---|---|
| `js/time-control.js` | **17** jQuery `css: {...}` blocks — hardcoded sizes/colours in JS |
| `js/streetview-control.js` | 5 `style.cssText` blocks + 1 raw `<svg>` |
| `js/map-measure-control.js` | 3 raw `<svg>` icons; container class is `maplibregl-measures` |
| `js/map-orientation-control.js` | 2 raw `<svg>` icons |

`map-measure-control.js`'s `maplibregl-measures` class is a misnomer inherited
from upstream sample code. Note that renaming it is **not** purely cosmetic
here: dev supports MapLibre as a selectable renderer, so grep for the string
across `js/` and `css/` before touching it.

## Separate documents: the iframe tools

`map-export.html`, `map-creator.html` and `streetview.html` are separate
documents loaded into iframes (`js/map-export-control.js`,
`js/map-browser-control.js`, `js/streetview-control.js`). Each has its own CSS
and its own copy of the UI libraries, so a change to `css/styles.css` does not
reach inside them — that is why they drift from the host page. `map-creator.html`
still loads the **v3** `cdn.tailwindcss.com` Play CDN while `index.html` is on
Tailwind **v4**, which is a real source of visual divergence.

Earlier iframe tools (`map-inspector.html`, `map-browser.html`,
`map-information.html`) no longer exist — that UI moved in-page. Do not
reintroduce a standalone document for panel UI.

## Verify visually, in both themes and at phone width

Styling claims need a screenshot, not an assertion. Load the production build
(`npm run build && npx vite preview --port 4036`), open the control, and check
it beside its neighbours — a control that looks right alone can still be 2px
taller than the cluster it joins.

For the iframe tools, verify inside the iframe as the user sees it (open the
panel from the main app), not by loading the page standalone; standalone does
not show the host's sizing constraints.

Run the `perf-budget` skill afterwards if the change touched any page's CSS or
script tags — the iframe tools each carry their own library payload, so UI
edits there have a measurable load cost.
