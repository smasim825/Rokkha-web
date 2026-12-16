"""M05: does archived forecast rainfall add skill beyond the M04 lead-time model? (LOCAL, EXPLORATORY, research only)

Protocol: data/ml/experiments/m05_protocol.json (hash recorded in the result). Archive: m05_archive.py.
Nothing here trains or alters a production artefact; the production model file is only hashed and (for model A) scored.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import resource
import sys
import time
from collections import defaultdict
from datetime import date, datetime, time as dtime, timedelta
from pathlib import Path

import numpy as np
import xgboost
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score
from sklearn.preprocessing import StandardScaler

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import m04_lead_time as M  # noqa: E402
from m05_archive import COLLECTION, local_db  # noqa: E402

R, F, train = M.R, M.F, M.train
EXP = R.EXP
PROTOCOL = EXP / "m05_protocol.json"
OUT = EXP / "m05_forecast_rain.json"
LEADS = (1, 3, 5)           # 7 would need previous_day8, which the archive does not have
PRIMARY = 3
MAX_OFFSET = 7
YEARS = (2024, 2025)
WATCH_A = M.WATCH_A
FORECAST_NAMES = ["f_total", "f_two_day", "f_peak_hour"]


# ------------------------------------------------------------------ temporal alignment (tested in tests/test_m05_forecast_rain.py)

class LeakageError(ValueError):
    """A forecast run that could have been issued at or after the prediction's issue time."""


def issue_time(target: date, k: int) -> datetime:
    """00:00 UTC on day T-k: the information cut-off, as in M04."""
    return datetime.combine(target - timedelta(days=k), dtime(0))


def latest_run(valid_day: date, hour: int, offset: int) -> datetime:
    """previous_dayN is 'predicted N x 24 h before valid time': the run was issued no later than this."""
    return datetime.combine(valid_day, dtime(hour)) - timedelta(hours=24 * offset)


def check_alignment(valid_day: date, offset: int, issue: datetime) -> None:
    for hour in range(24):
        if latest_run(valid_day, hour, offset) >= issue:
            raise LeakageError(f"offset {offset} for {valid_day} hour {hour} may be issued at {latest_run(valid_day, hour, offset)}, "
                               f"not before the issue time {issue}")


def forecast_features(fc: dict, pcode: str, target: date, k: int, extra: int = 0):
    """Forecast inputs for target day T at lead k, or None when the archive lacks them (never zero-filled).

    Day T uses offset k+1+extra, day T-1 uses offset k+2+extra: every run is earlier than 00:00 UTC on T-k.
    extra=1 is the conservative sensitivity variant (a whole further day older).
    """
    issue = issue_time(target, k)
    o_t, o_p = k + 1 + extra, k + 2 + extra
    check_alignment(target, o_t, issue)
    check_alignment(target - timedelta(days=1), o_p, issue)
    if o_t > MAX_OFFSET:
        return None
    today = fc.get((pcode, target, o_t))
    if today is None or any(v is None for v in today):
        return None
    out = {"f_total": float(np.log1p(sum(today))), "f_peak_hour": float(np.log1p(max(today)))}
    prev = fc.get((pcode, target - timedelta(days=1), o_p)) if o_p <= MAX_OFFSET else None
    out["f_two_day"] = None if prev is None or any(v is None for v in prev) else float(np.log1p(sum(today) + sum(prev)))
    return out


def load_forecasts(db):
    """{(pcode, valid_date, offset): [24 hourly mm or None]} from the isolated local collection."""
    fc = {}
    for d in db[COLLECTION].find({}, {"_id": 0, "district_pcode": 1, "valid_date": 1, "offset_days": 1, "hourly_mm": 1}):
        fc[(d["district_pcode"], d["valid_date"].date(), d["offset_days"])] = d["hourly_mm"]
    return fc


# ------------------------------------------------------------------ helpers

def logit(p):
    p = np.clip(np.asarray(p, dtype=float), 1e-4, 1 - 1e-4)
    return np.log(p / (1 - p))


def fit_logistic(X, y):
    scaler = StandardScaler().fit(X)
    model = LogisticRegression(C=1.0, max_iter=2000).fit(scaler.transform(X), y)
    return lambda Z: model.predict_proba(scaler.transform(Z))[:, 1], {"coef": [round(float(c), 3) for c in model.coef_[0]], "intercept": round(float(model.intercept_[0]), 3)}


