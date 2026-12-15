"""
EXPERIMENT: forecast MODELLED (GloFAS) river DISCHARGE 24/48/72 h ahead at nine model cells.

This is NOT a water-level forecast and NOT a production model. Nothing it writes is read by the app.

Steps (all outputs under data/forecasting/outputs/, git-ignored):
    1. extract   read-only copy of GloFAS reanalysis discharge (is_forecast = false) and ERA5 rain of the nine
                 cells' districts from MongoDB into CSV files, with sha256 (skipped with --from-extract)
    2. dataset   leakage-safe rows (app/modules/forecasting_experimental/dataset.py)
    3. baseline  persistence
    4. xgboost   one regressor per horizon, chronological split, early stopping on the validation period
    5. report    results.json

Usage (from Backend):
    python scripts/forecasting/run_discharge_experiment.py --env /path/to/Backend/.env     # first time
    python scripts/forecasting/run_discharge_experiment.py --from-extract                  # reproduce from the CSV files
"""

import argparse
import csv
import hashlib
import json
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

import numpy as np
import xgboost

BACKEND = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BACKEND))

from app.modules.forecasting_experimental import dataset as D  # noqa: E402
from app.modules.forecasting_experimental import evaluation as E  # noqa: E402

OUT = BACKEND / "data" / "forecasting" / "outputs"
EXTRACT = OUT / "extract"
MODELS = OUT / "models"
TRAIN_END = date(2021, 12, 31)
VALIDATION_END = date(2023, 12, 31)
PARAMS = {"objective": "reg:squarederror", "eta": 0.05, "max_depth": 3, "min_child_weight": 20, "subsample": 0.8,
          "colsample_bytree": 0.8, "seed": 7, "nthread": 4}
