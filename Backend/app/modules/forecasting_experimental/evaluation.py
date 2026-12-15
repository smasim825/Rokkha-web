"""Metrics, baselines, eligibility checks. Pure functions."""

import math

import numpy as np


def mae(y, p):
    y, p = np.asarray(y, float), np.asarray(p, float)
    return float(np.mean(np.abs(y - p))) if len(y) else float("nan")


def rmse(y, p):
    y, p = np.asarray(y, float), np.asarray(p, float)
    return float(math.sqrt(np.mean((y - p) ** 2))) if len(y) else float("nan")


def persistence_prediction(rows):
    """Baseline: the target day's discharge equals the last known day's discharge (log change 0)."""
    return np.array([r["q_last"] for r in rows], float)


def trend_prediction(rows):
    """Stronger baseline than persistence: repeat the last observed 1-day log change for every day of the horizon."""
    out = []
    for r in rows:
        d = r["dlog_q_1d"]
        out.append(r["q_last"] * math.exp(r["horizon_days"] * d) if d == d else r["q_last"])
    return np.array(out, float)


def model_prediction(rows, predicted_dlog):
    return np.array([r["q_last"] * math.exp(d) for r, d in zip(rows, predicted_dlog)], float)


def scores(rows, prediction):
    y = np.array([r["q_target"] for r in rows], float)
    base = persistence_prediction(rows)
    return {"n": len(rows), "mae": mae(y, prediction), "rmse": rmse(y, prediction),
            "persistence_mae": mae(y, base), "persistence_rmse": rmse(y, base),
            "mae_change_vs_persistence": (mae(y, prediction) - mae(y, base)) / mae(y, base) if len(rows) else None}


def relative_mae(rows, prediction):
    """Mean absolute error as a share of the mean observed flow, so rivers of different size can be compared."""
    y = np.array([r["q_target"] for r in rows], float)
    return float(np.mean(np.abs(y - prediction)) / np.mean(y)) if len(y) else float("nan")


def block_bootstrap_ci(rows, prediction, metric=mae, block_days=14, repeats=400, seed=7):
    """95 % interval of the model-minus-persistence error, resampling blocks of consecutive issue days."""
    rng = np.random.default_rng(seed)
    y = np.array([r["q_target"] for r in rows], float)
    base = persistence_prediction(rows)
    keys = np.array([r["issue_date"].toordinal() // block_days for r in rows])
    groups = {k: np.flatnonzero(keys == k) for k in np.unique(keys)}
    names = list(groups)
    diffs = []
    for _ in range(repeats):
        pick = np.concatenate([groups[names[i]] for i in rng.integers(0, len(names), len(names))])
        diffs.append(metric(y[pick], prediction[pick]) - metric(y[pick], base[pick]))
    return [float(np.percentile(diffs, 2.5)), float(np.percentile(diffs, 97.5))]


def lstm_eligibility(series_count: int, usable_days_per_series: int, missing_share: float, independent_series: int) -> dict:
    """A deliberately strict check. An LSTM is only worth trying with many independent, continuous series."""
    reasons = []
    if independent_series < 30:
        reasons.append(f"only {independent_series} independent series (rivers are correlated), fewer than 30")
    if usable_days_per_series < 5000:
        reasons.append(f"{usable_days_per_series} usable days per series, fewer than 5000")
    if missing_share > 0.05:
        reasons.append(f"{missing_share:.1%} missing, more than 5 %")
    if series_count < 20:
        reasons.append(f"{series_count} series in total, fewer than 20")
    return {"eligible": not reasons, "reasons": reasons}
