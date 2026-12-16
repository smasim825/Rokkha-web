"""Geospatial audit of the district layer and its links. Read-only: files in, one JSON report out, no database.

Checks: geometry validity, coordinates inside Bangladesh, polygon area against the recorded area, gaps and overlaps
between districts, parent/pcode consistency, district_static coverage, and how far each district's river and rain
site really is. A station link is a *candidate* (nearest GloFAS point to the district's rain site), not a proven
hydrological relation; this report says how far from proven each one is.

Run:  python scripts/geospatial/audit.py        Writes data/ml/geospatial_audit.json
"""
from __future__ import annotations

import json
import statistics
from pathlib import Path

from geographiclib.geodesic import Geodesic
from shapely.geometry import Point, shape
from shapely.validation import explain_validity

ROOT = Path(__file__).resolve().parents[2]
DISTRICTS = ROOT / "data" / "boundaries" / "bangladesh_districts.geojson"
STATIC = ROOT / "data" / "ml" / "district_static.json"
SITES = ROOT / "data" / "ingestion" / "sites.json"
OUT = ROOT / "data" / "ml" / "geospatial_audit.json"

# Bangladesh's bounding box, generous by a few kilometres. A vertex outside it means a broken coordinate (or a swap).
BBOX = (88.0, 20.5, 92.8, 26.7)
NEAR_KM = 50          # a river point farther than this from the district is not a credible local link
AREA_TOLERANCE = 0.05


def geodesic_area_km2(geometry) -> float:
    """Area on the WGS84 ellipsoid, summed over polygons (outer ring minus holes)."""
    total = 0.0
    for polygon in getattr(geometry, "geoms", [geometry]):
        rings = [polygon.exterior, *polygon.interiors]
        for number, ring in enumerate(rings):
            poly = Geodesic.WGS84.Polygon()
            for lon, lat in ring.coords:
                poly.AddPoint(lat, lon)
            area = abs(poly.Compute(False, True)[2]) / 1e6
            total += area if number == 0 else -area
    return total


def km_between(a, b) -> float:
    return Geodesic.WGS84.Inverse(a[1], a[0], b[1], b[0])["s12"] / 1000


