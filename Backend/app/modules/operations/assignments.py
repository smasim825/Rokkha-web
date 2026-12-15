"""
Rescue assignments: one team to one group of people in need, from the moderator's choice to the rescue.

    UNASSIGNED --assign--> ASSIGNED --accept--> ACCEPTED --complete--> RESCUED
                              |                    |
                              +--reject--> REJECTED (group is unassigned again)
                              +--cancel--> CANCELLED <--cancel--+ (moderator; reassign = cancel + assign)

"Unassigned" is not stored: a group is unassigned while it has no active (assigned/accepted) assignment.

One source of truth for the web panel and the team app. The backend checks every transition, keeps
who did it and when, and the database itself refuses a second active assignment for the same team or
the same group (unique indexes on active_team / active_group), so two moderators cannot double-book.
Accepting moves the team (orders.send, which also claims a real SOS on the board); completing closes
the SOS; cancelling an accepted mission recalls the team and puts the SOS back on the board.
"""

import logging
import secrets
import time
from datetime import timedelta, timezone
from uuid import uuid4

import httpx
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.core.config import settings
from app.core.database import get_db
from app.modules.admin import audit
from app.modules.operations import access, demo_world, orders, recommend
from app.modules.rescue import repository as rescue_repository
from app.modules.rescue import service as rescue_service

log = logging.getLogger(__name__)

ASSIGNMENTS = "ops_assignments"
NOTIFICATIONS = "ops_notifications"
ACTIVE = ("assigned", "accepted")
CLOSED = ("rescued", "rejected", "cancelled")
REF_LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
RECENT = timedelta(hours=24)
# A simulated team answers on its app after this long, and confirms the rescue after this long on scene.
SIM_ACCEPT_AFTER = timedelta(seconds=20)
SIM_ON_SCENE = timedelta(minutes=4)
TICK_EVERY_S = 4.0
ACCEPT_SETTLE = timedelta(seconds=20)
ROUTER_TIMEOUT_S = 4.0
_last_tick = {"at": 0.0}
_road_cache: dict = {}


class AssignmentError(Exception):

    def __init__(self, status_code: int, detail):
        self.status_code = status_code
        self.detail = detail


# ==========================================
# HELPERS
# ==========================================

def _aware(moment):

    return moment if moment is None or moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _actor(user: dict, role: str | None = None) -> dict:

    kind = role or ("moderator" if user.get("role") == "admin" else "team")

    return {"id": user["id"], "name": user["name"], "role": kind}


def _team_actor(team: dict) -> dict:

    # A simulated team answering on its own app: recorded as the team itself.
    return {"id": f"team:{team['id']}", "name": team["name"], "role": "team", "email": None}


def _step(status: str, by: dict, note: str | None = None, reason: str | None = None) -> dict:

    return {"status": status, "at": rescue_repository.now(), "by": {k: by.get(k) for k in ("id", "name", "role")},
            "note": note, "reason": reason}


def _out(doc: dict | None) -> dict | None:

    if doc is None:
        return None

    out = {k: v for k, v in doc.items() if k not in ("_id", "active_team", "active_group")}
    out["id"] = doc["_id"]

    for key in ("created_at", "updated_at", "assigned_at", "accepted_at", "closed_at"):
        out[key] = _aware(out.get(key))

    out["history"] = [{**h, "at": _aware(h["at"])} for h in doc.get("history", [])]

    return out


def _is_simulated(team_id: str) -> bool:

    return str(team_id).startswith(demo_world.ID_PREFIX)


async def _find(assignment_id: str) -> dict:

    doc = await get_db()[ASSIGNMENTS].find_one({"_id": assignment_id})

    if doc is None:
        raise AssignmentError(404, "Assignment not found")

    return doc


def _check_team_member(user: dict, doc: dict) -> None:

    if access.viewer_kind(user) != "member" or user["team"]["id"] != doc["team"]["id"]:
        raise AssignmentError(403, "Only a member of the assigned team can do this.")


