"""
Milestone 03: can Rokkha forecast flooding WITHOUT satellite persistence? An isolated, read-only experiment.

Protocol (declared before training): data/ml/experiments/m03_protocol.json. In short:
  * features and options are chosen on an INNER split (fit 2016-2019, judge 2020-2021); 2022 is not looked at while choosing;
  * the chosen candidate is then fitted with the production recipe (2016-2021, grid on 2022, isotonic on 2022);
  * the promotion criteria are judged on 2022 only; 2023-24 and 2025 are reported, never used to choose.

It never touches data/models, the production thresholds, or any database except a read of the LOCAL dev database for the
daily rain series. Outputs:
  data/ml/experiments/m03_no_persistence.json      every number below
  data/ml/experiments/m03_candidate/model.json     the candidate booster (NOT a production artifact)
  data/ml/experiments/m03_candidate/meta.json      its features, settings, calibration and sha256

Usage (Backend folder):
  python scripts/forecasting/m03_no_persistence.py --inner-only    # feature/option selection only (no 2022 numbers)
  python scripts/forecasting/m03_no_persistence.py                 # full run
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import math
import resource
import sys
import time
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import xgboost
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, precision_recall_curve, roc_auc_score
from scipy.stats import spearmanr

BACKEND = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(Path(__file__).resolve().parent))


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


train = _load("train_flood_model", BACKEND / "scripts" / "train_flood_model.py")
F = _load("m03_features", Path(__file__).resolve().parent / "m03_features.py")

MODEL_DIR = BACKEND / "data" / "models"
EXP = BACKEND / "data" / "ml" / "experiments"
OUT = EXP / "m03_no_persistence.json"
CAND_DIR = EXP / "m03_candidate"
PROTOCOL = EXP / "m03_protocol.json"
LABELS = BACKEND / "data" / "labels" / "district_flood_observations.json"

PERIODS = {"validation_2022": (2022,), "test_2023_2024": (2023, 2024), "check_2025": (2025,)}
INNER_FIT, INNER_VAL, FIT = (2016, 2017, 2018, 2019), (2020, 2021), tuple(range(2016, 2022))
SEEDS = (7, 11, 23, 42, 99)
ADOPT_OPTION_MARGIN = 0.005   # an option (weighting, constraints, ...) is adopted only if it beats the default by this much on 2020-21


# ------------------------------------------------------------------ data

def arrays(rows, names):
    return np.array([[r["_f"].get(n, math.nan) for n in names] for r in rows], dtype=float)


def mask(rows, years):
    return np.array([r["_year"] in years for r in rows])


def dm(X, names, y=None):
    return xgboost.DMatrix(X, label=y, feature_names=names, missing=np.nan)


# ------------------------------------------------------------------ fitting

def fit_grid(X, y, names, fit_m, val_m, extra=None, grid=None, seed=7):
    """Production-style search: depth x min_child_weight, early stopping on val_m, best by val PR-AUC."""
    best = None
    for cand in grid or train.CANDIDATES:
        params = {**train.BASE_PARAMS, **cand, **(extra or {}), "seed": seed}
        b = xgboost.train(params, dm(X[fit_m], names, y[fit_m]), train.MAX_ROUNDS,
                          evals=[(dm(X[val_m], names, y[val_m]), "v")], early_stopping_rounds=train.EARLY_STOPPING, verbose_eval=False)
        if best is None or b.best_score > best["score"]:
            best = {"params": params, "score": b.best_score, "rounds": b.best_iteration + 1, "booster": b}
    best["booster"] = best["booster"][: best["rounds"]]
    return best


def fit_fixed(X, y, names, fit_m, params, rounds, nthread=None):
    p = dict(params)
    if nthread:
        p["nthread"] = nthread
    return xgboost.train(p, dm(X[fit_m], names, y[fit_m]), rounds, verbose_eval=False)


def raw(booster, X, names):
    return booster.predict(dm(X, names))


# ------------------------------------------------------------------ scoring

def pr_auc(y, p):
    return round(float(average_precision_score(y, p)), 3) if y.sum() >= train.MIN_FLOODS_FOR_A_SCORE else None


def full_scores(y, p, watch):
    s = train.scores(y, p)
    flagged = p >= watch
    d = train.decisions(y, flagged)
    negatives = int((y == 0).sum())
    return {**s, "at_watch": {**d, "false_alarm_rate": round(d["false_alarms"] / negatives, 4) if negatives else None}}


def block_bootstrap_diff(y, pa, pb, groups, rounds=1000, seed=11):
    """95% interval of PR-AUC(b) - PR-AUC(a), resampling whole districts (days within a district are not independent)."""
    rng = np.random.default_rng(seed)
    by = defaultdict(list)
    for i, g in enumerate(groups):
        by[g].append(i)
    keys = list(by)
    diffs = []
    for _ in range(rounds):
        idx = np.concatenate([by[keys[k]] for k in rng.integers(0, len(keys), len(keys))])
        if y[idx].sum() >= 5:
            diffs.append(average_precision_score(y[idx], pb[idx]) - average_precision_score(y[idx], pa[idx]))
    diffs = np.array(diffs)
    return {"mean": round(float(diffs.mean()), 3), "ci95": [round(float(np.percentile(diffs, 2.5)), 3), round(float(np.percentile(diffs, 97.5)), 3)],
            "share_b_ahead": round(float((diffs > 0).mean()), 3), "resamples": int(len(diffs))}


def pr_points(y, p, n=30):
    precision, recall, _ = precision_recall_curve(y, p)
    keep = np.linspace(0, len(recall) - 1, min(n, len(recall))).astype(int)
    return [{"recall": round(float(recall[i]), 3), "precision": round(float(precision[i]), 3)} for i in keep]


def histogram(y, p, edges=(0, 0.02, 0.05, 0.1, 0.2, 0.4, 0.6, 1.0001)):
    out = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        inside = (p >= lo) & (p < hi)
        out.append({"bin": f"{lo:.2f}-{min(hi, 1):.2f}", "floods": int((inside & (y == 1)).sum()), "non_floods": int((inside & (y == 0)).sum())})
    return out


# ------------------------------------------------------------------ label subsets

def onset_kind(rows):
    """For each row: onset / continuing / first_seen (floods only), from the chronological labelled passes."""
    data = json.loads(LABELS.read_text())
    rule = data["label_rule"]
    passes = {}
    for d in data["districts"]:
        labelled = [(date.fromisoformat(r[0]), r[2] >= rule["flooded_share_threshold"]) for r in d["rows"] if r[1] >= rule["min_observed_share"]]
        passes[d["pcode"]] = sorted(labelled)
    kinds = []
    for r in rows:
        if r["label"] != "1":
            kinds.append(None)
            continue
        t = r["_date"]
        prior = [(d, fl) for d, fl in passes.get(r["pcode"], []) if t - timedelta(days=30) <= d < t]
        kinds.append("first_seen" if not prior else "continuing" if prior[-1][1] else "onset")
    return kinds


def subsets(rows, kinds):
    fs = np.array([float(r["flooded_share"]) for r in rows])
    y = np.array([int(r["label"]) for r in rows])
    k = np.array([x or "" for x in kinds])
    return {
        "clear_flood": (y == 1) & (fs >= 0.15),
        "borderline_flood": (y == 1) & (fs < 0.15),
        "onset_flood": k == "onset",
        "continuing_flood": k == "continuing",
        "first_seen_flood": k == "first_seen",
        "near_miss_non_flood": (y == 0) & (fs >= 0.05) & (fs < 0.10),
    }


def subset_report(y, p, watch, sub, period_m):
    out = {}
    for name, m in sub.items():
        m = m & period_m
        n = int(m.sum())
        if name == "near_miss_non_flood":
            out[name] = {"rows": n, "flagged": int((p[m] >= watch).sum()), "false_alarm_rate": round(float((p[m] >= watch).mean()), 3) if n else None}
        else:
            caught = int((p[m] >= watch).sum())
            out[name] = {"floods": n, "caught": caught, "recall": round(caught / n, 3) if n else None,
                         "median_probability": round(float(np.median(p[m])), 3) if n else None}
    return out


# ------------------------------------------------------------------ calibration

def iso_fit(y, s):
    return IsotonicRegression(y_min=0, y_max=1, out_of_bounds="clip").fit(s, y)


def platt_fit(y, s):
    lg = LogisticRegression(C=1e6).fit(np.log(np.clip(s, 1e-6, 1)).reshape(-1, 1), y)
    return lambda v: lg.predict_proba(np.log(np.clip(v, 1e-6, 1)).reshape(-1, 1))[:, 1]


def grouped_cv_brier(y, s, groups, method, folds=5, seed=3):
    """Brier of calibration fitted on 4/5 of the 2022 districts and applied to the other 1/5 (cross-fitted, 2022 only)."""
    rng = np.random.default_rng(seed)
    keys = sorted(set(groups))
    rng.shuffle(keys)
    fold_of = {k: i % folds for i, k in enumerate(keys)}
    f = np.array([fold_of[g] for g in groups])
    out = np.zeros_like(s)
    for i in range(folds):
        tr, te = f != i, f == i
        if method == "raw":
            out[te] = s[te]
        elif method == "isotonic":
            out[te] = iso_fit(y[tr], s[tr]).predict(s[te])
        else:
            out[te] = platt_fit(y[tr], s[tr])(s[te])
    return round(float(brier_score_loss(y, out)), 5)


def ece(y, p, bins=10):
    order = np.argsort(p)
    total = 0.0
    for chunk in np.array_split(order, bins):
        if len(chunk):
            total += len(chunk) * abs(p[chunk].mean() - y[chunk].mean())
    return round(float(total / len(p)), 4)


# ------------------------------------------------------------------ main

def candidate_sets(tier2: bool) -> dict[str, list[str]]:
    """The candidate feature sets, in order. None may contain a satellite-persistence feature."""
    sets = {
        "B0 production inputs minus satellite": F.RAIN + F.RIVER + F.HAZARD + ["month"],
        "B1 + derived rain": F.RAIN + F.RAIN_DERIVED + F.RIVER + F.HAZARD + ["month"],
        "B2 + river trends": F.RAIN + F.RAIN_DERIVED + F.RIVER + F.RIVER_EXTRA + F.HAZARD + ["month"],
        "B3 + static geography": F.RAIN + F.RAIN_DERIVED + F.RIVER + F.RIVER_EXTRA + F.HAZARD + F.STATIC_EXTRA + ["month"],
    }
    if tier2:
        sets["B4 + daily and spatial rain"] = sets["B3 + static geography"] + F.DAILY_RAIN + F.SPATIAL_RAIN
    for n in sets.values():
        assert not set(n) & set(F.PERSISTENCE), "persistence feature leaked into a candidate"
    return sets


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--inner-only", action="store_true")
    args = ap.parse_args()

    protocol_sha = hashlib.sha256(PROTOCOL.read_bytes()).hexdigest()
    prod_sha = hashlib.sha256((MODEL_DIR / "flood_model.json").read_bytes()).hexdigest()
    meta = json.loads((MODEL_DIR / "flood_model.meta.json").read_text())
    assert prod_sha.startswith("dc6e76c9db88e0dd"), "production model changed: stop"

    rows = F.read_rows()
    daily, years_stored = F.load_daily_rain()
    names_all, lineage_check = F.build(rows, daily)
    y = np.array([int(r["label"]) for r in rows])
    groups = np.array([r["pcode"] for r in rows])
    division = np.array([r["division"] for r in rows])

    tier2 = daily is not None
    sets = candidate_sets(tier2)

    inner_fit, inner_val = mask(rows, INNER_FIT), mask(rows, INNER_VAL)

    # ---- 1. inner selection of the feature set (2022 not used)
    inner = {}
    for label, names in sets.items():
        X = arrays(rows, names)
        m = fit_grid(X, y, names, inner_fit, inner_val)
        inner[label] = {"features": len(names), "pr_auc_2020_2021": round(m["score"], 4), "depth": m["params"]["max_depth"],
                        "min_child_weight": m["params"]["min_child_weight"], "rounds": m["rounds"]}
        print(label, inner[label], flush=True)
    chosen_set = max(inner, key=lambda k: inner[k]["pr_auc_2020_2021"])
    names = sets[chosen_set]
    X = arrays(rows, names)

    # ---- 2. inner selection of options on the chosen set
    ratio = float((y[inner_fit] == 0).sum() / max(1, y[inner_fit].sum()))
    rain_like = set(F.RAIN + ["rain_days_4_7", "rain_days_15_30", "max_1d_rain_7d", "neighbour_rain_3d", "neighbour_rain_7d", "upstream_rain_3d", "upstream_rain_7d"])
    mono = "(" + ",".join("1" if n in rain_like else "0" for n in names) + ")"
    options = {
        "default": {},
        "sqrt class weight": {"scale_pos_weight": math.sqrt(ratio)},
        "rain monotone increasing": {"monotone_constraints": mono},
        "stronger regularisation": {"reg_lambda": 5.0, "reg_alpha": 1.0},
        "column subsample 0.5": {"colsample_bytree": 0.5},
    }
    option_scores = {}
    for label, extra in options.items():
        m = fit_grid(X, y, names, inner_fit, inner_val, extra=extra)
        option_scores[label] = round(m["score"], 4)
        print("option", label, option_scores[label], flush=True)
    best_opt = max(option_scores, key=option_scores.get)
    chosen_opt = best_opt if option_scores[best_opt] >= option_scores["default"] + ADOPT_OPTION_MARGIN else "default"
    extra = options[chosen_opt]

    # production recipe on the inner split, for reference
    Xa = arrays(rows, F.PRODUCTION)
    prod_inner = fit_grid(Xa, y, F.PRODUCTION, inner_fit, inner_val)
    rain_names = F.RAIN + ["month"]
    Xc = arrays(rows, rain_names)
    rain_inner = fit_grid(Xc, y, rain_names, inner_fit, inner_val)

    selection = {"feature_sets_2020_2021": inner, "chosen_feature_set": chosen_set, "options_2020_2021": option_scores,
                 "chosen_option": chosen_opt, "adopt_margin": ADOPT_OPTION_MARGIN,
                 "reference_2020_2021": {"production_recipe_with_satellite": round(prod_inner["score"], 4), "rain_only": round(rain_inner["score"], 4)},
                 "tier2_daily_and_spatial_rain": {"available": tier2, "local_rain_rows_by_year": years_stored, "lineage_check": lineage_check}}
    print(json.dumps(selection, indent=1), flush=True)
    if args.inner_only:
        return 0

    # ---- 3. final fits with the production recipe (2016-2021, grid on 2022, isotonic on 2022)
    fit_m, val_m = mask(rows, FIT), mask(rows, (2022,))
    t0 = time.perf_counter()
    B = fit_grid(X, y, names, fit_m, val_m, extra=extra)
    fit_seconds = round(time.perf_counter() - t0, 2)
    Arec = fit_grid(Xa, y, F.PRODUCTION, fit_m, val_m)
    C = fit_grid(Xc, y, rain_names, fit_m, val_m)

    prod_booster = xgboost.Booster()
    prod_booster.load_model(str(MODEL_DIR / "flood_model.json"))
    a_raw = prod_booster.predict(dm(Xa, F.PRODUCTION))
    a_cal = train.calibrate(a_raw, meta["calibration"])     # production as delivered (its own 2022 isotonic)

    b_raw = raw(B["booster"], X, names)
    c_raw = raw(C["booster"], Xc, rain_names)
    b_iso, c_iso = iso_fit(y[val_m], b_raw[val_m]), iso_fit(y[val_m], c_raw[val_m])
    b_cal, c_cal = b_iso.predict(b_raw), c_iso.predict(c_raw)
    persist = np.nan_to_num(np.array([r["_f"]["last_flooded_share"] for r in rows]), nan=0.0)
    clim_fn = train.climatology(groups[fit_m], np.array([r["_date"].month for r in rows])[fit_m], y[fit_m])
    clim = clim_fn(groups, [r["_date"].month for r in rows])

    models = {"A production (delivered)": a_cal, "B candidate (no satellite persistence)": b_cal, "C rain-only": c_cal,
              "D persistence": persist, "E climatology": clim}
    watch = {k: train.recall_threshold(y[val_m], p[val_m], train.WATCH_RECALL) for k, p in models.items()}
    watch["A production (delivered)"] = meta["alert_thresholds"]["watch"]
    kinds = onset_kind(rows)
    sub = subsets(rows, kinds)

    periods = {}
    for pname, years in PERIODS.items():
        pm = mask(rows, years)
        per = {"rows": int(pm.sum()), "floods": int(y[pm].sum()), "models": {}}
        for k, p in models.items():
            entry = full_scores(y[pm], p[pm], watch[k])
            entry["watch_cutoff"] = round(watch[k], 4)
            entry["pr_auc_district_bootstrap_vs_A"] = None if k.startswith("A ") else block_bootstrap_diff(y[pm], a_cal[pm], p[pm], groups[pm])
            entry["subsets"] = subset_report(y, p, watch[k], sub, pm)
            entry["by_division"] = {d: {**train.scores(y[pm & (division == d)], p[pm & (division == d)]),
                                        "at_watch": train.decisions(y[pm & (division == d)], p[pm & (division == d)] >= watch[k])}
                                    for d in sorted(set(division[pm]))}
            if k.startswith(("A ", "B ")):
                entry["by_district_with_5_floods"] = {g: {"floods": int(y[pm & (groups == g)].sum()), "pr_auc": pr_auc(y[pm & (groups == g)], p[pm & (groups == g)]),
                                                         "recall": train.decisions(y[pm & (groups == g)], p[pm & (groups == g)] >= watch[k])["recall"]}
                                                     for g in sorted(set(groups[pm])) if y[pm & (groups == g)].sum() >= 5}
                entry["reliability"] = train.reliability(y[pm], p[pm])
                entry["ece_10_bins"] = ece(y[pm], p[pm])
                entry["pr_curve"] = pr_points(y[pm], p[pm])
                entry["probability_histogram"] = histogram(y[pm], p[pm])
            per["models"][k] = entry
        per["subset_sizes"] = {n: int((m & pm).sum()) for n, m in sub.items()}
        periods[pname] = per

    # ---- 4. calibration study for B (2022 only for choosing; test reported)
    pm22 = val_m
    calibration = {"chosen_by": "cross-fitted Brier on 2022 (5 district folds)",
                   "cv_brier_2022": {m: grouped_cv_brier(y[pm22], b_raw[pm22], groups[pm22], m) for m in ("raw", "isotonic", "platt")}}
    platt = platt_fit(y[pm22], b_raw[pm22])
    for pname, years in list(PERIODS.items())[1:]:
        pm = mask(rows, years)
        calibration[pname] = {"brier_raw": round(float(brier_score_loss(y[pm], b_raw[pm])), 5),
                              "brier_isotonic": round(float(brier_score_loss(y[pm], b_cal[pm])), 5),
                              "brier_platt": round(float(brier_score_loss(y[pm], platt(b_raw[pm]))), 5),
                              "ece_raw": ece(y[pm], b_raw[pm]), "ece_isotonic": ece(y[pm], b_cal[pm])}

    # ---- 5. leave-one-division-out (fixed settings and rounds from the final fits; no early stopping on the held-out division)
    def lodo(eval_years):
        out = {}
        em = mask(rows, eval_years)
        for d in sorted(set(division)):
            held = division == d
            if y[em & held].sum() < 5:
                out[d] = {"floods": int(y[em & held].sum()), "note": "fewer than 5 floods: not scored"}
                continue
            res = {"floods": int(y[em & held].sum()), "rows": int((em & held).sum())}
            for label, (XX, nn, model) in {"A recipe (with satellite)": (Xa, F.PRODUCTION, Arec), "B candidate": (X, names, B)}.items():
                bst = fit_fixed(XX, y, nn, fit_m & ~held, model["params"], model["rounds"])
                res[label] = pr_auc(y[em & held], raw(bst, XX[em & held], nn))
            res["D persistence"] = pr_auc(y[em & held], persist[em & held])
            out[d] = res
        scored = [v for v in out.values() if "B candidate" in v]
        out["_mean"] = {k: round(float(np.mean([v[k] for v in scored])), 3) for k in ("A recipe (with satellite)", "B candidate", "D persistence")}
        return out

    lodo_2022 = lodo((2022,))
    lodo_test = lodo((2023, 2024))

    # ---- 6. seeds
    seeds = {}
    for label, (XX, nn, model) in {"B candidate": (X, names, B), "A recipe": (Xa, F.PRODUCTION, Arec)}.items():
        vals = {}
        for s in SEEDS:
            bst = fit_fixed(XX, y, nn, fit_m, {**model["params"], "seed": s}, model["rounds"])
            pr = raw(bst, XX, nn)
            vals[s] = {p: pr_auc(y[mask(rows, yrs)], pr[mask(rows, yrs)]) for p, yrs in PERIODS.items()}
        seeds[label] = {"by_seed": vals, **{f"{p}_mean_sd": [round(float(np.mean([v[p] for v in vals.values()])), 3),
                                                            round(float(np.std([v[p] for v in vals.values()])), 3)] for p in PERIODS}}

    # ---- 7. promotion criteria (2022 only)
    a22, b22 = periods["validation_2022"]["models"]["A production (delivered)"], periods["validation_2022"]["models"]["B candidate (no satellite persistence)"]
    boot = b22["pr_auc_district_bootstrap_vs_A"]
    crit = {
        "1_skill": {"pass": (b22["pr_auc"] - a22["pr_auc"] >= 0.02) and boot["ci95"][0] > 0,
                    "pr_auc_A": a22["pr_auc"], "pr_auc_B": b22["pr_auc"], "difference": round(b22["pr_auc"] - a22["pr_auc"], 3), "bootstrap": boot},
        "2_probability_quality": {"pass": b22["brier"] <= a22["brier"] + 0.002, "brier_A": a22["brier"], "brier_B": b22["brier"]},
        "3_operating_cost": {"pass": b22["at_watch"]["false_alarms"] <= 1.10 * a22["at_watch"]["false_alarms"],
                             "false_alarms_A": a22["at_watch"]["false_alarms"], "false_alarms_B": b22["at_watch"]["false_alarms"]},
        "4_spatial": {"pass": lodo_2022["_mean"]["B candidate"] >= lodo_2022["_mean"]["A recipe (with satellite)"] - 0.02, **lodo_2022["_mean"]},
    }
    onset_a = a22["subsets"]["onset_flood"]["recall"] or 0
    onset_b = b22["subsets"]["onset_flood"]["recall"] or 0
    h2 = {"onset_floods_2022": a22["subsets"]["onset_flood"]["floods"], "recall_A": onset_a, "recall_B": onset_b,
          "holds": onset_b >= onset_a + 0.10}
    qualifies = all(c["pass"] for c in crit.values())

    # ---- 8. missed floods: overlap of A and B on the test period, and what B adds on onset floods
    overlap = {}
    for pname, years in list(PERIODS.items())[1:]:
        pm = mask(rows, years) & (y == 1)
        ca, cb = a_cal >= watch["A production (delivered)"], b_cal >= watch["B candidate (no satellite persistence)"]
        ok = {}
        for kind in ("onset", "continuing", "first_seen"):
            km = pm & (np.array([k or "" for k in kinds]) == kind)
            ok[kind] = {"floods": int(km.sum()), "both": int((km & ca & cb).sum()), "A_only": int((km & ca & ~cb).sum()),
                        "B_only": int((km & ~ca & cb).sum()), "neither": int((km & ~ca & ~cb).sum())}
        overlap[pname] = {"all_floods": {"both": int((pm & ca & cb).sum()), "A_only": int((pm & ca & ~cb).sum()),
                                         "B_only": int((pm & ~ca & cb).sum()), "neither": int((pm & ~ca & ~cb).sum())}, "by_flood_kind": ok}

    # ---- 9. lineage audit: how strongly each candidate input tracks the removed satellite features (fit years)
    lin = []
    imp = B["booster"].get_score(importance_type="gain")
    tot = sum(imp.values()) or 1
    for n in names:
        rho = {}
        for p in F.PERSISTENCE:
            a = np.array([r["_f"][n] for r in rows])[fit_m]
            b = np.array([r["_f"][p] for r in rows])[fit_m]
            ok = ~np.isnan(a) & ~np.isnan(b)
            rho[p] = round(float(spearmanr(a[ok], b[ok]).statistic), 3) if ok.sum() > 50 else None
        src, family, carries = F.LINEAGE[n]
        lin.append({"feature": n, "family": family, "source": src, "carries_flood_observation": carries,
                    "missing_share_all_rows": round(float(np.isnan(np.array([r['_f'][n] for r in rows], dtype=float)).mean()), 3),
                    "gain_share": round(imp.get(n, 0) / tot, 3), "spearman_with_removed_satellite_features_2016_2021": rho})
    # a river feature recomputed from the extract must equal the training table's (same lineage)
    river_check = {"rows_with_both": 0, "max_abs_difference": 0.0}
    rivers = F.river_series()
    statics = {d["pcode"]: d for d in json.loads((F.ML / "district_static.json").read_text())["districts"]}
    for r in rows:
        v = rivers.get(statics[r["pcode"]]["river_site_id"], {}).get(r["_date"] - timedelta(days=1))
        t = r["_f"]["river_log_discharge"]
        if v and not math.isnan(t):
            river_check["rows_with_both"] += 1
            river_check["max_abs_difference"] = max(river_check["max_abs_difference"], abs(math.log10(v) - t))
    river_check["max_abs_difference"] = round(river_check["max_abs_difference"], 5)

    # ---- 10. CPU benchmark (GPU: this XGBoost build has no CUDA)
    bench = {"xgboost": xgboost.__version__, "cuda_in_build": bool(xgboost.build_info().get("USE_CUDA")), "tree_method": "hist", "runs": {}}
    for nt in (1, 4, 8):
        t0 = time.perf_counter()
        fit_fixed(X, y, names, fit_m, {**B["params"], "tree_method": "hist"}, B["rounds"], nthread=nt)
        bench["runs"][f"nthread_{nt}"] = round(time.perf_counter() - t0, 3)
    bench["final_grid_search_seconds"] = fit_seconds
    bench["peak_memory_mb"] = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)

    # ---- 11. save the candidate (experiment folder only)
    CAND_DIR.mkdir(parents=True, exist_ok=True)
    B["booster"].save_model(str(CAND_DIR / "model.json"))
    cand_sha = hashlib.sha256((CAND_DIR / "model.json").read_bytes()).hexdigest()
    cand_meta = {"status": "EXPERIMENTAL - not used by the platform", "model_file_sha256": cand_sha, "features": names,
                 "params": {k: v for k, v in B["params"].items()}, "rounds": B["rounds"], "option": chosen_opt,
                 "calibration": {"method": "isotonic on 2022", "x": [float(v) for v in b_iso.X_thresholds_], "y": [float(v) for v in b_iso.y_thresholds_]},
                 "watch_cutoff_2022_rule": round(watch["B candidate (no satellite persistence)"], 4), "protocol_sha256": protocol_sha}
    (CAND_DIR / "meta.json").write_text(json.dumps(cand_meta, indent=1) + "\n")

    result = {
        "protocol_file": str(PROTOCOL.relative_to(BACKEND)), "protocol_sha256": protocol_sha,
        "production_model_sha256": prod_sha, "production_model_version": meta["model_version"],
        "candidate": {"model_file": str((CAND_DIR / "model.json").relative_to(BACKEND)), "sha256": cand_sha, "features": names,
                      "settings": {k: B["params"][k] for k in ("max_depth", "min_child_weight", "eta", "subsample", "colsample_bytree")}, "rounds": B["rounds"], "option": chosen_opt},
        "selection": selection,
        "eligible_rows": {p: periods[p]["rows"] for p in PERIODS}, "excluded_rows": 0,
        "excluded_rows_note": "None: every labelled-pass row of each period is scored by every model (missing inputs are handled by XGBoost).",
        "periods": periods,
        "calibration_study": calibration,
        "leave_one_division_out": {"evaluated_on_2022_criterion": lodo_2022, "evaluated_on_2023_2024_reported_only": lodo_test,
                                   "note": "Fitted on 2016-2021 without the division, fixed settings and rounds from the final fit; scored by PR-AUC on raw output. Divisions with < 5 floods in the period are not scored. Static district features of the held-out division are its own geometry, not labels; rain anomalies use only its own rain."},
        "seed_reproducibility": seeds,
        "promotion_criteria": crit, "qualifies_for_promotion_proposal": qualifies, "h2_onset_complement": h2,
        "missed_flood_overlap_at_each_models_watch": overlap,
        "feature_lineage": lin, "river_lineage_check": river_check,
        "compute": bench,
        "decision": ("Candidate meets every predeclared 2022 criterion: a promotion PROPOSAL may be prepared; production unchanged until approved."
                     if qualifies else "Candidate does not meet the predeclared 2022 criteria. Production is kept unchanged."),
    }
    OUT.write_text(json.dumps(result, indent=1, default=float) + "\n")
    print(json.dumps({"criteria": {k: v["pass"] for k, v in crit.items()}, "qualifies": qualifies, "h2": h2}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