def crossfit(X, y, groups, folds=5, seed=3):
    """Out-of-fold probabilities on the fitting year (folds grouped by district)."""
    rng = np.random.default_rng(seed)
    keys = sorted(set(groups))
    rng.shuffle(keys)
    fold_of = {g: i % folds for i, g in enumerate(keys)}
    f = np.array([fold_of[g] for g in groups])
    out = np.zeros(len(y))
    for i in range(folds):
        predict, _ = fit_logistic(X[f != i], y[f != i])
        out[f == i] = predict(X[f == i])
    return out


def recall_diff_ci(y, p0, c0, p1, c1, groups, rounds=1000, seed=11):
    """95% interval of recall(model 1 at c1) - recall(model 0 at c0), resampling whole districts."""
    rng = np.random.default_rng(seed)
    by = defaultdict(list)
    for i, g in enumerate(groups):
        by[g].append(i)
    keys = list(by)
    diffs = []
    for _ in range(rounds):
        idx = np.concatenate([by[keys[j]] for j in rng.integers(0, len(keys), len(keys))])
        pos = idx[y[idx] == 1]
        if len(pos) >= 5:
            diffs.append(float((p1[pos] >= c1).mean() - (p0[pos] >= c0).mean()))
    d = np.array(diffs)
    return {"mean": round(float(d.mean()), 3), "ci95": [round(float(np.percentile(d, 2.5)), 3), round(float(np.percentile(d, 97.5)), 3)], "resamples": int(len(d))}


def pr(y, p):
    return round(float(average_precision_score(y, p)), 3) if y.sum() >= train.MIN_FLOODS_FOR_A_SCORE else None


def forecast_quality(fc, rain, static):
    """Data validation only (not a flood result): forecast daily rain vs ERA5 daily rain, per offset."""
    by = defaultdict(lambda: ([], []))
    for (pcode, day, offset), hours in fc.items():
        if any(v is None for v in hours):
            continue
        obs = rain.get(static[pcode]["rain_site_id"], {}).get(day)
        if obs is None:
            continue
        by[offset][0].append(sum(hours))
        by[offset][1].append(obs)
    out = {}
    for offset, (f, o) in sorted(by.items()):
        f, o = np.array(f), np.array(o)
        out[str(offset)] = {"days": int(len(f)), "correlation": round(float(np.corrcoef(f, o)[0, 1]), 3),
                            "mean_absolute_error_mm": round(float(np.abs(f - o).mean()), 2),
                            "bias_mm": round(float((f - o).mean()), 2),
                            "forecast_mean_mm": round(float(f.mean()), 2), "era5_mean_mm": round(float(o.mean()), 2)}
    return out


# ------------------------------------------------------------------ one lead, one direction