def _check_moderator(user: dict, doc: dict | None = None, team: dict | None = None) -> None:

    if user.get("role") != "admin":
        raise AssignmentError(403, "Only a moderator can do this.")

    demo = (doc or {}).get("demo") if doc else (team or {}).get("demo")
    if access.is_demo(user) and not demo:
        raise AssignmentError(403, "The demo moderator can only direct demo teams.")


async def _move(doc: dict, to: str, step: dict, extra_set: dict | None = None, release: bool = False) -> dict:

    """Move one assignment from its current status to `to`, only if nobody changed it since it was read."""

    update = {"$set": {"status": to, "updated_at": step["at"], **(extra_set or {})}, "$push": {"history": step},
              "$inc": {"rev": 1}}

    if release:  # closed: the team and the group are free for another assignment
        update["$unset"] = {"active_team": "", "active_group": ""}
        update["$set"]["closed_at"] = step["at"]

    after = await get_db()[ASSIGNMENTS].find_one_and_update(
        {"_id": doc["_id"], "status": doc["status"], "rev": doc.get("rev", 0)}, update, return_document=ReturnDocument.AFTER
    )

    if after is None:
        now = await get_db()[ASSIGNMENTS].find_one({"_id": doc["_id"]})
        state = (now or {}).get("status", "gone")
        raise AssignmentError(409, {"message": f"The assignment changed in the meantime (now {state}). Nothing was changed.",
                                    "status": state})

    return after


async def _restore(after: dict, before: dict) -> None:

    # Undo a status move when the step that should follow it failed (orders refused, team gone ...).
    fields = {k: before.get(k) for k in ("status", "history", "closed_at", "accepted_at", "outcome", "order")}
    unset = {k: "" for k, v in fields.items() if v is None}
    fields = {k: v for k, v in fields.items() if v is not None}

    if before["status"] in ACTIVE:
        fields.update(active_team=before["team"]["id"], active_group=before["group"]["id"])

    update = {"$set": {**fields, "updated_at": rescue_repository.now()}, "$inc": {"rev": 1}}
    if unset:
        update["$unset"] = unset

    await get_db()[ASSIGNMENTS].update_one({"_id": after["_id"]}, update)


async def _notify(recipient: str, doc: dict, event: str, title: str, body: str) -> None:

    """One notification per assignment and event: a retry or a second click never sends it twice."""

    try:
        await get_db()[NOTIFICATIONS].insert_one({
            "_id": str(uuid4()), "key": f"{doc['_id']}:{event}:{recipient}", "recipient": recipient,
            "assignment_id": doc["_id"], "reference": doc["reference"], "event": event, "title": title, "body": body,
            "created_at": rescue_repository.now(), "read_at": None,
        })
    except DuplicateKeyError:
        pass


def _team_recipient(doc: dict) -> str:

    return f"team:{doc['team']['id']}"


# ==========================================
# THE LIVE PICTURE (teams and groups)
# ==========================================

async def _picture() -> dict:

    from app.modules.operations import snapshot  # snapshot also lists assignments: imported here

    return await snapshot.current_picture()


def _group_of(picture: dict, group_id: str) -> dict | None:

    person = next((p for p in picture["people"] if p["id"] == group_id), None)

    if person is None:
        return None

    source = picture["sources"].get(group_id) or {}

    # A label safe to show to other teams: the reference or the place, never a person's name.
    label = source.get("reference") or source.get("area_name") or source.get("place")

    return {**person, "label": label if isinstance(label, str) else None,
            "serious_injury": bool(source.get("serious_injury")), "water_rising": bool(source.get("water_rising"))}


def _team_of(picture: dict, team_id: str) -> dict | None:

    return next((t for t in picture["teams"] if t["id"] == team_id), None)


def _flood_level(picture: dict, group: dict) -> str | None:

    area = next((a for a in picture["areas"] if a["pcode"] == group.get("area_pcode")), None)

    return (area or {}).get("flood_level")


async def _held() -> dict[str, str]:

    # Team id -> assignment id, for every team held by an active assignment.
    cursor = get_db()[ASSIGNMENTS].find({"status": {"$in": list(ACTIVE)}}, {"team.id": 1})

    return {d["team"]["id"]: d["_id"] async for d in cursor}