def main() -> None:
    features = json.loads(DISTRICTS.read_text(encoding="utf-8"))["features"]
    static = {r["pcode"]: r for r in json.loads(STATIC.read_text(encoding="utf-8"))["districts"]}
    sites = json.loads(SITES.read_text(encoding="utf-8"))["sites"]
    river_sites = {s["site_id"]: s for s in sites if s.get("kind") == "river"}
    rain_sites = {s["site_id"]: s for s in sites if s.get("kind") == "district"}

    geoms = {f["properties"]["pcode"]: shape(f["geometry"]) for f in features}
    props = {f["properties"]["pcode"]: f["properties"] for f in features}
    findings: list[dict] = []

    def flag(kind, pcode, detail):
        findings.append({"check": kind, "pcode": pcode, "name": props.get(pcode, {}).get("name"), "detail": detail})

    # 1. validity, bbox, area
    area_rows = []
    for pcode, g in geoms.items():
        if not g.is_valid:
            flag("invalid_geometry", pcode, explain_validity(g))
        minx, miny, maxx, maxy = g.bounds
        if minx < BBOX[0] or miny < BBOX[1] or maxx > BBOX[2] or maxy > BBOX[3]:
            flag("outside_bangladesh_bbox", pcode, [round(v, 3) for v in g.bounds])
        computed, recorded = geodesic_area_km2(g), props[pcode].get("area_sqkm")
        if recorded:
            gap = abs(computed - recorded) / recorded
            area_rows.append(gap)
            if gap > AREA_TOLERANCE:
                flag("area_disagrees_with_recorded", pcode, {"computed_km2": round(computed, 1), "recorded_km2": recorded})

    # 2. overlaps between districts (shared borders have zero area; real overlaps do not)
    codes = sorted(geoms)
    overlaps, slivers = [], []
    for i, a in enumerate(codes):
        for b in codes[i + 1:]:
            if geoms[a].bounds[2] < geoms[b].bounds[0] or geoms[b].bounds[2] < geoms[a].bounds[0]:
                continue
            if geoms[a].intersects(geoms[b]):
                shared = geoms[a].intersection(geoms[b]).area  # square degrees; ~1e-4 ≈ 1 km²
                slivers.append(shared)
                if shared > 1e-4:   # over ~1 km²: smaller is digitising noise along a shared border
                    overlaps.append({"a": a, "b": b, "square_degrees": round(shared, 6)})
    for o in overlaps:
        flag("districts_overlap", o["a"], o)

    # 3. coverage of the static table, parents
    for pcode in geoms:
        if pcode not in static:
            flag("missing_from_district_static", pcode, "no static row")
    for pcode in static:
        if pcode not in geoms:
            flag("static_row_without_geometry", pcode, "no polygon")
    for pcode, p in props.items():
        if not str(pcode).startswith(str(p.get("parent_pcode", "#"))):
            flag("pcode_not_under_parent", pcode, {"parent": p.get("parent_pcode")})

    # 4. river links: how credible is each nearest-station candidate?
    river_rows = []
    for pcode, row in static.items():
        site, g = river_sites.get(row.get("river_site_id")), geoms.get(pcode)
        if not site or g is None:
            flag("river_site_unknown", pcode, row.get("river_site_id"))
            continue
        lon, lat = site["location"]["coordinates"]
        inside = g.contains(Point(lon, lat))
        to_boundary = 0.0 if inside else min(
            km_between((lon, lat), (x, y)) for x, y in [g.exterior.interpolate(g.exterior.project(Point(lon, lat))).coords[0]]
        ) if g.geom_type == "Polygon" else None
        river_rows.append({"pcode": pcode, "name": row["name"], "site": row["river_site_id"], "centroid_km": row["river_distance_km"],
                           "inside_district": inside, "to_boundary_km": None if to_boundary is None else round(to_boundary, 1)})
        if row["river_distance_km"] > NEAR_KM:
            flag("river_link_far", pcode, {"site": row["river_site_id"], "km": row["river_distance_km"]})

    distances = [r["centroid_km"] for r in river_rows]
    report = {
        "files": {"districts": DISTRICTS.name, "static": STATIC.name, "sites": SITES.name},
        "crs": "EPSG:4326 (GeoJSON default; the file declares none)",
        "districts": len(geoms),
        "checks": {
            "invalid_geometries": sum(f["check"] == "invalid_geometry" for f in findings),
            "outside_bbox": sum(f["check"] == "outside_bangladesh_bbox" for f in findings),
            "area_mismatch_over_5pct": sum(f["check"] == "area_disagrees_with_recorded" for f in findings),
            "median_area_error_pct": round(100 * statistics.median(area_rows), 2) if area_rows else None,
            "overlapping_pairs_over_1km2": len(overlaps),
            "border_slivers": len(slivers),
            "largest_sliver_km2": round(max(slivers, default=0) * 111.32 * 102.5, 2),
            "river_links": len(river_rows),
            "river_links_over_50km": sum(r["centroid_km"] > NEAR_KM for r in river_rows),
            "river_links_with_site_inside_district": sum(r["inside_district"] for r in river_rows),
            "river_distance_km": {"min": min(distances), "median": statistics.median(distances), "max": max(distances)} if distances else None,
        },
        "findings": findings,
        "river_links": sorted(river_rows, key=lambda r: -r["centroid_km"]),
        "reading": "River links are the nearest GloFAS point to the district's rain site. They are candidates, not hydrological "
                   "relations: no catchment or flow-path check has been made. Links over 50 km should not be shown as 'the river for this district'.",
    }
    OUT.write_text(json.dumps(report, indent=1), encoding="utf-8")
    print(json.dumps(report["checks"], indent=1))
    print(len(findings), "findings;", sorted({f["check"] for f in findings}))


if __name__ == "__main__":
    main()
