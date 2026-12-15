"""
Read-only access to the river-network foundation (static geography).

MongoDB collections (all written ONLY by scripts/import_hydro_foundation.py,
never by a request, and never mixed with live observations):

    hydro_imports               one document per import run (status, versions, counts)
    hydro_reaches               HydroRIVERS reaches: source attributes + original geometry
    hydro_basins                HydroBASINS sub-basins: source attributes + original geometry
    hydro_district_reach_links  district <-> reach (spatial intersection), with evidence
    hydro_district_basin_links  district <-> sub-basin (spatial overlap), with evidence
    hydro_stations              the nine river sites -> CANDIDATE reach / sub-basin
    hydro_district_summary      per district: evidence, legacy-station audit, gaps
"""

from app.core.database import get_db

COLLECTIONS = ("hydro_reaches", "hydro_basins", "hydro_district_reach_links",
               "hydro_district_basin_links", "hydro_stations", "hydro_district_summary")

EVIDENCE_LEGEND = {
    "VERIFIED": "Supported by authoritative station metadata, official records or validated hydrological connectivity. "
                "Nothing is VERIFIED yet: no BWDB/FFWC station identifiers exist in the repository.",
    "DATASET-DERIVED": "Taken from documented HydroRIVERS / HydroBASINS fields or from geometry overlap with them.",
    "CANDIDATE": "A plausible association that needs verification.",
    "UNVERIFIED": "Not enough evidence to establish the relationship.",
    "MISSING": "No reliable relationship can currently be established.",
}


async def latest_import() -> dict | None:
    return await get_db()["hydro_imports"].find_one({}, sort=[("started_at", -1)])


async def complete_import() -> dict | None:
    """The newest import that finished. Data endpoints refuse to answer when the newest run did not."""
    latest = await latest_import()
    return latest if latest and latest.get("status") == "complete" else None


def _clean(doc: dict | None) -> dict | None:
    if doc is None:
        return None
    doc = dict(doc)
    key = doc.pop("_id")
    doc["id"] = key if isinstance(key, (int, str)) else str(key)
    return doc


async def get_reach(reach_id: int, geometry: bool = False) -> dict | None:
    projection = None if geometry else {"geometry": 0}
    return _clean(await get_db()["hydro_reaches"].find_one({"_id": reach_id}, projection))


async def walk(reach_id: int, direction: str, limit: int) -> tuple[list[int], bool]:
    """Reach ids upstream or downstream of `reach_id`, using only the source NEXT_DOWN field."""
    reaches = get_db()["hydro_reaches"]
    found, truncated = [], False
    if direction == "downstream":
        node = (await reaches.find_one({"_id": reach_id}, {"source.NEXT_DOWN": 1}) or {}).get("source", {}).get("NEXT_DOWN", 0)
        while node and len(found) < limit:
            found.append(node)
            doc = await reaches.find_one({"_id": node}, {"source.NEXT_DOWN": 1})
            node = doc["source"]["NEXT_DOWN"] if doc else 0
        return found, bool(node)
    frontier = [reach_id]
    while frontier and not truncated:
        cursor = reaches.find({"source.NEXT_DOWN": {"$in": frontier}}, {"_id": 1})
        frontier = [d["_id"] async for d in cursor]
        for r in frontier:
            if len(found) >= limit:
                truncated = True
                break
            found.append(r)
    return found, truncated


async def district_intelligence(pcode: str, max_ord_flow: int, limit: int) -> dict | None:
    db = get_db()
    summary = await db["hydro_district_summary"].find_one({"_id": pcode})
    if summary is None:
        return None
    reach_links = [
        _clean(d) async for d in db["hydro_district_reach_links"]
        .find({"pcode": pcode, "ord_flow": {"$lte": max_ord_flow}})
        .sort([("upland_skm", -1)]).limit(limit)
    ]
    basin_links = [
        _clean(d) async for d in db["hydro_district_basin_links"]
        .find({"pcode": pcode}).sort([("district_area_share", -1)])
    ]
    return {"summary": _clean(summary), "reach_links": reach_links, "basin_links": basin_links}


async def list_stations() -> list[dict]:
    return [_clean(d) async for d in get_db()["hydro_stations"].find({}).sort([("_id", 1)])]


async def get_station(site_id: str) -> dict | None:
    return _clean(await get_db()["hydro_stations"].find_one({"_id": site_id}))