def _free_reason(team: dict, held: dict) -> str | None:

    if team["id"] in held:
        return "Already assigned to another group"
    if team["status"] != "available":
        return f"Busy ({team['status'].replace('_', ' ')})"
    if not team.get("position"):
        return "No base or position recorded"

    return None


async def _road_distances(group: dict, teams: list[dict]) -> list[float | None]:

    """Road distance from each team to the group (metres) from the OSRM router, one request; None where unknown."""

    if not settings.OPS_ROAD_ROUTING or not teams:
        return [None] * len(teams)

    key = (group["id"], tuple((t["id"], round(t["position"]["lng"], 4), round(t["position"]["lat"], 4)) for t in teams))
    if key in _road_cache:
        return _road_cache[key]

    points = [(group["lng"], group["lat"])] + [(t["position"]["lng"], t["position"]["lat"]) for t in teams]
    coords = ";".join(f"{lng:.5f},{lat:.5f}" for lng, lat in points)
    url = f"{settings.OPS_ROUTER_URL}/table/v1/driving/{coords}?destinations=0&annotations=distance"

    try:
        async with httpx.AsyncClient(timeout=ROUTER_TIMEOUT_S) as client:
            body = (await client.get(url)).json()
        rows = body.get("distances") if body.get("code") == "Ok" else None
        result = [rows[i + 1][0] if rows and rows[i + 1][0] is not None else None for i in range(len(teams))]
    except Exception:
        log.info("Road router unavailable; using straight-line estimates")
        result = [None] * len(teams)

    if len(_road_cache) > 500:
        _road_cache.clear()
    _road_cache[key] = result

    return result


async def recommendations(user: dict, group_id: str) -> dict:

    """Ranked teams for one group, with reasons and warnings, plus the teams that cannot go and why."""

    picture = await _picture()
    group = _group_of(picture, group_id)

    if group is None:
        raise AssignmentError(404, "This group is not waiting any more (rescued, closed or unknown).")

    demo_view = access.is_demo(user)
    held = await _held()
    free, unavailable = [], []

    for team in picture["teams"]:
        if bool(team.get("demo")) != bool(group["demo"]) or (demo_view and not team.get("demo")):
            continue
        reason = _free_reason(team, held)
        if reason:
            unavailable.append({"team_id": team["id"], "name": team["name"], "status": team["status"], "reason": reason})
        else:
            free.append(team)

    roads = await _road_distances(group, free)
    candidates = []
    for team, road in zip(free, roads):
        travel = recommend.road_travel(road) if road is not None else recommend.straight_travel(team["position"], group)
        candidates.append({**team, "travel": travel})

    ranked = recommend.rank(group, candidates, _flood_level(picture, group))
    names = {t["id"]: t for t in picture["teams"]}
    for item in ranked:
        team = names[item["team_id"]]
        item.update(name=team["name"], color=team.get("color"), capabilities=team.get("capabilities") or [],
                    equipment=team.get("equipment") or [], size=team.get("size"), position=team.get("position"))

    active = await get_db()[ASSIGNMENTS].find_one({"active_group": group_id})

    return {
        "group_id": group_id,
        "group": {k: group.get(k) for k in ("id", "kind", "people", "priority", "needs", "vulnerable", "lng", "lat", "demo")},
        "flood_level": _flood_level(picture, group),
        "active_assignment_id": active["_id"] if active else None,
        "recommendations": ranked[:recommend.MAX_RESULTS],
        "other_free": ranked[recommend.MAX_RESULTS:],
        "unavailable": unavailable,
        "method": "Rokkha assignment model v1: capability fit 40, travel time 35, capacity 15, care for vulnerable people 10",
    }


# ==========================================
# MODERATOR: ASSIGN, CANCEL, REASSIGN
# ==========================================

def _reference() -> str:

    return "AS-" + "".join(secrets.choice(REF_LETTERS) for _ in range(6))


