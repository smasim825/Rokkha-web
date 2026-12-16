"""
Milestone 04: lead-time flood forecasting. An isolated, read-only research experiment.

Protocol (declared before any training): data/ml/experiments/m04_protocol.json. In short:
  * the label is unchanged (satellite-observable flooding on target day T); only the information time moves:
    lead k = what production would know at 00:00 UTC on issue day T-k (app/modules/prediction/features.build_features(T-k));
  * feature set and option are chosen once, at lead 3, on the inner split (fit 2016-2019, judge 2020-2021);
  * final fits use the production recipe (2016-2021, grid and early stopping on 2022); calibration method by cross-fitted Brier on 2022;
  * every model is compared on identical rows and, for yes/no counts, at the same 2022 false-alarm rate as
    "production reused" (A_k) at its Watch line;
  * promotion criteria are judged on 2022 at lead 3; 2023-24 and 2025 are reported, never used to choose.

Never touches data/models, thresholds or any database except a read of the LOCAL dev database (daily rain). Outputs:
  data/ml/experiments/m04_lead_time.json         every number below
  data/ml/experiments/m04_candidate/model.json   the lead-3 candidate (NOT a production artifact) + meta.json

Usage (Backend folder):
  python scripts/forecasting/m04_lead_time.py --inner-only    # selection only (no 2022 numbers)
  python scripts/forecasting/m04_lead_time.py                 # full run
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import resource
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import xgboost
from sklearn.metrics import brier_score_loss

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import m03_no_persistence as R  # noqa: E402  (fitting and scoring helpers, tested in tests/test_m03_no_persistence.py)

F, train = R.F, R.train
BACKEND = R.BACKEND
sys.path.insert(0, str(BACKEND))
from app.modules.prediction.features import build_features, has_required_inputs  # noqa: E402

EXP = R.EXP
PROTOCOL = EXP / "m04_protocol.json"
OUT = EXP / "m04_lead_time.json"
CAND_DIR = EXP / "m04_candidate"
LEADS = (1, 3, 5, 7)
PRIMARY = 3
WATCH_A = 0.1818
RAIN_LIKE = set(F.RAIN + ["rain_days_4_7", "rain_days_15_30", "max_1d_rain_7d", "neighbour_rain_3d", "neighbour_rain_7d",
                          "upstream_rain_3d", "upstream_rain_7d"])


OPTIONS = ("default", "sqrt class weight", "rain monotone increasing")


def option_extra(label: str, names: list[str], ratio: float) -> dict:
    """XGBoost settings for an option, built for this feature list (monotone constraints follow the column order)."""
    if label == "sqrt class weight":
        return {"scale_pos_weight": math.sqrt(ratio)}
    if label == "rain monotone increasing":
        return {"monotone_constraints": "(" + ",".join("1" if n in RAIN_LIKE else "0" for n in names) + ")"}
    return {}


def feature_sets(tier2: bool) -> dict[str, list[str]]:
    """Candidate sets. Satellite persistence AS OF THE ISSUE DAY is allowed: it is genuinely known then."""
    sets = {
        "L0 production inputs as of issue": list(F.PRODUCTION),
        "L1 + M03 extras": F.PRODUCTION + F.RAIN_DERIVED + F.RIVER_EXTRA + F.STATIC_EXTRA,
    }
    if tier2:
        sets["L2 + daily and spatial rain"] = sets["L1 + M03 extras"] + F.DAILY_RAIN + F.SPATIAL_RAIN
    return sets


# ------------------------------------------------------------------ rows as of the issue day

def sources():
    rain, years = F.load_daily_rain()
    if rain is None:
        raise SystemExit(f"local daily rain incomplete: {years}")
    river = F.river_series()
    static = {d["pcode"]: d for d in json.loads((F.ML / "district_static.json").read_text())["districts"]}
    labels = json.loads(R.LABELS.read_text())
    rule = labels["label_rule"]
    obs = {d["pcode"]: [(date.fromisoformat(r[0]), r[2]) for r in d["rows"] if r[1] >= rule["min_observed_share"]] for d in labels["districts"]}
    return rain, river, static, obs, rule, years


def eligible(base_rows, rain, river, static, obs):
    """Rows whose longest-lead inputs have complete rain (identical rows for every lead and model)."""
    keep, dropped = [], {}
    for r in base_rows:
        info = static[r["pcode"]]
        f = build_features(r["_date"] - timedelta(days=max(LEADS)), rain.get(info["rain_site_id"], {}),
                           river.get(info["river_site_id"], {}), obs[r["pcode"]], info)
        if has_required_inputs(f):
            keep.append(r)
        else:
            dropped[r["_year"]] = dropped.get(r["_year"], 0) + 1
    return keep, dict(sorted(dropped.items()))


def lead_rows(base_rows, k, rain, river, static, obs, rule):
    """Copies of the rows re-dated to the issue day T-k, carrying production's inputs for that day."""
    out = []
    for r in base_rows:
        info, target = static[r["pcode"]], r["_date"]
        issue = target - timedelta(days=k)
        f = build_features(issue, rain.get(info["rain_site_id"], {}), river.get(info["river_site_id"], {}), obs[r["pcode"]], info)
        known = sorted((d, s) for d, s in obs[r["pcode"]] if issue - timedelta(days=30) <= d < issue)
        visible = bool(known) and known[-1][1] >= rule["flooded_share_threshold"]
        row = {key: r[key] for key in ("pcode", "name", "division", "label", "flooded_share", "year")}
        row.update({name: ("" if f[name] is None else f[name]) for name in F.PRODUCTION})
        row.update({"date": issue.isoformat(), "_date": issue, "_year": target.year, "_target": target,
                    "_kind": None if r["label"] != "1" else ("visible_at_issue" if visible else "new_since_issue")})
        out.append(row)
    return out


