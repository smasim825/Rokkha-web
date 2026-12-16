from datetime import date, datetime, timedelta, timezone

import numpy
import xgboost

from app.modules.alerts import history as alert_history
from app.modules.prediction.features import (
    FEATURE_NAMES,
    HISTORY_DAYS,
    RECENT_OBSERVATION_DAYS,
    as_row,
    build_features,
    has_required_inputs,
)
from app.modules.prediction.repository import (
    daily_values,
    find_predictions,
    get_labelled_passes,
    get_static,
    load_model,
    save_predictions,
)


WHAT_IS_PREDICTED = (
    "The probability that a Sentinel-1 satellite pass on the target day would observe "
    "flooding in the district (unusual water on at least 10 % of the land it can see; "
    "Copernicus GFM). Issued at 00:00 UTC of the target day with data through the day before."
)

PREDICTION_ATTRIBUTION = [
    "Flood labels: Contains modified Copernicus Emergency Management Service information "
    "(Global Flood Monitoring, GFM).",
    "Rain: ERA5 reanalysis (ECMWF, Copernicus C3S) via Open-Meteo.com, CC BY 4.0.",
    "River flow: GloFAS (Copernicus EMS) via Open-Meteo.com, CC BY 4.0.",
    "Modelled river-flood hazard: JRC GloFAS flood hazard maps v2.1.2, © European Union.",
]

PREDICTION_LIMITATIONS = [
    "A model estimate, not an official flood warning. Official flood forecasts and warnings "
    "for Bangladesh come from the Flood Forecasting and Warning Centre (FFWC, BWDB).",
    "The probability is the model's estimate of how often flooding is observed in similar "
    "situations; it is not a measure of how confident the model is.",
    "It describes a whole district, not a village, road or building.",
    "The model learned from satellite radar, which largely misses water between buildings: "
    "city waterlogging is not predicted.",
    "Eight districts cannot be predicted (hill districts, Sundarbans districts, Gazipur): "
    "satellites cannot observe floods there, so the model could not learn or be checked.",
    "Rain alone does not make a flood; the model also uses river flow, modelled hazard and "
    "recent satellite observations, and can still be wrong.",
]

UNSUPPORTED_REASON = (
    "Satellites cannot observe floods in this district (hills, forest or built-up land), "
    "so the model could not be trained or checked for it."
)

NOT_TRAINED_MESSAGE = (
    "No flood model has been trained yet. Predictions and alerts become available "
    "when a trained model is added to data/models/."
)


class ModelNotReady(Exception):
    pass


class InputsMissing(Exception):
    pass


def _ready_model() -> dict:

    model = load_model()

    if model is None:
        raise ModelNotReady(NOT_TRAINED_MESSAGE)

    unknown = [name for name in model["meta"]["feature_names"] if name not in FEATURE_NAMES]

    if unknown:
        raise ModelNotReady(
            f"The model file needs inputs this backend cannot build: {unknown}. "
            "Train the model again with the current code."
        )

    return model


def model_info() -> dict:

    try:
        model = _ready_model()

    except ModelNotReady as error:
        return {"status": "not_trained", "message": str(error), "model": None}

    return {
        "status": "ready",
        "message": "A trained model is loaded.",
        "model": model["meta"],
    }


def _calibrate(raw: numpy.ndarray, calibration: dict | None) -> numpy.ndarray:

    # Calibration turns the model's raw score into a probability that matches
    # how often floods really happened in the validation year. It is stored as
    # the points of a rising curve; numpy.interp reads values off that curve.
    if not calibration:
        return raw

    return numpy.interp(raw, calibration["x"], calibration["y"])


def _alert_level(probability: float, thresholds: dict) -> str:

    if probability >= thresholds["alert"]:
        return "alert"

    if probability >= thresholds["watch"]:
        return "watch"

    return "none"


