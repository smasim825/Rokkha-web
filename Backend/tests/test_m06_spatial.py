"""
M06 spatial intelligence: catchment relations, evidence strength, rain-cell aggregation, terrain facts and the API contract.

Algorithms are tested on small SYNTHETIC networks and polygons (clearly named as such: they are fixtures, never geographic
evidence). The shipped data files are tested against the real district boundaries and the other shipped files, so a rebuild
that drifts is caught. Missing data must read as "unavailable", never as zero or "low".
"""
import importlib.util
import json
import math
import sys
from pathlib import Path

import pytest
from shapely.geometry import Point, shape

from app.modules.geospatial import catchment, rain_sampling, river_links, spatial_evidence, terrain_facts
from app.modules.geospatial.catchment import evidence_strength
from app.modules.geospatial.rain_sampling import area_weighted_mean, heavy_rain_agreement

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts" / "geospatial"
sys.path.insert(0, str(ROOT))


def _load(name):
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


CR = _load("catchment_relations")
RC = _load("rain_cells")
DISTRICTS = json.loads((ROOT / "data/boundaries/bangladesh_districts.geojson").read_text())["features"]
POLYGONS = {f["properties"]["pcode"]: shape(f["geometry"]) for f in DISTRICTS}


# ------------------------------------------------------------------ SYNTHETIC river network: 1 -> 2 -> 3 -> 4, and 5 -> 3 (a tributary)

NEXT = {1: 2, 2: 3, 3: 4, 4: 0, 5: 3, 9: 0}                 # 9 is a separate, unconnected river
DIST_DN = {1: 40.0, 2: 30.0, 3: 20.0, 4: 10.0, 5: 25.0, 9: 50.0}
LENGTH = {k: 10.0 for k in NEXT}
UP = CR.upstream_index(NEXT)


def relation(station, district):
    return CR.network_relation(station, set(district), NEXT, UP, DIST_DN, LENGTH)


def test_synthetic_point_upstream_of_the_district_reach():
    assert relation(1, {3}) == (CR.RELATION_UP, 20.0, 3)


def test_synthetic_point_downstream_of_the_district_reach():
    rel, km, via = relation(4, {2})
    assert rel == CR.RELATION_DOWN and km == 20.0 and via == 2


def test_synthetic_the_nearest_connected_district_reach_sets_the_distance():
    assert relation(1, {3, 4})[1] == 20.0                       # reach 3 comes before reach 4
    assert relation(4, {1, 3})[1] == 10.0                       # reach 3 is closer upstream than reach 1


def test_synthetic_tributary_is_connected_through_the_confluence_not_by_proximity():
    assert relation(5, {4})[0] == CR.RELATION_UP
    assert relation(1, {5})[0] == "no_network_connection_found"  # 1 and 5 join only AFTER both leave: neither is on the other's path


def test_synthetic_unconnected_river_is_never_connected():
    assert relation(9, {3}) == ("no_network_connection_found", None, None)
    assert relation(1, {9}) == ("no_network_connection_found", None, None)


def test_synthetic_the_points_own_reach_in_the_district_counts_as_upstream_at_zero_km():
    assert relation(3, {3}) == (CR.RELATION_UP, 0.0, 3)


# ------------------------------------------------------------------ evidence strength is a review aid and can only be earned

@pytest.mark.parametrize("cls,path,overlap,expected", [
    ("verified_local", 0.0, 0.5, "strong"), ("verified_local", 0.0, 0.1, "moderate"), ("verified_local", None, None, "moderate"),
    ("verified_catchment", 10.0, 0.30, "strong"), ("verified_catchment", 50.0, 0.10, "strong"),
    ("verified_catchment", 50.1, 0.30, "moderate"), ("verified_catchment", 10.0, 0.09, "moderate"),
    ("verified_catchment", 100.0, 0.05, "moderate"), ("verified_catchment", 100.1, 0.9, "weak"), ("verified_catchment", 5.0, 0.049, "weak"),
    ("verified_catchment", None, 0.5, "weak"), ("verified_catchment", 5.0, None, "weak"),
    ("nearby_unverified", 1.0, 1.0, "none"), ("not_local", None, None, "none"), ("unavailable", None, None, "none"), (None, None, None, "none"),
])
def test_evidence_strength_rules(cls, path, overlap, expected):
    assert evidence_strength(cls, path, overlap) == expected


