"""
Build Rokkha's river-network foundation from HydroRIVERS and HydroBASINS.

Offline, repeatable, read-only for everything that exists already. It reads

    data/hydro/raw/...                     the official downloads (see data/hydro/README.md)
    data/boundaries/bangladesh_districts.geojson
    data/ingestion/sites.json               the nine river sites (never changed)
    data/ml/district_static.json            the legacy station assignments (never changed)

and writes ONLY into data/hydro/processed/ (git-ignored):

    reaches.ndjson            HydroRIVERS reaches with every source attribute, original geometry
    basins.ndjson             HydroBASINS level-7 sub-basins with every source attribute
    station_links.json        river site -> candidate reach / sub-basin (CANDIDATE, never VERIFIED)
    district_reach_links.ndjson, district_basin_links.ndjson
    district_summary.json     per district: evidence, legacy-station audit, gaps
    manifest.json             product versions, hashes, counts, validation results

Scope (documented in data/hydro/README.md):
    * The network is NOT clipped to Bangladesh. Every reach whose HydroRIVERS
      MAIN_RIV (the basin outlet) is the outlet of a river basin that touches Bangladesh is
      kept, so the connected upstream network in India, Nepal, Bhutan and China is included.
    * Reaches with a long-term mean discharge below 1 m3/s (ORD_FLOW 7-10) are left out to keep
      the data small. Every kept reach's downstream reach is also kept (checked below).
    * No relationship is derived from distance alone, except where it is labelled CANDIDATE.

Usage (from the Backend folder):  python scripts/build_hydro_foundation.py
"""

import hashlib
import json
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np
import pyogrio.raw as raw
import shapely
from geographiclib.geodesic import Geodesic
from shapely import STRtree
from shapely.geometry import mapping, shape
from shapely.ops import unary_union

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from app.modules.hydro import topology  # noqa: E402

DATA = BACKEND / "data"
RAW = DATA / "hydro" / "raw"
OUT = DATA / "hydro" / "processed"

RIVERS_SHP = RAW / "HydroRIVERS_v10_as_shp" / "HydroRIVERS_v10_as_shp" / "HydroRIVERS_v10_as.shp"
BASINS_SHP = RAW / "hybas_as_lev07_v1c" / "hybas_as_lev07_v1c.shp"
BASIN_LEVEL = 7

MAX_ORD_FLOW = 6              # >= 1 m3/s long-term mean discharge
STATION_SEARCH_KM = 15.0
STATION_CANDIDATES = 3
DISTRICT_FILE = DATA / "boundaries" / "bangladesh_districts.geojson"
SITES_FILE = DATA / "ingestion" / "sites.json"
STATIC_FILE = DATA / "ml" / "district_static.json"

GEOD = Geodesic.WGS84
PROCESSED_ON = date.today().isoformat()

RIVER_FIELDS = ["HYRIV_ID", "NEXT_DOWN", "MAIN_RIV", "LENGTH_KM", "DIST_DN_KM", "DIST_UP_KM", "CATCH_SKM",
                "UPLAND_SKM", "ENDORHEIC", "DIS_AV_CMS", "ORD_STRA", "ORD_CLAS", "ORD_FLOW", "HYBAS_L12"]
BASIN_FIELDS = ["HYBAS_ID", "NEXT_DOWN", "NEXT_SINK", "MAIN_BAS", "DIST_SINK", "DIST_MAIN", "SUB_AREA",
                "UP_AREA", "PFAF_ID", "ENDO", "COAST", "ORDER", "SORT"]

SOURCE_RIVERS = {
    "dataset_id": "hydrorivers-v10-as",
    "name": "HydroRIVERS",
    "version": "v1.0 (file HydroRIVERS_v10_as_shp.zip)",
    "region": "Asia (including South Asia and the Tibetan plateau)",
    "url": "https://data.hydrosheds.org/file/HydroRIVERS/HydroRIVERS_v10_as_shp.zip",
    "documentation": "HydroRIVERS_TechDoc_v10.pdf (inside the download)",
}
SOURCE_BASINS = {
    "dataset_id": f"hydrobasins-standard-v1c-as-lev{BASIN_LEVEL:02d}",
    "name": "HydroBASINS (standard, without lakes)",
    "version": f"v1c, Pfafstetter level {BASIN_LEVEL}",
    "region": "Asia",
    "url": f"https://data.hydrosheds.org/file/hydrobasins/standard/hybas_as_lev{BASIN_LEVEL:02d}_v1c.zip",
    "documentation": "HydroBASINS_TechDoc_v1c.pdf (inside the download)",
}
CITATION = ("Lehner, B., Grill G. (2013): Global river hydrography and network routing: baseline data and new "
            "approaches to study the world's large river systems. Hydrological Processes, 27(15): 2171-2186. "
            "Data is available at www.hydrosheds.org.")