def input_quality(target: date, rain: dict, river: dict, passes: list, gfs_days: int) -> dict:
    """How current each input of ONE district's forecast really was. Describes inputs only; it never changes a feature value.

    `data_through` on the prediction is the last day asked for (the day before the target). River flow and satellite passes
    can be older than that, or missing, and a reader must be able to see it.
    """

    def last(series, before):
        days = [d for d, v in series.items() if v is not None and d < before]
        return max(days) if days else None

    rain_last, river_last = last(rain, target), last(river, target)
    passes_before = [d for d, _ in passes if d < target]
    sat_last = max(passes_before) if passes_before else None
    yesterday = target - timedelta(days=1)

    notes = []
    if rain_last is None or rain_last < yesterday:
        notes.append("rain_not_through_yesterday")
    if gfs_days:
        notes.append("rain_partly_from_gfs_analysis")
    if river_last is None:
        notes.append("river_flow_missing")
    elif river_last < yesterday:
        notes.append("river_flow_not_through_yesterday")
    if sat_last is None or (target - sat_last).days > RECENT_OBSERVATION_DAYS:
        notes.append("no_recent_satellite_pass")

    return {
        "rain": {"last_day": rain_last.isoformat() if rain_last else None, "days_filled_from_gfs": gfs_days,
                 "class": "reanalysis_rain (ERA5), recent days weather_model_analysis (GFS)"},
        "river": {"last_day": river_last.isoformat() if river_last else None,
                  "days_behind": (yesterday - river_last).days if river_last else None, "class": "modelled_river_discharge"},
        "satellite": {"last_pass_day": sat_last.isoformat() if sat_last else None,
                      "days_since_last_pass": (target - sat_last).days if sat_last else None, "class": "satellite_flood_observation"},
        "notes": notes,
    }


async def create_predictions(target: date) -> dict:

    model = _ready_model()
    meta = model["meta"]
    names = meta["feature_names"]
    static = get_static()
    passes = get_labelled_passes()

    start = target - timedelta(days=HISTORY_DAYS)
    end = target - timedelta(days=1)

    rain_sites = [row["rain_site_id"] for row in static.values()]

    # ERA5 is the rain the model learned from, but it arrives about 5 days
    # late. Days it has not delivered yet are filled from the GFS recent-days
    # source (ingestion kind "rain_recent"); ERA5 always wins when both exist.
    rain = await daily_values("rain_daily", "precipitation_mm", rain_sites, start, end)
    recent = await daily_values("rain_recent_daily", "precipitation_mm", rain_sites, start, end)
    recent_days = {}

    for site_id in rain_sites:
        filled = {
            day: value for day, value in recent[site_id].items()
            if rain[site_id].get(day) is None and value is not None
        }
        rain[site_id].update(filled)
        recent_days[site_id] = len(filled)
    river = await daily_values(
        "river_discharge_daily", "discharge_m3s",
        sorted({row["river_site_id"] for row in static.values()}), start, end,
    )

    issued_at = datetime.now(timezone.utc).replace(microsecond=0)
    documents, rows = [], []

    for pcode, info in sorted(static.items()):

        document = {
            "_id": f"{pcode}|{target.isoformat()}",
            "pcode": pcode,
            "name": info["name"],
            "division": info["division"],
            "target_date": target.isoformat(),
            "status": "predicted",
            "probability": None,
            "alert_level": None,
            "reason": None,
            "features": None,
            "recent_rain_days": None,
            "input_quality": None,
            "data_through": end.isoformat(),
            "model_version": meta["model_version"],
            "issued_at": issued_at,
        }

        if not info["labelled"]:
            document.update(status="unsupported", reason=UNSUPPORTED_REASON)

        else:
            features = build_features(
                target, rain[info["rain_site_id"]], river[info["river_site_id"]],
                passes.get(pcode, []), info,
            )

            if has_required_inputs(features):
                document["features"] = {name: features[name] for name in names}
                document["recent_rain_days"] = recent_days[info["rain_site_id"]]
                document["input_quality"] = input_quality(
                    target, rain[info["rain_site_id"]], river[info["river_site_id"]], passes.get(pcode, []),
                    recent_days[info["rain_site_id"]],
                )
                rows.append((document, as_row(features, names)))
            else:
                document.update(
                    status="inputs_missing",
                    reason=f"Rain for the 30 days before {target.isoformat()} is not stored for this district.",
                )

        documents.append(document)

    if not rows:
        raise InputsMissing(
            f"No district has rain stored for {start.isoformat()} to {end.isoformat()}. "
            "Run a rain_history ingestion for those days first (POST /api/v1/ingestion/runs)."
        )

    matrix = xgboost.DMatrix(
        numpy.array([row for _, row in rows], dtype=float), feature_names=names
    )
    probabilities = _calibrate(model["booster"].predict(matrix), meta.get("calibration"))

    for (document, _), probability in zip(rows, probabilities):
        document["probability"] = round(float(probability), 4)
        document["alert_level"] = _alert_level(document["probability"], meta["alert_thresholds"])

    previous = await find_predictions(target.isoformat())
    await save_predictions(documents)
    # Level changes since the last issue (created, escalated, de-escalated, resolved) go to the audit trail.
    await alert_history.record(previous, documents, issued_at)

    return _response(target.isoformat(), [{k: v for k, v in d.items() if k != "_id"} for d in documents], meta)