async def create(user: dict, team_id: str, group_id: str, route: dict | None = None, note: str | None = None,
                 replaces: str | None = None) -> dict:

    picture = await _picture()
    team = _team_of(picture, team_id)

    if team is None:
        raise AssignmentError(404, "Team not found")

    _check_moderator(user, team=team)
    group = _group_of(picture, group_id)

    if group is None:
        raise AssignmentError(404, "This group is not waiting any more (rescued, closed or unknown).")

    if bool(team.get("demo")) != bool(group["demo"]):
        raise AssignmentError(409, "Demo teams serve demo groups only, and real teams real requests.")

    if group["status"] != "available":
        raise AssignmentError(409, "A team is already responding to this group on the SOS board.")

    reason = _free_reason(team, await _held())
    if reason:
        raise AssignmentError(409, {"message": f"{team['name']} cannot take this: {reason.lower()}.", "reason": reason})

    # The model's view of this choice, kept with the assignment (and whether the moderator overrode it).
    ranked = (await recommendations(user, group_id))["recommendations"]
    pick = next((r for r in ranked if r["team_id"] == team_id), None)
    travel = ({"distance_m": route["distance_m"], "eta_s": route["eta_s"], "source": "road"} if route
              else {"distance_m": pick["distance_m"], "eta_s": pick["eta_s"], "source": pick["distance_source"]} if pick
              else recommend.straight_travel(team["position"], group))

    by = _actor(user)
    step = _step("assigned", by, note=note)
    doc = {
        "_id": str(uuid4()),
        "reference": _reference(),
        "status": "assigned",
        "demo": bool(group["demo"]),
        "team": {"id": team["id"], "name": team["name"], "color": team.get("color")},
        "group": {k: group.get(k) for k in ("id", "kind", "people", "priority", "needs", "vulnerable", "lng", "lat", "area_pcode", "label")},
        "route": {"coordinates": (route or {}).get("coordinates"), "distance_m": travel["distance_m"], "eta_s": travel["eta_s"],
                  "source": travel["source"], "safety": "unverified"},
        "recommendation": {"rank": pick["rank"], "score": pick["score"], "reasons": pick["reasons"], "warnings": pick["warnings"]} if pick else None,
        "override": pick is None or pick["rank"] != 1,
        "replaces": replaces,
        "replaced_by": None,
        "outcome": None,
        "note": note,
        "history": [step],
        "created_by": step["by"],
        "created_at": step["at"], "updated_at": step["at"], "assigned_at": step["at"], "accepted_at": None, "closed_at": None,
        "active_team": team["id"],
        "active_group": group["id"],
        "rev": 0,
    }

    try:
        await get_db()[ASSIGNMENTS].insert_one(doc)
    except DuplicateKeyError as error:
        taken = "team" if "active_team" in str(error) else "group"
        raise AssignmentError(409, {"message": f"Another moderator just assigned this {taken}. Nothing was changed.", "reason": taken})

    await _notify(_team_recipient(doc), doc, "assigned", "New rescue assignment",
                  f"{doc['group']['people']} people need help ({doc['group']['priority']}). Open the app to accept or reject.")
    await audit.record(user, "rescue_assignment_created", "assignment", doc["_id"], doc["reference"],
                       details={"team": team["name"], "group": group_id, "override": doc["override"]})

    return _out(doc)


async def cancel(user: dict, assignment_id: str, reason: str, note: str | None = None) -> dict:

    doc = await _find(assignment_id)
    _check_moderator(user, doc)

    if doc["status"] not in ACTIVE:
        raise AssignmentError(409, {"message": f"This assignment is already {doc['status']}.", "status": doc["status"]})

    after = await _move(doc, "cancelled", _step("cancelled", _actor(user), note=note, reason=reason), release=True)

    if doc["status"] == "accepted":  # the team is on its way: bring it back and give the SOS back to the board
        try:
            await orders.recall(doc["team"]["id"], user)
        except orders.OrderError as error:
            await _restore(after, doc)
            raise AssignmentError(error.status_code, error.detail)

    await _notify(_team_recipient(doc), after, "cancelled", "Assignment cancelled",
                  f"The moderator cancelled {doc['reference']}. Return to base unless told otherwise.")
    await audit.record(user, "rescue_assignment_cancelled", "assignment", doc["_id"], doc["reference"], reason=reason)

    return _out(after)


