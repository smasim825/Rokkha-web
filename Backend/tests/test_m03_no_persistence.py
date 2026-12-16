"""
Tests for the Milestone 03 experiment (scripts/forecasting/m03_features.py and m03_no_persistence.py):
no satellite-persistence feature can reach a candidate, the feature helpers compute what they claim, the
onset / continuing / first-seen split follows its declared definition, and the scoring helpers behave.
Offline tools that need scikit-learn and xgboost, so skipped when those are missing.
"""

import importlib.util
import json
import math
import sys
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("sklearn")
pytest.importorskip("xgboost")

BACKEND = Path(__file__).resolve().parent.parent
FORECASTING = BACKEND / "scripts" / "forecasting"


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


F = _load("m03_features", FORECASTING / "m03_features.py")
R = _load("m03_no_persistence", FORECASTING / "m03_no_persistence.py")


# ------------------------------------------------------------------ lineage

@pytest.mark.parametrize("tier2", [False, True])
def test_no_candidate_set_contains_satellite_persistence(tier2):
    sets = R.candidate_sets(tier2)
    assert ("B4 + daily and spatial rain" in sets) is tier2
    for names in sets.values():
        assert not set(names) & set(F.PERSISTENCE)
        assert len(names) == len(set(names))


def test_every_candidate_feature_has_a_declared_source_and_no_flood_observation():
    every = {n for names in R.candidate_sets(True).values() for n in names}
    assert every <= set(F.LINEAGE), every - set(F.LINEAGE)
    for name in every:
        source, family, carries_flood = F.LINEAGE[name]
        assert carries_flood is False
        assert family in {"rain", "river", "static", "spatial", "calendar"}
        assert "flood" not in name and "observ" not in name


def test_production_feature_list_still_includes_the_removed_inputs():
    # The candidate is defined as production minus exactly these three.
    assert set(F.PERSISTENCE) <= set(F.PRODUCTION)
    assert set(F.PRODUCTION) - set(F.PERSISTENCE) == set(R.candidate_sets(False)["B0 production inputs minus satellite"])


# ------------------------------------------------------------------ helpers

def test_window_sums_the_days_before_the_target_and_refuses_gaps():
    t = date(2022, 6, 10)
    series = {t - timedelta(days=k): float(k) for k in range(0, 8)}  # includes the target day itself (value 0)
    assert F.window(series, t, 3) == 1 + 2 + 3  # target day excluded
    del series[t - timedelta(days=2)]
    assert F.window(series, t, 3) is None  # missing is never zero


def test_km_is_a_great_circle_distance():
    dhaka, chattogram = (90.41, 23.81), (91.83, 22.36)
    assert 200 < F.km(dhaka, chattogram) < 225
    assert F.km(dhaka, dhaka) == 0


def test_static_features_cover_every_district_with_valid_ranges():
    s = F.static_features()
    assert len(s) == 64
    for row in s.values():
        assert row["river_link_rank"] in (0, 1, 2, 3)
        assert row["river_km_per_100km2"] >= 0
        assert row["major_river_km_per_100km2"] <= row["river_km_per_100km2"] + 1e-9
        assert 0 <= row["coastal_basin_share"] <= 1.0001


def test_upstream_districts_never_list_the_district_itself():
    up = F.upstream_districts()
    assert up, "no basin network"
    for pcode, ups in up.items():
        assert pcode not in ups
        assert ups == sorted(set(ups))


# ------------------------------------------------------------------ label subsets (definitions declared in m03_protocol.json)

