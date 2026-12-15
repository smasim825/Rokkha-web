"""
Read-only endpoints for PHYSICAL monitoring stations and their observations.

Collections (written only by scripts/import_physical_stations.py; empty until someone approves an import):
    hydro_physical_stations   real gauges (institution, name, river, danger level; official id/location when known)
    hydro_observations        observed water levels / discharge with unit, quality flags and timestamps

GloFAS model cells are a different record class and are served separately (/hydro/modelled-cells).
Nothing here returns geometry. Nothing is an official warning: values are source readings with flags.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Query, status

from app.core.database import get_db
from app.modules.hydro import stations as S

router = APIRouter(prefix="/physical-stations", tags=["Physical river stations"])

NO_VERIFIED_NOTE = ("A station listed here is a real gauge named by its institution. Its place on the river network is "
                    "separate evidence (reach_association): MISSING until official coordinates exist.")


def _out(doc):
    doc = dict(doc)
    doc["id"] = doc.pop("_id")
    return doc


@router.get("")
async def list_physical_stations(river: str | None = None, limit: int = Query(200, ge=1, le=500)):
    query = {"river": river} if river else {}
    docs = [_out(d) async for d in get_db()["hydro_physical_stations"].find(query).sort([("_id", 1)]).limit(limit)]
    return {"record_class": S.PHYSICAL_GAUGE, "count": len(docs), "stations": docs, "note": NO_VERIFIED_NOTE,
            "verified_reach_associations": sum(1 for d in docs if d["reach_association"]["evidence_status"] == "VERIFIED")}


@router.get("/source-status")
async def source_status():
    db = get_db()
    latest = await db["hydro_observations"].find_one({"kind": "observed"}, sort=[("observed_at", -1)])
    now = datetime.now(timezone.utc)
    return {
        "stations": await db["hydro_physical_stations"].count_documents({}),
        "observations": await db["hydro_observations"].count_documents({}),
        "latest_observed_at": latest["observed_at"] if latest else None,
        "freshness": S.freshness(latest["observed_at"], now) if latest else "missing",
        "note": "No automatic ingestion is active. Data arrives only through an approved import.",
    }


@router.get("/{station_key}")
async def get_physical_station(station_key: str):
    doc = await get_db()["hydro_physical_stations"].find_one({"_id": station_key})
    if doc is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown station.")
    return _out(doc)


@router.get("/{station_key}/observations")
async def station_observations(station_key: str, variable: str = "water_level", limit: int = Query(100, ge=1, le=1000)):
    db = get_db()
    if await db["hydro_physical_stations"].find_one({"_id": station_key}, {"_id": 1}) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown station.")
    if variable not in S.VARIABLES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown variable.")
    now = datetime.now(timezone.utc)
    rows = []
    async for d in db["hydro_observations"].find({"station_key": station_key, "variable": variable}).sort([("observed_at", -1)]).limit(limit):
        d = _out(d)
        d["freshness"] = S.freshness(d["observed_at"], now)
        rows.append(d)
    return {"station_key": station_key, "variable": variable, "count": len(rows), "observations": rows,
            "note": "Values keep the source unit. A null value with a quality flag means the source gave no usable reading "
                    "(for example SUSPECT_ZERO): it is not a measurement of zero."}
