"""The district layer must stay sound: these are the audit's hard checks, kept as a regression guard.
The river-link distances are NOT asserted as good: they are a known weakness reported by the audit (see readme)."""
import json
import runpy
from pathlib import Path

AUDIT = Path(__file__).resolve().parents[1] / "scripts" / "geospatial" / "audit.py"


def run_audit(tmp_path, monkeypatch):
    module = runpy.run_path(str(AUDIT), run_name="audit_under_test")
    monkeypatch.setitem(module["main"].__globals__, "OUT", tmp_path / "audit.json")
    module["main"]()
    return json.loads((tmp_path / "audit.json").read_text())


def test_district_geometry_is_valid_inside_bangladesh_and_consistent(tmp_path, monkeypatch):
    report = run_audit(tmp_path, monkeypatch)
    checks = report["checks"]
    assert report["districts"] == 64
    assert checks["invalid_geometries"] == 0
    assert checks["outside_bbox"] == 0
    assert checks["area_mismatch_over_5pct"] == 0
    assert checks["overlapping_pairs_over_1km2"] == 0
    assert not [f for f in report["findings"] if f["check"] in ("missing_from_district_static", "static_row_without_geometry", "pcode_not_under_parent", "river_site_unknown")]


def test_the_audit_reports_far_river_links_instead_of_hiding_them(tmp_path, monkeypatch):
    report = run_audit(tmp_path, monkeypatch)
    far = [r for r in report["river_links"] if r["centroid_km"] > 50]
    assert report["checks"]["river_links_over_50km"] == len(far)
    assert "candidates" in report["reading"]