def log(*a):
    print(*a, flush=True)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_attributes(path):
    meta, _, _, fields = raw.read(str(path), read_geometry=False)
    return dict(zip(meta["fields"], fields))


def jsonable(value):
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        return float(value)
    return value


def geodesic_km(geometry):
    """Length of a (multi)line along the WGS84 ellipsoid, in km."""
    total = 0.0
    for part in getattr(geometry, "geoms", [geometry]):
        if part.geom_type != "LineString":
            continue
        xy = list(part.coords)
        for (x1, y1), (x2, y2) in zip(xy, xy[1:]):
            total += GEOD.Inverse(y1, x1, y2, x2)["s12"]
    return total / 1000.0


# --------------------------------------------------------------------------
# 1. Which rivers: the networks of every river basin that touches Bangladesh
# --------------------------------------------------------------------------

def load_districts():
    features = json.loads(DISTRICT_FILE.read_text(encoding="utf-8"))["features"]
    districts = []
    for f in features:
        districts.append({"pcode": f["properties"]["pcode"], "name": f["properties"]["name"],
                          "geometry": shape(f["geometry"])})
    return districts


def select_reaches(country):
    log("reading HydroRIVERS attributes ...")
    A = read_attributes(RIVERS_SHP)
    ids = A["HYRIV_ID"]
    index = {int(i): k for k, i in enumerate(ids)}
    minx, miny, maxx, maxy = country.bounds
    _, _, geoms, f = raw.read(str(RIVERS_SHP), bbox=(minx, miny, maxx, maxy), columns=["MAIN_RIV"])
    touching = shapely.intersects(shapely.from_wkb(geoms), country)
    outlets = np.unique(f[0][touching])
    log(f"  river basins touching Bangladesh: {len(outlets)} outlets")
    in_basin = np.isin(A["MAIN_RIV"], outlets)
    keep = in_basin & (A["ORD_FLOW"] <= MAX_ORD_FLOW)
    # Flow can fall downstream (distributaries, deltas): also keep every reach that a kept reach drains into,
    # so no kept reach points at a missing one.
    added = 0
    while True:
        downstream = A["NEXT_DOWN"][keep]
        need = np.array([index[int(n)] for n in downstream if n != 0 and int(n) in index], dtype=np.int64)
        need = need[~keep[need]]
        if not len(need):
            break
        keep[need] = True
        added += len(need)
    log(f"  reaches added only because a kept reach drains into them: {added}")
    log(f"  reaches in those basins: {int(in_basin.sum())}; kept (mean flow >= 1 m3/s): {int(keep.sum())}")
    return A, index, np.flatnonzero(keep), outlets, int(in_basin.sum())


def read_reaches(A, selected):
    log("reading reach geometries ...")
    fids = selected.astype(np.int64)
    _, _, g, _ = raw.read(str(RIVERS_SHP), fids=fids, read_geometry=True, columns=["HYRIV_ID"])
    geoms = shapely.from_wkb(g)
    reaches = []
    for k, row in enumerate(selected):
        doc = {name: jsonable(A[name][row]) for name in RIVER_FIELDS}
        reaches.append(doc)
    return reaches, geoms


# --------------------------------------------------------------------------
# 2. Validation of the network (documented fields only)
# --------------------------------------------------------------------------