async def stored_predictions(target: date) -> dict | None:

    predictions = await find_predictions(target.isoformat())

    if not predictions:
        return None

    model = load_model()
    meta = model["meta"] if model else {}

    return _response(target.isoformat(), predictions, meta)


def _response(target_date: str, predictions: list[dict], meta: dict) -> dict:

    return {
        "target_date": target_date,
        "model_version": predictions[0]["model_version"],
        "issued_at": predictions[0]["issued_at"],
        "count": len(predictions),
        "count_predicted": sum(p["status"] == "predicted" for p in predictions),
        "predictions": predictions,
        "what_is_predicted": WHAT_IS_PREDICTED,
        "alert_thresholds": meta.get("alert_thresholds"),
        "attribution": PREDICTION_ATTRIBUTION,
        "limitations": PREDICTION_LIMITATIONS,
    }


# ==========================================
# MODEL REVIEW (generated checks, not computed on request)
# ==========================================

def _experimental_summary(m03: dict, current_sha: str, matched: dict | None = None) -> dict:
    """The parts of the M03 experiment the AI Performance page shows (the full file has every number)."""

    keep_models = ("A production (delivered)", "B candidate (no satellite persistence)", "C rain-only", "D persistence", "E climatology")
    pick = ("pr_auc", "roc_auc", "brier", "watch_cutoff", "at_watch", "pr_auc_district_bootstrap_vs_A", "subsets")
    periods = {}
    for name, period in m03["periods"].items():
        models = {}
        for key in keep_models:
            entry = period["models"][key]
            models[key] = {k: entry.get(k) for k in pick}
            if key.startswith(("A ", "B ")):
                models[key]["pr_curve"] = entry.get("pr_curve")
                models[key]["ece_10_bins"] = entry.get("ece_10_bins")
                models[key]["by_division"] = {d: {"floods": v.get("floods"), "pr_auc": v.get("pr_auc"), "recall": v["at_watch"]["recall"]}
                                              for d, v in entry["by_division"].items()}
        periods[name] = {"rows": period["rows"], "floods": period["floods"], "subset_sizes": period["subset_sizes"], "models": models}

    families: dict[str, float] = {}
    for f in m03["feature_lineage"]:
        families[f["family"]] = round(families.get(f["family"], 0) + f["gain_share"], 3)

    return {
        "status": "experimental",
        "applies_to_current_model": m03["production_model_sha256"] == current_sha,
        "production_model_sha256": m03["production_model_sha256"],
        "protocol_sha256": m03["protocol_sha256"],
        "candidate": m03["candidate"],
        "removed_features": ["last_flooded_share", "days_since_last_observation", "max_flooded_share_14d"],
        "feature_families_gain_share": families,
        "eligible_rows": m03["eligible_rows"],
        "periods": periods,
        "calibration": m03["calibration_study"],
        "leave_one_division_out": m03["leave_one_division_out"],
        "seeds": {k: {p: v[f"{p}_mean_sd"] for p in ("validation_2022", "test_2023_2024", "check_2025")} for k, v in m03["seed_reproducibility"].items()},
        "criteria": m03["promotion_criteria"],
        "qualifies": m03["qualifies_for_promotion_proposal"],
        "onset_complement": m03["h2_onset_complement"],
        "missed_flood_overlap": m03["missed_flood_overlap_at_each_models_watch"],
        "selection": {k: m03["selection"][k] for k in ("chosen_feature_set", "chosen_option", "feature_sets_2020_2021", "reference_2020_2021")},
        "tier2": m03["selection"]["tier2_daily_and_spatial_rain"],
        "decision": m03["decision"],
        # Post-hoc (not a promotion criterion): the candidate held to production's 2022 false-alarm rate.
        "matched_false_alarm_check": None if matched is None else {
            "status": matched["status"], "rule": matched["rule"],
            "production_false_alarm_rate_2022": matched["production_false_alarm_rate_2022"],
            "periods": matched["periods"],
        },
    }