async def reassign(user: dict, assignment_id: str, team_id: str, route: dict | None, note: str | None) -> dict:

    """Cancel the current assignment and give the group to another team. Both steps are recorded."""

    doc = await _find(assignment_id)
    _check_moderator(user, doc)

    if doc["status"] not in ACTIVE:
        raise AssignmentError(409, {"message": f"This assignment is already {doc['status']}.", "status": doc["status"]})

    if team_id == doc["team"]["id"]:
        raise AssignmentError(422, "Choose a different team to reassign to.")

    picture = await _picture()
    team = _team_of(picture, team_id)
    if team is None:
        raise AssignmentError(404, "Team not found")

    held = await _held()
    reason = _free_reason(team, held)
    if reason:
        raise AssignmentError(409, {"message": f"{team['name']} cannot take this: {reason.lower()}.", "reason": reason})

    await cancel(user, assignment_id, "reassigned", f"Reassigned to {team['name']}" + (f": {note}" if note else ""))

    try:
        new = await create(user, team_id, doc["group"]["id"], route, note, replaces=assignment_id)
    except AssignmentError as error:
        message = error.detail if isinstance(error.detail, str) else error.detail.get("message")
        raise AssignmentError(error.status_code, {"message": f"{message} The previous assignment was cancelled; the group is unassigned.",
                                                  "previous_cancelled": True})

    await get_db()[ASSIGNMENTS].update_one({"_id": assignment_id}, {"$set": {"replaced_by": new["id"]}})

    return new


# ==========================================
# TEAM: ACCEPT, REJECT, COMPLETE
# ==========================================

def _target(doc: dict) -> dict:

    group = doc["group"]

    return {"kind": "sos" if group["kind"] == "sos" else "demo_person", "ref": group["id"],
            "lng": group["lng"], "lat": group["lat"], "label": group.get("label")}


async def _accept(doc: dict, actor: dict) -> dict:

    after = await _move(doc, "accepted", _step("accepted", actor), {"accepted_at": rescue_repository.now()})
    route = doc.get("route") or {}
    coords = route.get("coordinates")

    try:
        team = await orders.send(doc["team"]["id"], _target(doc), coords, route.get("distance_m") if coords else None,
                                 route.get("eta_s") if coords else None, actor)
    except orders.OrderError as error:
        await _restore(after, doc)
        detail = error.detail.get("message") if isinstance(error.detail, dict) else error.detail
        raise AssignmentError(error.status_code, f"Could not start the mission: {detail}")

    order = team.get("order") or {}
    after = await get_db()[ASSIGNMENTS].find_one_and_update(
        {"_id": doc["_id"]},
        {"$set": {"order": {"started_at": order.get("started_at"), "eta_s": order.get("eta_s"), "distance_m": order.get("distance_m"),
                            "estimated": order.get("estimated", True)}, "updated_at": rescue_repository.now()}},
        return_document=ReturnDocument.AFTER,
    )
    await _notify("moderators", after, "accepted", f"{doc['team']['name']} accepted {doc['reference']}",
                  f"On the way to {doc['group']['people']} people.")

    return after


async def accept(user: dict, assignment_id: str) -> dict:

    doc = await _find(assignment_id)
    _check_team_member(user, doc)

    if doc["status"] != "assigned":
        raise AssignmentError(409, {"message": f"Only an assignment waiting for an answer can be accepted (it is {doc['status']}).",
                                    "status": doc["status"]})

    return _out(await _accept(doc, _actor(user, "team")))


async def _reject(doc: dict, actor: dict, reason: str, note: str | None) -> dict:

    after = await _move(doc, "rejected", _step("rejected", actor, note=note, reason=reason), release=True)
    await _notify("moderators", after, "rejected", f"{doc['team']['name']} rejected {doc['reference']}",
                  f"Reason: {reason.replace('_', ' ')}{f' ({note})' if note else ''}. The group is unassigned again.")

    return after


async def reject(user: dict, assignment_id: str, reason: str, note: str | None) -> dict:

    doc = await _find(assignment_id)
    _check_team_member(user, doc)

    if doc["status"] != "assigned":
        raise AssignmentError(409, {"message": f"Only an assignment waiting for an answer can be rejected (it is {doc['status']}).",
                                    "status": doc["status"]})

    return _out(await _reject(doc, _actor(user, "team"), reason, note))


