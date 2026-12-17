"""
Why does the delivered model miss floods? A read-only breakdown of its misses into causes.

It reproduces the headline counts (2023-24: floods caught/missed and false alarms at the Watch threshold; 2025: recall), then
asks of every missed flood: was the answer unknowable from the inputs (data quality), was the signal not in the features
(feature limit), did the model score it low although the signal was there (model limit), or was it just under the line
(alert policy)? Each miss gets ONE primary cause by the fixed order below, and every flag it matches is also counted.

The rules are transparent heuristics, not proofs: a "feature limit" is a miss with no recent flooding and little rain in
the model's own inputs, i.e. nothing in the 15 features pointed at it. They say where to look, not what to promise.

It also gives threshold counterfactuals and two simple baselines (persistence and rain-only) computed on the same rows. It
never changes the model, thresholds, calibration or any database. Writes data/ml/missed_flood_analysis.json.

Usage (Backend folder):  python scripts/forecasting/missed_flood_analysis.py
"""
import csv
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
OUT = BACKEND / "data" / "ml" / "missed_flood_analysis.json"
CHECK = BACKEND / "data" / "ml" / "check_table_2025.csv"

# Rules for the cause of a miss (fixed, in priority order). Chosen before looking at the result, written down here.
BORDERLINE_SHARE = 0.15       # the flood label is "unusual water on at least 10% of the visible land": 10-15% is a coin-flip label
LOW_VISIBILITY = 0.40         # the pass saw less than 40% of the district's land
NEAR_LINE = 0.60              # probability at least 60% of the Watch threshold
PRECURSOR_SHARE = 0.05        # "recently flooded" = a labelled pass in the last 14 days with at least this much water
WET_QUANTILE = 0.50           # "rain was notable" = 7-day rain above the median of flood days in the training years


def read_rows(path):
    with open(path, newline="") as handle:
        return list(csv.DictReader(handle))


def table_for(path, split_names):
    data = train.load_table(path)
    rows = read_rows(path)
    keep = np.isin(data["split"], split_names)
    return data, rows, keep


def probabilities(booster, meta, data, keep):
    raw = train.predict(booster, data["X"][keep], meta["feature_names"])
    return train.calibrate(raw, meta["calibration"])


def cause_flags(row, x, names, p, watch, wet_cut):
    """The flags a missed flood matches. x is its feature vector."""
    f = dict(zip(names, x))
    flooded = float(row["flooded_share"])
    observed = float(row["observed_share"]) if row["observed_share"] != "" else None
    flags = []
    if flooded < BORDERLINE_SHARE:
        flags.append("label_borderline")
    if observed is not None and observed < LOW_VISIBILITY:
        flags.append("low_visibility_pass")
    if np.isnan(f["max_flooded_share_14d"]) or np.isnan(f["last_flooded_share"]):
        flags.append("no_recent_satellite_pass")
    if p >= NEAR_LINE * watch:
        flags.append("near_the_line")
    no_precursor = np.isnan(f["max_flooded_share_14d"]) or f["max_flooded_share_14d"] < PRECURSOR_SHARE
    if no_precursor and f["rain_7d"] < wet_cut:
        flags.append("no_signal_in_inputs")
    if not no_precursor:
        flags.append("recent_flooding_but_scored_low")
    if np.isnan(f["river_log_discharge"]):
        flags.append("river_input_missing")
    return flags


def primary(flags):
    for name, cause in (("label_borderline", "data_quality"), ("low_visibility_pass", "data_quality"),
                        ("no_recent_satellite_pass", "data_quality"), ("near_the_line", "alert_policy"),
                        ("no_signal_in_inputs", "feature_limit"), ("recent_flooding_but_scored_low", "model_limit")):
        if name in flags:
            return name, cause
    # Notable rain, no recent flooding, a clear flood on the pass, yet scored low: the model had signal and still said no.
    return "rain_present_but_scored_low", "model_limit"


