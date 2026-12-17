"""M06 / Phase B: catchment-aware river relations for ALL nine river points x 64 districts (offline, read-only).

The delivered river-link file judges only the ONE point each district is linked to (the nearest of nine GloFAS cells).
This script computes, from the documented HydroRIVERS network and HydroBASINS sub-basins only (never from proximity),
the relation between every river point and every district, including the distance ALONG THE RIVER, and:

  * reproduces the delivered classification for the current links (it must match exactly; otherwise it stops),
  * adds `river_path_km` to every connected link (how far the water travels, from HydroRIVERS DIST_DN_KM),
  * lists better-evidenced alternative points per district as ADVISORY candidates only,
  * marks every relation that needs a hydrologist (all of them: "verified" means dataset-derived checks agree).

It never changes a classification, the model's river input, or any database. Output: data/ml/catchment_relations.json
(classes, ids and numbers only; no river geometry, because public HydroSHEDS geometry is not cleared, see data/hydro/LICENSE_REVIEW.md).
Run:  python scripts/geospatial/catchment_relations.py
"""
from __future__ import annotations

import collections
import hashlib
import json
import math
import sys
from pathlib import Path

from shapely.geometry import Point, shape

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from app.modules.geospatial.river_links import CLASSES, classify  # noqa: E402
from app.modules.hydro.topology import downstream_path, upstream_index, upstream_set  # noqa: E402

HYDRO = ROOT / "data" / "hydro" / "processed"
OUT = ROOT / "data" / "ml" / "catchment_relations.json"
CURRENT = ROOT / "data" / "ml" / "river_link_credibility.json"

STRENGTH = {c: i for i, c in enumerate(reversed(CLASSES))}   # unavailable < not_local < nearby_unverified < verified_catchment < verified_local
LONG_PATH_KM = 100.0     # the delivered note says catchment links can be ~100 km: these are listed for specialist review first
RELATION_UP, RELATION_DOWN = "station_upstream_of_district_reach", "station_downstream_of_district_reach"


def km(a, b) -> float:
    (lon1, lat1), (lon2, lat2) = a, b
    p1, p2 = math.radians(lat1), math.radians(lat2)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


def network_relation(station_reach, district_reaches, next_down, up, dist_dn, length):
    """(relation, river_path_km, connecting_reach_id) between one station reach and one district's reach set.

    Upstream: following NEXT_DOWN from the station reach reaches a district reach (water at the point flows on towards the district).
    Downstream: a district reach drains into the station reach. Distances are along the river: the difference of DIST_DN_KM
    (distance from each reach's downstream end to the outlet), so they are exact up to the length of the two end reaches."""

    if station_reach in district_reaches:
        # the delivered rule counts the point's own reach crossing the district as 'upstream' (distance 0)
        return RELATION_UP, 0.0, station_reach

    for node in downstream_path(next_down, station_reach):
        if node in district_reaches:
            return RELATION_UP, round(dist_dn[station_reach] - dist_dn[node], 1), node

    drains, _ = upstream_set(up, station_reach)
    hits = [n for n in drains if n in district_reaches]
    if hits:
        nearest = min(hits, key=lambda n: dist_dn[n] - dist_dn[station_reach])
        return RELATION_DOWN, round(dist_dn[nearest] - dist_dn[station_reach], 1), nearest

    return "no_network_connection_found", None, None