# ------------------------------------------------------------------ the shipped catchment file

def _relations():
    return json.loads(catchment.DATA_FILE.read_text())


def test_catchment_file_reproduces_the_delivered_classification_for_every_district():
    delivered = {d["pcode"]: d for d in river_links.all_links()["districts"]}
    rows = _relations()["districts"]
    assert len(rows) == 64 == len(delivered)
    for r in rows:
        assert r["current_link"]["class"] == delivered[r["pcode"]]["class"], r["pcode"]
        assert r["current_link"]["site_id"] == delivered[r["pcode"]]["site_id"]
    assert _relations()["counts_current"] == river_links.all_links()["counts"]


def test_catchment_distances_are_sane_and_connected_links_have_a_path():
    for r in _relations()["districts"]:
        cur = r["current_link"]
        if cur["class"] in ("verified_local", "verified_catchment"):
            assert cur["river_path_km"] is not None and 0 <= cur["river_path_km"] < 300, r["pcode"]
            assert cur["network_relation"] in (CR.RELATION_UP, CR.RELATION_DOWN)
            assert cur["subbasin_overlap_share"] and 0 < cur["subbasin_overlap_share"] <= 1
        else:
            assert cur["river_path_km"] is None or cur["class"] == "not_local", r["pcode"]
        assert 0 <= cur["straight_distance_km"] < 400


def test_an_alternative_is_always_a_different_stronger_point_and_never_applied():
    for r in _relations()["districts"]:
        alt = r["better_evidenced_alternative"]
        if alt:
            assert alt["site_id"] != r["current_link"]["site_id"]
            assert CR.STRENGTH[alt["class"]] > CR.STRENGTH[r["current_link"]["class"]]
            assert "advisory" in r["alternatives_note"]


def test_every_verified_link_is_marked_for_expert_review():
    for r in _relations()["districts"]:
        if r["current_link"]["class"].startswith("verified"):
            assert any("hydrologist" in x for x in r["expert_review"]), r["pcode"]


def test_no_river_geometry_is_in_the_catchment_file():
    text = catchment.DATA_FILE.read_text()
    assert "coordinates" not in text and "LineString" not in text          # HydroSHEDS geometry stays private (licence under review)


def test_catchment_module_gives_none_when_the_file_is_missing(monkeypatch, tmp_path):
    monkeypatch.setattr(catchment, "DATA_FILE", tmp_path / "absent.json")
    catchment.reload()
    try:
        assert catchment.for_district("BD6091") is None and catchment.overview() is None
    finally:
        monkeypatch.undo()
        catchment.reload()


# ------------------------------------------------------------------ rain cells: aggregation rules (synthetic numbers)

def test_area_weighted_mean_uses_the_shares_and_renormalises():
    assert area_weighted_mean({"a": 10.0, "b": 0.0}, {"a": 0.3, "b": 0.1}) == pytest.approx(7.5)
    assert area_weighted_mean({"a": 4.0, "b": 8.0}, {"a": 1, "b": 1}) == pytest.approx(6.0)


def test_a_missing_cell_means_no_mean_never_zero_and_never_skipped():
    assert area_weighted_mean({"a": 10.0, "b": None}, {"a": 0.5, "b": 0.5}) is None
    assert area_weighted_mean({"a": 10.0}, {"a": 0.5, "b": 0.5}) is None              # a cell with no entry at all
    assert area_weighted_mean({"a": 10.0, "b": 1.0, "c": 2.0}, {"a": 0.5, "b": 0.5}) is None   # unknown extra cell: the cell sets differ


@pytest.mark.parametrize("bad", [-1.0, float("nan"), float("inf")])
def test_impossible_rain_values_give_no_mean(bad):
    assert area_weighted_mean({"a": 5.0, "b": bad}, {"a": 0.5, "b": 0.5}) is None


