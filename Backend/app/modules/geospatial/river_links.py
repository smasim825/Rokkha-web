"""How far a district's linked river point can be trusted as that district's river.

Each district's model river input comes from the *nearest of nine GloFAS model cells* to the district's rain site
(data/ml/district_static.json). That is a distance rule, not a hydrological one: 38 of 64 districts are linked to a cell
more than 50 km away. This module classifies every link from evidence, conservatively, and says why.

The classes (the strongest that the evidence supports; otherwise the weaker one):

  verified_local      the GloFAS cell lies inside the district AND the river reach it was matched to
                      (HydroRIVERS) is one of the reaches that cross the district. Two independent checks agree.
  verified_catchment  the matched reach is connected to a reach in the district along the river network (the water
                      passes from one to the other) AND the cell's sub-basin (HydroBASINS level 7) overlaps the district.
                      A real hydrological relation, but not a local measurement: the point can be far away.
  nearby_unverified   within 50 km, but no network or catchment evidence (or the match itself is unverified).
  not_local           more than 50 km away and no network or catchment evidence.
  unavailable         the evidence could not be assembled (unknown site, bad coordinates, no hydro data).

"verified" here means dataset-derived checks agree. It does not mean an official gauge or a hydrologist's review: the nine
points are model grid cells, and no BWDB/FFWC station identifier exists in the repository. A distance threshold alone never
makes a link "verified", and a point inside a district does not by itself prove anything.

The facts are collected offline by scripts/geospatial/build_river_link_credibility.py (it reads HydroSHEDS files that are
not served publicly) and written to data/ml/river_link_credibility.json, which holds classifications and numbers only,
no river geometry. classify() is pure so the rules can be tested without any data.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

DATA_FILE = Path(__file__).resolve().parents[3] / "data" / "ml" / "river_link_credibility.json"

NEAR_KM = 50.0
CLASSES = ("verified_local", "verified_catchment", "nearby_unverified", "not_local", "unavailable")

# Bangladesh and a margin: a river cell outside it is a broken coordinate, not a long link.
VALID_LON, VALID_LAT = (88.0, 93.0), (20.0, 27.0)

RELATIONS = ("station_upstream_of_district_reach", "station_downstream_of_district_reach")


def _valid_point(lon, lat) -> bool:
    return (
        isinstance(lon, (int, float)) and isinstance(lat, (int, float))
        and VALID_LON[0] <= lon <= VALID_LON[1] and VALID_LAT[0] <= lat <= VALID_LAT[1]
    )


def classify(facts: dict) -> dict:
    """facts -> {class, direction, reasons[]}. Never raises; anything that cannot be judged is 'unavailable'.

    Expected facts: site_id, distance_km, cell_lon, cell_lat, inside_district (bool), match_status
    ('CANDIDATE'|'UNVERIFIED'|None), network_relation (see RELATIONS or other text), reach_in_district (bool),
    subbasin_overlaps_district (bool), hydro_available (bool)."""

    site, km = facts.get("site_id"), facts.get("distance_km")

    if not site or km is None or not _valid_point(facts.get("cell_lon"), facts.get("cell_lat")):
        return {"class": "unavailable", "direction": None, "reasons": ["the linked river point or its coordinates are missing or invalid"]}

    if not facts.get("hydro_available", True):
        return {"class": "unavailable", "direction": None, "reasons": ["no river-network evidence is available for this district"]}

    candidate = facts.get("match_status") == "CANDIDATE"
    inside = bool(facts.get("inside_district"))
    reasons: list[str] = []

    if candidate and inside and facts.get("reach_in_district"):
        return {"class": "verified_local", "direction": None, "reasons": [
            "the model cell is inside the district", "the river reach it matches crosses the district"]}

    relation = facts.get("network_relation")

    if candidate and relation in RELATIONS and facts.get("subbasin_overlaps_district"):
        direction = "upstream" if relation == RELATIONS[0] else "downstream"
        return {"class": "verified_catchment", "direction": direction, "reasons": [
            "the river network connects the point and the district (" + ("water at the point flows on towards the district" if direction == "upstream" else "water from the district flows on past the point") + ")",
            "the point's sub-basin overlaps the district"]}

    if not candidate:
        reasons.append("the point could not be matched to one river reach with confidence")
    elif relation == "no_network_connection_found":
        reasons.append("no connection between the point and the district was found in the river network")
    elif relation in RELATIONS:
        reasons.append("the river network connects them, but their sub-basins do not overlap")
    if inside:
        reasons.append("the point is inside the district, which alone does not show it is a relevant river")

    if km <= NEAR_KM:
        return {"class": "nearby_unverified", "direction": None, "reasons": reasons + [f"{km:g} km away: close, but not shown to be connected"]}

    return {"class": "not_local", "direction": None, "reasons": reasons + [f"{km:g} km away"]}


@lru_cache(maxsize=1)
def _load() -> dict | None:
    try:
        return json.loads(DATA_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def reload() -> None:
    _load.cache_clear()


def all_links() -> dict | None:
    """The whole assessment, or None when it has not been built (never guessed)."""

    return _load()


def link_for(pcode: str) -> dict | None:

    data = _load()
    return None if data is None else next((d for d in data["districts"] if d["pcode"] == pcode), None)