DISCHARGE_ONLY = ["log_q_last", "dlog_q_1d", "dlog_q_3d", "dlog_q_7d", "q_vs_30d_mean", "doy_sin", "doy_cos"]


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def extract(env_path):
    from pymongo import MongoClient
    env = {}
    for line in Path(env_path).read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip("\"'")
    db = MongoClient(env["MONGODB_URI"], serverSelectionTimeoutMS=10000)[env["MONGODB_DATABASE"]]
    sites = [s for s in json.loads((BACKEND / "data" / "ingestion" / "sites.json").read_text())["sites"] if s["kind"] == "river"]
    EXTRACT.mkdir(parents=True, exist_ok=True)
    with open(EXTRACT / "glofas_discharge_reanalysis.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["site_id", "date", "discharge_m3s", "missing"])
        for s in sites:
            for d in db["river_discharge_daily"].find({"site_id": s["site_id"], "is_forecast": False}).sort("date", 1):
                w.writerow([d["site_id"], d["date"].date().isoformat(), d.get("discharge_m3s"), d.get("missing", False)])
    with open(EXTRACT / "era5_rain_daily.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["rain_site_id", "river_site_id", "date", "precipitation_mm", "missing"])
        for s in sites:
            rain_site = f"district-{s['district_pcode']}"
            for d in db["rain_daily"].find({"site_id": rain_site, "is_forecast": False}).sort("date", 1):
                w.writerow([rain_site, s["site_id"], d["date"].date().isoformat(), d.get("precipitation_mm"), d.get("missing", False)])


def load_extract():
    discharge, rain = defaultdict(dict), defaultdict(dict)
    with open(EXTRACT / "glofas_discharge_reanalysis.csv") as f:
        for r in csv.DictReader(f):
            if r["missing"] != "True" and r["discharge_m3s"] != "":
                discharge[r["site_id"]][date.fromisoformat(r["date"])] = float(r["discharge_m3s"])
    with open(EXTRACT / "era5_rain_daily.csv") as f:
        for r in csv.DictReader(f):
            if r["missing"] != "True" and r["precipitation_mm"] != "":
                rain[r["river_site_id"]][date.fromisoformat(r["date"])] = float(r["precipitation_mm"])
    return discharge, rain


def matrix(rows, names):
    return np.array([[r[n] for n in names] for r in rows], float)


def fit(train, validation, names):
    dtrain = xgboost.DMatrix(matrix(train, names), label=[r["y_dlog"] for r in train], feature_names=names)
    dval = xgboost.DMatrix(matrix(validation, names), label=[r["y_dlog"] for r in validation], feature_names=names)
    return xgboost.train(PARAMS, dtrain, 1000, evals=[(dval, "validation")], early_stopping_rounds=50, verbose_eval=False)


def predict(booster, rows, names):
    best = booster.best_iteration + 1
    return booster.predict(xgboost.DMatrix(matrix(rows, names), feature_names=names), iteration_range=(0, best))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--env")
    parser.add_argument("--from-extract", action="store_true")
    args = parser.parse_args()
    if not args.from_extract:
        if not args.env:
            sys.exit("give --env, or --from-extract to reuse the saved CSV files")
        extract(args.env)
    discharge, rain = load_extract()
    links = json.loads((BACKEND / "data" / "hydro" / "processed" / "station_links.json").read_text())
    upstream = D.immediate_upstream(links)

    first = min(min(s) for s in discharge.values())
    last = max(max(s) for s in discharge.values())
    issue_dates = [first + timedelta(days=i) for i in range((last - first).days + 1)]
    rows = D.build_rows(discharge, rain, upstream, issue_dates)
    split = D.chronological_split(rows, TRAIN_END, VALIDATION_END)

    full_names = list(D.FEATURES)
    results = {"definition": {
        "target": "modelled GloFAS reanalysis discharge (m3/s) of day D-1+h at the same cell; NOT water level",
        "issue": "00:00 UTC of day D, features from days <= D-1 only; no rainfall forecast used",
        "season": "issue dates March-November only (stored ERA5 rain exists for those months only)",
        "split": {"train": f"target <= {TRAIN_END}", "validation": f"issue > {TRAIN_END}, target <= {VALIDATION_END}",
                  "test": f"issue > {VALIDATION_END} (2024 to {last})"},
        "inputs": {name: sha256(EXTRACT / name) for name in ("glofas_discharge_reanalysis.csv", "era5_rain_daily.csv")},
        "upstream_used": upstream, "upstream_note": "from the CANDIDATE reach ordering in data/hydro; not verified"},
        "rows": {k: len(v) for k, v in split.items()}, "days_range": [first.isoformat(), last.isoformat()],
        "horizons": {}}

    MODELS.mkdir(parents=True, exist_ok=True)
    for h in D.HORIZONS:
        part = {k: [r for r in v if r["horizon_days"] == h] for k, v in split.items()}
        entry = {"samples": {k: len(v) for k, v in part.items()}}
        for label, names in (("all_features", full_names), ("discharge_only", DISCHARGE_ONLY)):
            booster = fit(part["train"], part["validation"], names)
            booster.save_model(str(MODELS / f"experimental_discharge_{label}_h{h}.json"))
            block = {"rounds": booster.best_iteration + 1}
            for name in ("validation", "test"):
                rows_ = part[name]
                p = E.model_prediction(rows_, predict(booster, rows_, names))
                s = E.scores(rows_, p)
                s["trend_baseline_mae"] = E.mae([r["q_target"] for r in rows_], E.trend_prediction(rows_))
                s["relative_mae_model"] = E.relative_mae(rows_, p)
                s["relative_mae_persistence"] = E.relative_mae(rows_, E.persistence_prediction(rows_))
                if name == "test":
                    s["mae_minus_persistence_95ci_m3s"] = E.block_bootstrap_ci(rows_, p)
                    by_site = {}
                    for site in sorted({r["site"] for r in rows_}):
                        idx = [i for i, r in enumerate(rows_) if r["site"] == site]
                        sr = [rows_[i] for i in idx]
                        sp = p[idx]
                        by_site[site] = {"n": len(sr), **{k: v for k, v in E.scores(sr, sp).items() if k != "n"},
                                         "relative_mae_model": E.relative_mae(sr, sp),
                                         "relative_mae_persistence": E.relative_mae(sr, E.persistence_prediction(sr))}
                    s["by_site"] = by_site
                    # high-flow days: target flow above the site's 90th percentile in the TRAINING period
                    p90 = {site: np.percentile([r["q_target"] for r in part["train"] if r["site"] == site], 90)
                           for site in {r["site"] for r in part["train"]}}
                    idx = [i for i, r in enumerate(rows_) if r["q_target"] >= p90[r["site"]]]
                    if idx:
                        hr, hp = [rows_[i] for i in idx], p[idx]
                        s["high_flow"] = {"definition": "target flow >= site's 90th percentile of training years",
                                          **E.scores(hr, hp), "relative_mae_model": E.relative_mae(hr, hp),
                                          "relative_mae_persistence": E.relative_mae(hr, E.persistence_prediction(hr))}
                block[name] = s
            entry[label] = block
        results["horizons"][f"{h * 24}h"] = entry
    (OUT / "discharge_experiment_results.json").write_text(json.dumps(results, indent=1, default=str))
    for h, e in results["horizons"].items():
        for label in ("all_features", "discharge_only"):
            t = e[label]["test"]
            print(h, label, "test n", t["n"], "MAE", round(t["mae"], 1), "persist", round(t["persistence_mae"], 1),
                  "trend", round(t["trend_baseline_mae"], 1), "rel", round(t["relative_mae_model"], 4), "vs", round(t["relative_mae_persistence"], 4), "CI", [round(x, 1) for x in t["mae_minus_persistence_95ci_m3s"]])


if __name__ == "__main__":
    main()
