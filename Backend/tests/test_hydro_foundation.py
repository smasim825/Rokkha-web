"""
Checks on the REAL processed river-network foundation (data/hydro/processed/).

The processed files are large and git-ignored: they are rebuilt with
    python scripts/build_hydro_foundation.py
When they are absent these tests are skipped (and reported as skipped).
"""

import hashlib
import json
from pathlib import Path

import pytest
import shapely
from shapely.geometry import shape

from app.modules.hydro import topology

BACKEND = Path(__file__).resolve().parent.parent
PROCESSED = BACKEND / "data" / "hydro" / "processed"

pytestmark = pytest.mark.skipif(not (PROCESSED / "manifest.json").exists(),
                                reason="processed hydro data not built (scripts/build_hydro_foundation.py)")

RIVER_FIELDS = {"HYRIV_ID", "NEXT_DOWN", "MAIN_RIV", "LENGTH_KM", "DIST_DN_KM", "DIST_UP_KM", "CATCH_SKM", "UPLAND_SKM",
                "ENDORHEIC", "DIS_AV_CMS", "ORD_STRA", "ORD_CLAS", "ORD_FLOW", "HYBAS_L12"}
BASIN_FIELDS = {"HYBAS_ID", "NEXT_DOWN", "NEXT_SINK", "MAIN_BAS", "DIST_SINK", "DIST_MAIN", "SUB_AREA", "UP_AREA",
                "PFAF_ID", "ENDO", "COAST", "ORDER", "SORT"}


def ndjson(name):
    with open(PROCESSED / name, encoding="utf-8") as f:
        return [json.loads(line) for line in f]


@pytest.fixture(scope="module")
def manifest():
    return json.loads((PROCESSED / "manifest.json").read_text())


@pytest.fixture(scope="module")
def reaches():
    return ndjson("reaches.ndjson")


@pytest.fixture(scope="module")
def basins():
    return ndjson("basins.ndjson")


@pytest.fixture(scope="module")
def districts():
    d = json.loads((BACKEND / "data" / "boundaries" / "bangladesh_districts.geojson").read_text())
    return {f["properties"]["pcode"]: shape(f["geometry"]) for f in d["features"]}


# ---- dataset ---------------------------------------------------------------

def test_sources_are_recorded(manifest):
    names = {s["name"] for s in manifest["sources"]}
    assert "HydroRIVERS" in names and any("HydroBASINS" in n for n in names)
    for s in manifest["sources"]:
        assert s["download_date"] and len(s["zip_sha256"]) == 64 and s["url"].startswith("https://data.hydrosheds.org/")
        assert s["crs"].startswith("EPSG:4326")
    assert "Lehner" in manifest["citation"]


def test_source_attributes_and_identifiers_are_preserved(reaches, basins):
    assert all(set(r["source"]) == RIVER_FIELDS for r in reaches)
    assert all(set(b["source"]) == BASIN_FIELDS for b in basins)
    assert all(r["_id"] == r["source"]["HYRIV_ID"] for r in reaches)
    assert all(b["_id"] == b["source"]["HYBAS_ID"] for b in basins)
    assert len({r["_id"] for r in reaches}) == len(reaches)
    assert len({b["_id"] for b in basins}) == len(basins)
    assert all(str(r["_id"]).startswith("4") for r in reaches)           # first digit 4 = Asia (technical documentation)


def test_geometries_are_valid(reaches, basins):
    assert all(shapely.is_valid(shape(r["geometry"])) and not shape(r["geometry"]).is_empty for r in reaches)
    invalid_basins = [b["_id"] for b in basins if not shapely.is_valid(shape(b["geometry"]))]
    # the source file itself holds a few invalid polygons: they are kept unchanged and flagged
    assert invalid_basins == [b["_id"] for b in basins if not b["geometry_valid"]]


# ---- topology --------------------------------------------------------------

def test_reach_topology(reaches, manifest):
    nd = {r["_id"]: r["source"]["NEXT_DOWN"] for r in reaches}
    assert topology.dangling_references(nd) == []
    assert topology.find_cycles(nd) == []
    assert topology.consistent(nd, topology.upstream_index(nd))
    v = manifest["validation"]["reaches"]
    assert v["connection_geometry_mismatch"] == 0 and v["connection_geometry_checked"] > 70000   # no artificial joins
    assert v["terminal_endorheic"] == 0


