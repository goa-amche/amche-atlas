---
name: atlas-config
description: Add or edit amche-atlas JSON configuration — config/*.atlas.json, config/_defaults.json, config/_map-layer-presets.json. Use when adding a layer to an atlas, creating a new atlas, changing layer styling/tags/order/defaults, or diagnosing why a configured layer does not appear, loses its style, or shows the wrong title.
---

# Atlas configuration

This app is configuration-driven: most behaviour changes are JSON edits, not
code. The cost of that is a cascade with non-obvious precedence and references
that the type system cannot check.

## The cascade, in load order

1. `config/_defaults.json` — per-layer-type defaults
2. `config/index.atlas.json` — main config; also declares the `atlases` list
3. `config/<id>.atlas.json` — themed atlases

Later wins. Scope a change as narrowly as it can go: if a style change belongs
to one layer in one atlas, put it on that layer, not in `_defaults.json`.
Editing `_defaults.json` changes every atlas, which is almost never what is
wanted and is the usual cause of "why did an unrelated map change?".

## Always validate before claiming done

```bash
npm run lint:json      # syntax + structure over config/*.atlas.json
npm test               # includes config-validation.test.js (layer-id references)
```

`config-validation.test.js` resolves layer `id` references across atlases,
including the `<atlasId>-<layerId>` prefixed form. A typo'd `id` in a
`layers` array is caught there and nowhere else at runtime — the layer just
silently does not appear.

## Then prove it in the browser

JSON that lints can still be wrong: a dead source URL, a `sourceLayer` that
does not exist in the tileset, a style key the type ignores. Load it:

```
?atlas=<id>&layers=<layer-id>
```

against the production build (`npm run build && npx vite preview --port 4036`).
Confirm the layer draws, its toggle works, and the attribution control shows
its `attribution` while visible. `docs/API.md` → URL API lists every parameter.

## Required and load-bearing fields

- `id` and `title` are required for layer presets.
- `type` selects the loader in `js/mapbox-api.js`. See the `layer-type` skill
  before introducing a new value.
- `tags` group layers in the UI; the `"N.Name"` prefix (e.g. `"1.Development
  Plans"`) controls sort order. Inconsistent prefixes across atlases make the
  layer control's grouping look arbitrary — match the neighbouring entries.
- `initiallyChecked: true` loads the layer at first paint unless `?layers=`
  overrides it. Every one of these is a cost paid by every visitor on that
  atlas; do not add one without a reason, and prefer leaving discovery to the
  layer control.
- Order within `layers` is visual order: **first = top**. See CLAUDE.md
  § "Layer Ordering Logic".

## Watch the startup cost

`js/layer-registry.js` fetches `index.atlas.json` and then every atlas in its
`atlases` list at boot — currently 17 files. Adding an atlas to that list adds
a request to every page load for every user, whether or not they open it. If
an atlas is niche, consider whether it needs to be in the eager list at all,
and check the effect with the `perf-budget` skill.

Remote atlases referenced by full URL (e.g. the `dfes-dmp` config fetched from
raw.githubusercontent.com) add third-party latency and a failure mode outside
this repo's control. Prefer local configs unless the data genuinely belongs to
another project.

## External sources rot

Layer sources are GitHub Gists, Maphub, mapwarper.net TMS, the
IndianOpenMaps vector-tile mirror, WMS endpoints. These go away without
notice, and a dead source is a visible glitch. Use the
`layer-source-verifier` agent to sweep every configured source before a
release rather than checking by hand.
