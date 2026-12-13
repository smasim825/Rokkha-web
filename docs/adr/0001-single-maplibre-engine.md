# ADR 0001: One map engine (MapLibre), Leaflet removed

Date: 2026-12-08 · Branch: `ux-overhaul`

## Status

Partially done. `DistrictDetailMap.tsx` ported from Leaflet to MapLibre GL. The dead
`LeafletFloodMap.tsx` (unused anywhere in the app) deleted. `leaflet` and `@types/leaflet`
removed from `package.json`. The Leaflet CSS import dropped from `app/layout.tsx`.

## Context

Phase 5 of the UX-overhaul plan (`docs/superpowers/plans/2026-12-08-ux-overhaul.md`) asks for
"a single `RokkhaMap` base for FloodMapExplorer, CommandMap and DistrictDetailMap (Leaflet
removed)." Three map stacks existed: MapLibre GL (`FloodMapExplorer.tsx`, `CommandMap.tsx`) and
Leaflet (`DistrictDetailMap.tsx`, plus the already-unused `LeafletFloodMap.tsx`).

## Decision

Remove Leaflet from the app entirely rather than keep two map engines. `DistrictDetailMap.tsx`
(185 lines, a small self-contained district-centre preview map with an OSM raster source and a
handful of markers/popups) was the only live Leaflet user, so it was ported directly to
MapLibre GL using the same raster-tile pattern already used by `FloodMapExplorer.tsx`.

## Not done yet: the shared `RokkhaMap` base

`FloodMapExplorer.tsx` (~3,600 lines) and `CommandMap.tsx` (~1,000 lines) still each set up their
own MapLibre instance, sources and layers. Extracting a shared `RokkhaMap` base (map init,
Bangladesh bounds/style, district fill layer, marker helpers) is real work, not a rename, because:

- `FloodMapExplorer` carries forecast/history/point-check/river-station logic no other screen needs.
- `CommandMap` carries live team/mission clustering and routing no other screen needs.
- Both are load-bearing for the 26 Dec demo; a mid-refactor regression there is costly and none of
  the three maps is broken today, so there is no bug forcing the merge now.

**Recommendation:** defer the full merge past the 20 Dec feature freeze, done instead in a
follow-up pass with before/after screenshots of every map screen at 360/768/1024/1440. The shared
pieces to pull out first: the MapLibre style object (OSM raster + Bangladesh bounds), and a small
`Marker`-from-HTML helper, since those are now duplicated between `FloodMapExplorer.tsx` and
`DistrictDetailMap.tsx`.
