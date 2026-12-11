---
name: layer-type
description: Add, modify or audit an amche-atlas layer source type (style, vector, geojson, tms, wmts, wms, cog, csv, sheet, overpass, js, img, raster-style-layer, layer-group). Use whenever a new `type` value is introduced in js/mapbox-api.js, when an existing type's loader/visibility/opacity/removal behaviour changes, or when asked why a layer type renders in the wrong stacking slot.
---

# Layer source types

A layer type is not one function — it is a contract spread across five
dispatch switches, a stacking-slot decision, and the public API doc. Missing
one leaves a type that loads but cannot be hidden, cannot be removed, or
silently renders under the basemap.

## The checklist already exists — execute it, don't re-derive it

`docs/API.md` → **"Adding a New Layer Type"** (search that heading) is the
canonical list. Read it before editing. This skill exists to make sure it is
actually followed and verified, because the repo's own CLAUDE.md calls the
doc update non-negotiable and part of the same change, not a follow-up.

## Verify, don't assume

After editing, prove each touchpoint rather than trusting that it was done.
Replace `<type>` with the new type name:

```bash
# 1. All five dispatch switches in mapbox-api.js must name the type.
#    Expect 5+ hits across createLayerGroup, updateLayerGroupVisibility,
#    removeLayerGroup, updateLayerOpacity, getLayerGroupIds.
grep -n "'<type>'" js/mapbox-api.js

# 2. The stacking slot must be decided explicitly in getInsertPosition().
#    Raster-like types belong in the 'bottom' bucket; vector-like types that
#    are queried and sit between basemap and labels return null (middle).
grep -n "getInsertPosition" -A 40 js/layer-order-manager.js | grep -n "<type>"

# 3. The four handler methods must exist.
grep -nE "_create|_update.*Visibility|_remove|_update.*Opacity" js/mapbox-api.js | grep -i "<type>"

# 4. docs/API.md must document it AND list it in Common Properties.
grep -n "<type>" docs/API.md
```

A type is not done until all four return hits. If step 2 returns nothing the
type falls through to the default slot — that is a real bug even when the
layer looks fine in the one atlas you tested, because ordering only breaks
once another layer is stacked with it.

## Then exercise it for real

Config-only validation is not enough; these are network-bound loaders.

```bash
npm run lint:json
npm test                      # includes config-validation
npm test -- build-config      # if a page or non-module script was added
```

Then load the layer in the browser against the production build and confirm
all four behaviours, not just the first:

1. it draws,
2. the layer control's toggle hides **and** re-shows it,
3. the opacity slider moves it,
4. removing it from `?layers=` leaves no orphan map layers or sources.

Use the URL API to isolate it: `?layers=<layer-id>` plus `?atlas=<id>`. See
`docs/API.md` → URL API.

## Ordering is counter-intuitive here — re-read it before touching slots

First layer in `?layers=` renders **on top**; layers are added to the map in
reverse of URL order; basemap-tagged layers are a separately-reversed group
added before overlays; `_state.groups` stores config/visual order, not map
order. CLAUDE.md § "Layer Ordering Logic" has the full rules. Always go
through `js/layer-order-manager.js` rather than reimplementing a comparison.

## Keep the doc honest

CLAUDE.md lists a shorter set of types than `docs/API.md` does (the doc also
covers `js`, `sheet` and `overpass`). When adding a type, update
`docs/API.md` — it is the canonical reference — and fix CLAUDE.md's list in
the same change if it drifts further.