async def _complete(doc: dict, actor: dict, people_helped: int, note: str | None) -> dict:

    after = await _move(doc, "rescued", _step("rescued", actor, note=note),
                        {"outcome": {"people_helped": people_helped, "note": note}}, release=True)

    try:
        await orders.finish(doc["team"]["id"], actor, {"people_helped": people_helped, "note": note})
    except orders.OrderError as error:
        await _restore(after, doc)
        detail = error.detail.get("message") if isinstance(error.detail, dict) else error.detail
        raise AssignmentError(error.status_code, f"Could not close the mission: {detail}")

    await _notify("moderators", after, "rescued", f"{doc['team']['name']} completed {doc['reference']}",
                  f"{people_helped} people helped.")

    return after


async def complete(user: dict, assignment_id: str, people_helped: int, note: str | None) -> dict:

    """RESCUED only on an explicit confirmation: by a team member, or by a moderator recording the team's report."""

    doc = await _find(assignment_id)

    if user.get("role") == "admin":
        _check_moderator(user, doc)
        if not note:
            raise AssignmentError(422, "Say how the team confirmed the rescue (for example: by phone at 14:20).")
        actor = _actor(user)
    else:
        _check_team_member(user, doc)
        actor = _actor(user, "team")

    if doc["status"] != "accepted":
        raise AssignmentError(409, {"message": f"Only an accepted assignment can be completed (it is {doc['status']}).",
                                    "status": doc["status"]})

    return _out(await _complete(doc, actor, people_helped, note))


# ==========================================
# READING
# ==========================================

async def get(user: dict, assignment_id: str) -> dict:

    doc = await _find(assignment_id)

    if access.viewer_kind(user) == "member" and user["team"]["id"] != doc["team"]["id"]:
        raise AssignmentError(404, "Assignment not found")

    return _out(doc)


async def listing(user: dict, status: str | None = None, team_id: str | None = None, limit: int = 200) -> list[dict]:

    query: dict = {}

    if access.viewer_kind(user) == "member":
        query["team.id"] = user["team"]["id"]
    elif team_id:
        query["team.id"] = team_id

    if access.is_demo(user):
        query["demo"] = True

    if status:
        query["status"] = {"$in": status.split(",")}
    else:  # active ones, and closed ones from the last day
        query["$or"] = [{"status": {"$in": list(ACTIVE)}}, {"closed_at": {"$gte": rescue_repository.now() - RECENT}}]

    cursor = get_db()[ASSIGNMENTS].find(query).sort("updated_at", -1).limit(limit)

    return [_out(d) async for d in cursor]


async def for_picture() -> list[dict]:

    """Active assignments and those closed in the last day, for the shared picture (one query)."""

    cursor = get_db()[ASSIGNMENTS].find(
        {"$or": [{"status": {"$in": list(ACTIVE)}}, {"closed_at": {"$gte": rescue_repository.now() - RECENT}}]}
    ).sort("updated_at", -1).limit(500)

    return [_out(d) async for d in cursor]


async def notifications(user: dict, unread_only: bool = False) -> list[dict]:

    kind = access.viewer_kind(user)
    recipient = f"team:{user['team']['id']}" if kind == "member" else "moderators"
    query: dict = {"recipient": recipient}

    if unread_only:
        query["read_at"] = None

    cursor = get_db()[NOTIFICATIONS].find(query).sort("created_at", -1).limit(100)

    return [{**{k: v for k, v in d.items() if k not in ("_id", "key")}, "id": d["_id"],
             "created_at": _aware(d["created_at"]), "read_at": _aware(d.get("read_at"))} async for d in cursor]


async def mark_read(user: dict, notification_id: str) -> None:

    kind = access.viewer_kind(user)
    recipient = f"team:{user['team']['id']}" if kind == "member" else "moderators"
    result = await get_db()[NOTIFICATIONS].update_one({"_id": notification_id, "recipient": recipient},
                                                      {"$set": {"read_at": rescue_repository.now()}})

    if result.matched_count == 0:
        raise AssignmentError(404, "Notification not found")