def test_basin_topology_and_hierarchy(basins, manifest):
    nd = {b["_id"]: b["source"]["NEXT_DOWN"] for b in basins}
    assert topology.dangling_references(nd) == []
    assert topology.find_cycles(nd) == []
    assert all(b["level"] == 7 and str(b["_id"])[1:3] == "07" for b in basins)       # level digits in HYBAS_ID
    # the largest sub-basin's upstream area equals the largest reach's upland area (two files agree)
    biggest_basin = max(b["source"]["UP_AREA"] for b in basins)
    biggest_reach = max(r["source"]["UPLAND_SKM"] for r in ndjson("reaches.ndjson"))
    assert abs(biggest_basin - biggest_reach) / biggest_reach < 0.01


# ---- geography -------------------------------------------------------------

def test_coverage_includes_upstream_outside_bangladesh(reaches, manifest, districts):
    west, south, east, north = manifest["bounds"]["reaches"]
    assert west < 80 and north > 29                       # reaches the Himalaya and Tibetan side, outside Bangladesh
    assert any(r["upstream_includes_reach_outside_bangladesh"] for r in reaches)
    big = [r for r in reaches if r["source"]["UPLAND_SKM"] > 1_000_000]
    assert big, "the Ganges-Brahmaputra-Meghna main stem should be present"


def test_every_district_is_kept_and_links_are_spatially_valid(districts):
    summary = json.loads((PROCESSED / "district_summary.json").read_text())
    static = json.loads((BACKEND / "data" / "ml" / "district_static.json").read_text())
    assert set(summary) == set(districts) == {d["pcode"] for d in static["districts"]} and len(summary) == 64
    reach_geom = {r["_id"]: shape(r["geometry"]) for r in ndjson("reaches.ndjson")}
    links = ndjson("district_reach_links.ndjson")
    for link in links[:: max(1, len(links) // 500)]:
        assert reach_geom[link["hyriv_id"]].intersects(districts[link["pcode"]])
        assert link["evidence_status"] == "DATASET-DERIVED" and link["limitations"]
    per_district = {}
    for l in links:
        per_district.setdefault(l["pcode"], set()).add(l["hyriv_id"])
    assert all(len(per_district.get(p, ())) > 1 for p in districts)        # several reaches per district are supported
    assert any(len({l["hyriv_id"] for l in links if l["pcode"] == p and l["ord_flow"] <= 4}) > 1 for p in list(districts)[:20])


def test_station_associations_are_plausible_and_never_verified():
    stations = json.loads((PROCESSED / "station_links.json").read_text())
    sites = [s for s in json.loads((BACKEND / "data" / "ingestion" / "sites.json").read_text())["sites"] if s["kind"] == "river"]
    assert {s["site_id"] for s in stations} == {s["site_id"] for s in sites} and len(stations) == 9
    for s in stations:
        assert s["evidence_status"] in {"CANDIDATE", "UNVERIFIED", "MISSING"}          # nothing may be VERIFIED
        assert s["official_station_id"] is None
        for c in s["candidate_reaches"]:
            assert c["distance_km"] <= s["candidate_reaches_within_km"]
    by_id = {s["site_id"]: s for s in stations}
    assert by_id["feni-area-river"]["evidence_status"] == "UNVERIFIED"           # competing large reaches nearby
    assert "padma-goalundo" in by_id["jamuna-sirajganj"]["other_stations_downstream"]


def test_uncertain_and_missing_relationships_are_identifiable():
    summary = json.loads((PROCESSED / "district_summary.json").read_text())
    kinds = {e["legacy_station_relation"] for e in summary.values()}
    assert "no_network_connection_found" in kinds                                    # e.g. Barguna / Khulna cases are exposed
    assert all(e["evidence_status"] in {"CANDIDATE", "UNVERIFIED", "MISSING", "DATASET-DERIVED", "VERIFIED"} for e in summary.values())
    assert not any(e["evidence_status"] == "VERIFIED" for e in summary.values())


# ---- regression: nothing existing was changed ------------------------------

def test_existing_model_and_legacy_assignments_are_untouched():
    model = hashlib.sha256((BACKEND / "data" / "models" / "flood_model.json").read_bytes()).hexdigest()
    assert model == "dc6e76c9db88e0dd3febbd67b1b9d028d628c118b029e34392071047f0cb3f69"
    table = hashlib.sha256((BACKEND / "data" / "ml" / "training_table.csv").read_bytes()).hexdigest()
    assert table == "60d30b1aaad15b3ce824fe7d8a780fc8683d2d6a3ec82e0fad59b2c9ca7f44ff"
    static = json.loads((BACKEND / "data" / "ml" / "district_static.json").read_text())
    legacy = {d["pcode"]: d["river_site_id"] for d in static["districts"]}
    assert legacy["BD1004"] == "feni-area-river" and len(legacy) == 64