def prepare(base_rows, k, src, daily):
    rain, river, static, obs, rule, _ = src
    rows = lead_rows(base_rows, k, rain, river, static, obs, rule)
    _, lineage = F.build(rows, daily)
    for r in rows:
        r["_f"]["month_issue"] = r["_f"]["month"]
        r["_f"]["month"] = r["_target"].month        # the calendar of the target day is known in advance
    return rows, lineage


# ------------------------------------------------------------------ scoring at a shared false-alarm budget

def matched_cut(y, p, far):
    """Cut-off that gives p the false-alarm rate `far` on rows y (2022)."""
    neg = np.sort(p[y == 0])
    if far <= 0:
        return float(neg[-1]) + 1e-9
    return float(np.quantile(neg, 1 - far))


def report(y, p, cut, pm, kinds, fs):
    s = train.scores(y[pm], p[pm])
    d = train.decisions(y[pm], p[pm] >= cut)
    neg = int((y[pm] == 0).sum())
    out = {**s, "cutoff": round(cut, 5), "at_cutoff": {**d, "false_alarm_rate": round(d["false_alarms"] / neg, 4) if neg else None}, "subsets": {}}
    masks = {"new_since_issue": kinds == "new_since_issue", "visible_at_issue": kinds == "visible_at_issue",
             "clear_flood": (y == 1) & (fs >= 0.15), "borderline_flood": (y == 1) & (fs < 0.15)}
    for name, m in masks.items():
        m = m & pm
        n = int(m.sum())
        out["subsets"][name] = {"floods": n, "caught": int((p[m] >= cut).sum()), "recall": round(float((p[m] >= cut).mean()), 3) if n else None}
    return out


def calibrate_choice(y, s, groups, val_m):
    cv = {m: R.grouped_cv_brier(y[val_m], s[val_m], groups[val_m], m) for m in ("raw", "isotonic", "platt")}
    method = min(cv, key=cv.get)
    if method == "raw":
        fn = lambda v: v  # noqa: E731
    elif method == "isotonic":
        iso = R.iso_fit(y[val_m], s[val_m])
        fn = iso.predict
    else:
        fn = R.platt_fit(y[val_m], s[val_m])
    return method, cv, fn


