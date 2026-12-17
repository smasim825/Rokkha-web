"""
River-network foundation endpoints (read only).

Static geography only: HydroRIVERS reaches, HydroBASINS sub-basins and the
evidence-labelled relationships built from them. Nothing here reads live
observations, and nothing here is used by the flood prediction.
"""

from app.core.config import settings
from fastapi import APIRouter, HTTPException, Query, status

from app.modules.hydro import ffwc_live, repository
from app.modules.hydro.stations_router import router as physical_router

router = APIRouter(prefix="/hydro", tags=["River network foundation"])
# Declared first so "physical-stations" is never read as a reach or district id.
router.include_router(physical_router)

ATTRIBUTION = ("Lehner, B., Grill G. (2013): Global river hydrography and network routing: baseline data and new "
               "approaches to study the world's large river systems. Hydrological Processes, 27(15): 2171-2186. "
               "Data is available at www.hydrosheds.org.")
# HydroSHEDS v1 licence, Exhibit B (required attribution). The product name is a placeholder until approved.
LICENCE_NOTICE = ("This product (Rokkha flood intelligence platform) incorporates data from the HydroSHEDS version 1 database "
                  "which is (c) World Wildlife Fund, Inc. (2006-2022) and has been used herein under license. WWF has not "
                  "evaluated the data as altered and incorporated within this product, and therefore gives no warranty "
                  "regarding its accuracy, completeness, currency or suitability for any particular purpose. Portions of the "
                  "HydroSHEDS v1 database incorporate data which are the intellectual property rights of (c) USGS (2006-2008), "
                  "NASA (2000-2005), ESRI (1992-1998), CIAT (2004-2006), UNEP-WCMC (1993), WWF (2004), Commonwealth of "
                  "Australia (2007), and Her Royal Majesty and the British Crown and are used under license. The HydroSHEDS v1 "
                  "database and more information are available at https://www.hydrosheds.org.")
SCOPE_NOTE = ("HydroSHEDS is a global product (about 500 m). It is not accurate enough for village-level mapping or for "
              "small rivers, and it holds no water levels, dam or barrage operations (including Farakka).")


async def _ready() -> dict:
    imported = await repository.complete_import()
    if imported is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            "The river-network foundation has not been imported (or the last import did not finish).")
    return imported


@router.get("/ffwc/levels")
async def ffwc_levels():
    """Official FFWC station water levels, danger levels and (in season) FFWC's own station forecasts."""
    return await ffwc_live.levels()


@router.get("/status")
async def hydro_status():
    latest = await repository.latest_import()
    return {
        "imported": bool(latest and latest.get("status") == "complete"),
        "latest_import": repository._clean(latest),
        "evidence_legend": repository.EVIDENCE_LEGEND,
        "attribution": ATTRIBUTION,
        "licence_notice": LICENCE_NOTICE,
        "geometry_public": settings.HYDRO_GEOMETRY_PUBLIC,
        "limitations": SCOPE_NOTE,
    }


@router.get("/stations")
async def hydro_stations():
    await _ready()
    return {"stations": await repository.list_stations(), "evidence_legend": repository.EVIDENCE_LEGEND}


@router.get("/modelled-cells")
async def hydro_modelled_cells():
    """The nine GloFAS model cells (modelled discharge, NOT physical gauges). Same data as /stations."""
    await _ready()
    return {"record_class": "modelled_discharge_cell", "cells": await repository.list_stations(),
            "note": "GloFAS grid cells snapped to high-flow cells. They are model output, never gauges."}


@router.get("/stations/{site_id}")
async def hydro_station(site_id: str):
    await _ready()
    station = await repository.get_station(site_id)
    if station is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown river site.")
    return station


@router.get("/districts/{pcode}")
async def hydro_district(pcode: str,
                         max_ord_flow: int = Query(4, ge=1, le=10, description="1 = largest rivers only"),
                         limit: int = Query(50, ge=1, le=500)):
    await _ready()
    result = await repository.district_intelligence(pcode, max_ord_flow, limit)
    if result is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown district code.")
    result["attribution"] = ATTRIBUTION
    result["licence_notice"] = LICENCE_NOTICE
    result["limitations"] = SCOPE_NOTE
    return result


@router.get("/reaches/{reach_id}")
async def hydro_reach(reach_id: int, geometry: bool = False):
    await _ready()
    if geometry and not settings.HYDRO_GEOMETRY_PUBLIC:
        raise HTTPException(status.HTTP_403_FORBIDDEN,
                            "Reach geometry is not served publicly until the HydroSHEDS licence review is settled.")
    reach = await repository.get_reach(reach_id, geometry)
    if reach is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown reach id.")
    return reach


@router.get("/reaches/{reach_id}/{direction}")
async def hydro_reach_walk(reach_id: int, direction: str, limit: int = Query(500, ge=1, le=5000)):
    await _ready()
    if direction not in ("upstream", "downstream"):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Use upstream or downstream.")
    if await repository.get_reach(reach_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown reach id.")
    ids, truncated = await repository.walk(reach_id, direction, limit)
    return {"reach_id": reach_id, "direction": direction, "count": len(ids), "truncated": truncated,
            "reach_ids": ids, "evidence_status": "DATASET-DERIVED",
            "method": "HydroRIVERS NEXT_DOWN field only",
            "note": "Only reaches with a long-term mean discharge of at least 1 m3/s are stored, so upstream lists "
                    "leave out smaller headwater streams."}