def analyse(label, path, splits, booster, meta, wet_cut):
    data, rows, keep = table_for(path, splits)
    names = meta["feature_names"]
    p = probabilities(booster, meta, data, keep)
    y = data["y"][keep]
    X = data["X"][keep]
    kept_rows = [r for r, k in zip(rows, keep) if k]
    divisions = data["division"][keep]
    th = meta["alert_thresholds"]
    watch = th["watch"]

    floods = int(y.sum())
    caught = int(((p >= watch) & (y == 1)).sum())
    false_alarms = int(((p >= watch) & (y == 0)).sum())
    missed_idx = np.where((y == 1) & (p < watch))[0]

    flag_counts, primary_counts, cause_counts, per_miss = {}, {}, {}, []
    for i in missed_idx:
        flags = cause_flags(kept_rows[i], X[i], names, float(p[i]), watch, wet_cut)
        first, cause = primary(flags)
        for fl in flags:
            flag_counts[fl] = flag_counts.get(fl, 0) + 1
        primary_counts[first] = primary_counts.get(first, 0) + 1
        cause_counts[cause] = cause_counts.get(cause, 0) + 1
        per_miss.append(float(p[i]))

    miss_p = np.array(per_miss) if per_miss else np.array([0.0])
    regions = {}
    for d in sorted(set(divisions)):
        m = divisions == d
        fl = int(y[m].sum())
        regions[d] = {"floods": fl, "missed": int(((y == 1) & (p < watch) & m).sum()),
                      "false_alarms": int(((y == 0) & (p >= watch) & m).sum()),
                      "recall": round(float(((y == 1) & (p >= watch) & m).sum() / fl), 3) if fl else None}

    counterfactual = {}
    for t in (0.08, 0.10, 0.12, 0.15, watch, 0.25, th["alert"]):
        flagged = p >= t
        c = int((flagged & (y == 1)).sum())
        counterfactual[f"{t:.4f}"] = {"floods_caught": c, "recall": round(c / floods, 3) if floods else None,
                                      "false_alarms": int((flagged & (y == 0)).sum()), "is_production_watch": bool(abs(t - watch) < 1e-9)}

    # Baselines on the same rows. Persistence = "a recent flooded pass says it floods now".
    persistence = np.nan_to_num(X[:, names.index("max_flooded_share_14d")], nan=0.0) >= 0.10
    rain_only = X[:, names.index("rain_7d")] >= wet_cut * 2
    base = {
        "persistence_recent_flood_14d": {"floods_caught": int((persistence & (y == 1)).sum()), "false_alarms": int((persistence & (y == 0)).sum())},
        "rain_7d_at_twice_flood_median": {"floods_caught": int((rain_only & (y == 1)).sum()), "false_alarms": int((rain_only & (y == 0)).sum())},
    }

    return {
        "label": label, "rows": int(len(y)), "floods": floods, "flood_rate": round(floods / len(y), 4),
        "at_watch": {"floods_caught": caught, "floods_missed": floods - caught, "recall": round(caught / floods, 3), "false_alarms": false_alarms,
                     "precision": round(caught / (caught + false_alarms), 3) if caught + false_alarms else None},
        "pr_auc": round(float(average_precision_score(y, p)), 3),
        "missed": {
            "count": len(missed_idx),
            "probability_of_missed_floods": {"median": round(float(np.median(miss_p)), 3), "max": round(float(miss_p.max()), 3),
                                              "share_under_half_the_threshold": round(float((miss_p < watch / 2).mean()), 3)},
            "primary_cause_detail": dict(sorted(primary_counts.items(), key=lambda kv: -kv[1])),
            "primary_cause_group": dict(sorted(cause_counts.items(), key=lambda kv: -kv[1])),
            "every_matching_flag": dict(sorted(flag_counts.items(), key=lambda kv: -kv[1])),
        },
        "by_division": regions,
        "threshold_counterfactual": counterfactual,
        "baselines": base,
    }


def main():
    meta = json.loads((MODEL_DIR / "flood_model.meta.json").read_text())
    booster = xgboost.Booster()
    booster.load_model(str(MODEL_DIR / "flood_model.json"))

    # "Notable rain" = median 7-day rain of flood days in the TRAINING years only (no test information).
    tr = train.load_table(train.TABLE)
    fit = (tr["split"] == "train") & (tr["y"] == 1)
    wet_cut = float(np.nanmedian(tr["X"][fit, meta["feature_names"].index("rain_7d")]))

    result = {
        "model_version": meta["model_version"],
        "model_file_sha256": hashlib.sha256((MODEL_DIR / "flood_model.json").read_bytes()).hexdigest(),
        "rules": {"borderline_flood_share_below": BORDERLINE_SHARE, "low_visibility_below": LOW_VISIBILITY,
                  "near_the_line_from": f"{NEAR_LINE} x Watch threshold", "recent_flooding_share": PRECURSOR_SHARE,
                  "notable_7d_rain_mm": round(wet_cut, 1), "order": "label_borderline, low_visibility_pass, no_recent_satellite_pass, near_the_line, no_signal_in_inputs, recent_flooding_but_scored_low, rain_present_but_scored_low"},
        "periods": [analyse("2023-2024 (test)", train.TABLE, ["test"], booster, meta, wet_cut),
                    analyse("2025 (check)", CHECK, ["check"], booster, meta, wet_cut)],
        "caveat": "Heuristic classification. Days within a district are not independent and floods are rare, so small differences are noise. Nothing here changes the model.",
    }
    OUT.write_text(json.dumps(result, indent=2) + "\n")
    for period in result["periods"]:
        print(period["label"], period["at_watch"], period["missed"]["primary_cause_group"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