def test_onset_kind_follows_the_declared_definitions(tmp_path, monkeypatch):
    labels = {
        "label_rule": {"min_observed_share": 0.5, "flooded_share_threshold": 0.10},
        "districts": [{"pcode": "BD1", "rows": [
            ["2022-06-01", 0.9, 0.02],   # dry pass
            ["2022-06-05", 0.9, 0.30],   # flooded pass
            ["2022-06-20", 0.2, 0.40],   # cloudy: not a labelled pass, must be ignored
        ]}],
    }
    path = tmp_path / "labels.json"
    path.write_text(json.dumps(labels))
    monkeypatch.setattr(R, "LABELS", path)
    rows = [
        {"pcode": "BD1", "label": "1", "_date": date(2022, 6, 5)},   # previous labelled pass dry -> onset
        {"pcode": "BD1", "label": "1", "_date": date(2022, 6, 9)},   # previous flooded -> continuing
        {"pcode": "BD1", "label": "1", "_date": date(2022, 8, 1)},   # nothing in the prior 30 days -> first_seen
        {"pcode": "BD1", "label": "0", "_date": date(2022, 6, 9)},   # non-flood rows carry no kind
        {"pcode": "XX9", "label": "1", "_date": date(2022, 6, 9)},   # district without passes
    ]
    assert R.onset_kind(rows) == ["onset", "continuing", "first_seen", None, "first_seen"]


def test_clear_and_borderline_partition_the_floods():
    rows = [{"flooded_share": fs, "label": lab} for fs, lab in
            [("0.30", "1"), ("0.12", "1"), ("0.15", "1"), ("0.07", "0"), ("0.01", "0"), ("0.09", "0")]]
    sub = R.subsets(rows, ["onset", "continuing", "first_seen", None, None, None])
    assert sub["clear_flood"].tolist() == [True, False, True, False, False, False]
    assert sub["borderline_flood"].tolist() == [False, True, False, False, False, False]
    assert sub["near_miss_non_flood"].tolist() == [False, False, False, True, False, True]
    assert (sub["onset_flood"] | sub["continuing_flood"] | sub["first_seen_flood"]).sum() == 3


# ------------------------------------------------------------------ scoring

def test_block_bootstrap_of_identical_models_is_exactly_zero():
    rng = np.random.default_rng(0)
    y = (rng.random(600) < 0.1).astype(int)
    p = rng.random(600)
    groups = np.repeat(np.arange(30), 20)
    out = R.block_bootstrap_diff(y, p, p, groups, rounds=50)
    assert out["mean"] == 0 and out["ci95"] == [0, 0] and out["share_b_ahead"] == 0


def test_block_bootstrap_prefers_the_model_that_knows_the_answer():
    rng = np.random.default_rng(1)
    y = (rng.random(800) < 0.1).astype(int)
    noise = rng.random(800)
    groups = np.repeat(np.arange(40), 20)
    out = R.block_bootstrap_diff(y, noise, 0.5 * noise + y, groups, rounds=100)
    assert out["ci95"][0] > 0 and out["share_b_ahead"] == 1


def test_raw_cross_fitted_brier_equals_plain_brier_and_ece_is_zero_when_calibrated():
    from sklearn.metrics import brier_score_loss
    rng = np.random.default_rng(2)
    p = rng.random(500)
    y = (rng.random(500) < p).astype(int)
    groups = np.repeat(np.arange(50), 10)
    assert R.grouped_cv_brier(y, p, groups, "raw") == round(float(brier_score_loss(y, p)), 5)
    exact = np.array([0.0] * 50 + [1.0] * 50)
    assert R.ece(exact.astype(int), exact) == 0


def test_subset_report_counts_catches_at_the_cutoff():
    y = np.array([1, 1, 1, 0, 0])
    p = np.array([0.9, 0.2, 0.5, 0.6, 0.07])
    sub = {"clear_flood": y == 1, "near_miss_non_flood": y == 0}
    out = R.subset_report(y, p, 0.4, sub, np.ones(5, bool))
    assert out["clear_flood"] == {"floods": 3, "caught": 2, "recall": round(2 / 3, 3), "median_probability": 0.5}
    assert out["near_miss_non_flood"] == {"rows": 2, "flagged": 1, "false_alarm_rate": 0.5}
    assert not math.isnan(out["clear_flood"]["recall"])
