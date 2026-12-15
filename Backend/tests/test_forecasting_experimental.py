"""
Experimental forecasting: leakage, horizons, splits, baselines, metrics, isolation.

All series below are hand-made TEST data, never real observations.
"""

import hashlib
import json
import math
import random
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

from app.modules.forecasting_experimental import dataset as D
from app.modules.forecasting_experimental import evaluation as E
from app.modules.forecasting_experimental import readiness as R
from app.modules.hydro import stations as S

BACKEND = Path(__file__).resolve().parent.parent
START = date(2020, 1, 1)


def series(seed, days=400, base=100.0):
    rnd = random.Random(seed)
    return {START + timedelta(days=i): base * (1 + 0.3 * math.sin(i / 20)) + rnd.random() for i in range(days)}


def world():
    discharge = {"a": series(1), "b": series(2, base=50)}
    rain = {"a": {START + timedelta(days=i): float(i % 7) for i in range(400)}, "b": {}}
    return discharge, rain


ISSUE = date(2020, 6, 15)


def test_known_value_is_the_only_gate_and_refuses_the_future():
    s = {ISSUE: 1.0, ISSUE - timedelta(days=1): 2.0}
    assert D.known_value(s, ISSUE - timedelta(days=1), ISSUE) == 2.0
    for day in (ISSUE, ISSUE + timedelta(days=3)):
        with pytest.raises(ValueError):
            D.known_value(s, day, ISSUE)


def test_features_do_not_change_when_the_future_changes():
    discharge, rain = world()
    before = D.feature_row("a", ISSUE, discharge, rain, ["b"])
    for site in discharge:                                    # wreck every value dated on or after the issue date
        for day in list(discharge[site]):
            if day >= ISSUE:
                discharge[site][day] = 1e9
    for day in list(rain["a"]):
        if day >= ISSUE:
            rain["a"][day] = 1e6
    after = D.feature_row("a", ISSUE, discharge, rain, ["b"])
    assert before == after


def test_features_do_change_when_the_known_past_changes():
    discharge, rain = world()
    before = D.feature_row("a", ISSUE, discharge, rain, [])
    discharge["a"][ISSUE - timedelta(days=1)] *= 2
    assert D.feature_row("a", ISSUE, discharge, rain, []) != before


def test_horizon_construction_and_label_definition():
    discharge, rain = world()
    rows = D.build_rows(discharge, rain, {}, [ISSUE])
    a = [r for r in rows if r["site"] == "a"]
    assert sorted(r["horizon_days"] for r in a) == [1, 2, 3]
    for r in a:
        assert r["target_date"] == ISSUE - timedelta(days=1) + timedelta(days=r["horizon_days"])
        assert r["q_target"] == discharge["a"][r["target_date"]]
        assert r["q_last"] == discharge["a"][ISSUE - timedelta(days=1)]
        assert math.isclose(r["y_dlog"], math.log(r["q_target"] / r["q_last"]))


def test_season_filter_and_missing_target_drop_rows():
    discharge, rain = world()
    assert D.build_rows(discharge, rain, {}, [date(2020, 1, 20)]) == []                     # outside March-November
    del discharge["a"][ISSUE + timedelta(days=1)]                                           # target of h=2
    hs = sorted(r["horizon_days"] for r in D.build_rows(discharge, rain, {}, [ISSUE]) if r["site"] == "a")
    assert hs == [1, 3]


def test_rain_window_needs_every_day_and_upstream_is_optional():
    discharge, rain = world()
    del rain["a"][ISSUE - timedelta(days=2)]
    f = D.feature_row("a", ISSUE, discharge, rain, [])
    assert math.isnan(f["rain_3d"]) and f["rain_1d"] == rain["a"][ISSUE - timedelta(days=1)] and math.isnan(f["upstream_log_q_last"])


def test_chronological_split_has_no_overlap_and_no_future_labels():
    discharge, rain = world()
    rows = D.build_rows(discharge, rain, {}, [START + timedelta(days=i) for i in range(35, 395)], season=(1, 12))
    train_end, val_end = date(2020, 8, 31), date(2020, 11, 30)
    split = D.chronological_split(rows, train_end, val_end)
    assert split["train"] and split["validation"] and split["test"]
    assert all(r["target_date"] <= train_end for r in split["train"])
    assert all(r["issue_date"] > train_end and r["target_date"] <= val_end for r in split["validation"])
    assert all(r["issue_date"] > val_end for r in split["test"])
    ids = [id(r) for part in split.values() for r in part]
    assert len(ids) == len(set(ids))
    kept = sum(len(v) for v in split.values())
    assert kept < len(rows)                                                                  # straddling rows are dropped


def test_immediate_upstream_uses_the_nearest_upstream_station_only():
    links = [{"site_id": "teesta", "other_stations_upstream": [], "other_stations_downstream": ["bahadurabad", "padma"]},
             {"site_id": "bahadurabad", "other_stations_upstream": ["teesta"], "other_stations_downstream": ["padma"]},
             {"site_id": "padma", "other_stations_upstream": ["teesta", "bahadurabad"], "other_stations_downstream": []}]
    up = D.immediate_upstream(links)
    assert up["padma"] == ["bahadurabad"] and up["bahadurabad"] == ["teesta"] and up["teesta"] == []