def validate_reaches(reaches, geoms, outside_ids):
    ids = [r["HYRIV_ID"] for r in reaches]
    next_down = {r["HYRIV_ID"]: r["NEXT_DOWN"] for r in reaches}
    up = topology.upstream_index(next_down)
    invalid = [i for i, g in zip(ids, geoms) if g is None or g.is_empty or not shapely.is_valid(g)]
    ends = {}
    mismatched = 0
    checked = 0
    for r, g in zip(reaches, geoms):
        ends[r["HYRIV_ID"]] = g
    # a reach should END where its downstream reach STARTS (no artificial connections)
    for i, n in next_down.items():
        if n == 0 or n not in ends:
            continue
        a, b = ends[i], ends[n]
        end = shapely.get_point(shapely.get_geometry(a, -1), -1) if a.geom_type == "MultiLineString" else shapely.get_point(a, -1)
        start = shapely.get_point(shapely.get_geometry(b, 0), 0) if b.geom_type == "MultiLineString" else shapely.get_point(b, 0)
        checked += 1
        if abs(end.x - start.x) > 1e-6 or abs(end.y - start.y) > 1e-6:
            mismatched += 1
    terminal = [i for i, n in next_down.items() if n == 0]
    endorheic_terminal = sum(1 for r in reaches if r["NEXT_DOWN"] == 0 and r["ENDORHEIC"] == 1)
    result = {
        "reaches": len(ids),
        "duplicate_ids": topology.duplicates(ids),
        "invalid_geometries": invalid,
        "dangling_downstream_references": topology.dangling_references(next_down),
        "cycles": topology.find_cycles(next_down),
        "upstream_downstream_consistent": topology.consistent(next_down, up),
        "terminal_reaches": len(terminal),
        "terminal_endorheic": endorheic_terminal,
        "connection_geometry_checked": checked,
        "connection_geometry_mismatch": mismatched,
    }
    return result, next_down, up


def validate_basins(basins, geoms):
    ids = [b["HYBAS_ID"] for b in basins]
    next_down = {b["HYBAS_ID"]: b["NEXT_DOWN"] for b in basins}
    invalid = [i for i, g in zip(ids, geoms) if g is None or g.is_empty or not shapely.is_valid(g)]
    up = topology.upstream_index(next_down)
    return {
        "basins": len(ids),
        "duplicate_ids": topology.duplicates(ids),
        "invalid_geometries": invalid,
        "dangling_downstream_references": topology.dangling_references(next_down),
        "cycles": topology.find_cycles(next_down),
        "upstream_downstream_consistent": topology.consistent(next_down, up),
        "virtual_connections_endo2": sum(1 for b in basins if b["ENDO"] == 2 and b["NEXT_DOWN"] > 0),
    }, next_down, up


# --------------------------------------------------------------------------
# 3. Basins (level 7) of the same river basins
# --------------------------------------------------------------------------

def build_basins(country):
    log("reading HydroBASINS attributes ...")
    A = read_attributes(BASINS_SHP)
    minx, miny, maxx, maxy = country.bounds
    _, _, g, f = raw.read(str(BASINS_SHP), bbox=(minx, miny, maxx, maxy), columns=["MAIN_BAS"])
    touching = shapely.intersects(shapely.from_wkb(g), country)
    mains = np.unique(f[0][touching])
    keep = np.flatnonzero(np.isin(A["MAIN_BAS"], mains))
    log(f"  level-{BASIN_LEVEL} sub-basins in the river basins that touch Bangladesh: {len(keep)}")
    _, _, g, _ = raw.read(str(BASINS_SHP), fids=keep.astype(np.int64), read_geometry=True, columns=["HYBAS_ID"])
    geoms = shapely.from_wkb(g)
    basins = [{name: jsonable(A[name][row]) for name in BASIN_FIELDS} for row in keep]
    return basins, geoms


# --------------------------------------------------------------------------
# 4. District links
# --------------------------------------------------------------------------

LIMITS_REACH = ("HydroRIVERS is a 15 arc-second (~500 m) global product. Small rivers, embankments, canals and "
                "tidal channels are missing or imprecise, and the district boundary is a simplified one. "
                "A reach that touches a district is not proof that the river floods it.")
LIMITS_BASIN = ("Overlap of a district with a sub-basin is geometry only. It does not say the sub-basin's "
                "water reaches or floods the district.")


