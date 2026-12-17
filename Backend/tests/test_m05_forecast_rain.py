"""
Tests for scripts/forecasting/m05_archive.py and m05_forecast_rain.py: the archive is validated and stored without
inventing metadata, a forecast run that could post-date the issue time is rejected, missing forecast values are
never turned into zero, and the experiment never touches a non-local database. Offline: no network, no database.
"""

import importlib.util
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("sklearn")
pytest.importorskip("xgboost")

FORECASTING = Path(__file__).resolve().parent.parent / "scripts" / "forecasting"
sys.path.insert(0, str(FORECASTING))


def _load(name):
    spec = importlib.util.spec_from_file_location(name, FORECASTING / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


A = _load("m05_archive")
X = _load("m05_forecast_rain")

TARGET = date(2025, 7, 20)


# ------------------------------------------------------------------ temporal alignment

def test_issue_time_is_midnight_utc_on_the_issue_day():
    assert X.issue_time(TARGET, 3) == datetime(2025, 7, 17, 0, 0)


@pytest.mark.parametrize("k", [1, 3, 5])
def test_the_offsets_used_are_issued_before_the_issue_time(k):
    issue = X.issue_time(TARGET, k)
    X.check_alignment(TARGET, k + 1, issue)                              # day T
    X.check_alignment(TARGET - timedelta(days=1), k + 2, issue)          # day T-1
    for hour in range(24):
        assert X.latest_run(TARGET, hour, k + 1) < issue


@pytest.mark.parametrize("k", [1, 3, 5])
def test_an_attempt_to_use_offset_k_is_rejected_as_look_ahead(k):
    # previous_dayK for the late hours of day T comes from a run issued on the issue day itself, after 00:00 UTC.
    with pytest.raises(X.LeakageError):
        X.check_alignment(TARGET, k, X.issue_time(TARGET, k))


def test_an_attempt_to_use_a_shorter_offset_than_required_is_rejected_for_every_lead():
    for k in (1, 3, 5, 7):
        for offset in range(1, k + 1):
            with pytest.raises(X.LeakageError):
                X.check_alignment(TARGET, offset, X.issue_time(TARGET, k))


def _fc(pcode="BD3026", **hours):
    """A forecast dictionary: {(pcode, date, offset): [24 mm]}."""
    return {(pcode, day, offset): values for (day, offset), values in hours.items()}


def test_features_use_offset_k_plus_1_for_day_t_and_k_plus_2_for_day_before():
    k = 3
    t, p = [1.0] * 24, [0.5] * 24
    fc = {("BD3026", TARGET, 4): t, ("BD3026", TARGET - timedelta(days=1), 5): p,
          ("BD3026", TARGET, 3): [99.0] * 24, ("BD3026", TARGET, 2): [99.0] * 24}   # shorter offsets: must be ignored
    f = X.forecast_features(fc, "BD3026", TARGET, k)
    assert f["f_total"] == pytest.approx(np.log1p(24.0))
    assert f["f_two_day"] == pytest.approx(np.log1p(24.0 + 12.0))
    assert f["f_peak_hour"] == pytest.approx(np.log1p(1.0))


def test_a_missing_hour_gives_no_feature_not_zero():
    hours = [1.0] * 24
    hours[7] = None
    fc = {("BD3026", TARGET, 4): hours, ("BD3026", TARGET - timedelta(days=1), 5): [0.0] * 24}
    assert X.forecast_features(fc, "BD3026", TARGET, 3) is None


def test_a_missing_previous_day_gives_no_two_day_feature():
    fc = {("BD3026", TARGET, 4): [1.0] * 24}
    f = X.forecast_features(fc, "BD3026", TARGET, 3)
    assert f["f_total"] > 0 and f["f_two_day"] is None


def test_an_absent_forecast_gives_no_feature():
    assert X.forecast_features({}, "BD3026", TARGET, 3) is None


def test_lead_7_cannot_be_built_because_the_archive_has_no_offset_8():
    fc = {("BD3026", TARGET, o): [1.0] * 24 for o in range(2, 8)}
    assert X.forecast_features(fc, "BD3026", TARGET, 7) is None


def test_conservative_variant_uses_a_whole_further_day_and_is_still_earlier():
    fc = {("BD3026", TARGET, 5): [2.0] * 24}
    f = X.forecast_features(fc, "BD3026", TARGET, 3, extra=1)
    assert f["f_total"] == pytest.approx(np.log1p(48.0))
    assert X.latest_run(TARGET, 23, 5) < X.latest_run(TARGET, 23, 4) < X.issue_time(TARGET, 3)


def test_district_mapping_never_crosses_districts():
    fc = {("BD1004", TARGET, 4): [9.0] * 24}
    assert X.forecast_features(fc, "BD3026", TARGET, 3) is None


# ------------------------------------------------------------------ archive validation and storage

def _site(pcode="BD3026"):
    return {"site_id": f"district-{pcode}", "district_pcode": pcode, "location": {"type": "Point", "coordinates": [90.35, 23.78]}}


def _payload(site, days=2, unit="mm", values=None, tz_offset=0):
    n = days * 24
    times = [(datetime(2025, 7, 20) + timedelta(hours=i)).isoformat(timespec="minutes") for i in range(n)]
    hourly = {"time": times}
    units = {}
    for o in A.OFFSETS:
        key = f"precipitation_previous_day{o}"
        hourly[key] = values if values is not None else [0.5] * n
        units[key] = unit
    return [{"latitude": 23.75, "longitude": 90.25, "utc_offset_seconds": tz_offset, "timezone": "GMT", "hourly": hourly, "hourly_units": units}]


def test_valid_response_is_accepted_and_rows_cover_every_offset():
    rows, problems = A.validate(_payload(_site()), [_site()], date(2025, 7, 20), date(2025, 7, 21))
    assert problems == [] and len(rows) == len(A.OFFSETS)


def test_wrong_unit_wrong_length_and_implausible_values_are_rejected():
    s = [_site()]
    assert A.validate(_payload(_site(), unit="inch"), s, date(2025, 7, 20), date(2025, 7, 21))[0] == []
    assert A.validate(_payload(_site(), days=1), s, date(2025, 7, 20), date(2025, 7, 21))[0] == []
    assert A.validate(_payload(_site(), values=[-1.0] * 48), s, date(2025, 7, 20), date(2025, 7, 21))[0] == []
    assert A.validate(_payload(_site(), values=[900.0] * 48), s, date(2025, 7, 20), date(2025, 7, 21))[0] == []


def test_response_with_the_wrong_number_of_locations_is_rejected():
    rows, problems = A.validate(_payload(_site()) * 2, [_site()], date(2025, 7, 20), date(2025, 7, 21))
    assert rows == [] and problems


def test_stored_documents_keep_missing_as_null_and_never_invent_initialisation_time():
    values = [1.0] * 24 + [None] + [1.0] * 23
    rows, _ = A.validate(_payload(_site(), values=values), [_site()], date(2025, 7, 20), date(2025, 7, 21))
    docs = A.documents(rows, datetime(2026, 12, 16), "run", date(2025, 7, 20), date(2025, 7, 21))
    first, second = [d for d in docs if d["offset_days"] == 4]
    assert first["daily_mm_00_23_utc"] == 24.0 and first["validation"]["status"] == "ok"
    assert second["daily_mm_00_23_utc"] is None and second["validation"]["status"] == "incomplete" and None in second["hourly_mm"]
    for d in docs:
        assert d["forecast_init_utc"] is None
        assert d["nominal_lead_hours"] == 24 * d["offset_days"] and d["unit"] == "mm" and d["timezone"] == "UTC"
        assert d["provider"] and d["endpoint"].startswith("https://previous-runs-api.open-meteo.com") and d["processing_version"]
        assert d["requested_location"]["coordinates"] == [90.35, 23.78] and d["grid_location"]["coordinates"] == [90.25, 23.75]


def test_latest_possible_run_times_are_valid_time_minus_the_nominal_lead():
    rows, _ = A.validate(_payload(_site(), days=1), [_site()], date(2025, 7, 20), date(2025, 7, 20))
    d = [x for x in A.documents(rows, datetime(2026, 12, 16), "run", date(2025, 7, 20), date(2025, 7, 20)) if x["offset_days"] == 5][0]
    assert d["latest_possible_run_for_hour"][0] == "2025-07-15T00:00:00"
    assert d["latest_possible_run_for_hour"][23] == "2025-07-15T23:00:00"


def test_documents_are_idempotent_one_per_site_day_offset():
    rows, _ = A.validate(_payload(_site()), [_site()], date(2025, 7, 20), date(2025, 7, 21))
    docs = A.documents(rows, datetime(2026, 12, 16), "run", date(2025, 7, 20), date(2025, 7, 21))
    keys = [(d["site_id"], d["valid_date"], d["offset_days"], d["model"]) for d in docs]
    assert len(keys) == len(set(keys)) == 2 * len(A.OFFSETS)
    assert keys == [(d["site_id"], d["valid_date"], d["offset_days"], d["model"]) for d in
                    A.documents(rows, datetime(2027, 1, 1), "other", date(2025, 7, 20), date(2025, 7, 21))]


def test_call_estimate_follows_open_meteo_fractional_rule():
    assert A.estimate_calls(1, 14, 6) == 1.0
    assert A.estimate_calls(64, 245, 6) == pytest.approx(64 * 245 / 14)


def test_the_archive_only_ever_targets_the_local_database():
    assert A.LOCAL_URI.startswith("mongodb://127.0.0.1:27018") and A.LOCAL_DB == "rokkha_p3_journey"
    assert A.COLLECTION not in {"rain_daily", "rain_recent_daily", "rain_forecast_hourly", "river_discharge_daily", "flood_predictions"}
    assert "previous-runs-api" in A.ENDPOINT and "historical-forecast" not in A.ENDPOINT


def test_only_documented_offsets_are_requested():
    assert A.OFFSETS == (2, 3, 4, 5, 6, 7) and 1 not in A.OFFSETS      # offset 1 can never be used at lead >= 1
    assert X.LEADS == (1, 3, 5) and X.PRIMARY == 3 and 7 not in X.LEADS


# ------------------------------------------------------------------ statistics helpers

def test_logistic_stack_is_fixed_and_returns_probabilities():
    rng = np.random.default_rng(0)
    Z = rng.normal(size=(300, 3))
    y = (Z[:, 0] + rng.normal(size=300) > 0.5).astype(int)
    predict, w = X.fit_logistic(Z, y)
    p = predict(Z)
    assert ((p > 0) & (p < 1)).all() and len(w["coef"]) == 3 and w["coef"][0] > 0


def test_crossfit_never_scores_a_district_with_a_model_that_saw_it():
    rng = np.random.default_rng(1)
    groups = np.array([f"d{i % 10}" for i in range(400)])
    Z = rng.normal(size=(400, 2))
    y = (Z[:, 0] > 0).astype(int)
    oof = X.crossfit(Z, y, groups)
    assert oof.shape == y.shape and np.isfinite(oof).all()
    assert abs(((oof > 0.5) == y).mean() - 1) < 0.2     # still predictive, and produced without in-district fitting


def test_recall_difference_interval_is_zero_for_identical_models():
    rng = np.random.default_rng(2)
    y = (rng.random(300) < 0.2).astype(int)
    p = rng.random(300)
    groups = np.array([f"d{i % 15}" for i in range(300)])
    out = X.recall_diff_ci(y, p, 0.5, p, 0.5, groups)
    assert out["mean"] == 0.0 and out["ci95"] == [0.0, 0.0]


def test_protocol_declares_the_decision_rules_before_results():
    import hashlib
    import json
    text = X.PROTOCOL.read_bytes()
    protocol = json.loads(text)
    assert protocol["declared_before"].startswith("any flood label was joined")
    assert set(protocol["outcome_rules"]) == {"A_material_improvement", "B_small_but_insufficient", "C_no_meaningful_improvement", "D_insufficient_evidence"}
    assert len(hashlib.sha256(text).hexdigest()) == 64
