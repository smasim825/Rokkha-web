#!/usr/bin/env python3
# Usage: python scripts/build_national_rivers.py <hotosm_bgd_waterways_osm_geojson.zip> ../Frontend/public/geo/rivers-national-osm.json
"""Reduce the HOT OSM waterways export to named-or-unnamed rivers, simplified for the web."""
import collections as C, hashlib, json, sys, zipfile
from shapely.geometry import shape
src, out = sys.argv[1], sys.argv[2]
z = zipfile.ZipFile(src)
kept, seen, stats = [], set(), C.Counter()
for info in z.infolist():
    if not info.filename.endswith(".geojson"):
        continue
    doc = json.load(z.open(info))
    for f in doc["features"]:
        p, g = f["properties"], f["geometry"]
        kind = p.get("waterway") or (p.get("tags") or {}).get("waterway")
        stats["read"] += 1
        if kind != "river" or not g or g["type"] not in ("LineString", "MultiLineString"):
            continue
        geom = shape(g)
        if not geom.is_valid or geom.is_empty:
            stats["invalid"] += 1; continue
        x0, y0, x1, y1 = geom.bounds
        if not (87.5 < x0 and x1 < 93.2 and 20.0 < y0 and y1 < 27.0):
            stats["outside_bbox"] += 1; continue
        oid = str(p.get("osm_id") or p.get("id") or f.get("id"))
        geom = geom.simplify(0.001, preserve_topology=False)
        parts = list(geom.geoms) if geom.geom_type == "MultiLineString" else [geom]
        tags = p.get("tags") if isinstance(p.get("tags"), dict) else {}
        for part in parts:
            coords = [[round(x, 4), round(y, 4)] for x, y in part.coords]
            key = json.dumps(coords)
            if len(coords) < 2 or key in seen:
                continue
            seen.add(key)
            props = {"id": oid}
            for k_out, k_in in (("name", "name"), ("name_bn", "name:bn")):
                v = p.get(k_in) or tags.get(k_in) or p.get(k_in.replace(":", "_"))
                if v: props[k_out] = v
            kept.append({"type": "Feature", "properties": props, "geometry": {"type": "LineString", "coordinates": coords}})
doc = {"type": "FeatureCollection", "metadata": {
    "source": "HOT OpenStreetMap export of Bangladesh waterways (HDX: hotosm_bgd_waterways), snapshot 2026-12-02",
    "source_sha256": hashlib.sha256(open(src, "rb").read()).hexdigest(),
    "attribution": "River lines (c) OpenStreetMap contributors, ODbL", "crs": "WGS84 (EPSG:4326)",
    "processing": "waterway=river only; simplified to about 100 m; coordinates rounded to 4 decimals",
}, "features": kept}
open(out, "w", encoding="utf-8").write(json.dumps(doc, ensure_ascii=False, separators=(",", ":")))
xs = [c for f in kept for c in f["geometry"]["coordinates"]]
print(dict(stats), "features:", len(kept), "named:", sum(1 for f in kept if f["properties"].get("name")),
      "bbox:", min(x for x,_ in xs), min(y for _,y in xs), max(x for x,_ in xs), max(y for _,y in xs))