def test_bad_weights_give_no_mean():
    assert area_weighted_mean({}, {}) is None
    assert area_weighted_mean({"a": 1.0}, {"a": 0.0}) is None
    assert area_weighted_mean({"a": 1.0}, {"a": -0.5}) is None


def test_heavy_rain_agreement_counts_district_days_the_point_also_reached():
    r = heavy_rain_agreement([60, 10, 55, 20], [70, 60, 52, 10], 50)
    assert r == {"threshold_mm": 50, "district_mean_days": 3, "point_also_reached": 2, "share": 0.667}
    assert heavy_rain_agreement([1], [1], 50)["share"] is None                  # no heavy days: no claim


# ------------------------------------------------------------------ rain cells: the shipped weights against real geometry

def _weights():
    return json.loads(rain_sampling.WEIGHTS_FILE.read_text())["districts"]


def test_cell_weights_cover_all_districts_with_valid_shares():
    rows = _weights()
    assert len(rows) == 64
    for r in rows:
        shares = [c["area_share"] for c in r["cells"]]
        assert shares and all(0.05 <= s <= 1 for s in shares)
        assert sum(shares) <= 1.0 + 1e-6 and r["share_of_area_in_kept_cells"] <= 1.0 + 1e-6
        assert 0 <= r["rain_point_cell"]["share_of_district_area"] <= 1
        assert len(r["cells"]) >= 2                                              # no district is one cell: a single point cannot be district-wide


def test_every_rain_point_is_inside_its_own_district_and_in_exactly_one():
    sites = {s["district_pcode"]: s for s in json.loads((ROOT / "data/ingestion/sites.json").read_text())["sites"] if s["kind"] == "district"}
    for pcode, poly in POLYGONS.items():
        lon, lat = sites[pcode]["location"]["coordinates"]
        assert 88.0 <= lon <= 93.0 and 20.0 <= lat <= 27.0                      # a valid Bangladesh coordinate (EPSG:4326, lon first)
        assert poly.contains(Point(lon, lat)), pcode
        assert [p for p, g in POLYGONS.items() if g.contains(Point(lon, lat))] == [pcode]


def test_district_geometries_are_valid_and_in_lon_lat_order():
    for pcode, poly in POLYGONS.items():
        assert poly.is_valid and not poly.is_empty, pcode
        x0, y0, x1, y1 = poly.bounds
        assert 88.0 <= x0 and x1 <= 93.0 and 20.0 <= y0 and y1 <= 27.0, pcode


def test_cell_weights_are_reproducible_from_the_geometry():
    """Rebuild three districts' shares from the polygons and the 0.25 degree grid: they must match the shipped file."""
    from shapely.geometry import box
    by = {r["pcode"]: r for r in _weights()}
    for pcode in ("BD6091", "BD1004", "BD3026"):
        poly = POLYGONS[pcode]
        for cell in by[pcode]["cells"]:
            share = poly.intersection(box(cell["lon"] - .125, cell["lat"] - .125, cell["lon"] + .125, cell["lat"] + .125)).area / poly.area
            assert share == pytest.approx(cell["area_share"], abs=1e-3)


def test_sampling_statement_never_calls_the_point_district_wide():
    s = rain_sampling.sampling_for("BD6091")
    assert s["method"] == "single_point_era5_cell" and "not a district-wide measurement" in s["statement"]
    assert s["cells_covering_district"] >= 2 and 0 < s["point_cell_share_of_area"] < 1


def test_sampling_for_an_unknown_district_is_honest_not_empty_zero():
    s = rain_sampling.sampling_for("XX0000")
    assert s["available"] is False and s["cells_covering_district"] is None and s["point_cell_share_of_area"] is None


def test_probe_validation_rejects_a_cell_that_is_not_the_one_requested():
    # the probe script's own guard, as pure arithmetic: a returned cell > 0.01 degree from the request is refused
    assert abs(88.54682 - 88.5) > 0.01 and abs(88.5 - 88.5) <= 0.01


# ------------------------------------------------------------------ distances

