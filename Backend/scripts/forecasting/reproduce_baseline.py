"""
Reproduce the delivered flood model's published evaluation, read-only.

This is step 1 of any model promotion: before a candidate is compared with the
production model, the production model's own numbers must be reproducible from
its files. The script loads the delivered model (data/models/), the training
table (data/ml/training_table.csv) and recomputes the test-period (2023-2024)
scores, then compares them with what flood_model.meta.json says. It also breaks
the test period down by division and by season and gives a bootstrap interval
for PR-AUC, so a headline number is never read without its uncertainty.

It writes only data/ml/baseline_reproduction.json. It never changes the model,
its thresholds, its calibration or any database.

Usage (Backend folder):  python scripts/forecasting/reproduce_baseline.py
"""

import hashlib
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np
import xgboost
from sklearn.metrics import average_precision_score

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
OUT = BACKEND / "data" / "ml" / "baseline_reproduction.json"
SEASONS = {"Dec-Feb (dry)": (12, 1, 2), "Mar-May (pre-monsoon)": (3, 4, 5), "Jun-Sep (monsoon)": (6, 7, 8, 9), "Oct-Nov (post-monsoon)": (10, 11)}


def bootstrap_pr_auc(y, p, rounds=500, seed=7):
    """95% interval by resampling days. Days in one district are not independent, so read it as optimistic."""
    rng = np.random.default_rng(seed)
    values = []
    for _ in range(rounds):
        pick = rng.integers(0, len(y), len(y))
        if y[pick].sum() >= 5:
            values.append(average_precision_score(y[pick], p[pick]))
    return [round(float(np.percentile(values, 2.5)), 3), round(float(np.percentile(values, 97.5)), 3)]


def main():
    meta = json.loads((MODEL_DIR / "flood_model.meta.json").read_text())
    booster = xgboost.Booster()
    booster.load_model(str(MODEL_DIR / "flood_model.json"))

    data = train.load_table(train.TABLE)
    names = meta["feature_names"]
    test = data["split"] == "test"
    raw = train.predict(booster, data["X"][test], names)
    probability = train.calibrate(raw, meta["calibration"])
    y = data["y"][test]
    thresholds = meta["alert_thresholds"]

    now = train.evaluate(y, probability, thresholds)
    published = meta["test_results"]["model"]

    keys = ["rows", "floods", "pr_auc", "roc_auc", "brier"]
    checks = {k: {"recomputed": now[k], "published": published[k], "match": now[k] == published[k]} for k in keys}
    for level in ("at_watch", "at_alert"):
        for k in ("floods_caught", "floods_missed", "false_alarms", "precision", "recall"):
            checks[f"{level}.{k}"] = {"recomputed": now[level][k], "published": published[level][k], "match": now[level][k] == published[level][k]}

    by_division = {}
    for division in sorted(set(data["division"][test])):
        mask = data["division"][test] == division
        by_division[division] = {**train.scores(y[mask], probability[mask]), "at_watch": train.decisions(y[mask], probability[mask] >= thresholds["watch"])}

    by_season = {}
    for label, months in SEASONS.items():
        mask = np.isin(data["month"][test], months)
        by_season[label] = {**train.scores(y[mask], probability[mask]), "at_watch": train.decisions(y[mask], probability[mask] >= thresholds["watch"])} if mask.any() else {"rows": 0}

    result = {
        "model_version": meta["model_version"],
        "model_file_sha256": hashlib.sha256((MODEL_DIR / "flood_model.json").read_bytes()).hexdigest(),
        "training_table_sha256": hashlib.sha256(train.TABLE.read_bytes()).hexdigest(),
        "training_table_matches_meta": hashlib.sha256(train.TABLE.read_bytes()).hexdigest() == meta["training_table_sha256"],
        "test_period": meta["years"]["test"],
        "all_headline_numbers_reproduced": all(c["match"] for c in checks.values()),
        "checks": checks,
        "pr_auc_95_interval_optimistic": bootstrap_pr_auc(y, probability),
        "flood_rate": now["flood_rate"],
        "note": "PR-AUC is not accuracy: a model with no skill scores about the flood rate. Floods are rare (about 2% of days).",
        "by_division": by_division,
        "by_season": by_season,
    }
    OUT.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({k: result[k] for k in ("model_version", "all_headline_numbers_reproduced", "training_table_matches_meta", "pr_auc_95_interval_optimistic")}, indent=2))
    bad = {k: v for k, v in checks.items() if not v["match"]}
    if bad:
        print("DIFFERENCES:", json.dumps(bad, indent=2))
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
