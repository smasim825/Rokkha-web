"""What a district's rain number really represents.

Each district's model rain input is ONE ERA5 cell (0.25 degree, about 28 km) read at one point, not a district-wide
measurement. A district covers a median of about 3 such cells and the point's cell covers a median of 27% of its area
(data/ml/rain_cell_weights.json, built by scripts/geospatial/rain_cells.py). This module:

  * aggregates cells into an area-weighted district mean with an explicit missing-data rule (any missing cell means NO mean, never zero),
  * states what the delivered single point represents, per district, so the API and the interface never call it district rain,
  * reports how far the point is from the area-weighted mean when that was measured (data/ml/rain_representativeness.json).

Nothing here changes a model input. Pure functions; files are read once and cached.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

ML = Path(__file__).resolve().parents[3] / "data" / "ml"
WEIGHTS_FILE = ML / "rain_cell_weights.json"
REPORT_FILE = ML / "rain_representativeness.json"


def area_weighted_mean(values: dict[str, float | None], weights: dict[str, float]) -> float | None:
    """Area-weighted mean over the district's cells.

    Weights are renormalised, so they need not sum to one (cells below the share limit were dropped). If ANY cell has no
    value the district has no mean that day: a missing cell is never counted as zero rain and never silently skipped.
    Negative or non-finite values, empty input or non-positive weights give None."""

    if not weights or set(values) != set(weights):
        return None
    total = 0.0
    acc = 0.0
    for key, w in weights.items():
        v = values.get(key)
        if v is None or w is None or w <= 0 or not isinstance(v, (int, float)) or v != v or v < 0 or v == float("inf"):
            return None
        total += w
        acc += w * v
    return acc / total if total > 0 else None


def heavy_rain_agreement(point: list[float], district_mean: list[float], threshold_mm: float) -> dict:
    """Of the days the district mean reached `threshold_mm`, how many did the single point also reach?"""

    days = [(p, m) for p, m in zip(point, district_mean) if m >= threshold_mm]
    hit = sum(1 for p, _ in days if p >= threshold_mm)
    return {"threshold_mm": threshold_mm, "district_mean_days": len(days), "point_also_reached": hit,
            "share": None if not days else round(hit / len(days), 3)}


@lru_cache(maxsize=1)
def _weights() -> dict | None:
    try:
        return {d["pcode"]: d for d in json.loads(WEIGHTS_FILE.read_text(encoding="utf-8"))["districts"]}
    except (OSError, ValueError, KeyError):
        return None


@lru_cache(maxsize=1)
def _report() -> dict | None:
    try:
        return json.loads(REPORT_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def reload() -> None:
    _weights.cache_clear()
    _report.cache_clear()


def sampling_for(pcode: str) -> dict:
    """What the district's rain input represents. Always returns the truthful statement; numbers are None when not built."""

    w = (_weights() or {}).get(pcode)
    statement = ("One ERA5 grid cell read at a single point near the district centre. It is not a district-wide measurement, "
                 "and ERA5 cannot show rain variation inside a 0.25 degree cell.")

    if w is None:
        return {"method": "single_point_era5_cell", "statement": statement, "available": False,
                "point_cell_share_of_area": None, "cells_covering_district": None, "measured": None}

    result = {
        "method": "single_point_era5_cell", "statement": statement, "available": True,
        "resolution_deg": 0.25,
        "point_cell_share_of_area": w["rain_point_cell"]["share_of_district_area"],
        "cells_covering_district": len(w["cells"]),
        "cells_below_5pct_ignored": w["cells_below_5pct_ignored"],
        "point_inside_district": w["rain_point"]["inside_district"],
        "measured": None,
    }

    report = _report()
    row = next((r for r in (report or {}).get("districts", []) if r["pcode"] == pcode and "correlation_daily" in r), None)
    if row:
        result["measured"] = {
            "season": report["season"], "days_compared": row["days_compared"], "correlation_daily": row["correlation_daily"],
            "mae_daily_mm": row["mae_daily_mm"], "mae_3day_mm": row["mae_3day_mm"], "bias_mm": row["bias_mm"],
            "heavy_50": row["heavy_50"], "median_cell_spread_mm": row["median_spread_mm"],
            "note": "Compared with the area-weighted mean of the district's ERA5 cells over one monsoon season; descriptive only.",
        }
    return result


def overview() -> dict | None:
    data = _weights()
    if data is None:
        return None
    report = _report()
    return {"districts": len(data), "overall": (report or {}).get("overall"), "season": (report or {}).get("season"),
            "limits": (report or {}).get("limits", [])}