def _lead_time_summary(m04: dict, current_sha: str) -> dict:
    """The parts of the M04 lead-time study the AI Performance page shows (the full file has every number)."""

    show = ("L candidate", "A production reused", "D persistence", "E climatology", "A0 same-day reference (not a forecast)")
    leads = {}
    for k, lead in m04["leads"].items():
        periods = {}
        for name, period in lead["periods"].items():
            periods[name] = {
                "floods": period["floods"], "new_since_issue": period["new_since_issue"], "visible_at_issue": period["visible_at_issue"],
                "models": {m: {"pr_auc": period["models"][m]["pr_auc"], "brier": period["models"][m]["brier"],
                               "caught": period["models"][m]["at_cutoff"]["floods_caught"],
                               "false_alarms": period["models"][m]["at_cutoff"]["false_alarms"],
                               "new_since_issue_caught": period["models"][m]["subsets"]["new_since_issue"]["caught"]} for m in show},
            }
        leads[k] = {"periods": periods, "best_baseline_2022": lead["best_baseline_2022"],
                    "matched_false_alarm_rate_2022": lead["matched_false_alarm_rate_2022"],
                    "criteria": {c: v["pass"] for c, v in lead["criteria"].items()}, "meets_all_criteria": lead["meets_all_criteria"],
                    "skill_ci95_2022": lead["bootstrap_L_minus_best_baseline"]["validation_2022"]["ci95"]}
    return {
        "status": "experimental",
        "applies_to_current_model": m04["production_model_sha256"] == current_sha,
        "production_model_sha256": m04["production_model_sha256"],
        "protocol_sha256": m04["protocol_sha256"],
        "candidate": {"lead_days": m04["candidate"]["lead_days"], "sha256": m04["candidate"]["sha256"], "features": m04["candidate"]["features"]},
        "primary_lead_days": m04["candidate"]["lead_days"],
        "eligible_rows": m04["eligible_rows"],
        "leads": leads,
        "qualifies": m04["qualifies_for_shadow_run_proposal"],
        "decision": m04["decision"],
    }


