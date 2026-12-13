from datetime import datetime

from app.core.database import get_db
from app.modules.accounts import repository as accounts
from app.modules.operations.teams import TEAM_DEFAULTS
from app.modules.rescue.repository import TEAMS, _team_to_api
from app.modules.rescue.repository import now as _now


async def list_pending() -> list[dict]:

    return await accounts.list_pending()


TEAM_FIELDS = ("color", "capabilities", "equipment", "size", "base")


def _merged(document: dict) -> dict:

    return {
        **_team_to_api(document),
        **{k: v for k, v in document.items() if k in TEAM_DEFAULTS and k != "demo"},
        "demo": bool(document.get("demo", False)),
        # Bumped by every order/status write, so two of them cannot both apply to the same state.
        "rev": int(document.get("rev", 0)),
        # Every write stamps it; the newest one is part of the shared change version.
        "updated_at": document.get("updated_at"),
    }


async def find_team(team_id: str) -> dict | None:

    document = await get_db()[TEAMS].find_one({"_id": team_id})

    return None if document is None else _merged(document)


async def update_team(team_id: str, fields: dict) -> dict | None:

    if fields:
        await get_db()[TEAMS].update_one({"_id": team_id}, {"$set": {**fields, "updated_at": _now()}})

    return await find_team(team_id)


async def update_team_if(team_id: str, rev: int, fields: dict) -> dict | None:

    # Only if nobody changed the team's order/status since it was read (rev unchanged); None on a miss.
    expected = {"rev": rev} if rev else {"$or": [{"rev": {"$exists": False}}, {"rev": 0}]}
    result = await get_db()[TEAMS].update_one({"_id": team_id, **expected}, {"$set": {**fields, "rev": rev + 1, "updated_at": _now()}})

    return await find_team(team_id) if result.modified_count else None


# ==========================================
# DEMO WORLD
# ==========================================

SETTINGS = "ops_settings"


async def demo_enabled() -> bool:

    document = await get_db()[SETTINGS].find_one({"_id": "demo_world"})

    return True if document is None else bool(document.get("enabled", True))


async def set_demo_enabled(enabled: bool) -> None:

    await get_db()[SETTINGS].update_one({"_id": "demo_world"}, {"$set": {"enabled": enabled, "updated_at": _now()}}, upsert=True)


async def ensure_team(team_id: str, name: str, organization: str, fields: dict) -> None:

    # Idempotent and race-safe (the filter is the _id): an existing team keeps its (possibly edited) fields.
    await get_db()[TEAMS].update_one(
        {"_id": team_id},
        {"$setOnInsert": {"created_at": _now(), "updated_at": _now(), "name": name, "organization": organization, **fields}},
        upsert=True,
    )


async def list_demo_teams(id_prefix: str) -> list[dict]:

    # One query: only the demo world's own teams (not the one-click demo rescuer's team).
    cursor = get_db()[TEAMS].find({"_id": {"$regex": f"^{id_prefix}"}, "demo": True}).sort("name", 1)

    return [_merged(d) async for d in cursor]


async def list_teams() -> list[dict]:

    # Every team, real and demo, in one query.
    return [_merged(d) async for d in get_db()[TEAMS].find({}).sort("name", 1)]


async def settings_documents() -> list[dict]:

    return [d async for d in get_db()[SETTINGS].find({})]


async def latest_update(collection: str) -> datetime | None:

    # The newest "updated_at" in a collection (indexed where the collection can grow large).
    document = await get_db()[collection].find_one({"updated_at": {"$ne": None}}, {"updated_at": 1}, sort=[("updated_at", -1)])

    return document["updated_at"] if document else None