def main() -> None:
    districts = {f["properties"]["pcode"]: f for f in json.loads((ROOT / "data/boundaries/bangladesh_districts.geojson").read_text())["features"]}
    polygons = {p: shape(f["geometry"]) for p, f in districts.items()}
    sites = {s["site_id"]: s for s in json.loads((ROOT / "data/ingestion/sites.json").read_text())["sites"]}
    static = {r["pcode"]: r for r in json.loads((ROOT / "data/ml/district_static.json").read_text())["districts"]}
    stations = {s["site_id"]: s for s in json.loads((HYDRO / "station_links.json").read_text())}
    summary = json.loads((HYDRO / "district_summary.json").read_text())
    current = {d["pcode"]: d for d in json.loads(CURRENT.read_text())["districts"]}

    next_down, dist_dn, length, flow = {}, {}, {}, {}
    for line in (HYDRO / "reaches.ndjson").open():
        r = json.loads(line)
        src = r["source"]
        next_down[r["_id"]], dist_dn[r["_id"]], length[r["_id"]], flow[r["_id"]] = src["NEXT_DOWN"], src["DIST_DN_KM"], src["LENGTH_KM"], src["DIS_AV_CMS"]
    up = upstream_index(next_down)

    reaches, basins = collections.defaultdict(dict), collections.defaultdict(dict)
    for line in (HYDRO / "district_reach_links.ndjson").open():
        r = json.loads(line)
        reaches[r["pcode"]][r["hyriv_id"]] = r["length_inside_km"]
    for line in (HYDRO / "district_basin_links.ndjson").open():
        r = json.loads(line)
        basins[r["pcode"]][r["hybas_id"]] = r["district_area_share"]

    rows, matrix_counts = {}, collections.Counter()
    for pcode, poly in sorted(polygons.items()):
        row = static[pcode]
        rain_site = sites[row["rain_site_id"]]["location"]["coordinates"]
        entries = []
        for sid, st in stations.items():
            cell = sites[sid]["location"]["coordinates"]
            # as delivered: a point whose reach match is not a CANDIDATE (feni-area-river) is not network-tested
            primary = st.get("primary_candidate_hyriv_id") if st.get("evidence_status") == "CANDIDATE" else None
            if primary:
                relation, path_km, via = network_relation(primary, set(reaches[pcode]), next_down, up, dist_dn, length)
            else:
                relation, path_km, via = None, None, None
            overlap = basins[pcode].get(st.get("subbasin_hybas_id"))
            facts = {
                "site_id": sid, "distance_km": round(km(rain_site, cell), 1), "cell_lon": cell[0], "cell_lat": cell[1],
                "inside_district": poly.contains(Point(*cell)), "match_status": st.get("evidence_status"),
                "network_relation": relation, "reach_in_district": bool(primary) and primary in reaches[pcode], "subbasin_overlaps_district": overlap is not None,
                "hydro_available": pcode in summary,
            }
            verdict = classify(facts)
            entries.append({
                "site_id": sid, "class": verdict["class"], "direction": verdict["direction"],
                "network_relation": relation, "river_path_km": path_km, "connecting_reach_id": via,
                "station_reach_id": primary, "station_mean_flow_cms": flow.get(primary), "connecting_reach_mean_flow_cms": flow.get(via),
                "straight_distance_km": facts["distance_km"], "inside_district": facts["inside_district"],
                "subbasin_overlap_share": overlap, "reasons": verdict["reasons"],
            })
        rows[pcode] = entries

    # --- the new calculation must reproduce the delivered classification exactly for every current link
    mismatches = []
    for pcode, entries in rows.items():
        mine = next(e for e in entries if e["site_id"] == static[pcode]["river_site_id"])
        if mine["class"] != current[pcode]["class"] or mine["direction"] != current[pcode]["direction"]:
            mismatches.append({"pcode": pcode, "delivered": current[pcode]["class"], "recomputed": mine["class"]})
    if mismatches:
        raise SystemExit(f"recomputation disagrees with the delivered classification: {mismatches[:5]}")

    out_rows, stronger = [], 0
    for pcode in sorted(rows):
        entries = rows[pcode]
        cur_site = static[pcode]["river_site_id"]
        cur = next(e for e in entries if e["site_id"] == cur_site)
        others = [e for e in entries if e["site_id"] != cur_site]
        rank = lambda e: (-STRENGTH[e["class"]], e["river_path_km"] if e["river_path_km"] is not None else 1e9, e["straight_distance_km"])  # noqa: E731
        best = min(others, key=rank) if others else None
        better = best is not None and STRENGTH[best["class"]] > STRENGTH[cur["class"]]
        stronger += better
        matrix_counts[cur["class"]] += 1
        review = []
        if cur["class"] in ("verified_local", "verified_catchment"):
            review.append("derived from HydroRIVERS/HydroBASINS only: needs a hydrologist before it is called a verified river for this district")
        if cur["river_path_km"] is not None and cur["river_path_km"] > LONG_PATH_KM:
            review.append(f"the water travels about {cur['river_path_km']:g} km along the river between the point and the district: review first")
        if cur["class"] in ("nearby_unverified", "not_local"):
            review.append("no network or catchment evidence: no verified river for this district")
        out_rows.append({
            "pcode": pcode, "name": districts[pcode]["properties"]["name"],
            "current_link": {k: cur[k] for k in ("site_id", "class", "direction", "network_relation", "river_path_km", "straight_distance_km",
                                                 "inside_district", "subbasin_overlap_share", "connecting_reach_id", "station_mean_flow_cms", "connecting_reach_mean_flow_cms")},
            "better_evidenced_alternative": None if not better else {k: best[k] for k in ("site_id", "class", "direction", "network_relation", "river_path_km", "straight_distance_km", "subbasin_overlap_share")},
            "alternatives_note": "advisory only: the model's river input and the delivered classification are unchanged" if better else None,
            "expert_review": review,
            "connected_points": [{"site_id": e["site_id"], "class": e["class"], "direction": e["direction"], "river_path_km": e["river_path_km"]}
                                 for e in sorted(entries, key=rank) if e["class"] in ("verified_local", "verified_catchment")],
        })

    cat = [r["current_link"] for r in out_rows if r["current_link"]["class"] == "verified_catchment"]
    paths = sorted(c["river_path_km"] for c in cat if c["river_path_km"] is not None)
    report = {
        "districts": out_rows,
        "reproduces_delivered_classification": {"districts": len(rows), "mismatches": 0},
        "counts_current": {c: matrix_counts.get(c, 0) for c in CLASSES},
        "districts_with_a_better_evidenced_alternative": stronger,
        "verified_catchment_river_path_km": {
            "n": len(paths), "min": paths[0] if paths else None, "median": paths[len(paths) // 2] if paths else None, "max": paths[-1] if paths else None,
            f"over_{int(LONG_PATH_KM)}_km": sum(1 for p in paths if p > LONG_PATH_KM),
            "upstream": sum(1 for c in cat if c["network_relation"] == RELATION_UP), "downstream": sum(1 for c in cat if c["network_relation"] == RELATION_DOWN),
        },
        "stations": [{"site_id": sid, "name": s["name"], "evidence_status": s["evidence_status"], "reach_id": s.get("primary_candidate_hyriv_id"),
                      "mean_flow_cms": flow.get(s.get("primary_candidate_hyriv_id")),
                      "connected_districts": sum(1 for r in out_rows for e in r["connected_points"] if e["site_id"] == sid)} for sid, s in stations.items()],
        "method": "For each (river point, district): HydroRIVERS NEXT_DOWN traversal from the point's candidate reach to a reach crossing the district "
                  "(upstream) or from the district's reaches into the point's reach (downstream); river_path_km = difference of DIST_DN_KM; sub-basin "
                  "overlap from HydroBASINS level 7. Classified by the same rules as the delivered file (app/modules/geospatial/river_links.py).",
        "inputs": {"station_links": sha(HYDRO / "station_links.json"), "district_summary": sha(HYDRO / "district_summary.json"),
                   "reaches": sha(HYDRO / "reaches.ndjson"), "district_reach_links": sha(HYDRO / "district_reach_links.ndjson"),
                   "delivered_classification": sha(CURRENT)},
        "limits": [
            "Dataset-derived only: no hydrologist has reviewed any relation. 'Connected' means HydroRIVERS NEXT_DOWN links them, not that the point's flow measures the district's flooding.",
            "river_path_km is exact only up to the length of the two end reaches (typically a few km); the point sits somewhere along its reach.",
            "HydroRIVERS keeps rivers of at least 1 m3/s mean flow in this build: canals, distributaries and tidal channels are missing, so 'no connection found' is not 'no connection'.",
            "The nine points are GloFAS model cells, not gauges. Better-evidenced alternatives are suggestions for review; none is used by the model.",
        ],
    }
    OUT.write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n")
    print("reproduced delivered classes for all", len(rows), "districts")
    print("current:", report["counts_current"])
    print("verified_catchment river path km:", report["verified_catchment_river_path_km"])
    print("districts with a better-evidenced alternative:", stronger)


if __name__ == "__main__":
    main()