def district_reach_links(districts, reaches, geoms):
    tree = STRtree(geoms)
    links, by_district = [], defaultdict(list)
    for d in districts:
        hits = tree.query(d["geometry"], predicate="intersects")
        for h in hits:
            inside = shapely.intersection(geoms[h], d["geometry"])
            km = geodesic_km(inside) if not inside.is_empty else 0.0
            r = reaches[h]
            link = {
                "_id": f"{d['pcode']}:{r['HYRIV_ID']}",
                "pcode": d["pcode"], "hyriv_id": r["HYRIV_ID"],
                "relationship": "reach_intersects_district",
                "evidence_status": "DATASET-DERIVED",
                "method": "HydroRIVERS reach geometry intersects the district polygon (data/boundaries, HDX COD-AB v03)",
                "length_inside_km": round(km, 2),
                "ord_flow": r["ORD_FLOW"], "dis_av_cms": r["DIS_AV_CMS"], "upland_skm": r["UPLAND_SKM"],
                "source_datasets": [SOURCE_RIVERS["dataset_id"]], "processed_on": PROCESSED_ON,
                "limitations": LIMITS_REACH,
            }
            links.append(link)
            by_district[d["pcode"]].append(link)
    return links, by_district


def district_basin_links(districts, basins, basin_geoms):
    tree = STRtree(basin_geoms)
    links, by_district = [], defaultdict(list)
    for d in districts:
        area = d["geometry"].area or 1.0
        for h in tree.query(d["geometry"], predicate="intersects"):
            part = shapely.intersection(basin_geoms[h], d["geometry"])
            share = part.area / area
            if share <= 0:
                continue
            b = basins[h]
            link = {
                "_id": f"{d['pcode']}:{b['HYBAS_ID']}",
                "pcode": d["pcode"], "hybas_id": b["HYBAS_ID"], "level": BASIN_LEVEL,
                "relationship": "subbasin_overlaps_district",
                "evidence_status": "DATASET-DERIVED",
                "method": "HydroBASINS sub-basin polygon overlaps the district polygon; share is of the district's planar area",
                "district_area_share": round(share, 4),
                "up_area_skm": b["UP_AREA"], "sub_area_skm": b["SUB_AREA"],
                "source_datasets": [SOURCE_BASINS["dataset_id"]], "processed_on": PROCESSED_ON,
                "limitations": LIMITS_BASIN,
            }
            links.append(link)
            by_district[d["pcode"]].append(link)
    return links, by_district


# --------------------------------------------------------------------------
# 5. Stations
# --------------------------------------------------------------------------