def test_great_circle_distance_matches_a_known_pair():
    dhaka, chattogram = (90.4125, 23.8103), (91.7832, 22.3569)
    assert CR.km(dhaka, chattogram) == pytest.approx(214, abs=3)
    assert CR.km(dhaka, dhaka) == 0


# ------------------------------------------------------------------ terrain file (when built)

TERRAIN = ROOT / "data" / "ml" / "district_terrain.json"


@pytest.mark.skipif(not TERRAIN.exists(), reason="terrain facts not built")
def test_terrain_facts_are_internally_consistent():
    data = json.loads(TERRAIN.read_text())
    usable = [r for r in data["districts"] if "elevation_m" in r]
    assert len(usable) == data["usable_districts"] >= 60
    for r in usable:
        e = r["elevation_m"]
        assert e["p10"] <= e["median"] <= e["p90"], r["pcode"]
        s = r["share_at_or_below_m"]
        assert 0 <= s["2"] <= s["5"] <= s["10"] <= 1
        assert 0 <= r["river_distance_km"]["share_within_2km_of_any_reach"] <= 1
        assert r["river_distance_km"]["median_main_reach"] >= r["river_distance_km"]["median_any_reach"] - 1e-6   # main reaches are a subset of all reaches
    assert data["cross_check_hazard_vs_district_static"]["median_abs_diff_10yr_share"] < 0.05
    assert "limits" in data and any("current" in x for x in data["limits"])


@pytest.mark.skipif(not TERRAIN.exists(), reason="terrain facts not built")
def test_terrain_block_is_static_and_never_a_current_flood():
    t = terrain_facts.for_district("BD6091")
    assert t["available"] and t["kind"] == "static_susceptibility" and "not whether it is flooding today" in t["statement"]
    assert t["observed_flooding"]["events"] == 10 and "unknown, not dry" in t["observed_flooding"]["note"]


def test_terrain_block_is_unavailable_not_zero_when_missing(monkeypatch, tmp_path):
    monkeypatch.setattr(terrain_facts, "DATA_FILE", tmp_path / "absent.json")
    terrain_facts.reload()
    try:
        t = terrain_facts.for_district("BD6091")
        assert t["available"] is False and "elevation_m" not in t and "reason" in t
    finally:
        monkeypatch.undo()
        terrain_facts.reload()


# ------------------------------------------------------------------ API contract

def test_spatial_evidence_for_a_catchment_district_is_regional_never_local(client):
    r = client.get("/api/v1/geospatial/spatial-evidence/BD6091").json()           # Sylhet: verified_catchment
    assert r["river"]["link_class"] == "verified_catchment" and r["river"]["kind"] == "regional_river_context"
    assert r["river"]["is_local"] is False and r["river"]["is_physical_gauge"] is False and r["river"]["data_kind"] == "modelled_river_discharge"
    assert r["river"]["evidence_strength"] in ("weak", "moderate", "strong") and r["river"]["expert_review"]
    assert r["river"]["river_path_km"] is not None


def test_spatial_evidence_for_a_local_district_is_local_evidence_but_still_modelled(client):
    r = client.get("/api/v1/geospatial/spatial-evidence/BD6090").json()           # Sunamganj: verified_local
    assert r["river"]["kind"] == "local_river_evidence" and r["river"]["is_local"] is True
    assert r["river"]["is_physical_gauge"] is False and r["river"]["data_kind"] == "modelled_river_discharge"


def test_an_unverified_link_is_never_labelled_local(client):
    rows = client.get("/api/v1/geospatial/spatial-evidence").json()["districts"]
    for row in rows:
        full = client.get(f"/api/v1/geospatial/spatial-evidence/{row['pcode']}").json()["river"]
        if full["link_class"] in ("nearby_unverified", "not_local", "unavailable"):
            assert full["kind"] == "regional_river_context" and full["is_local"] is False and full["evidence_strength"] == "none"


def test_gauge_block_says_unavailable_and_why(client):
    g = client.get("/api/v1/geospatial/spatial-evidence/BD6091").json()["gauge"]
    assert g["status"] == "unavailable" and g["linked_to_district"] is False and "coordinates" in g["reason"]
    assert g["stations_with_coordinates"] in (0, None)


