"""
Per-feature reliability audit and pipeline trace of the delivered flood model. Read-only.

The descriptive columns (source, meaning, behaviour) are written here, once, from reading app/modules/prediction/features.py,
the ingestion code and the model's meta file. The numbers (share of missing values, importance) are computed from the files.
It changes nothing. Writes data/ml/input_quality_audit.json.

Usage (Backend folder):  python scripts/forecasting/input_quality_audit.py
"""
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np

BACKEND = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BACKEND))


def _load(name):
    spec = importlib.util.spec_from_file_location(name, BACKEND / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


train = _load("train_flood_model")
MODEL_DIR = BACKEND / "data" / "models"
OUT = BACKEND / "data" / "ml" / "input_quality_audit.json"
CHECK = BACKEND / "data" / "ml" / "check_table_2025.csv"

RAIN = dict(
    source="ERA5 reanalysis (Open-Meteo archive); the last ~5 days from the GFS analysis", data_class="reanalysis_rain",
    geography="One point per district (the district's rain site), 0.25 degree grid cell. Not an area average.",
    missing_behaviour="Required. A missing day in the window makes the district 'inputs_missing' (no forecast). Never zero-filled.",
    freshness="Through the day before the target. ERA5 arrives ~6 days late, so recent days come from GFS (counted in recent_rain_days).",
    suitability="good", why="Rain is the physical driver and is stored for every district; weakness is one point per district and the ERA5-to-GFS switch for the newest days.",
)
RIVER = dict(
    source="GloFAS river discharge via Open-Meteo Flood API", data_class="modelled_river_discharge",
    geography="Nearest of 9 river grid cells, up to hundreds of km from the district. Only 6 of 64 districts have a verified local river.",
    missing_behaviour="Optional. Missing -> NaN, handled by the model. Visible in input_quality.notes.",
    freshness="Through the day before the target.",
    suitability="limited", why="Modelled, not a gauge; for most districts the cell is a regional river, not a local reading. Hiding doubtful links lowered test PR-AUC (0.46 to 0.41), so it still carries signal.",
)
FEATURES = {
    "rain_1d": {**RAIN, "temporal": "Rain total of the previous day (day before the target)."},
    "rain_3d": {**RAIN, "temporal": "Total of the previous 3 days."},
    "rain_7d": {**RAIN, "temporal": "Total of the previous 7 days."},
    "rain_14d": {**RAIN, "temporal": "Total of the previous 14 days."},
    "rain_30d": {**RAIN, "temporal": "Total of the previous 30 days."},
    "river_log_discharge": {**RIVER, "temporal": "log10 of yesterday's discharge."},
    "river_change_3d": {**RIVER, "temporal": "Relative change from 4 days before to yesterday."},
    "river_vs_30d_mean": {**RIVER, "temporal": "Yesterday's flow divided by the mean of the 30 days before."},
    "river_distance_km": dict(
        source="Computed from district centre to the river cell", data_class="static_geometry", temporal="Constant.",
        geography="Distance to the chosen river cell: a measure of how far the river reading is, not of risk.",
        missing_behaviour="Always present.", freshness="Static.", suitability="limited",
        why="A property of the link, not of the weather. Its meaning to the model is 'how much to trust the river features'.",
    ),
    "hazard_share_10yr": dict(
        source="JRC modelled flood hazard (10-year return)", data_class="historical_hazard", temporal="Constant (a map, not a year).",
        geography="Share of the district's land inside the modelled zone.", missing_behaviour="Always present for supported districts.",
        freshness="Static. Never a current observation.", suitability="good", why="Fixed exposure context; cannot show that flooding is happening now.",
    ),
    "hazard_share_100yr": dict(
        source="JRC modelled flood hazard (100-year return)", data_class="historical_hazard", temporal="Constant (a map, not a year).",
        geography="Share of the district's land inside the modelled zone.", missing_behaviour="Always present for supported districts.",
        freshness="Static. Never a current observation.", suitability="good", why="Fixed exposure context; cannot show that flooding is happening now.",
    ),
    "last_flooded_share": dict(
        source="Copernicus GFM / Sentinel-1 labelled passes (data/labels)", data_class="satellite_flood_observation",
        temporal="Flooded share on the latest pass before the target, at most 30 days old.",
        geography="District-wide share of visible land with unusual water.", missing_behaviour="Optional. No pass in 30 days -> NaN.",
        freshness="Needs a pass within 30 days. The labels file is rebuilt offline by a script, not by the daily ingestion.",
        suitability="strong_but_fragile", why="Second most important feature (0.215). It describes the past; it goes stale if the labels file is not rebuilt, and radar misses water between buildings.",
    ),
    "days_since_last_observation": dict(
        source="Same labelled passes", data_class="satellite_flood_observation", temporal="Days from the latest pass to the target.",
        geography="District-wide.", missing_behaviour="Optional. NaN when no pass in 30 days.", freshness="Same as last_flooded_share.",
        suitability="strong_but_fragile", why="Tells the model how old the satellite evidence is. Low weight (0.028) but it is what lets the model discount stale passes.",
    ),
    "max_flooded_share_14d": dict(
        source="Same labelled passes", data_class="satellite_flood_observation", temporal="Largest flooded share on any pass in the 14 days before the target.",
        geography="District-wide.", missing_behaviour="Optional. NaN when no pass in the 14 days.", freshness="Needs a pass within 14 days.",
        suitability="strong_but_fragile", why="The most important feature (0.351): floods persist, so a recent flooded pass predicts the next. This also explains why onset floods are hard: nothing recent points at them.",
    ),
    "month": dict(
        source="Calendar", data_class="calendar", temporal="Month of the target date.", geography="None.",
        missing_behaviour="Always present.", freshness="Static.", suitability="good",
        why="Seasonality. The model was trained and checked April-November only; December-March output is outside what was validated.",
    ),
}

TRACE = [
    {"step": 1, "name": "Raw data", "where": "ingestion/sources.py (Open-Meteo: ERA5, GFS, GloFAS); data/labels (GFM passes); data/hydro, JRC hazard (static)",
     "risk": "Source delays differ (ERA5 ~6 days, GloFAS ~1 day). Satellite labels are not part of the daily run."},
    {"step": 2, "name": "Validation", "where": "ingestion/validation.py (new in this milestone)",
     "risk": "Before this milestone nothing was validated: a negative value, a swapped location order or a length-mismatched series was stored silently."},
    {"step": 3, "name": "Normalization and storage", "where": "ingestion/service.py -> rain_daily, rain_recent_daily, river_discharge_daily",
     "risk": "Idempotent upserts by deterministic _id. Now with data_class, processing_version and validation status."},
    {"step": 4, "name": "Features", "where": "prediction/features.py build_features",
     "risk": "Windows use only days strictly before the target. A missing day inside a rain window makes the window missing (no forecast), not smaller."},
    {"step": 5, "name": "District features", "where": "prediction/service.py create_predictions (static, rain site, river link)",
     "risk": "One rain point per district. River cell may be a regional river (see river-link credibility)."},
    {"step": 6, "name": "XGBoost + calibration", "where": "data/models/flood_model.json, isotonic calibration", "risk": "Unchanged by this milestone."},
    {"step": 7, "name": "Prediction record", "where": "predictions collection, _id pcode|date",
     "risk": "data_through is the last day ASKED FOR. input_quality (new) now says how old rain, river and satellite inputs really were."},
    {"step": 8, "name": "Geospatial context and alert decision", "where": "alerts/policy.py, alerts/history.py, geospatial/river_links.py",
     "risk": "Alert level follows probability thresholds, withheld outside Apr-Nov or when GFS-filled rain days are many."},
]


def main():
    meta = json.loads((MODEL_DIR / "flood_model.meta.json").read_text())
    names = meta["feature_names"]
    importance = meta["input_importance"]
    assert set(names) == set(FEATURES), "audit table out of step with the model's features"

    tables = {"training_2016_2024_apr_nov": train.load_table(train.TABLE), "check_2025": train.load_table(CHECK)}
    features = []
    for name in names:
        i = names.index(name)
        missing = {label: round(float(np.isnan(t["X"][:, i]).mean()), 3) for label, t in tables.items()}
        features.append({"feature": name, "importance": importance[name], "missing_share": missing, **FEATURES[name]})

    sat_weight = round(sum(importance[n] for n in names if FEATURES[n]["data_class"] == "satellite_flood_observation"), 3)
    rain_weight = round(sum(importance[n] for n in names if n.startswith("rain_")), 3)
    river_weight = round(sum(importance[n] for n in names if n.startswith("river_")), 3)

    result = {
        "model_version": meta["model_version"],
        "pipeline_trace": TRACE,
        "features": features,
        "importance_by_input_family": {"satellite_passes": sat_weight, "rain": rain_weight, "river": river_weight,
                                       "static_hazard_and_month": round(1 - sat_weight - rain_weight - river_weight, 3)},
        "findings": [
            "More than half of the model's weight sits on satellite-pass features. Those are only as current as data/labels, which is rebuilt by a script, not by the daily run.",
            "Rain, the physical driver, carries about a fifth of the weight. The model mostly says 'it flooded recently, so it is flooding'.",
            "The river features are modelled, and for most districts they come from a regional river, not a local gauge.",
            "Before this milestone a prediction's data_through hid how old river and satellite inputs were; input_quality now records it.",
        ],
        "not_changed": "No feature, threshold, label or model file was changed by this audit.",
    }
    OUT.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({"importance_by_input_family": result["importance_by_input_family"],
                      "missing_share": {f["feature"]: f["missing_share"] for f in features if any(v > 0 for v in f["missing_share"].values())}}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