# ------------------------------------------------------------------ main

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--inner-only", action="store_true")
    args = ap.parse_args()

    protocol_sha = hashlib.sha256(PROTOCOL.read_bytes()).hexdigest()
    prod_file = R.MODEL_DIR / "flood_model.json"
    prod_sha = hashlib.sha256(prod_file.read_bytes()).hexdigest()
    assert prod_sha.startswith("dc6e76c9db88e0dd"), "production model changed: stop"
    meta = json.loads((R.MODEL_DIR / "flood_model.meta.json").read_text())
    assert meta["alert_thresholds"]["watch"] == WATCH_A

    src = sources()
    daily = src[0]
    base, dropped = eligible(F.read_rows(), *src[:4])
    y = np.array([int(r["label"]) for r in base])
    groups = np.array([r["pcode"] for r in base])
    division = np.array([r["division"] for r in base])
    fs = np.array([float(r["flooded_share"]) for r in base])
    years = np.array([r["_year"] for r in base])
    mask = lambda yrs: np.isin(years, yrs)  # noqa: E731
    inner_fit, inner_val, fit_m, val_m = mask(R.INNER_FIT), mask(R.INNER_VAL), mask(R.FIT), mask((2022,))
    sets = feature_sets(True)

    # ---- 1. inner selection at the primary lead (2022 not used)
    rows3, lineage3 = prepare(base, PRIMARY, src, daily)
    inner = {}
    for label, names in sets.items():
        m = R.fit_grid(R.arrays(rows3, names), y, names, inner_fit, inner_val)
        inner[label] = {"features": len(names), "pr_auc_2020_2021": round(m["score"], 4), "depth": m["params"]["max_depth"],
                        "min_child_weight": m["params"]["min_child_weight"], "rounds": m["rounds"]}
        print(label, inner[label], flush=True)
    chosen_set = max(inner, key=lambda k: inner[k]["pr_auc_2020_2021"])
    names = sets[chosen_set]
    X3 = R.arrays(rows3, names)
    ratio = float((y[inner_fit] == 0).sum() / max(1, y[inner_fit].sum()))
    options = {label: option_extra(label, names, ratio) for label in OPTIONS}
    opt_scores = {k: round(R.fit_grid(X3, y, names, inner_fit, inner_val, extra=v)["score"], 4) for k, v in options.items()}
    best = max(opt_scores, key=opt_scores.get)
    chosen_opt = best if opt_scores[best] >= opt_scores["default"] + R.ADOPT_OPTION_MARGIN else "default"
    extra = options[chosen_opt]
    reference = {"persistence_as_of_issue": R.pr_auc(y[inner_val], np.nan_to_num(np.array([r["_f"]["last_flooded_share"] for r in rows3]), nan=0.0)[inner_val])}
    selection = {"lead_days": PRIMARY, "feature_sets_2020_2021": inner, "chosen_feature_set": chosen_set, "options_2020_2021": opt_scores,
                 "chosen_option": chosen_opt, "adopt_margin": R.ADOPT_OPTION_MARGIN, "reference_2020_2021": reference,
                 "rain_lineage_check_lead_3": lineage3}
    print(json.dumps(selection, indent=1), flush=True)
    if args.inner_only:
        return 0

    prod = xgboost.Booster()
    prod.load_model(str(prod_file))
    clim_fn = train.climatology(groups[fit_m], np.array([r["_date"].month for r in base])[fit_m], y[fit_m])
    e_score = clim_fn(groups, [r["_date"].month for r in base])
    x0 = np.array([[F.num(r[n]) for n in F.PRODUCTION] for r in base], dtype=float)   # the table's own same-day inputs
    a0 = train.calibrate(prod.predict(R.dm(x0, F.PRODUCTION)), meta["calibration"])
    rain_names = F.RAIN + ["month"]
    no_persist = [n for n in names if n not in F.PERSISTENCE]

    leads, candidate_3, seeds, lodo3 = {}, None, None, None
    t_start = time.perf_counter()
    for k in LEADS:
        rows = rows3 if k == PRIMARY else prepare(base, k, src, daily)[0]
        kinds = np.array([r["_kind"] or "" for r in rows])
        X, Xc, Xn = R.arrays(rows, names), R.arrays(rows, rain_names), R.arrays(rows, no_persist)
        # production reused: its own inputs for the issue day (issue month), its own calibration
        Xa = np.array([[r["_f"]["month_issue"] if n == "month" else r["_f"][n] for n in F.PRODUCTION] for r in rows], dtype=float)
        a_k = train.calibrate(prod.predict(R.dm(Xa, F.PRODUCTION)), meta["calibration"])
        d_k = np.nan_to_num(np.array([r["_f"]["last_flooded_share"] for r in rows]), nan=0.0)

        t0 = time.perf_counter()
        L = R.fit_grid(X, y, names, fit_m, val_m, extra=extra)
        fit_seconds = round(time.perf_counter() - t0, 2)
        C = R.fit_grid(Xc, y, rain_names, fit_m, val_m)
        N = R.fit_grid(Xn, y, no_persist, fit_m, val_m, extra=option_extra(chosen_opt, no_persist, ratio))
        l_raw, c_raw, n_raw = R.raw(L["booster"], X, names), R.raw(C["booster"], Xc, rain_names), R.raw(N["booster"], Xn, no_persist)
        l_method, l_cv, l_fn = calibrate_choice(y, l_raw, groups, val_m)
        c_method, _, c_fn = calibrate_choice(y, c_raw, groups, val_m)
        n_method, _, n_fn = calibrate_choice(y, n_raw, groups, val_m)
        models = {"L candidate": l_fn(l_raw), "A production reused": a_k, "C rain-only": c_fn(c_raw), "D persistence": d_k,
                  "E climatology": e_score, "L without satellite persistence (ablation)": n_fn(n_raw), "A0 same-day reference (not a forecast)": a0}

        far = float((a_k[val_m & (y == 0)] >= WATCH_A).mean())
        cuts = {name: (WATCH_A if name == "A production reused" else matched_cut(y[val_m], p[val_m], far)) for name, p in models.items()}
        cuts["A0 same-day reference (not a forecast)"] = WATCH_A

        periods = {}
        for pname, yrs in R.PERIODS.items():
            pm = mask(yrs)
            per = {"rows": int(pm.sum()), "floods": int(y[pm].sum()),
                   "new_since_issue": int((pm & (kinds == "new_since_issue")).sum()), "visible_at_issue": int((pm & (kinds == "visible_at_issue")).sum()), "models": {}}
            for name, p in models.items():
                per["models"][name] = report(y, p, cuts[name], pm, kinds, fs)
            periods[pname] = per

        v = periods["validation_2022"]["models"]
        comparators = ("A production reused", "D persistence", "E climatology")
        best_base = max(comparators, key=lambda c: v[c]["pr_auc"] or 0)
        boot = {pname: R.block_bootstrap_diff(y[mask(yrs)], models[best_base][mask(yrs)], models["L candidate"][mask(yrs)], groups[mask(yrs)])
                for pname, yrs in R.PERIODS.items()}

        # leave-one-division-out on 2022 (fixed settings and rounds)
        lodo = {}
        for dv in sorted(set(division)):
            held = division == dv
            em = val_m & held
            if y[em].sum() < 5:
                lodo[dv] = {"floods": int(y[em].sum()), "note": "fewer than 5 floods: not scored"}
                continue
            bst = R.fit_fixed(X, y, names, fit_m & ~held, L["params"], L["rounds"])
            clim_wo = train.climatology(groups[fit_m & ~held], np.array([r["_date"].month for r in base])[fit_m & ~held], y[fit_m & ~held])
            lodo[dv] = {"floods": int(y[em].sum()), "rows": int(em.sum()),
                        "L candidate": R.pr_auc(y[em], R.raw(bst, X[em], names)),
                        "D persistence": R.pr_auc(y[em], d_k[em]),
                        "E climatology": R.pr_auc(y[em], clim_wo(groups[em], [r["_date"].month for r, e in zip(base, em) if e]))}
        scored = [x for x in lodo.values() if "L candidate" in x]
        lodo["_mean"] = {key: round(float(np.mean([x[key] for x in scored])), 3) for key in ("L candidate", "D persistence", "E climatology")}

        l22, a22, b22 = v["L candidate"], v["A production reused"], v[best_base]
        crit = {
            "1_skill": {"pass": (l22["pr_auc"] - b22["pr_auc"] >= 0.02) and boot["validation_2022"]["ci95"][0] > 0,
                        "best_baseline": best_base, "pr_auc_L": l22["pr_auc"], "pr_auc_best_baseline": b22["pr_auc"],
                        "difference": round(l22["pr_auc"] - b22["pr_auc"], 3), "bootstrap": boot["validation_2022"]},
            "2_probability_quality": {"pass": l22["brier"] <= b22["brier"] + 0.002, "brier_L": l22["brier"], "brier_best_baseline": b22["brier"]},
            "3_operating_cost": {"pass": (l22["at_cutoff"]["recall"] or 0) >= (a22["at_cutoff"]["recall"] or 0) + 0.05,
                                 "false_alarm_rate_2022": round(far, 4), "recall_L": l22["at_cutoff"]["recall"], "recall_A": a22["at_cutoff"]["recall"]},
            "4_spatial": {"pass": lodo["_mean"]["L candidate"] >= max(lodo["_mean"]["D persistence"], lodo["_mean"]["E climatology"]), **lodo["_mean"]},
        }
        h2 = {"new_since_issue_floods_2022": l22["subsets"]["new_since_issue"]["floods"],
              "recall_L": l22["subsets"]["new_since_issue"]["recall"], "recall_A": a22["subsets"]["new_since_issue"]["recall"]}
        h2["holds"] = (h2["recall_L"] or 0) >= (h2["recall_A"] or 0) + 0.10

        leads[str(k)] = {"periods": periods, "matched_false_alarm_rate_2022": round(far, 4), "cutoffs": {n: round(c, 5) for n, c in cuts.items()},
                         "best_baseline_2022": best_base, "bootstrap_L_minus_best_baseline": boot,
                         "calibration": {"L candidate": {"method": l_method, "cv_brier_2022": l_cv}, "C rain-only": c_method, "ablation": n_method},
                         "candidate_settings": {"max_depth": L["params"]["max_depth"], "min_child_weight": L["params"]["min_child_weight"], "rounds": L["rounds"]},
                         "fit_seconds": fit_seconds, "leave_one_division_out_2022": lodo, "criteria": crit,
                         "meets_all_criteria": all(c["pass"] for c in crit.values()), "h2_new_since_issue": h2}
        print(k, {n: periods["validation_2022"]["models"][n]["pr_auc"] for n in models}, "criteria", {c: x["pass"] for c, x in crit.items()}, flush=True)

        if k == PRIMARY:
            candidate_3 = (L, l_method)
            vals = {}
            for s in R.SEEDS:
                p = R.raw(R.fit_fixed(X, y, names, fit_m, {**L["params"], "seed": s}, L["rounds"]), X, names)
                vals[s] = {pn: R.pr_auc(y[mask(yrs)], p[mask(yrs)]) for pn, yrs in R.PERIODS.items()}
            seeds = {"by_seed": vals, **{f"{pn}_mean_sd": [round(float(np.mean([x[pn] for x in vals.values()])), 3),
                                                          round(float(np.std([x[pn] for x in vals.values()])), 3)] for pn in R.PERIODS}}

    L, l_method = candidate_3
    CAND_DIR.mkdir(parents=True, exist_ok=True)
    L["booster"].save_model(str(CAND_DIR / "model.json"))
    cand_sha = hashlib.sha256((CAND_DIR / "model.json").read_bytes()).hexdigest()
    (CAND_DIR / "meta.json").write_text(json.dumps({
        "status": "EXPERIMENTAL research candidate - not used by the platform", "lead_days": PRIMARY, "model_file_sha256": cand_sha,
        "features": names, "params": L["params"], "rounds": L["rounds"], "option": chosen_opt, "calibration_method": l_method,
        "protocol_sha256": protocol_sha}, indent=1) + "\n")

    qualifies = leads[str(PRIMARY)]["meets_all_criteria"]
    result = {
        "protocol_file": str(PROTOCOL.relative_to(BACKEND)), "protocol_sha256": protocol_sha,
        "production_model_sha256": prod_sha, "production_model_version": meta["model_version"],
        "candidate": {"lead_days": PRIMARY, "model_file": str((CAND_DIR / "model.json").relative_to(BACKEND)), "sha256": cand_sha,
                      "features": names, "option": chosen_opt},
        "selection": selection,
        "eligible_rows": {p: int(mask(yrs).sum()) for p, yrs in R.PERIODS.items()},
        "dropped_rows_by_year": dropped,
        "dropped_rows_note": "Rows whose inputs at the longest lead (7 days) lack complete rain; the same rows are dropped for every lead and model.",
        "leads": leads,
        "seed_reproducibility_lead_3": seeds,
        "qualifies_for_shadow_run_proposal": qualifies,
        "compute": {"xgboost": xgboost.__version__, "cuda_in_build": bool(xgboost.build_info().get("USE_CUDA")),
                    "total_seconds": round(time.perf_counter() - t_start, 1), "peak_memory_mb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)},
        "decision": ("The lead-3 candidate meets every predeclared 2022 criterion: it may be proposed for a silent shadow run. No alerts, no promotion."
                     if qualifies else "The lead-3 candidate does not meet the predeclared 2022 criteria. Production is unchanged."),
    }
    OUT.write_text(json.dumps(result, indent=1) + "\n")
    print(json.dumps({"qualifies": qualifies, "decision": result["decision"]}, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