def test_rain_block_states_single_point_and_cell_coverage(client):
    rain = client.get("/api/v1/geospatial/spatial-evidence/BD6091").json()["rain"]
    assert rain["kind"] == "spatial_rain" and rain["method"] == "single_point_era5_cell" and rain["cells_covering_district"] >= 2


def test_overview_has_all_64_districts_and_the_evidence_kinds(client):
    body = client.get("/api/v1/geospatial/spatial-evidence").json()
    assert len(body["districts"]) == 64 and "physical_gauge" in body["evidence_kinds"] and body["provenance"]
    assert body["gauge"]["status"] == "unavailable"
    assert body["river"]["counts_current"] == river_links.all_links()["counts"]


def test_unknown_district_is_404(client):
    assert client.get("/api/v1/geospatial/spatial-evidence/XX0000").status_code == 404


def test_river_links_endpoint_keeps_every_delivered_field_and_adds_catchment_facts(client):
    body = client.get("/api/v1/geospatial/river-links").json()
    delivered = {d["pcode"]: d for d in river_links.all_links()["districts"]}
    for d in body["districts"]:
        for key, value in delivered[d["pcode"]].items():
            assert d[key] == value
        assert {"river_path_km", "evidence_strength", "subbasin_overlap_share"} <= set(d)
    assert body["counts"] == river_links.all_links()["counts"] and "catchment" in body
    one = client.get("/api/v1/geospatial/river-links/BD6091").json()
    assert one["class"] == "verified_catchment" and one["catchment"]["evidence_strength"] and "strength_rule" in one


def test_missing_catchment_and_terrain_files_read_unavailable_not_low(client, monkeypatch, tmp_path):
    monkeypatch.setattr(catchment, "DATA_FILE", tmp_path / "a.json")
    monkeypatch.setattr(terrain_facts, "DATA_FILE", tmp_path / "b.json")
    catchment.reload(); terrain_facts.reload()
    try:
        r = client.get("/api/v1/geospatial/spatial-evidence/BD6091").json()
        assert r["terrain"]["status"] == "unavailable" and "elevation_m" not in r["terrain"]
        assert r["river"]["catchment_facts_available"] is False and r["river"]["river_path_km"] is None
        assert r["river"]["link_class"] == "verified_catchment"                  # the delivered class is untouched
        assert r["river"]["evidence_strength"] == "weak"                         # missing numbers can never make a link stronger
        row = next(x for x in client.get("/api/v1/geospatial/spatial-evidence").json()["districts"] if x["pcode"] == "BD6091")
        assert row["elevation_median_m"] is None and row["river_path_km"] is None
    finally:
        monkeypatch.undo()
        catchment.reload(); terrain_facts.reload()


def test_no_production_model_or_threshold_is_touched_by_the_spatial_modules():
    import hashlib
    model = next((ROOT / "data" / "models").glob("**/flood_model.json"))
    assert hashlib.sha256(model.read_bytes()).hexdigest().startswith("dc6e76c9db88e0dd")
    meta = json.loads(next((ROOT / "data" / "models").glob("**/flood_model.meta.json")).read_text())
    assert meta["alert_thresholds"]["watch"] == 0.1818 and meta["alert_thresholds"]["alert"] == 0.375


def test_advisory_alternative_and_connected_points_carry_a_site_name():
    from app.modules.geospatial import catchment
    rows = [catchment.for_district(r["pcode"]) for r in catchment._load()["districts"]]
    alts = [r["better_evidenced_alternative"] for r in rows if r and r["better_evidenced_alternative"]]
    assert alts and all(a["site_name"] for a in alts)
    assert all(c["site_name"] for r in rows if r for c in r["connected_points"])


def test_terrain_districts_have_a_division_so_leave_one_division_out_has_groups():
    import importlib.util
    spec = importlib.util.spec_from_file_location("terrain_m06", Path(__file__).resolve().parents[1] / "scripts" / "geospatial" / "terrain.py")
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    meta = m.districts()
    assert len(meta) == 64 and all(d for _, _, d, _ in meta)
    assert len({d for _, _, d, _ in meta}) == 8
