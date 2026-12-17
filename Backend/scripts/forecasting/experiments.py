"""
ISOLATED forecasting experiments. Never touches the delivered model, its thresholds, any database or the network.

Protocol (the same as the production model):
  fit on 2016-2021  ->  choose settings and calibrate on 2022 ONLY  ->  report 2023-2024 (test) and 2025 (later check).
Nothing is ever selected on the test years or on 2025.

What it produces (data/ml/experiments/):
  experiments.json   every number below
  Run:  python scripts/forecasting/experiments.py
"""
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

import numpy as np
import xgboost
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

BACKEND = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BACKEND))


def _load(name):
    spec = importlib.util.spec_from_file_location(name, BACKEND / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


T = _load("train_flood_model")
from app.modules.prediction.features import FEATURE_NAMES  # noqa: E402

OUT = BACKEND / "data" / "ml" / "experiments"
OUT.mkdir(parents=True, exist_ok=True)
META = json.loads((BACKEND / "data" / "models" / "flood_model.meta.json").read_text())


def cols(names):
    return [FEATURE_NAMES.index(n) for n in names]


def xgb_fit(X, y, Xv, yv, names, extra=None, grid=None):
    """Best of the same candidate grid as production, chosen on validation PR-AUC."""
    best = None
    for cand in (grid or T.CANDIDATES):
        params = {**T.BASE_PARAMS, **cand, **(extra or {})}
        b = xgboost.train(params, xgboost.DMatrix(X[:, cols(names)], label=y, feature_names=names), T.MAX_ROUNDS,
                          evals=[(xgboost.DMatrix(Xv[:, cols(names)], label=yv, feature_names=names), "v")],
                          early_stopping_rounds=T.EARLY_STOPPING, verbose_eval=False)
        if best is None or b.best_score > best[0]:
            best = (b.best_score, b[: b.best_iteration + 1])
    booster = best[1]
    return lambda X_: booster.predict(xgboost.DMatrix(X_[:, cols(names)], feature_names=names))


def sk_fit(model, X, y, names):
    model.fit(X[:, cols(names)], y)
    return lambda X_: model.predict_proba(X_[:, cols(names)])[:, 1]


def summarise(y, p, thr):
    s = T.scores(y, p)
    return {**{k: s[k] for k in ("rows", "floods", "pr_auc", "roc_auc", "brier")},
            "at_watch": T.decisions(y, p >= thr["watch"]), "at_alert": T.decisions(y, p >= thr["alert"])}


def main():
    main_t = T.load_table(T.TABLE)
    chk = T.load_table(BACKEND / "data" / "ml" / "check_table_2025.csv")
    tr, va, te = (main_t["split"] == s for s in ("train", "validation", "test"))
    X, y = main_t["X"], main_t["y"]
    Xc, yc = chk["X"], chk["y"]
    model_file = BACKEND / "data" / "models" / "flood_model.json"
    result = {"model_version": META["model_version"], "model_file_sha256": hashlib.sha256(model_file.read_bytes()).hexdigest(),
              "training_table_sha256": hashlib.sha256(T.TABLE.read_bytes()).hexdigest(),
              "protocol": "fit 2016-2021; choose and calibrate on 2022 only; report 2023-2024 and 2025", "candidates": {}}

    def evaluate(name, predict, note):
        raw_v = predict(X[va])
        curve = T.calibration_curve(y[va], raw_v)
        cal = lambda raw: T.calibrate(raw, curve)
        thr = T.choose_thresholds(y[va], cal(raw_v))
        entry = {"note": note, "thresholds_chosen_on_2022": thr,
                 "validation_2022": T.scores(y[va], cal(raw_v)),
                 "test_2023_2024": summarise(y[te], cal(predict(X[te])), thr),
                 "check_2025": summarise(yc, cal(predict(Xc)), thr)}
        result["candidates"][name] = entry
        t, c = entry["test_2023_2024"], entry["check_2025"]
        print(f"{name:34} val {entry['validation_2022']['pr_auc']}  test PR {t['pr_auc']} ROC {t['roc_auc']} Brier {t['brier']} | 2025 PR {c['pr_auc']}")
        return cal

    # --- baselines on the same rows
    pers = lambda X_: T.persistence_score(X_)
    thr_p = T.choose_thresholds(y[va], pers(X[va]))
    result["candidates"]["persistence (baseline)"] = {
        "note": "flood if the latest satellite pass saw flood water", "validation_2022": T.scores(y[va], pers(X[va])),
        "test_2023_2024": summarise(y[te], pers(X[te]), thr_p), "check_2025": summarise(yc, pers(Xc), thr_p)}
    print("persistence  test PR", result["candidates"]["persistence (baseline)"]["test_2023_2024"]["pr_auc"],
          "2025 PR", result["candidates"]["persistence (baseline)"]["check_2025"]["pr_auc"])

    # --- candidates (all fitted on 2016-2021 only)
    prod_names = META["feature_names"]
    prod_predict = xgb_fit(X[tr], y[tr], X[va], y[va], prod_names)
    evaluate("A. XGBoost, production settings (retrained)", prod_predict, "reproduces the delivered recipe from scratch")
    no_month = [n for n in prod_names if n != "month"]
    evaluate("B. XGBoost without the month feature", xgb_fit(X[tr], y[tr], X[va], y[va], no_month), "tests how much the model leans on the calendar (relevant to the Dec-Feb gap)")
    no_static = [n for n in prod_names if n not in ("hazard_share_10yr", "hazard_share_100yr", "river_distance_km")]
    evaluate("C. XGBoost without static geography", xgb_fit(X[tr], y[tr], X[va], y[va], no_static), "drops hazard-zone shares and river distance")
    no_river = [n for n in prod_names if not n.startswith("river_")]
    evaluate("D. XGBoost without river flow", xgb_fit(X[tr], y[tr], X[va], y[va], no_river), "drops modelled GloFAS inputs")
    no_sat = [n for n in prod_names if n not in T.SATELLITE_FEATURES]
    evaluate("E. XGBoost without recent satellite", xgb_fit(X[tr], y[tr], X[va], y[va], no_sat), "rain, river and geography only: what a model could do with no recent pass")
    spw = float((y[tr] == 0).sum() / max(1, (y[tr] == 1).sum()))
    evaluate("F. XGBoost, imbalance weighting", xgb_fit(X[tr], y[tr], X[va], y[va], prod_names, {"scale_pos_weight": spw ** 0.5}), "sqrt class weight")
    evaluate("G. HistGradientBoosting", sk_fit(HistGradientBoostingClassifier(max_depth=3, learning_rate=0.05, max_iter=200, random_state=7), X[tr], y[tr], prod_names), "a different tree implementation, same inputs")
    evaluate("H. Logistic regression", sk_fit(make_pipeline(SimpleImputer(strategy="median", add_indicator=True), StandardScaler(), LogisticRegression(max_iter=2000, C=0.5)), X[tr], y[tr], prod_names), "a simple linear model, same inputs")

    # --- the delivered model, error analysis on the test years
    booster = xgboost.Booster(); booster.load_model(str(BACKEND / "data" / "models" / "flood_model.json"))
    cal_d = lambda X_: T.calibrate(booster.predict(xgboost.DMatrix(X_[:, cols(prod_names)], feature_names=prod_names)), META["calibration"])
    p_te = cal_d(X[te]); thr = META["alert_thresholds"]; yt = y[te]
    flagged = p_te >= thr["watch"]
    missed = (yt == 1) & ~flagged
    days_since = X[te][:, FEATURE_NAMES.index("days_since_last_observation")]
    recent = np.nan_to_num(days_since, nan=999) <= 14
    district = main_t["pcode"][te]; division = main_t["division"][te]

    def top(mask, key, n=8):
        vals, counts = np.unique(key[mask], return_counts=True)
        order = np.argsort(-counts)[:n]
        return {str(vals[i]): int(counts[i]) for i in order}

    result["delivered_model_error_analysis_test"] = {
        "floods": int(yt.sum()), "missed_at_watch": int(missed.sum()),
        "missed_floods_with_a_pass_in_last_14_days": int((missed & recent).sum()),
        "missed_floods_with_no_recent_pass": int((missed & ~recent).sum()),
        "all_floods_with_no_recent_pass": int(((yt == 1) & ~recent).sum()),
        "recall_when_a_recent_pass_exists": round(float((flagged & (yt == 1) & recent).sum() / max(1, ((yt == 1) & recent).sum())), 3),
        "recall_when_no_recent_pass": round(float((flagged & (yt == 1) & ~recent).sum() / max(1, ((yt == 1) & ~recent).sum())), 3),
        "missed_by_division": top(missed, division), "missed_by_district": top(missed, district),
        "false_alarms_by_division": top(flagged & (yt == 0), division), "false_alarms_by_district": top(flagged & (yt == 0), district),
    }

    # --- is the Watch threshold's own promise kept out of sample?
    p_va = cal_d(X[va])
    result["threshold_audit"] = {
        "watch_rule": "highest cut-off still catching >= 80% of validation floods",
        "watch_threshold": thr["watch"], "alert_threshold": thr["alert"],
        "validation_2022": {"watch": T.decisions(y[va], p_va >= thr["watch"]), "alert": T.decisions(y[va], p_va >= thr["alert"])},
        "test_2023_2024": {"watch": T.decisions(yt, p_te >= thr["watch"]), "alert": T.decisions(yt, p_te >= thr["alert"])},
        "check_2025": {"watch": T.decisions(yc, cal_d(Xc) >= thr["watch"]), "alert": T.decisions(yc, cal_d(Xc) >= thr["alert"])},
        "sweep_test_2023_2024": [{"cutoff": c, **T.decisions(yt, p_te >= c)} for c in (0.1, 0.1818, 0.25, 0.3, 0.375, 0.5)],
    }

    # --- how does the delivered model react to the calendar? (it was never trained on Dec-Feb)
    base = p_te
    sens = {}
    for month in (12, 1, 2, 7):
        shifted = X[te].copy(); shifted[:, FEATURE_NAMES.index("month")] = month
        q = cal_d(shifted)
        sens[str(month)] = {"mean_probability": round(float(q.mean()), 4), "change_vs_real_month": round(float((q - base).mean()), 4),
                            "days_flagged_at_watch": int((q >= thr["watch"]).sum())}
    result["month_sensitivity_test_rows"] = {"real_months_mean_probability": round(float(base.mean()), 4), "days_flagged_at_watch_real": int(flagged.sum()), "if_month_were": sens,
        "reading": "Same rain, river and satellite values, only the month label changed. A large change means the calendar, not the weather, is driving the output."}

    # --- cluster bootstrap: is the edge over persistence real? (resample whole districts)
    def paired(yv, pm, pp, pc, rounds=400, seed=7):
        rng = np.random.default_rng(seed); codes = np.unique(pc); diffs = []
        idx = {c: np.where(pc == c)[0] for c in codes}
        for _ in range(rounds):
            pick = np.concatenate([idx[c] for c in rng.choice(codes, len(codes))])
            if yv[pick].sum() >= 5:
                diffs.append(average_precision_score(yv[pick], pm[pick]) - average_precision_score(yv[pick], pp[pick]))
        return {"mean_difference": round(float(np.mean(diffs)), 3), "ci95": [round(float(np.percentile(diffs, 2.5)), 3), round(float(np.percentile(diffs, 97.5)), 3)],
                "share_of_resamples_model_ahead": round(float(np.mean(np.array(diffs) > 0)), 3)}
    result["model_minus_persistence_pr_auc_district_bootstrap"] = {
        "test_2023_2024": paired(yt, p_te, T.persistence_score(X[te]), district),
        "check_2025": paired(yc, cal_d(Xc), T.persistence_score(Xc), chk["pcode"]),
    }

    # --- spatial hold-out: leave one DIVISION out (fit on the other divisions, 2016-2021; judge on that division, 2023-2024)
    lodo = {}
    for div in sorted(set(main_t["division"])):
        fit_rows = tr & (main_t["division"] != div); val_rows = va & (main_t["division"] != div); eval_rows = te & (main_t["division"] == div)
        if y[eval_rows].sum() < 5:
            lodo[div] = {"floods_in_test": int(y[eval_rows].sum()), "pr_auc": None, "note": "too few floods to score"}; continue
        pred = xgb_fit(X[fit_rows], y[fit_rows], X[val_rows], y[val_rows], prod_names, grid=[{"max_depth": 3, "min_child_weight": 1}])
        pe = pred(X[eval_rows]); dp = T.persistence_score(X[eval_rows])
        lodo[div] = {"floods_in_test": int(y[eval_rows].sum()), "rows": int(eval_rows.sum()),
                     "pr_auc_division_never_seen": round(float(average_precision_score(y[eval_rows], pe)), 3),
                     "pr_auc_delivered_model": round(float(average_precision_score(y[eval_rows], p_te[main_t["division"][te] == div])), 3),
                     "pr_auc_persistence": round(float(average_precision_score(y[eval_rows], dp)), 3)}
    result["leave_one_division_out"] = lodo

    (OUT / "experiments.json").write_text(json.dumps(result, indent=2) + "\n")
    print("\nwrote", OUT / "experiments.json")


if __name__ == "__main__":
    main()
