"""One honest spatial-evidence record per district: river, gauge, rain sampling, terrain and flood exposure.

Each block says what it IS (kind), whether it is available, how it was derived and what it is not. The kinds are never merged:

  local_river_evidence      modelled flow at a point that sits on a river crossing the district (verified_local only)
  regional_river_context    modelled flow at a point connected by the river network, or merely near: NOT a local reading
  modelled_river_discharge  GloFAS model cells: every river number in Rokkha is of this kind
  physical_gauge            FFWC/BWDB water-level stations. None can be placed in a district: the public tables give names, not coordinates
  satellite_observation     current Sentinel-1 flood passes (served by the evidence endpoint, not here)
  historical_exposure       flooding seen in ten past satellite analyses (static)
  static_hazard             JRC modelled flood zones (static)
  spatial_rain              ERA5 rain read at ONE cell per district, with how much of the district that cell covers

Nothing here changes a model input or a river classification. Missing data gives status "unavailable" with a reason, never zero or "low".
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from app.modules.geospatial import catchment, rain_sampling, river_links, terrain_facts

HYDRO_PROCESSED = Path(__file__).resolve().parents[3] / "data" / "hydro" / "processed"

EVIDENCE_KINDS = {
    "local_river_evidence": "Modelled river flow at a point on a river that crosses the district.",
    "regional_river_context": "Modelled river flow at a connected or nearby point. Not a local reading.",
    "modelled_river_discharge": "GloFAS model output (Copernicus). Every river flow number in Rokkha is this; none is a gauge reading.",
    "physical_gauge": "A physical water-level gauge (FFWC/BWDB). None is linked to a district.",
    "satellite_observation": "A current Sentinel-1 flood pass over the district.",
    "historical_exposure": "Flood water seen in ten past satellite analyses. Static.",
    "static_hazard": "Modelled flood zones (JRC). Static; never a current flood.",
    "spatial_rain": "ERA5 rain at one grid cell per district; says how much of the district that cell covers.",
}

PROVENANCE = [
    {"id": "river_links", "name": "River link classification", "source": "GloFAS cells x HydroRIVERS/HydroBASINS (WWF HydroSHEDS)", "static": True,
     "note": "Dataset-derived checks; not hydrologist-reviewed. HydroSHEDS geometry is not served publicly (licence under review)."},
    {"id": "catchment", "name": "River path and sub-basin overlap", "source": "HydroRIVERS NEXT_DOWN / DIST_DN_KM, HydroBASINS level 7", "static": True,
     "note": "Numbers and ids only; no river geometry."},
    {"id": "rain", "name": "District rain", "source": "ERA5 via Open-Meteo Historical Weather API, 0.25 degree", "static": False,
     "note": "One cell per district. Cannot show variation inside a cell."},
    {"id": "terrain", "name": "Elevation, terrain position", "source": "Copernicus DEM GLO-90 (90 m), AWS Open Data", "static": True,
     "note": "Surface model, whole metres, vertical error of several metres. Contains modified Copernicus DEM data (DOI 10.5270/ESA-c5d3d65)."},
    {"id": "exposure", "name": "Observed flooding and modelled hazard", "source": "UNOSAT satellite extents (CC BY-SA), JRC GloFAS flood hazard v2.1.2", "static": True,
     "note": "Where water was seen in ten past analyses and where modelling says it could reach. Not a current flood."},
]


@lru_cache(maxsize=1)
def _gauges() -> dict:
    """How many FFWC stations Rokkha knows by name, and how many have a usable position (none: coordinates are never guessed)."""

    try:
        stations = json.loads((HYDRO_PROCESSED / "physical_stations_ffwc.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"named_stations": None, "with_coordinates": None, "status": "unavailable"}
    return {"named_stations": len(stations), "with_coordinates": sum(1 for s in stations if s.get("location")), "status": "available"}


def reload() -> None:
    _gauges.cache_clear()
    catchment.reload(); rain_sampling.reload(); terrain_facts.reload(); river_links.reload()


def _river_block(pcode: str) -> dict:
    link = river_links.link_for(pcode)
    if link is None:
        return {"status": "unavailable", "kind": "modelled_river_discharge", "is_local": False, "is_physical_gauge": False,
                "reason": "The river-link assessment has not been built for this district."}
    cat = catchment.for_district(pcode) or {}
    local = link["class"] == "verified_local"
    return {
        "status": "available", "static": True,
        "kind": "local_river_evidence" if local else "regional_river_context",
        "data_kind": "modelled_river_discharge", "is_local": local, "is_physical_gauge": False,
        "link_class": link["class"], "direction": link.get("direction"), "reasons": link.get("reasons", []),
        "river_site": {"id": link.get("site_id"), "name": link.get("site_name")},
        "straight_distance_km": link.get("distance_km"), "point_inside_district": link.get("inside_district"),
        "river_path_km": cat.get("river_path_km"), "network_relation": cat.get("network_relation"),
        "subbasin_overlap_share": cat.get("subbasin_overlap_share"),
        "evidence_strength": cat.get("evidence_strength", "none" if link["class"] not in ("verified_local", "verified_catchment") else "weak"),
        "better_evidenced_alternative": cat.get("better_evidenced_alternative"),
        "connected_points": cat.get("connected_points", []),
        "expert_review": cat.get("expert_review") or (["no catchment facts were built for this district"] if not cat else []),
        "catchment_facts_available": bool(cat),
    }


def _gauge_block() -> dict:
    g = _gauges()
    return {"status": "unavailable", "kind": "physical_gauge", "linked_to_district": False,
            "named_stations": g["named_stations"], "stations_with_coordinates": g["with_coordinates"],
            "reason": "The FFWC public tables list station names and water levels but no coordinates or official IDs, and Rokkha does not guess a location from a name. "
                      "No physical gauge can be placed in, upstream of or downstream of a district yet."}


def for_district(pcode: str) -> dict | None:
    """The full record, or None for an unknown district code."""

    row = next((d for d in (_names() or []) if d["pcode"] == pcode), None)
    if row is None:
        return None
    rain = rain_sampling.sampling_for(pcode)
    return {
        "pcode": pcode, "name": row["name"], "division": row.get("division"),
        "river": _river_block(pcode), "gauge": _gauge_block(),
        "rain": {**rain, "kind": "spatial_rain", "status": "available" if rain["available"] else "unavailable"},
        "terrain": {**terrain_facts.for_district(pcode), "status": "available" if terrain_facts.for_district(pcode)["available"] else "unavailable"},
        "evidence_kinds": EVIDENCE_KINDS, "provenance": PROVENANCE,
    }


@lru_cache(maxsize=1)
def _names() -> list[dict] | None:
    try:
        static = json.loads((Path(__file__).resolve().parents[3] / "data" / "ml" / "district_static.json").read_text(encoding="utf-8"))["districts"]
    except (OSError, ValueError, KeyError):
        return None
    return [{"pcode": d["pcode"], "name": d["name"], "division": d.get("division")} for d in static]


def overview() -> dict:
    """Every district in one compact row plus the national summaries. Blocks that are not built are None, never zero."""

    rows = []
    t = {r["pcode"]: r for r in (json.loads(terrain_facts.DATA_FILE.read_text()) if terrain_facts.DATA_FILE.exists() else {"districts": []})["districts"] if "elevation_m" in r}
    for d in _names() or []:
        link, cat, rain = river_links.link_for(d["pcode"]), catchment.for_district(d["pcode"]), rain_sampling.sampling_for(d["pcode"])
        terrain = t.get(d["pcode"])
        rows.append({
            "pcode": d["pcode"], "name": d["name"], "division": d["division"],
            "link_class": link["class"] if link else None, "evidence_strength": (cat or {}).get("evidence_strength") if link else None,
            "river_path_km": (cat or {}).get("river_path_km"), "straight_distance_km": link["distance_km"] if link else None,
            "has_better_alternative": bool((cat or {}).get("better_evidenced_alternative")),
            "rain_cells": rain["cells_covering_district"], "rain_point_cell_share": rain["point_cell_share_of_area"],
            "elevation_median_m": terrain["elevation_m"]["median"] if terrain else None,
            "share_at_or_below_5m": terrain["share_at_or_below_m"]["5"] if terrain else None,
            "ever_flooded_share": terrain["observed_flooding_in_10_satellite_events"]["share_of_observed_land_ever_flooded"] if terrain else None,
        })
    return {
        "districts": rows,
        "river": catchment.overview(), "rain": rain_sampling.overview(), "terrain": terrain_facts.overview(), "gauge": _gauge_block(),
        "evidence_kinds": EVIDENCE_KINDS, "provenance": PROVENANCE,
    }
