"""
Leakage-safe dataset for a modelled-discharge forecast.

Definitions (all dates are UTC days; daily values are 00:00-24:00 UTC means or totals):

    issue_date D       the forecast is issued at 00:00 UTC on day D
    known days         days <= D-1 (a daily value is only complete after its day ends)
    horizon h          1, 2 or 3 days; target day T = D-1+h  (24 h, 48 h, 72 h after the last known day)
    target             modelled discharge of day T at the same cell (GloFAS reanalysis, m3/s)
    last value         discharge of day D-1 (the persistence forecast)

Features may only use days <= D-1. Rainfall FORECASTS are not used at all: no archive of rainfall-forecast
vintages exists, so what was known at issue time cannot be reconstructed (see data/forecasting/DATA_READINESS.md).
ERA5 rain for days > D-1 is never read.

The label of a row is the log change  log(Q_T) - log(Q_{D-1}), so persistence is exactly "change = 0".
"""

import math
from datetime import date, timedelta

import numpy as np

HORIZONS = (1, 2, 3)
RAIN_WINDOWS = (1, 3, 7, 14, 30)
DISCHARGE_LAGS = (1, 3, 7)
FEATURES = (
    ["log_q_last"]
    + [f"dlog_q_{k}d" for k in DISCHARGE_LAGS]
    + ["q_vs_30d_mean"]
    + [f"rain_{w}d" for w in RAIN_WINDOWS]
    + ["upstream_log_q_last", "upstream_dlog_q_3d", "doy_sin", "doy_cos"]
)


def _log(v):
    return math.log(v) if v is not None and v > 0 else None


def known_value(series: dict, day: date, issue: date):
    """A value, but only if its day is already complete at the issue date. This is the single leakage gate."""
    if day >= issue:
        raise ValueError(f"leak: {day} is not known at issue date {issue}")
    return series.get(day)


def feature_row(site: str, issue: date, discharge: dict, rain: dict, immediate_upstream: list[str]) -> dict | None:
    """Features for one site and issue date, from days < issue only. None when the last discharge is missing."""
    q = discharge[site]
    last_day = issue - timedelta(days=1)
    q_last = known_value(q, last_day, issue)
    if q_last is None or q_last <= 0:
        return None
    row = {"log_q_last": math.log(q_last)}
    for k in DISCHARGE_LAGS:
        past = known_value(q, issue - timedelta(days=1 + k), issue)
        row[f"dlog_q_{k}d"] = math.log(q_last) - _log(past) if _log(past) is not None else np.nan
    window = [known_value(q, issue - timedelta(days=1 + i), issue) for i in range(30)]
    window = [v for v in window if v is not None]
    row["q_vs_30d_mean"] = q_last / (sum(window) / len(window)) if len(window) >= 25 else np.nan
    rs = rain.get(site, {})
    for w in RAIN_WINDOWS:
        days = [known_value(rs, issue - timedelta(days=1 + i), issue) for i in range(w)]
        row[f"rain_{w}d"] = sum(days) if all(v is not None for v in days) else np.nan
    ups = [(discharge[u], u) for u in immediate_upstream if u in discharge]
    last_u = [known_value(s, last_day, issue) for s, _ in ups]
    past_u = [known_value(s, issue - timedelta(days=4), issue) for s, _ in ups]
    if ups and all(v and v > 0 for v in last_u):
        row["upstream_log_q_last"] = math.log(sum(last_u))
        row["upstream_dlog_q_3d"] = (math.log(sum(last_u)) - math.log(sum(past_u))) if all(v and v > 0 for v in past_u) else np.nan
    else:
        row["upstream_log_q_last"] = row["upstream_dlog_q_3d"] = np.nan
    doy = issue.timetuple().tm_yday
    row["doy_sin"], row["doy_cos"] = math.sin(2 * math.pi * doy / 365.25), math.cos(2 * math.pi * doy / 365.25)
    return row


def immediate_upstream(station_links: list[dict]) -> dict[str, list[str]]:
    """Stations directly upstream of each station: listed upstream and with no other listed upstream station below them.
    Comes from the CANDIDATE ordering in data/hydro (HydroRIVERS NEXT_DOWN between candidate reaches)."""
    result = {}
    for s in station_links:
        ups = s.get("other_stations_upstream", [])
        down_of = {u["site_id"]: set(u.get("other_stations_downstream", [])) for u in station_links}
        result[s["site_id"]] = [u for u in ups if not (down_of.get(u, set()) & (set(ups) - {u}))]
    return result


def build_rows(discharge: dict, rain: dict, upstream: dict, issue_dates, season=(3, 11)) -> list[dict]:
    """
    One row per (site, issue date, horizon). Rows need: a known last discharge, a known target discharge.
    `season` keeps only issue dates in these months because stored ERA5 rain exists for March-November only.
    """
    rows = []
    for site in discharge:
        for issue in issue_dates:
            if not season[0] <= issue.month <= season[1]:
                continue
            features = feature_row(site, issue, discharge, rain, upstream.get(site, []))
            if features is None:
                continue
            for h in HORIZONS:
                target_day = issue - timedelta(days=1) + timedelta(days=h)
                q_target = discharge[site].get(target_day)             # the label: allowed to be in the future
                if q_target is None or q_target <= 0:
                    continue
                rows.append({"site": site, "issue_date": issue, "horizon_days": h, "target_date": target_day,
                             "q_last": discharge[site][issue - timedelta(days=1)], "q_target": q_target,
                             "y_dlog": math.log(q_target) - features["log_q_last"], **features})
    return rows


def chronological_split(rows: list[dict], train_end: date, validation_end: date) -> dict[str, list[dict]]:
    """
    Split by TARGET date, so no training label lies after a validation/test issue date:
    train needs target <= train_end; validation train_end < issue and target <= validation_end; test: issue > validation_end.
    Rows that straddle a boundary are dropped, not reassigned.
    """
    out = {"train": [], "validation": [], "test": []}
    for r in rows:
        if r["target_date"] <= train_end:
            out["train"].append(r)
        elif r["issue_date"] > train_end and r["target_date"] <= validation_end:
            out["validation"].append(r)
        elif r["issue_date"] > validation_end:
            out["test"].append(r)
    return out
