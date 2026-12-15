# River-network foundation (HydroRIVERS + HydroBASINS)

Static geography only. Nothing here is used by the flood prediction, the XGBoost model, the SOS
priority rules or any rescue workflow, and it contains no live observations.

## Sources (official, downloaded 2026-12-15)

| Product | File | Version | CRS | SHA-256 of the zip |
|---|---|---|---|---|
| HydroRIVERS (Asia) | https://data.hydrosheds.org/file/HydroRIVERS/HydroRIVERS_v10_as_shp.zip | v1.0 (TechDoc v10) | EPSG:4326, unchanged | `29780b0a…98525` |
| HydroBASINS, standard, Asia, Pfafstetter level 7 | https://data.hydrosheds.org/file/hydrobasins/standard/hybas_as_lev07_v1c.zip | v1c | EPSG:4326, unchanged | `3ad21806…2d7` |

Levels 5 and 6 were also downloaded (`raw/`) but are not used. Level 7 was chosen as the first level that
resolves Bangladesh's own sub-basins (716 sub-basins over the whole connected GBM and neighbouring basins).
HydroBASINS standard files carry no parent-level column, so levels are not linked to each other here (that
would need spatial containment, which is not done).

Attribution (required): Lehner, B., Grill G. (2013): Global river hydrography and network routing: baseline
data and new approaches to study the world's large river systems. Hydrological Processes, 27(15): 2171-2186.
Data is available at www.hydrosheds.org.

Licence: the HydroSHEDS licence agreement (free for non-commercial and commercial use, attribution
required, redistribution restrictions). The full agreement has **not** been reviewed here. `raw/` and
`processed/` are git-ignored; do not publish them (or serve their geometry from a public API) before
reading the agreement.

## What was built

`scripts/build_hydro_foundation.py` (offline, read-only on all existing data) writes `processed/`.
`scripts/import_hydro_foundation.py` loads it into new `hydro_*` MongoDB collections, idempotently.

* **Reaches:** every reach whose `MAIN_RIV` is the outlet of a river basin that touches Bangladesh
  (922 outlets, 178,544 reaches), restricted to a long-term mean discharge of at least 1 m3/s
  (`ORD_FLOW` <= 6) plus any reach a kept reach drains into (51): **70,712 reaches**, original ids,
  all 14 source attributes and original geometry. Not clipped at the border: the network reaches
  73.6-97.7 E, 20.6-31.4 N (Himalaya and Tibetan side included).
* **Sub-basins:** 716 level-7 polygons of the same river basins, all 13 source attributes.
* **Topology:** only the documented `NEXT_DOWN` field. 70,549 reach links, 684 basin links.
  Checked: no duplicate ids, no dangling references, no cycles, up/down links consistent, and every
  reach ends where its downstream reach starts (70,549 joins, 0 mismatches). 15 sub-basin polygons are
  invalid in the source file; they are kept unchanged and flagged `geometry_valid: false`.
* **District links (new layer, legacy untouched):** 10,944 district-reach intersections and 327
  district-sub-basin overlaps, each with evidence status, method and limitations. All 64 districts have
  reaches; 18 have none with mean discharge >= 100 m3/s.
* **Stations:** the nine river sites (GloFAS grid cells, not physical gauges) with candidate reaches.
  8 are CANDIDATE, 1 (feni-area-river) is UNVERIFIED because 17 other large reaches compete within 15 km.
  None is VERIFIED: no BWDB/FFWC identifiers exist in the repository.
* **Legacy audit:** for each district, is its legacy station's candidate reach upstream or downstream of a
  reach in the district along `NEXT_DOWN`? 21 upstream, 10 downstream, 18 no connection found in this
  network, 15 unverifiable (feni-area-river).

## What this is not

* Not water levels, not discharge observations, not dam, barrage or Farakka operations.
* Not accurate for villages, small rivers, canals, embankments or tidal channels (global ~500 m product).
* "No connection found" means none in the >= 1 m3/s HydroRIVERS network (for example the Gorai-Madhumati
  and Old Brahmaputra systems may be missing). It is not proof of no hydraulic link.
* A reach touching a district does not mean the river floods it.

## Rebuild

```
# raw downloads (see table) into data/hydro/raw/, unzip, then from Backend/:
python scripts/build_hydro_foundation.py
python scripts/import_hydro_foundation.py --uri <mongodb uri> --database <name>   # explicit target; Atlas refused without --allow-remote
python -m pytest tests/test_hydro_topology.py tests/test_api_hydro.py tests/test_hydro_foundation.py
```
