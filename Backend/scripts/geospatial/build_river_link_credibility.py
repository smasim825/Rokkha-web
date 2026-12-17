"""Assess every district's river link and write data/ml/river_link_credibility.json (numbers and classes only, no geometry).

Reads (read-only): district boundaries, district_static.json, the nine river sites, and the HydroSHEDS-derived files in
data/hydro/processed/ (git-ignored; geometry stays private). Reproducible: same inputs, same output.
Run:  python scripts/geospatial/build_river_link_credibility.py
"""
from __future__ import annotations

import collections
import hashlib
import json
import sys
from pathlib import Path

from shapely.geometry import Point, shape

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from app.modules.geospatial.river_links import CLASSES, NEAR_KM, classify  # noqa: E402

HYDRO = ROOT / "data" / "hydro" / "processed"
OUT = ROOT / "data" / "ml" / "river_link_credibility.json"


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


def main() -> None:
    districts = json.loads((ROOT / "data/boundaries/bangladesh_districts.geojson").read_text())["features"]
    static = {r["pcode"]: r for r in json.loads((ROOT / "data/ml/district_static.json").read_text())["districts"]}
    sites = {s["site_id"]: s for s in json.loads((ROOT / "data/ingestion/sites.json").read_text())["sites"] if s.get("kind") == "river"}
    hydro_ok = (HYDRO / "station_links.json").exists() and (HYDRO / "district_summary.json").exists()

    stations, summary = {}, {}
    reaches, basins = collections.defaultdict(set), collections.defaultdict(set)
    if hydro_ok:
        stations = {s["site_id"]: s for s in json.loads((HYDRO / "station_links.json").read_text())}
        summary = json.loads((HYDRO / "district_summary.json").read_text())
        for line in (HYDRO / "district_reach_links.ndjson").open():
            r = json.loads(line); reaches[r["pcode"]].add(r["hyriv_id"])
        for line in (HYDRO / "district_basin_links.ndjson").open():
            r = json.loads(line); basins[r["pcode"]].add(r["hybas_id"])

    rows = []
    for feature in districts:
        pcode, name = feature["properties"]["pcode"], feature["properties"]["name"]
        row = static.get(pcode)
        site = sites.get(row["river_site_id"]) if row else None
        station = stations.get(row["river_site_id"]) if row else None
        lon, lat = (site["location"]["coordinates"] if site else (None, None))
        rid = station.get("primary_candidate_hyriv_id") if station else None
        facts = {
            "site_id": row["river_site_id"] if row else None,
            "distance_km": row["river_distance_km"] if row else None,
            "cell_lon": lon, "cell_lat": lat,
            "inside_district": bool(site) and shape(feature["geometry"]).contains(Point(lon, lat)),
            "match_status": station.get("evidence_status") if station else None,
            "network_relation": summary.get(pcode, {}).get("legacy_station_relation"),
            "reach_in_district": bool(rid) and rid in reaches[pcode],
            "subbasin_overlaps_district": bool(station) and station.get("subbasin_hybas_id") in basins[pcode],
            "hydro_available": hydro_ok and pcode in summary,
        }
        verdict = classify(facts)
        rows.append({
            "pcode": pcode, "name": name, "class": verdict["class"], "direction": verdict["direction"], "reasons": verdict["reasons"],
            "site_id": facts["site_id"], "site_name": site.get("name") if site else None,
            "distance_km": facts["distance_km"], "inside_district": facts["inside_district"],
            "match_status": facts["match_status"], "network_relation": facts["network_relation"],
            "reach_in_district": facts["reach_in_district"], "subbasin_overlaps_district": facts["subbasin_overlaps_district"],
        })

    counts = collections.Counter(r["class"] for r in rows)
    report = {
        "districts": sorted(rows, key=lambda r: r["pcode"]),
        "counts": {c: counts.get(c, 0) for c in CLASSES},
        "within_50km": sum(1 for r in rows if r["distance_km"] is not None and r["distance_km"] <= NEAR_KM),
        "method": "Offline facts (point-in-polygon, geodesic distance, HydroRIVERS reach and NEXT_DOWN network relation, HydroBASINS level-7 overlap) "
                  "classified by app/modules/geospatial/river_links.py. See that module for the exact rules.",
        "inputs": {"station_links": sha(HYDRO / "station_links.json") if hydro_ok else None,
                   "district_summary": sha(HYDRO / "district_summary.json") if hydro_ok else None,
                   "district_static": sha(ROOT / "data/ml/district_static.json")},
        "limits": [
            "The nine river points are GloFAS model grid cells, not gauges; no BWDB/FFWC identifier exists here.",
            "'Verified' means dataset-derived checks agree, not an official or hydrologist-reviewed link.",
            "HydroRIVERS is a ~500 m global product: small rivers, canals and tidal channels are missing.",
        ],
    }
    OUT.write_text(json.dumps(report, indent=1, ensure_ascii=False))
    print(report["counts"], "| within 50 km:", report["within_50km"])
    for c in CLASSES:
        print(f"\n{c} ({counts.get(c, 0)}):", ", ".join(r["name"] for r in rows if r["class"] == c))


if __name__ == "__main__":
    main()