def station_links(sites, reaches, geoms, basins, basin_geoms, next_down, up):
    tree = STRtree(geoms)
    basin_tree = STRtree(basin_geoms)
    reach_index = {r["HYRIV_ID"]: k for k, r in enumerate(reaches)}
    out = []
    for site in sites:
        lon, lat = site["location"]["coordinates"]
        point = shapely.Point(lon, lat)
        near = tree.query(point.buffer(STATION_SEARCH_KM / 100.0))     # ~0.15 deg search window, then exact distances
        found = []
        for h in near:
            nearest = shapely.ops.nearest_points(point, geoms[h])[1]
            metres = GEOD.Inverse(lat, lon, nearest.y, nearest.x)["s12"]
            if metres / 1000.0 <= STATION_SEARCH_KM:
                r = reaches[h]
                found.append({"hyriv_id": r["HYRIV_ID"], "distance_km": round(metres / 1000.0, 2),
                              "dis_av_cms": r["DIS_AV_CMS"], "ord_flow": r["ORD_FLOW"], "upland_skm": r["UPLAND_SKM"]})
        found.sort(key=lambda c: c["distance_km"])
        # The nearest reach of "river size" (at least half the largest flow found within the radius). Taking the
        # single largest flow would favour points further down the same river.
        biggest = max((c["dis_av_cms"] for c in found), default=0.0)
        primary = next((c for c in found if c["dis_av_cms"] >= 0.5 * biggest), None)
        chain = set()
        if primary:
            chain = set(topology.downstream_path(next_down, primary["hyriv_id"]))
            chain |= set(topology.upstream_set(up, primary["hyriv_id"])[0])
        competing = [c["hyriv_id"] for c in found
                     if primary and c["hyriv_id"] != primary["hyriv_id"] and c["hyriv_id"] not in chain
                     and c["dis_av_cms"] >= 0.5 * biggest]
        shown = ([primary] + [c for c in found if c is not primary])[:STATION_CANDIDATES] if primary else []
        basin_hits = [basins[h] for h in basin_tree.query(point, predicate="intersects")]
        candidate = {
            "_id": site["site_id"],
            "site_id": site["site_id"], "name": site["name"], "river_named_in_config": site.get("river"),
            "kind": "glofas-discharge-cell",
            "measures": site.get("measures"),
            "glofas_location": site["location"]["coordinates"],
            "approximate_location": site.get("approximate_location", {}).get("coordinates"),
            "glofas_mean_jul_aug_2020_m3s": site.get("verification", {}).get("mean_discharge_m3s"),
            "official_station_id": None,
            "official_station_id_note": "No BWDB/FFWC station identifier exists in the repository. This is a GloFAS "
                                         "model grid cell snapped to a high-flow cell, not a physical gauge.",
            "candidate_reaches_within_km": STATION_SEARCH_KM,
            "candidate_reaches": shown,
            "competing_large_reaches_not_on_same_flow_path": competing,
            "primary_candidate_hyriv_id": primary["hyriv_id"] if primary else None,
            "primary_candidate_rule": f"the nearest reach, within {STATION_SEARCH_KM:g} km of the GloFAS cell, whose HydroRIVERS "
                                       "long-term mean discharge is at least half of the largest found in that radius "
                                       "(the sites were snapped to a high-flow GloFAS cell). Distance and flow size only: "
                                       "not proof of identity. "
                                       "Left UNVERIFIED if another large reach, not on the same flow path, lies within the same radius.",
            "subbasin_hybas_id": basin_hits[0]["HYBAS_ID"] if basin_hits else None,
            "evidence_status": ("MISSING" if not primary else "UNVERIFIED" if competing else "CANDIDATE"),
            "river_name_check": "HydroRIVERS has no river names, so the configured river name could not be checked "
                                "against the network.",
            "source_datasets": [SOURCE_RIVERS["dataset_id"], SOURCE_BASINS["dataset_id"]],
            "processed_on": PROCESSED_ON,
        }
        out.append(candidate)
    # order of stations along the network (valid only if the candidate reach is the right one)
    primary_of = {s["site_id"]: s["primary_candidate_hyriv_id"] for s in out if s["primary_candidate_hyriv_id"]}
    for s in out:
        mine = s["primary_candidate_hyriv_id"]
        downstream, upstream = [], []
        if mine:
            chain = set(topology.downstream_path(next_down, mine))
            for other, rid in primary_of.items():
                if other == s["site_id"]:
                    continue
                if rid == mine:
                    s.setdefault("same_reach_as", []).append(other)
                elif rid in chain:
                    downstream.append(other)
                elif mine in set(topology.downstream_path(next_down, rid)):
                    upstream.append(other)
            s["other_stations_downstream"] = sorted(downstream)
            s["other_stations_upstream"] = sorted(upstream)
            s["ordering_status"] = "CANDIDATE"
            s["ordering_note"] = ("Order follows the dataset's NEXT_DOWN chain between the candidate reaches. It is "
                                  "only as reliable as the candidate reach assignment above.")
    return out


# --------------------------------------------------------------------------
# 6. Legacy assignment audit (read-only)
# --------------------------------------------------------------------------