def test_persistence_trend_and_error_metrics():
    rows = [{"q_last": 10.0, "q_target": 12.0, "horizon_days": 1, "dlog_q_1d": math.log(1.2), "issue_date": date(2020, 1, i + 1)} for i in range(4)]
    assert list(E.persistence_prediction(rows)) == [10.0] * 4
    assert E.mae([1, 2, 3], [2, 2, 5]) == 1.0 and math.isclose(E.rmse([1, 2, 3], [2, 2, 5]), math.sqrt(5 / 3))
    s = E.scores(rows, np.array([12.0] * 4))
    assert s["mae"] == 0 and s["persistence_mae"] == 2.0 and s["mae_change_vs_persistence"] == -1.0
    assert E.mae([r["q_target"] for r in rows], E.trend_prediction(rows)) == pytest.approx(0)
    assert E.relative_mae(rows, np.array([10.0] * 4)) == pytest.approx(2 / 12)
    lo, hi = E.block_bootstrap_ci(rows, np.array([12.0] * 4), block_days=1, repeats=50)
    assert lo <= hi <= 0


def test_dataset_building_is_reproducible():
    discharge, rain = world()
    dates = [ISSUE + timedelta(days=i) for i in range(10)]
    a, b = D.build_rows(discharge, rain, {"a": ["b"]}, dates), D.build_rows(discharge, rain, {"a": ["b"]}, dates)
    assert json.dumps(a, default=str) == json.dumps(b, default=str)


def test_lstm_eligibility_rejects_the_real_data_shape():
    result = E.lstm_eligibility(series_count=9, usable_days_per_series=3300, missing_share=0.03, independent_series=3)
    assert result["eligible"] is False and len(result["reasons"]) >= 3
    assert E.lstm_eligibility(50, 8000, 0.01, 50)["eligible"] is True


# ---- water level: the data does not exist -----------------------------------

def ffwc_records():
    from tests.test_hydro_physical_stations import build
    stations, observations, _ = build()
    return stations, observations


def test_ffwc_snapshot_cannot_support_a_water_level_target():
    stations, observations = ffwc_records()
    result = R.water_level_target_readiness(stations, observations)
    assert result["ready"] is False and result["usable_stations"] == 0
    assert result["max_valid_days_at_one_station"] <= 2
    assert all("no official station id" in r["problems"] and "no official coordinates" in r["problems"] for r in result["detail"])


def test_suspect_zeros_never_count_as_valid_days():
    stations, observations = ffwc_records()
    zeros = [o for o in observations if "SUSPECT_ZERO" in o["quality_flags"]]
    assert zeros and all(o["value"] is None for o in zeros)
    only_zero_station = next(o["station_key"] for o in zeros)
    result = R.water_level_target_readiness([s for s in stations if s["_id"] == only_zero_station], zeros)
    assert result["stations_with_any_valid_reading"] == 0


def test_a_long_verified_series_would_be_accepted():
    station = {"_id": "x", "official_station_id": "ID-1", "location": {"type": "Point", "coordinates": [90, 24]}}
    start = datetime(2018, 1, 1, tzinfo=timezone.utc)
    obs = [{"station_key": "x", "variable": "water_level", "kind": "observed", "value": 3.0, "quality_flags": [],
            "observed_at": start + timedelta(days=i)} for i in range(1200)]
    r = R.water_level_target_readiness([station] * 1, obs)
    assert r["usable_stations"] == 1 and r["ready"] is False                                 # one station is still below MIN_STATIONS


def test_modelled_discharge_is_never_used_as_a_water_level_feature():
    assert not any("level" in f or "stage" in f for f in D.FEATURES)
    discharge, rain = world()
    rows = D.build_rows(discharge, rain, {}, [ISSUE])
    assert rows and all("q_target" in r and "water_level" not in r for r in rows)


# ---- isolation --------------------------------------------------------------

def test_experimental_package_is_not_imported_by_the_application():
    importers = []
    for path in (BACKEND / "app").rglob("*.py"):
        if "forecasting_experimental" in str(path.relative_to(BACKEND / "app")):
            continue
        if "forecasting_experimental" in path.read_text(encoding="utf-8"):
            importers.append(str(path))
    assert importers == []


def test_production_model_and_training_data_are_unchanged():
    expected = {"data/models/flood_model.json": "dc6e76c9db88e0dd3febbd67b1b9d028d628c118b029e34392071047f0cb3f69",
                "data/ml/training_table.csv": "60d30b1aaad15b3ce824fe7d8a780fc8683d2d6a3ec82e0fad59b2c9ca7f44ff"}
    for rel, digest in expected.items():
        assert hashlib.sha256((BACKEND / rel).read_bytes()).hexdigest() == digest


def test_training_a_small_experimental_model_writes_only_to_the_experiment_folder(tmp_path):
    import xgboost
    from scripts.forecasting import run_discharge_experiment as run
    discharge, rain = world()
    rows = D.build_rows(discharge, rain, {}, [START + timedelta(days=i) for i in range(35, 395)], season=(1, 12))
    split = D.chronological_split(rows, date(2020, 8, 31), date(2020, 11, 30))
    part = {k: [r for r in v if r["horizon_days"] == 1] for k, v in split.items()}
    booster = run.fit(part["train"], part["validation"], list(D.FEATURES))
    target = tmp_path / "m.json"
    booster.save_model(str(target))
    assert target.exists() and run.MODELS == BACKEND / "data" / "forecasting" / "outputs" / "models"
    assert "flood_model" not in run.MODELS.as_posix()