def _forecast_rain_summary(m05: dict, protocol: dict | None, current_sha: str) -> dict:
    """The parts of the M05 archived-forecast-rain study the AI Performance page shows (the full file has every number)."""

    show = ("L", "A", "D", "B0", "B1", "C_fc", "ceiling_not_a_forecast")

    def side(test: dict) -> dict:
        return {
            "rows": test["rows"], "floods": test["floods"], "new_since_issue": test["new_since_issue"],
            "models": {m: {"pr_auc": test["models"][m]["pr_auc"], "brier": test["models"][m]["brier"], "ece": test["models"][m]["ece"],
                           "caught": test["models"][m]["at_cutoff"]["floods_caught"], "missed": test["models"][m]["at_cutoff"]["floods_missed"],
                           "false_alarms": test["models"][m]["at_cutoff"]["false_alarms"],
                           "new_since_issue_caught": test["models"][m]["subsets"]["new_since_issue"]["caught"]} for m in show},
            "skill_gain_ci95": test["bootstrap_pr_auc_B1_minus_B0"]["ci95"],
            "recall_gain_ci95": test["bootstrap_recall_B1_minus_B0"]["ci95"],
        }

    leads = {}
    for k, lead in m05["leads"].items():
        primary, swap = lead["directions"]["primary_fit_2024_test_2025"], lead["directions"]["swap_fit_2025_test_2024"]
        leads[k] = {"coverage": lead["coverage"], "evidence": lead["evidence"],
                    "test_2025": side(primary["test"]), "test_2024": side(swap["test"])}
    quality = {k: {"correlation": v["correlation"], "mean_absolute_error_mm": v["mean_absolute_error_mm"], "bias_mm": v["bias_mm"]}
               for k, v in m05["forecast_quality_vs_era5"].items()}
    return {
        "status": "research",
        "classification": m05["classification"],
        "applies_to_current_model": m05["production_model_sha256"] == current_sha,
        "production_model_sha256": m05["production_model_sha256"],
        "protocol_sha256": m05["protocol_sha256"],
        "archive": {k: m05["archive"][k] for k in ("model", "forecast_values_loaded", "offsets_days", "initialisation_time_available", "operational_backtest_possible")},
        "forecast_quality": quality,
        "primary_lead_days": m05["primary_lead"],
        "lead_7": m05["lead_7"],
        "leads": leads,
        "criteria": {c: v["pass"] for c, v in m05["criteria_lead_3"].items()},
        "outcome": m05["outcome"],
        "decision": m05["decision"],
        "limitations": [] if protocol is None else protocol.get("limitations_declared", []),
    }