def legacy_audit(districts, static, stations, reach_links_by_district, next_down, up):
    stations_by_id = {s["site_id"]: s for s in stations}
    legacy = {d["pcode"]: d for d in static["districts"]}
    summaries = {}
    for d in districts:
        pcode = d["pcode"]
        mine = {l["hyriv_id"] for l in reach_links_by_district.get(pcode, [])}
        old = legacy.get(pcode)
        entry = {
            "pcode": pcode, "name": d["name"],
            "reach_count": len(mine),
            "main_reach_count_ord_flow_le_4": sum(1 for l in reach_links_by_district.get(pcode, []) if l["ord_flow"] <= 4),
            "largest_upland_skm": max([l["upland_skm"] for l in reach_links_by_district.get(pcode, [])] or [None]),
            "legacy_station_id": old["river_site_id"] if old else None,
            "legacy_station_distance_km": old["river_distance_km"] if old else None,
        }
        station = stations_by_id.get(entry["legacy_station_id"])
        rid = station["primary_candidate_hyriv_id"] if station else None
        if station and station["evidence_status"] != "CANDIDATE":
            rid = None
        if not mine:
            entry["legacy_station_relation"] = "MISSING"
            entry["legacy_station_note"] = "No HydroRIVERS reach (>= 1 m3/s) intersects this district boundary."
        elif rid is None:
            entry["legacy_station_relation"] = "UNVERIFIED"
            entry["legacy_station_note"] = "The legacy station has no candidate HydroRIVERS reach."
        else:
            downstream_of_station = set(topology.downstream_path(next_down, rid)) | {rid}
            if downstream_of_station & mine:
                entry["legacy_station_relation"] = "station_upstream_of_district_reach"
            else:
                upstream_of_station, _ = topology.upstream_set(up, rid)
                if mine & set(upstream_of_station):
                    entry["legacy_station_relation"] = "station_downstream_of_district_reach"
                else:
                    entry["legacy_station_relation"] = "no_network_connection_found"
            entry["legacy_station_note"] = ("Computed on the HydroRIVERS reaches (>= 1 m3/s) with the station's CANDIDATE "
                                            "reach. Not a verification of the legacy assignment, and it does not cover "
                                            "tidal, canal or embankment effects.")
        entry["evidence_status"] = ("CANDIDATE" if entry["legacy_station_relation"] in
                                    ("station_upstream_of_district_reach", "station_downstream_of_district_reach")
                                    else entry["legacy_station_relation"] if entry["legacy_station_relation"] in ("MISSING", "UNVERIFIED")
                                    else "UNVERIFIED")
        summaries[pcode] = entry
    return summaries


def outside_country_upstream(reaches, geoms, country, next_down):
    """For each reach: does any reach that drains into it lie outside Bangladesh? (topology + geometry)"""
    prepared = shapely.prepare(country) or country
    outside = ~shapely.intersects(geoms, country)
    order = sorted(range(len(reaches)), key=lambda k: -reaches[k]["DIST_DN_KM"])
    index = {r["HYRIV_ID"]: k for k, r in enumerate(reaches)}
    flag = np.zeros(len(reaches), dtype=bool)
    for k in order:
        if outside[k] or flag[k]:
            n = reaches[k]["NEXT_DOWN"]
            if n in index:
                flag[index[n]] = True
    return flag