def evaluate_direction(ctx, fit_year, test_year):
    y, g, years, kinds, fs, division = ctx["y"], ctx["groups"], ctx["years"], ctx["kinds"], ctx["fs"], ctx["division"]
    fit, test = years == fit_year, years == test_year
    S = ctx["scores"]
    far = float((S["A"][fit & (y == 0)] >= WATCH_A).mean())

    z = logit(S["L"])
    base_X = z.reshape(-1, 1)
    fc_X = np.column_stack([ctx["feat"][n] for n in FORECAST_NAMES])
    ceil_X = np.column_stack([ctx["ceiling"][n] for n in ("f_total", "f_two_day")])
    cons_X = np.column_stack([ctx["conservative"][n] for n in ("f_total", "f_peak_hour")])
    specs = {"B0": base_X, "B1": np.column_stack([base_X, fc_X]), "C_fc": fc_X,
             "B1_conservative": np.column_stack([base_X, cons_X]), "ceiling_not_a_forecast": np.column_stack([base_X, ceil_X])}

    scores, cut, weights = {k: S[k] for k in ("L", "A", "D", "E", "C_observed_rain")}, {}, {}
    for name, X in specs.items():
        predict, weights[name] = fit_logistic(X[fit], y[fit])
        scores[name] = predict(X)
        oof = crossfit(X[fit], y[fit], g[fit])
        cut[name] = M.matched_cut(y[fit], oof, far)
    cut["A"] = WATCH_A
    for name in ("L", "D", "E", "C_observed_rain"):
        cut[name] = M.matched_cut(y[fit], scores[name][fit], far)

    out = {"fit_year": fit_year, "test_year": test_year, "false_alarm_rate_matched_on_fit_year": round(far, 4),
           "weights": weights, "cutoffs": {k: round(v, 5) for k, v in cut.items()},
           "test": {"rows": int(test.sum()), "floods": int(y[test].sum()), "new_since_issue": int((test & (kinds == "new_since_issue")).sum()),
                    "visible_at_issue": int((test & (kinds == "visible_at_issue")).sum()), "models": {}}}
    for name, p in scores.items():
        r = M.report(y, p, cut[name], test, kinds, fs)
        r["ece"] = R.ece(y[test], p[test])
        out["test"]["models"][name] = r
    out["test"]["bootstrap_pr_auc_B1_minus_B0"] = R.block_bootstrap_diff(y[test], scores["B0"][test], scores["B1"][test], g[test])
    out["test"]["bootstrap_pr_auc_B1_minus_D"] = R.block_bootstrap_diff(y[test], scores["D"][test], scores["B1"][test], g[test])
    out["test"]["bootstrap_recall_B1_minus_B0"] = recall_diff_ci(y[test], scores["B0"][test], cut["B0"], scores["B1"][test], cut["B1"], g[test])
    em = test & (kinds == "new_since_issue")
    out["test"]["bootstrap_recall_new_B1_minus_B0"] = recall_diff_ci(np.where(em, y, 0), scores["B0"], cut["B0"], scores["B1"], cut["B1"], np.where(test, g, "_"))
    divisions = {}
    for dv in sorted(set(division)):
        m = test & (division == dv)
        if y[m].sum() >= 5:
            divisions[dv] = {"floods": int(y[m].sum()), "rows": int(m.sum()),
                             **{n: pr(y[m], scores[n][m]) for n in ("L", "B0", "B1", "D")}}
        else:
            divisions[dv] = {"floods": int(y[m].sum()), "note": "fewer than 5 floods: not scored"}
    out["test"]["by_division"] = divisions
    return out