def model_review() -> dict | None:
    """What the offline checks found about the delivered model.

    Read from files written by scripts/forecasting (reproduce_baseline.py, experiments.py), each stamped with
    the model's file hash. If the model has changed since, applies_to_current_model is False and the page must say so."""

    import hashlib
    import json
    from datetime import datetime, timezone

    from app.modules.alerts import policy
    from app.modules.prediction.repository import ML_DIR, MODEL_FILE

    reproduction_file, experiments_file = ML_DIR / "baseline_reproduction.json", ML_DIR / "experiments" / "experiments.json"

    if not (reproduction_file.exists() and experiments_file.exists() and MODEL_FILE.exists()):
        return None

    reproduction = json.loads(reproduction_file.read_text())
    experiments = json.loads(experiments_file.read_text())
    current = hashlib.sha256(MODEL_FILE.read_bytes()).hexdigest()
    today = datetime.now(policy.DHAKA).date()
    pick = ("rows", "floods", "pr_auc", "roc_auc", "brier")

    river_file = ML_DIR / "experiments" / "river_link_candidates.json"
    river = json.loads(river_file.read_text()) if river_file.exists() else None
    links_file = ML_DIR / "river_link_credibility.json"
    links = json.loads(links_file.read_text())["counts"] if links_file.exists() else None

    missed_file = ML_DIR / "missed_flood_analysis.json"
    missed = json.loads(missed_file.read_text()) if missed_file.exists() else None
    m03_file = ML_DIR / "experiments" / "m03_no_persistence.json"
    m03 = json.loads(m03_file.read_text()) if m03_file.exists() else None
    matched_file = ML_DIR / "experiments" / "m03_matched_alarm_check.json"
    matched = json.loads(matched_file.read_text()) if matched_file.exists() else None
    m04_file = ML_DIR / "experiments" / "m04_lead_time.json"
    m04 = json.loads(m04_file.read_text()) if m04_file.exists() else None
    m05_file = ML_DIR / "experiments" / "m05_forecast_rain.json"
    m05 = json.loads(m05_file.read_text()) if m05_file.exists() else None
    m05_protocol_file = ML_DIR / "experiments" / "m05_protocol.json"
    m05_protocol = json.loads(m05_protocol_file.read_text()) if m05_protocol_file.exists() else None

    return {
        "model_version": experiments["model_version"],
        "applies_to_current_model": reproduction["model_file_sha256"] == current and experiments["model_file_sha256"] == current,
        "validated_months": list(policy.VALIDATED_MONTHS),
        "today": today.isoformat(),
        "today_in_validated_season": policy.in_validated_season(today),
        "reproduction": {
            "headline_numbers_reproduced": reproduction["all_headline_numbers_reproduced"],
            "training_table_matches": reproduction["training_table_matches_meta"],
            "pr_auc_interval_95": reproduction["pr_auc_95_interval_optimistic"],
            "by_division": {k: {x: v.get(x) for x in pick} for k, v in reproduction["by_division"].items()},
            "by_season": {k: {x: v.get(x) for x in pick} for k, v in reproduction["by_season"].items()},
        },
        "threshold_audit": experiments["threshold_audit"],
        "edge_over_persistence": experiments["model_minus_persistence_pr_auc_district_bootstrap"],
        "month_sensitivity": experiments["month_sensitivity_test_rows"],
        "leave_one_division_out": experiments["leave_one_division_out"],
        "candidates": [
            {"name": name, "validation_pr_auc": c["validation_2022"]["pr_auc"], "test_pr_auc": c["test_2023_2024"]["pr_auc"],
             "test_roc_auc": c["test_2023_2024"]["roc_auc"], "test_brier": c["test_2023_2024"]["brier"],
             "check_2025_pr_auc": c["check_2025"]["pr_auc"], "note": c.get("note", "")}
            for name, c in experiments["candidates"].items()
        ],
        # The model's river inputs come from the nearest of nine model cells; how credible those links are, and what hiding the
        # doubtful ones does to the score (an isolated experiment, never promoted).
        "river_inputs": None if river is None else {
            "link_classes": links,
            "applies_to_current_model": river["model_file_sha256"] == current,
            "candidates": [
                {"name": name, "validation_pr_auc": c["validation_2022"]["pr_auc"], "test_pr_auc": c["test_2023_2024"]["pr_auc"],
                 "check_2025_pr_auc": c["check_2025"]["pr_auc"], "districts_rows_hidden": c.get("rows_with_hidden_river_inputs")}
                for name, c in river["candidates"].items()
            ],
            "decision": river["decision"],
        },
        # Why floods are missed at the Watch line: counts by cause, by region, and what other thresholds would trade.
        "missed_floods": None if missed is None else {
            "applies_to_current_model": missed["model_file_sha256"] == current,
            "rules": missed["rules"], "caveat": missed["caveat"],
            "periods": [
                {k: pr[k] for k in ("label", "rows", "floods", "at_watch", "pr_auc", "by_division", "threshold_counterfactual", "baselines")}
                | {"missed": pr["missed"]}
                for pr in missed["periods"]
            ],
        },
        # Milestone 03: an isolated candidate WITHOUT satellite persistence. Experimental: never used for forecasts or alerts.
        "experimental_candidate": None if m03 is None else _experimental_summary(m03, current, matched),
        "lead_time_research": None if m04 is None else _lead_time_summary(m04, current),
        # Milestone 05: archived rainfall FORECASTS added to the lead-time model. Research only: never used for forecasts or alerts.
        "forecast_rain_research": None if m05 is None else _forecast_rain_summary(m05, m05_protocol, current),
        "protocol": experiments["protocol"],
        "decision": "No candidate beat the delivered model on the 2022 validation year, the only year selection is allowed on. The delivered model is unchanged.",
    }