def write_ndjson(path, docs):
    with open(path, "w", encoding="utf-8") as f:
        for d in docs:
            f.write(json.dumps(d, separators=(",", ":")) + "\n")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    districts = load_districts()
    country = unary_union([d["geometry"] for d in districts])
    A, index, selected, outlets, in_basin = select_reaches(country)
    reaches, geoms = read_reaches(A, selected)
    reach_validation, next_down, up = validate_reaches(reaches, geoms, None)
    log("reach validation:", {k: (v if not isinstance(v, list) else len(v)) for k, v in reach_validation.items()})

    basins, basin_geoms = build_basins(country)
    basin_validation, basin_next, basin_up = validate_basins(basins, basin_geoms)
    log("basin validation:", {k: (v if not isinstance(v, list) else len(v)) for k, v in basin_validation.items()})

    flag = outside_country_upstream(reaches, geoms, country, next_down)
    for r, g, f in zip(reaches, geoms, flag):
        r["upstream_includes_reach_outside_bangladesh"] = bool(f)

    reach_docs = []
    for r, g in zip(reaches, geoms):
        doc = {"_id": r["HYRIV_ID"], "source_dataset": SOURCE_RIVERS["dataset_id"], "source": r,
               "geometry": mapping(g), "processed_on": PROCESSED_ON,
               "evidence_status": "DATASET-DERIVED",
               "upstream_includes_reach_outside_bangladesh": r.pop("upstream_includes_reach_outside_bangladesh")}
        reach_docs.append(doc)
    basin_docs = [{"_id": b["HYBAS_ID"], "source_dataset": SOURCE_BASINS["dataset_id"], "level": BASIN_LEVEL,
                   "source": b, "geometry": mapping(g), "processed_on": PROCESSED_ON, "evidence_status": "DATASET-DERIVED",
                   "geometry_valid": bool(shapely.is_valid(g)),
                   "geometry_note": None if shapely.is_valid(g) else "Invalid polygon in the source file (kept unchanged)."}
                  for b, g in zip(basins, basin_geoms)]

    r_links, r_by = district_reach_links(districts, reaches, geoms)
    b_links, b_by = district_basin_links(districts, basins, basin_geoms)
    sites = [s for s in json.loads(SITES_FILE.read_text(encoding="utf-8"))["sites"] if s.get("kind") == "river"]
    stations = station_links(sites, reaches, geoms, basins, basin_geoms, next_down, up)
    static = json.loads(STATIC_FILE.read_text(encoding="utf-8"))
    summary = legacy_audit(districts, static, stations, r_by, next_down, up)
    for p, e in summary.items():
        e["subbasin_count"] = len(b_by.get(p, []))

    write_ndjson(OUT / "reaches.ndjson", reach_docs)
    write_ndjson(OUT / "basins.ndjson", basin_docs)
    write_ndjson(OUT / "district_reach_links.ndjson", r_links)
    write_ndjson(OUT / "district_basin_links.ndjson", b_links)
    (OUT / "station_links.json").write_text(json.dumps(stations, indent=1), encoding="utf-8")
    (OUT / "district_summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")

    relation_counts = defaultdict(int)
    for e in summary.values():
        relation_counts[e["legacy_station_relation"]] += 1
    manifest = {
        "processed_on": PROCESSED_ON,
        "citation": CITATION,
        "sources": [
            {**SOURCE_RIVERS, "download_date": "2026-12-15", "crs": "EPSG:4326 (WGS84), unchanged",
             "zip_sha256": sha256(RAW / "HydroRIVERS_v10_as_shp.zip"),
             "total_reaches_in_file": int(len(A["HYRIV_ID"]))},
            {**SOURCE_BASINS, "download_date": "2026-12-15", "crs": "EPSG:4326 (WGS84), unchanged",
             "zip_sha256": sha256(RAW / f"hybas_as_lev{BASIN_LEVEL:02d}_v1c.zip")},
        ],
        "license": ("HydroSHEDS licence agreement (free for non-commercial and commercial use; attribution required; "
                    "redistribution restrictions apply). Not reviewed in full here: do not publish the raw or processed "
                    "geometry until the agreement is checked."),
        "inputs": {"district_boundaries": str(DISTRICT_FILE.relative_to(BACKEND)), "sites": str(SITES_FILE.relative_to(BACKEND)),
                   "district_static": str(STATIC_FILE.relative_to(BACKEND))},
        "selection": {"river_basin_outlets_touching_bangladesh": int(len(outlets)),
                      "reaches_in_those_basins": in_basin, "max_ord_flow_kept": MAX_ORD_FLOW,
                      "rule": "all reaches whose MAIN_RIV is an outlet of a river basin that intersects Bangladesh, "
                              "with ORD_FLOW <= 6 (mean discharge >= 1 m3/s); not clipped to the border"},
        "counts": {"reaches": len(reach_docs), "basins": len(basin_docs),
                   "downstream_relationships_reaches": sum(1 for r in reaches if r["NEXT_DOWN"] != 0),
                   "downstream_relationships_basins": sum(1 for b in basins if b["NEXT_DOWN"] != 0),
                   "district_reach_links": len(r_links), "district_basin_links": len(b_links),
                   "districts": len(districts), "stations": len(stations),
                   "stations_with_candidate_reach": sum(1 for s in stations if s["evidence_status"] == "CANDIDATE"),
                   "stations_by_status": {k: sum(1 for s in stations if s["evidence_status"] == k) for k in ("CANDIDATE", "UNVERIFIED", "MISSING")},
                   "districts_with_reaches": sum(1 for e in summary.values() if e["reach_count"]),
                   "legacy_station_relation": dict(relation_counts)},
        "bounds": {"reaches": [float(x) for x in shapely.total_bounds(geoms)],
                   "basins": [float(x) for x in shapely.total_bounds(basin_geoms)]},
        "validation": {"reaches": reach_validation, "basins": basin_validation},
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1, default=str), encoding="utf-8")
    log("done:", json.dumps(manifest["counts"]))


if __name__ == "__main__":
    main()
