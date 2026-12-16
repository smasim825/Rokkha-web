"""Static terrain and flood-exposure facts per district (data/ml/district_terrain.json, built by scripts/geospatial/terrain.py).

Everything here is STATIC SUSCEPTIBILITY: elevation from the Copernicus 90 m surface model (error of several metres),
distance to rivers from HydroRIVERS, flooding seen in ten past satellite analyses, and JRC modelled hazard maps. None of it is a
current flood, a forecast or today's probability. A missing file gives None, never a guess.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

DATA_FILE = Path(__file__).resolve().parents[3] / "data" / "ml" / "district_terrain.json"

STATEMENT = ("Static geography: height above sea level from a 90 m surface model (several metres of error), distance to rivers, and where past "
             "satellite analyses saw flood water. It shows where flooding is more or less likely over the years, not whether it is flooding today.")


@lru_cache(maxsize=1)
def _load() -> dict | None:
    try:
        return json.loads(DATA_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def reload() -> None:
    _load.cache_clear()


def for_district(pcode: str) -> dict:
    """Always a truthful block: available=False when the facts are not built or this district has too few cells."""

    data = _load()
    row = next((r for r in (data or {}).get("districts", []) if r["pcode"] == pcode and "elevation_m" in r), None)
    if row is None:
        return {"available": False, "kind": "static_susceptibility", "statement": STATEMENT,
                "reason": "Terrain facts have not been built, or this district has too few elevation cells."}
    return {
        "available": True, "kind": "static_susceptibility", "statement": STATEMENT,
        "resolution": "90 m cells", "cells": row["cells_90m"],
        "elevation_m": row["elevation_m"], "share_at_or_below_m": row["share_at_or_below_m"],
        "relative_to_5km_surroundings_m": row["relative_to_5km_surroundings_m"],
        "river_distance_km": row["river_distance_km"],
        "observed_flooding": {**row["observed_flooding_in_10_satellite_events"], "events": 10,
                              "note": "Seen in 10 past satellite analyses of known events. A cell never observed is unknown, not dry."},
        "modelled_hazard": {**row["modelled_hazard_share"], "note": "Modelled flood zones (JRC), not observations."},
        "permanent_water_share": row["permanent_water_share"],
        "limits": data["limits"],
    }


def overview() -> dict | None:
    data = _load()
    if data is None:
        return None
    ev = data["evidence_held_out_2024"]
    return {"usable_districts": data["usable_districts"], "slope_check": data["slope_check"], "evidence_before_2024": data["evidence_before_2024"],
            "evidence_held_out_2024": {k: ev[k] for k in ("cells_used", "flooded_in_2024_events", "held_out_events", "single_feature_roc_auc", "leave_one_division_out")},
            "sources": data["sources"], "limits": data["limits"]}