# ==========================================
# KEEPING IN STEP (run before the shared picture is built)
# ==========================================

async def tick(now=None) -> None:

    """
    - A real SOS closed by its sender while assigned: the assignment is cancelled (by the system).
    - Simulated teams answer on their own: accept after a few seconds, confirm the rescue after their time on scene.
    Cheap: one query on active assignments, at most every few seconds per process.
    """

    clock = time.monotonic()
    if clock - _last_tick["at"] < TICK_EVERY_S:
        return
    _last_tick["at"] = clock

    now = _aware(now or rescue_repository.now())
    active = [d async for d in get_db()[ASSIGNMENTS].find({"status": {"$in": list(ACTIVE)}})]

    for doc in active:
        try:
            await _tick_one(doc, now)
        except AssignmentError:
            pass  # changed in the meantime: the next tick sees the new state
        except Exception:
            log.exception("Assignment %s could not be kept in step", doc["_id"])


SYSTEM = {"id": "system", "name": "Rokkha", "role": "system", "email": None}


async def _tick_one(doc: dict, now) -> None:

    if doc["group"]["kind"] == "sos" and doc["status"] == "assigned":
        request = await rescue_repository.find_request(doc["group"]["id"])
        if request is None or request["status"] not in rescue_service.OPEN or \
                (request["status"] != "available" and (request.get("team") or {}).get("id") != doc["team"]["id"]):
            after = await _move(doc, "cancelled", _step("cancelled", SYSTEM, reason="request_closed",
                                                        note="The request was closed or taken on the SOS board."), release=True)
            await _notify(_team_recipient(doc), after, "cancelled", "Assignment cancelled",
                          f"{doc['reference']} is no longer needed.")
        return

    if doc["group"]["kind"] == "sos" and doc["status"] == "accepted":
        # The team gave the request back on the SOS board (or it went to someone else): the mission is over, free the team.
        # A short grace period keeps this away from the moment a mission is being started, when the board is claimed.
        accepted_at = _aware(doc.get("accepted_at"))
        if accepted_at and now - accepted_at >= ACCEPT_SETTLE:
            request = await rescue_repository.find_request(doc["group"]["id"])
            if request is not None and request["status"] in rescue_service.OPEN and (
                    request["status"] == "available" or (request.get("team") or {}).get("id") != doc["team"]["id"]):
                after = await _move(doc, "cancelled", _step("cancelled", SYSTEM, reason="request_released",
                                                            note="The team gave the request back on the SOS board."), release=True)
                await _notify("moderators", after, "cancelled", "Mission released",
                              f"{doc['team']['name']} gave {doc['reference']} back. It is open for assignment again.")
                try:  # the team is no longer heading to those people: send it home like a cancelled mission
                    await orders.recall(doc["team"]["id"], SYSTEM)
                except orders.OrderError:
                    log.warning("Team %s could not be sent home after releasing %s", doc["team"]["id"], doc["reference"])
                return

    if not _is_simulated(doc["team"]["id"]):
        return

    actor = _team_actor(doc["team"])

    if doc["status"] == "assigned" and now - _aware(doc["assigned_at"]) >= SIM_ACCEPT_AFTER:
        await _accept(doc, actor)

    elif doc["status"] == "accepted":
        order = doc.get("order") or {}
        started = _aware(order.get("started_at") or doc.get("accepted_at"))
        if started and now >= started + timedelta(seconds=order.get("eta_s") or 0) + SIM_ON_SCENE:
            await _complete(doc, actor, int(doc["group"].get("people") or 1), "Confirmed on the team app")


async def rescued_demo_groups() -> set[str]:

    """Demo groups already rescued through an assignment today: they are no longer waiting."""

    since = rescue_repository.now() - RECENT
    cursor = get_db()[ASSIGNMENTS].find({"demo": True, "status": "rescued", "closed_at": {"$gte": since}}, {"group.id": 1})

    return {d["group"]["id"] async for d in cursor}


async def latest_update():

    doc = await get_db()[ASSIGNMENTS].find_one({}, {"updated_at": 1}, sort=[("updated_at", -1)])

    return doc["updated_at"] if doc else None