# ------------------------------------------------------------------ main

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--leads", default=",".join(map(str, LEADS)))
    args = ap.parse_args()
    leads = tuple(int(x) for x in args.leads.split(","))
    t_start = time.perf_counter()

    protocol_sha = hashlib.sha256(PROTOCOL.read_bytes()).hexdigest()
    prod_file = R.MODEL_DIR / "flood_model.json"
    prod_sha = hashlib.sha256(prod_file.read_bytes()).hexdigest()
    assert prod_sha.startswith("dc6e76c9db88e0dd"), "production model changed: stop"
    meta = json.loads((R.MODEL_DIR / "flood_model.meta.json").read_text())
    assert meta["alert_thresholds"]["watch"] == WATCH_A
    m04 = json.loads(M.OUT.read_text())

    src = M.sources()
    rain, _, static, obs = src[0], src[1], src[2], src[3]
    daily = rain
    base, _ = M.eligible(F.read_rows(), *src[:4])
    y = np.array([int(r["label"]) for r in base])
    groups = np.array([r["pcode"] for r in base])
    division = np.array([r["division"] for r in base])
    fs = np.array([float(r["flooded_share"]) for r in base])
    years = np.array([r["_year"] for r in base])
    mask = lambda yrs: np.isin(years, yrs)  # noqa: E731
    inner_fit, fit_m, val_m = mask(R.INNER_FIT), mask(R.FIT), mask((2022,))

    db = local_db()
    fc = load_forecasts(db)
    print("forecast values loaded:", len(fc), flush=True)

    # candidate settings exactly as M04 chose them
    names = m04["candidate"]["features"]
    ratio = float((y[inner_fit] == 0).sum() / max(1, y[inner_fit].sum()))
    extra = M.option_extra(m04["candidate"]["option"], names, ratio)
    prod = xgboost.Booster()
    prod.load_model(str(prod_file))
    clim_fn = train.climatology(groups[fit_m], np.array([r["_date"].month for r in base])[fit_m], y[fit_m])
    e_score = clim_fn(groups, [r["_date"].month for r in base])
    rain_names = F.RAIN + ["month"]

    result_leads, reproduction = {}, {}
    for k in leads:
        rows, _ = M.prepare(base, k, src, daily)
        kinds = np.array([r["_kind"] or "" for r in rows])
        X = R.arrays(rows, names)
        L = R.fit_grid(X, y, names, fit_m, val_m, extra=extra)
        l_raw = R.raw(L["booster"], X, names)
        _, _, l_fn = M.calibrate_choice(y, l_raw, groups, val_m)
        Xc = R.arrays(rows, rain_names)
        C = R.fit_grid(Xc, y, rain_names, fit_m, val_m)
        _, _, c_fn = M.calibrate_choice(y, R.raw(C["booster"], Xc, rain_names), groups, val_m)
        Xa = np.array([[r["_f"]["month_issue"] if n == "month" else r["_f"][n] for n in F.PRODUCTION] for r in rows], dtype=float)
        a_k = train.calibrate(prod.predict(R.dm(Xa, F.PRODUCTION)), meta["calibration"])
        d_k = np.nan_to_num(np.array([r["_f"]["last_flooded_share"] for r in rows]), nan=0.0)
        S = {"L": l_fn(l_raw), "A": a_k, "D": d_k, "E": e_score, "C_observed_rain": c_fn(R.raw(C["booster"], Xc, rain_names))}

        # the published M04 numbers must be reproduced before anything new is trusted
        pub = m04["leads"][str(k)]["periods"]
        repro = {}
        for pname, yrs in R.PERIODS.items():
            pm = mask(yrs)
            repro[pname] = {"M05_refit": pr(y[pm], S["L"][pm]), "M04_published": pub[pname]["models"]["L candidate"]["pr_auc"]}
            assert abs(repro[pname]["M05_refit"] - repro[pname]["M04_published"]) <= 0.002, (k, pname, repro[pname])
        reproduction[str(k)] = repro

        # forecast features, strictly aligned; ERA5 ceiling features for the diagnostic
        feat = {n: np.full(len(rows), np.nan) for n in FORECAST_NAMES}
        cons = {n: np.full(len(rows), np.nan) for n in ("f_total", "f_peak_hour")}
        ceil = {n: np.full(len(rows), np.nan) for n in ("f_total", "f_two_day")}
        for i, r in enumerate(rows):
            t = r["_target"]
            f = forecast_features(fc, r["pcode"], t, k)
            if f and f["f_two_day"] is not None:
                for n in FORECAST_NAMES:
                    feat[n][i] = f[n]
            c = forecast_features(fc, r["pcode"], t, k, extra=1)
            if c:
                for n in cons:
                    cons[n][i] = c[n]
            site = static[r["pcode"]]["rain_site_id"]
            today, prev = rain.get(site, {}).get(t), rain.get(site, {}).get(t - timedelta(days=1))
            if today is not None and prev is not None:
                ceil["f_total"][i], ceil["f_two_day"][i] = np.log1p(today), np.log1p(today + prev)
        covered = np.ones(len(rows), dtype=bool)
        for arr in (*feat.values(), *cons.values(), *ceil.values()):
            covered &= ~np.isnan(arr)
        in_years = np.isin(years, YEARS)
        coverage = {str(yr): {"eligible_rows": int((years == yr).sum()), "with_forecast_features": int(((years == yr) & covered).sum()),
                              "share": round(float(((years == yr) & covered).sum() / max(1, (years == yr).sum())), 4)} for yr in YEARS}

        keep = in_years & covered
        sub = lambda a: a[keep]  # noqa: E731
        ctx = {"y": sub(y), "groups": sub(groups), "years": sub(years), "kinds": sub(kinds), "fs": sub(fs), "division": sub(division),
               "scores": {n: sub(s) for n, s in S.items()},
               "feat": {n: sub(a) for n, a in feat.items()}, "conservative": {n: sub(a) for n, a in cons.items()}, "ceiling": {n: sub(a) for n, a in ceil.items()}}
        directions = {"primary_fit_2024_test_2025": evaluate_direction(ctx, 2024, 2025),
                      "swap_fit_2025_test_2024": evaluate_direction(ctx, 2025, 2024)}
        floors = {str(yr): {"floods": int(ctx["y"][ctx["years"] == yr].sum()),
                            "new_since_issue": int(((ctx["years"] == yr) & (ctx["kinds"] == "new_since_issue")).sum())} for yr in YEARS}
        result_leads[str(k)] = {"coverage": coverage, "evidence": floors, "directions": directions}
        p = directions["primary_fit_2024_test_2025"]["test"]["models"]
        print(k, "PR-AUC 2025:", {n: p[n]["pr_auc"] for n in p}, flush=True)

    # ---- decision (rules fixed in the protocol)
    lead = result_leads[str(PRIMARY)]
    pr_dir = lead["directions"]["primary_fit_2024_test_2025"]["test"]
    sw_dir = lead["directions"]["swap_fit_2025_test_2024"]["test"]
    d_primary = round(pr_dir["models"]["B1"]["pr_auc"] - pr_dir["models"]["B0"]["pr_auc"], 3)
    d_swap = round(sw_dir["models"]["B1"]["pr_auc"] - sw_dir["models"]["B0"]["pr_auc"], 3)
    boot = pr_dir["bootstrap_pr_auc_B1_minus_B0"]
    recall0, recall1 = pr_dir["models"]["B0"]["at_cutoff"]["recall"], pr_dir["models"]["B1"]["at_cutoff"]["recall"]
    new0, new1 = pr_dir["models"]["B0"]["subsets"]["new_since_issue"]["recall"], pr_dir["models"]["B1"]["subsets"]["new_since_issue"]["recall"]
    crit = {
        "1_skill": {"pass": d_primary >= 0.03 and boot["ci95"][0] > 0, "difference": d_primary, "bootstrap": boot},
        "2_probability_quality": {"pass": pr_dir["models"]["B1"]["brier"] <= pr_dir["models"]["B0"]["brier"] + 0.002,
                                  "brier_B1": pr_dir["models"]["B1"]["brier"], "brier_B0": pr_dir["models"]["B0"]["brier"]},
        "3_operating_cost": {"pass": (recall1 or 0) >= (recall0 or 0) + 0.05 and (new1 or 0) >= (new0 or 0),
                             "recall_B1": recall1, "recall_B0": recall0, "new_recall_B1": new1, "new_recall_B0": new0,
                             "recall_difference_bootstrap": pr_dir["bootstrap_recall_B1_minus_B0"]},
        "4_replication": {"pass": d_swap >= 0.01, "difference_swap": d_swap},
    }
    floor_ok = all(lead["evidence"][str(yr)]["floods"] >= 30 and lead["evidence"][str(yr)]["new_since_issue"] >= 30 and lead["coverage"][str(yr)]["share"] >= 0.90 for yr in YEARS)
    if not floor_ok:
        outcome = "D"
    elif all(c["pass"] for c in crit.values()):
        outcome = "A"
    elif (d_primary >= 0.01 and d_swap >= 0.01) or boot["ci95"][0] > 0:
        outcome = "B"
    else:
        outcome = "C"
    names_out = {"A": "Forecast rainfall materially improves lead-time forecasting (exploratory; shadow-run proposal only).",
                 "B": "Forecast rainfall gives a small but insufficient improvement.",
                 "C": "Forecast rainfall does not give meaningful additional predictive skill.",
                 "D": "The archive is insufficient to reach a defensible conclusion."}
    result = {
        "protocol_file": str(PROTOCOL.relative_to(R.BACKEND)), "protocol_sha256": protocol_sha,
        "production_model_sha256": prod_sha, "production_model_version": meta["model_version"],
        "classification": "EXPLORATORY: two archived seasons, one fitting year and one held-out year; not production-grade validation.",
        "archive": {"collection": COLLECTION, "model": "ecmwf_ifs025", "forecast_values_loaded": len(fc), "offsets_days": [2, 3, 4, 5, 6, 7],
                    "initialisation_time_available": False, "operational_backtest_possible": False},
        "reproduction_of_m04": reproduction,
        "forecast_quality_vs_era5": forecast_quality(fc, rain, static),
        "leads": result_leads, "primary_lead": PRIMARY,
        "lead_7": "not testable: it would need previous_day8, which the archive does not have",
        "criteria_lead_3": crit, "evidence_floor_met": floor_ok, "outcome": outcome, "decision": names_out[outcome],
        "compute": {"xgboost": xgboost.__version__, "total_seconds": round(time.perf_counter() - t_start, 1),
                    "peak_memory_mb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1)},
    }
    OUT.write_text(json.dumps(result, indent=1) + "\n")
    print(json.dumps({"outcome": outcome, "decision": names_out[outcome], "criteria": {c: x["pass"] for c, x in crit.items()}}, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
