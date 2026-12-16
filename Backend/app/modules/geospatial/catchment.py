"""How strongly the river network supports a district's river link, and how far the water travels.

The delivered classification (river_links.py) says WHICH class a link is. This module adds, from the same HydroRIVERS and
HydroBASINS facts (data/ml/catchment_relations.json, built by scripts/geospatial/catchment_relations.py):

  * river_path_km         distance along the river between the river point and the district (exact up to the end reaches' length),
  * subbasin_overlap_share  how much of the district lies in the point's sub-basin,
  * evidence_strength     strong / moderate / weak / none: a REVIEW AID for ordering a hydrologist's work. It never changes the class,
                          and its limits are not hydrological thresholds,
  * better_evidenced_alternative  another of the nine points with stronger evidence (advisory only; the model's input is unchanged),
  * expert_review         what a specialist still has to confirm.

Nothing here promotes a link. A missing file gives None, never a guess.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

DATA_FILE = Path(__file__).resolve().parents[3] / "data" / "ml" / "catchment_relations.json"

# Review-aid limits (declared in scripts/geospatial/catchment_relations.py and the readme; not hydrology):
STRONG_PATH_KM, STRONG_OVERLAP = 50.0, 0.10
MODERATE_PATH_KM, MODERATE_OVERLAP = 100.0, 0.05
LOCAL_STRONG_OVERLAP = 0.20

STRENGTH_RULE = (
    "verified_local: strong if the district's sub-basin overlap with the point is at least 20%, otherwise moderate. "
    "verified_catchment: strong if the river path is at most 50 km and the overlap at least 10%; moderate if at most 100 km and at least 5%; otherwise weak. "
    "Other classes: none. A review aid for ordering expert work, not a hydrological threshold."
)


def evidence_strength(cls: str | None, river_path_km: float | None, overlap_share: float | None) -> str:
    """strong | moderate | weak | none. Missing numbers can never make a link stronger."""

    if cls == "verified_local":
        return "strong" if overlap_share is not None and overlap_share >= LOCAL_STRONG_OVERLAP else "moderate"
    if cls == "verified_catchment":
        if river_path_km is None or overlap_share is None:
            return "weak"
        if river_path_km <= STRONG_PATH_KM and overlap_share >= STRONG_OVERLAP:
            return "strong"
        if river_path_km <= MODERATE_PATH_KM and overlap_share >= MODERATE_OVERLAP:
            return "moderate"
        return "weak"
    return "none"


@lru_cache(maxsize=1)
def _load() -> dict | None:
    try:
        return json.loads(DATA_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def reload() -> None:
    _load.cache_clear()


def for_district(pcode: str) -> dict | None:
    """The catchment facts for one district's CURRENT link plus advisory alternatives, or None when not built / unknown district."""

    data = _load()
    row = next((r for r in (data or {}).get("districts", []) if r["pcode"] == pcode), None)
    if row is None:
        return None
    cur = row["current_link"]
    names = {st["site_id"]: st.get("name") for st in data.get("stations", [])}
    alt = row["better_evidenced_alternative"]
    return {
        "river_path_km": cur["river_path_km"], "network_relation": cur["network_relation"],
        "subbasin_overlap_share": cur["subbasin_overlap_share"], "straight_distance_km": cur["straight_distance_km"],
        "evidence_strength": evidence_strength(cur["class"], cur["river_path_km"], cur["subbasin_overlap_share"]),
        "better_evidenced_alternative": None if alt is None else {
            **alt, "site_name": names.get(alt["site_id"]),
            "evidence_strength": evidence_strength(alt["class"], alt["river_path_km"], alt["subbasin_overlap_share"]),
            "note": row["alternatives_note"]},
        "connected_points": [{**c, "site_name": names.get(c["site_id"])} for c in row["connected_points"]],
        "expert_review": row["expert_review"],
    }


def overview() -> dict | None:
    data = _load()
    if data is None:
        return None
    strengths: dict[str, int] = {}
    for r in data["districts"]:
        c = r["current_link"]
        s = evidence_strength(c["class"], c["river_path_km"], c["subbasin_overlap_share"])
        strengths[s] = strengths.get(s, 0) + 1
    return {"counts_current": data["counts_current"], "strength_counts": strengths, "strength_rule": STRENGTH_RULE,
            "verified_catchment_river_path_km": data["verified_catchment_river_path_km"],
            "districts_with_a_better_evidenced_alternative": data["districts_with_a_better_evidenced_alternative"],
            "stations": data["stations"], "limits": data["limits"], "method": data["method"]}
