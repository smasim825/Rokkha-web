"""
Shelter records published by the Department of Disaster Management (DDM) on its AWARE portal.

The public shelter page embeds its records as JSON. They are read at runtime and cached in memory; nothing is
written to the repository or the database (the records contain named people's phone numbers).

Rules:
  * a record says a shelter was listed by DDM. It does not say the shelter is open, safe, reachable or has space;
  * the source's accessibility and facility flags are 0 on every record (never filled in), so they are not exposed;
  * contact details are returned only with a nearby search, never in the national map list.
"""
import asyncio
import json
import math
import re
import time
import unicodedata
from datetime import datetime, timezone

import httpx

from app.core.config import settings

SOURCE_URL = "https://aware.ddm.gov.bd/service/shelter_info"
TTL_SECONDS = 24 * 3600
RETRY_SECONDS = 15 * 60
CATEGORIES = {"Cyclone": "cyclone_shelter", "Flood": "flood_shelter", "Mujib Killa": "disaster_killa"}
BD = (88.0, 20.5, 92.8, 26.7)
_UNFINISHED = re.compile(unicodedata.normalize("NFC", "নির্মা[নণ]াধীন|চলমান") + r"|under\s*construction|on-?going", re.I)

_transport: httpx.AsyncBaseTransport | None = None
_cache: dict = {"data": None, "tried_at": None, "error": False}
_lock = asyncio.Lock()


def _text(value) -> str | None:
    text = unicodedata.normalize("NFC", str(value or "")).strip()
    return text if text and text != "0" else None


def _count(value) -> int | None:
    try:
        number = int(float(value))
    except (TypeError, ValueError, OverflowError):
        return None
    return number if number > 0 else None


def parse(html: str) -> dict:
    start = re.search(r"let\s+shelter\s*=\s*(?=\[)", html)
    if not start:
        raise ValueError("shelter records not found in the DDM page")
    rows, _ = json.JSONDecoder().raw_decode(html, start.end())
    records, seen_ids, seen_places = [], set(), set()
    skipped = {"invalid_coordinates": 0, "duplicate": 0, "unknown_category": 0}
    for row in rows:
        category = CATEGORIES.get(row.get("shelter_type_id"))
        if not category:
            skipped["unknown_category"] += 1
            continue
        try:
            lat, lng = float(row["lat"]), float(row["lon"])
        except (KeyError, TypeError, ValueError):
            skipped["invalid_coordinates"] += 1
            continue
        if not (BD[0] <= lng <= BD[2] and BD[1] <= lat <= BD[3]):
            skipped["invalid_coordinates"] += 1
            continue
        name = _text(row.get("name"))
        place = (name, round(lat, 5), round(lng, 5), category)
        if row.get("id") in seen_ids or place in seen_places:
            skipped["duplicate"] += 1
            continue
        seen_ids.add(row.get("id"))
        seen_places.add(place)
        records.append({
            "record_id": str(row.get("id")), "name": name, "category": category, "lat": lat, "lng": lng,
            "district": _text(row.get("district_name")), "upazila": _text(row.get("upazila_name")), "union": _text(row.get("union_name")),
            "constructed_by": _text(row.get("constructed_by")), "construction_year": _text(row.get("construction_year")),
            "covering_people": _count(row.get("covering_people")), "recorded_capacity": _count(row.get("capacity")),
            "recorded_status": _text(row.get("status")),
            # Some records say "under construction" in the year or name while the status still says Useable.
            "under_construction": bool(_UNFINISHED.search(f"{_text(row.get('construction_year')) or ''} {name or ''}")), "contact": _text(row.get("contact_person")) or _text(row.get("contact_no")),
        })
    if not records:
        raise ValueError("no usable shelter records")
    points: dict[tuple, int] = {}
    for r in records:
        key = (round(r["lat"], 5), round(r["lng"], 5))
        points[key] = points.get(key, 0) + 1
    for r in records:
        r["shared_location"] = points[(round(r["lat"], 5), round(r["lng"], 5))] > 1
    by_category = {c: sum(1 for r in records if r["category"] == c) for c in CATEGORIES.values()}
    return {"records": records, "skipped": skipped, "by_category": by_category,
            "districts": len({r["district"] for r in records if r["district"]}),
            "fetched_at": datetime.now(timezone.utc).isoformat()}


async def _load() -> dict | None:
    async with _lock:
        clock = time.monotonic()
        tried = _cache["tried_at"]
        wait = RETRY_SECONDS if _cache["error"] or _cache["data"] is None else TTL_SECONDS
        if tried is None or clock - tried >= wait:
            _cache["tried_at"] = clock
            try:
                async with httpx.AsyncClient(timeout=30, follow_redirects=True, transport=_transport,
                                             headers={"User-Agent": "rokkha-shelter-reader/1.0 (read-only, daily)"}) as client:
                    response = await client.get(SOURCE_URL)
                response.raise_for_status()
                _cache["data"], _cache["error"] = parse(response.text), False
            except (httpx.HTTPError, ValueError):
                _cache["error"] = True
    return _cache["data"]


def _km(lat1, lng1, lat2, lng2) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(a))


async def search(lat: float | None, lng: float | None, limit: int) -> dict:
    data = await _load() if settings.DDM_SHELTERS_ENABLED else None
    base = {
        "source": "Department of Disaster Management (DDM), AWARE portal",
        "source_url": SOURCE_URL,
        "limitations": [
            "These are DDM's records of shelters. They do not say whether a shelter is open now, has space or can be reached.",
            "DDM records every shelter as 'Useable' and gives no inspection date.",
            "The list is not complete for every district. Call before travelling.",
        ],
    }
    if data is None:
        return {**base, "status": "unavailable" if settings.DDM_SHELTERS_ENABLED else "disabled", "fetched_at": None,
                "served_from_cache": False, "total": 0, "by_category": {}, "districts": 0, "shelters": []}
    if lat is None or lng is None:
        shelters = [{k: r[k] for k in ("record_id", "name", "category", "lat", "lng", "district", "upazila")} for r in data["records"]]
    else:
        ranked = sorted(data["records"], key=lambda r: _km(lat, lng, r["lat"], r["lng"]))[:limit]
        shelters = [{**r, "distance_km": round(_km(lat, lng, r["lat"], r["lng"]), 1)} for r in ranked]
    return {**base, "status": "ok", "fetched_at": data["fetched_at"], "served_from_cache": _cache["error"],
            "total": len(data["records"]), "by_category": data["by_category"], "districts": data["districts"], "shelters": shelters}
