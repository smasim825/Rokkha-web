"""
Tests for scripts/forecasting/m04_lead_time.py: a lead-k row may only use information dated before the issue day T-k,
the target month is the only thing taken from day T, the declared flood subsets follow their definitions, and the
shared false-alarm cut-off does what it says. Offline tool: skipped without scikit-learn/xgboost.
"""

import importlib.util
import sys
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("sklearn")
pytest.importorskip("xgboost")

FORECASTING = Path(__file__).resolve().parent.parent / "scripts" / "forecasting"
sys.path.insert(0, str(FORECASTING))
spec = importlib.util.spec_from_file_location("m04_lead_time", FORECASTING / "m04_lead_time.py")
M = importlib.util.module_from_spec(spec)
sys.modules["m04_lead_time"] = M
spec.loader.exec_module(M)

T = date(2022, 6, 20)
RULE = {"min_observed_share": 0.5, "flooded_share_threshold": 0.10}
STATIC = {"BD1": {"rain_site_id": "r1", "river_site_id": "q1", "river_distance_km": 5.0, "hazard_share_10yr": 0.1, "hazard_share_100yr": 0.2}}


def series(start, days, value):
    return {start + timedelta(days=i): value(i) for i in range(days)}


def base_row(label="1"):
    return {"pcode": "BD1", "name": "X", "division": "D", "label": label, "flooded_share": "0.3", "year": "2022", "_date": T, "_year": 2022}


def make(k, rain, river, obs):
    return M.lead_rows([base_row()], k, {"r1": rain}, {"q1": river}, STATIC, {"BD1": obs}, RULE)[0]


def test_lead_row_is_dated_at_issue_and_uses_only_earlier_days():
    rain = series(T - timedelta(days=60), 61, lambda i: float(i))
    river = series(T - timedelta(days=60), 61, lambda i: 100.0 + i)
    row = make(3, rain, river, [])
    issue = T - timedelta(days=3)
    assert row["_date"] == issue and row["_target"] == T and row["_year"] == 2022
    assert row["rain_1d"] == rain[issue - timedelta(days=1)]
    # Changing anything on or after the issue day changes nothing.
    rain2 = {d: (999.0 if d >= issue else v) for d, v in rain.items()}
    river2 = {d: (1e6 if d >= issue else v) for d, v in river.items()}
    row2 = make(3, rain2, river2, [(issue, 0.9), (T - timedelta(days=1), 0.9)])
    for name in M.F.PRODUCTION:
        if name not in M.F.PERSISTENCE:
            assert row2[name] == row[name], name
    assert row2["last_flooded_share"] == "" and row2["_kind"] == "new_since_issue"


def test_flood_kind_is_what_was_known_at_issue():
    rain = series(T - timedelta(days=60), 61, lambda i: 1.0)
    issue = T - timedelta(days=3)
    seen_flooded = make(3, rain, {}, [(issue - timedelta(days=2), 0.4)])
    seen_dry = make(3, rain, {}, [(issue - timedelta(days=5), 0.4), (issue - timedelta(days=2), 0.01)])
    too_old = make(3, rain, {}, [(issue - timedelta(days=40), 0.4)])
    assert seen_flooded["_kind"] == "visible_at_issue" and seen_flooded["last_flooded_share"] == 0.4
    assert seen_dry["_kind"] == "new_since_issue"
    assert too_old["_kind"] == "new_since_issue"
    non_flood = M.lead_rows([base_row("0")], 3, {"r1": rain}, {"q1": {}}, STATIC, {"BD1": []}, RULE)[0]
    assert non_flood["_kind"] is None


def test_rows_without_rain_at_the_longest_lead_are_dropped_for_every_lead():
    full = series(T - timedelta(days=60), 61, lambda i: 1.0)
    short = {d: v for d, v in full.items() if d >= T - timedelta(days=30)}   # missing at T-7-30
    kept, dropped = M.eligible([base_row()], {"r1": full}, {"q1": {}}, STATIC, {"BD1": []})
    assert len(kept) == 1 and dropped == {}
    kept, dropped = M.eligible([base_row()], {"r1": short}, {"q1": {}}, STATIC, {"BD1": []})
    assert kept == [] and dropped == {2022: 1}


def test_matched_cut_gives_the_requested_false_alarm_rate():
    rng = np.random.default_rng(4)
    y = np.array([0] * 1000 + [1] * 50)
    p = rng.random(1050)
    cut = M.matched_cut(y, p, 0.05)
    assert abs((p[y == 0] >= cut).mean() - 0.05) <= 0.002
    assert (p[y == 0] >= M.matched_cut(y, p, 0.0)).sum() == 0


def test_feature_sets_and_options():
    sets = M.feature_sets(True)
    assert set(M.F.PERSISTENCE) <= set(sets["L0 production inputs as of issue"])   # known at issue time: allowed here
    for names in sets.values():
        assert len(names) == len(set(names))
        assert set(names) <= set(M.F.LINEAGE) | set(M.F.PERSISTENCE)
    mono = M.option_extra("rain monotone increasing", ["rain_1d", "month", "rain_7d"], 10.0)["monotone_constraints"]
    assert mono == "(1,0,1)"
    assert M.option_extra("default", ["rain_1d"], 10.0) == {}
