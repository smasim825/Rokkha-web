"""
Sending teams, recalling them and the team's own status buttons, kept in step with the SOS board.

Every change to a real SOS goes through the rescue service's *_for_team helpers (same rules and
history as the board). Order of writes: the SOS first, then the team; if the team cannot be
saved, the SOS changes are undone in reverse order and the caller gets a 500.
"""

import logging
from datetime import datetime
from functools import partial

from app.modules.admin import audit
from app.modules.operations import access, demo_world, geo, repository, teams
from app.modules.rescue import repository as rescue_repository
from app.modules.rescue import service as rescue_service

log = logging.getLogger(__name__)


class OrderError(Exception):

    def __init__(self, status_code: int, detail):
        self.status_code = status_code
        self.detail = detail


# ==========================================
# HELPERS
# ==========================================

async def _team_for(team_id: str, actor: dict) -> dict:

    team = await repository.find_team(team_id)

    if team is None:
        raise OrderError(404, "Team not found")

    # The demo moderator may only direct the demo world's teams.
    if access.is_demo(actor) and not team.get("demo"):
        raise OrderError(403, "The demo moderator can only direct demo teams.")

    return team


def _by(actor: dict) -> dict:

    return {"id": actor["id"], "name": actor["name"]}


def _linked_sos(team: dict) -> str | None:

    # The real SOS a team is heading to or working at (not once it is on its way back).
    # Demo teams never hold a real SOS (the demo world's own "sos" targets are demo people).
    order = team.get("order")

    # A support team never holds the SOS: the primary team's statuses move it.
    if not team.get("demo") and order and order.get("leg") == "out" and not order.get("as_support") \
            and (order.get("target") or {}).get("kind") == "sos":
        return order["target"]["ref"]

    return None


async def _position(team: dict, now: datetime) -> dict | None:

    # Demo-world teams move on their own: take their place from the simulation.
    if team.get("demo") and str(team["id"]).startswith(demo_world.ID_PREFIX):
        for simulated in (await demo_world.snapshot(now))["teams"]:
            if simulated["id"] == team["id"]:
                return teams.view(simulated, now)["position"]

    return teams.view(team, now)["position"]


def _straight(start: dict, end: tuple[float, float]) -> tuple[list, float, float]:

    distance = geo.haversine_m((start["lng"], start["lat"]), end) * demo_world.DETOUR

    return [[start["lng"], start["lat"]], [end[0], end[1]]], distance, distance / demo_world.SPEED_MS


def _homeward(team: dict, position: dict | None, now: datetime, actor: dict) -> dict:

    # Back to base along a straight line; with no base (or already there) the team is simply available.
    base = team.get("base")

    if not base or not position or (position["lng"], position["lat"]) == (base["lng"], base["lat"]):
        return {"status": "available", "order": None, "position": position or base}

    route, distance, eta = _straight(position, (base["lng"], base["lat"]))
    previous = (team.get("order") or {}).get("target")
    target = previous or {"kind": "point", "ref": None, "lng": base["lng"], "lat": base["lat"], "label": "Base"}

    return {
        "status": "returning",
        "position": position,
        "order": {"target": target, "route": route, "distance_m": distance, "eta_s": eta, "started_at": now,
                  "by": _by(actor), "leg": "back", "estimated": True},
    }


async def _rollback(undo: list) -> None:

    for step in reversed(undo):
        try:
            await step()
        except Exception:  # keep undoing the rest; the log tells an operator what is left
            log.exception("Could not undo an SOS change")


async def _save(team: dict, fields: dict, undo: list, now: datetime) -> dict:

    # Only onto the state that was read: if another order/status write got in first, undo ours (409).
    try:
        updated = await repository.update_team_if(team["id"], team.get("rev", 0), fields)
    except Exception:
        log.exception("Could not save team %s", team["id"])
        await _rollback(undo)
        raise OrderError(500, "The team could not be updated; nothing was changed.")

    if updated is None:
        await _rollback(undo)
        raise OrderError(409, "The team changed in the meantime (another order or status). Nothing was changed; try again.")

    return teams.view(updated, now)


async def _undone(error: Exception, undo: list) -> OrderError:

    # Any failure after the first SOS write: undo the SOS steps already made, then answer.
    await _rollback(undo)

    if isinstance(error, OrderError):
        return error
    if isinstance(error, rescue_service.NotAllowed):
        return _conflict(error)
    if isinstance(error, rescue_service.NotFound):
        return OrderError(404, "Request not found")
    if isinstance(error, rescue_service.NotYourRequest):
        return OrderError(409, "This request is no longer this team's. Nothing was changed.")

    log.exception("Order failed", exc_info=error)
    return OrderError(500, "Something went wrong; nothing was changed.")


def _conflict(error: rescue_service.NotAllowed) -> OrderError:

    return OrderError(409, {"message": error.message, "owner": (error.request.get("team") or {}).get("name")})


async def _request(request_id: str) -> dict:

    request = await rescue_repository.find_request(request_id)

    if request is None:
        raise OrderError(404, "Request not found")

    return request


# ==========================================
# SOS SYNC (through the rescue service only)
# ==========================================

async def _claim(request_id: str, team: dict, actor: dict, undo: list) -> None:

    request = await _request(request_id)
    owner = (request.get("team") or {}).get("id")

    if request["status"] == "available":
        await rescue_service.accept_for_team(request_id, team, actor)
        undo.append(partial(rescue_service.release_for_team, request_id, team, actor, "other", "order could not be saved"))
        await rescue_service.progress_for_team(request_id, team, actor, "en_route")

    elif owner == team["id"] and request["status"] == "accepted":
        await rescue_service.progress_for_team(request_id, team, actor, "en_route")
        undo.append(partial(rescue_service.undo_progress_for_team, request_id, team, "en_route", "accepted"))

    elif owner != team["id"] or request["status"] not in rescue_service.ACTIVE:
        holder = (request.get("team") or {}).get("name")
        message = (f"{holder} is already responding to this request." if holder and owner != team["id"]
                   else f"This request is {request['status'].replace('_', ' ')} and cannot be taken.")
        raise rescue_service.NotAllowed(request, message)


async def _release_before_arrival(request_id: str, team: dict, actor: dict, reason: str, note: str, undo: list) -> None:

    # Only while the team has not reached the people (accepted / en route) and the SOS is still theirs.
    request = await rescue_repository.find_request(request_id)

    if request is None or (request.get("team") or {}).get("id") != team["id"] \
            or request["status"] not in ("accepted", "en_route"):
        return

    try:
        await rescue_service.release_for_team(request_id, team, actor, reason, note)
    except (rescue_service.NotAllowed, rescue_service.NotYourRequest):
        return  # changed in the meantime: not ours to release any more

    async def take_back():
        await rescue_service.accept_for_team(request_id, team, actor)
        if request["status"] == "en_route":
            await rescue_service.progress_for_team(request_id, team, actor, "en_route")

    undo.append(take_back)


async def _move_sos(request_id: str, team: dict, actor: dict, goal: str, outcome: dict | None, undo: list) -> None:

    # Walk the SOS forward to "arrived" or "completed" without skipping the board's steps.
    request = await rescue_repository.find_request(request_id)

    if request is None or (request.get("team") or {}).get("id") != team["id"] \
            or request["status"] not in rescue_service.ACTIVE:
        return  # released or closed on the board meanwhile: nothing to keep in step

    current = request["status"]
    steps = ["en_route", "arrived"] if goal == "arrived" else ["en_route", "arrived", "completed"]

    for step in steps:
        if current not in rescue_service.PROGRESS_FROM[step]:
            continue
        await rescue_service.progress_for_team(request_id, team, actor, step,
                                               outcome=outcome if step == "completed" else None)
        undo.append(partial(rescue_service.undo_progress_for_team, request_id, team, step, current))
        current = step


async def _sos_still_ours(request_id: str, team: dict) -> bool:

    request = await rescue_repository.find_request(request_id)

    return request is not None and (request.get("team") or {}).get("id") == team["id"] \
        and request["status"] in rescue_service.ACTIVE


# ==========================================
# MODERATOR: SEND AND RECALL
# ==========================================

async def send(team_id: str, target: dict, route: list | None, distance_m: float | None, eta_s: float | None,
               actor: dict, as_support: bool = False) -> dict:

    now = rescue_repository.now()
    team = await _team_for(team_id, actor)
    target = {"kind": target["kind"], "ref": target.get("ref"), "lng": target.get("lng"),
              "lat": target.get("lat"), "label": target.get("label")}

    if as_support and target["kind"] != "sos":
        raise OrderError(422, "Only an SOS can be supported.")

    if target["kind"] == "sos":
        # Demo and real stay apart: demo teams serve demo people only.
        if team.get("demo"):
            raise OrderError(409, "A demo team cannot be sent to a real SOS.")

        request = await _request(target["ref"])

        if request.get("location"):
            target["lng"], target["lat"] = request["location"]["coordinates"]
        elif target["lng"] is None:
            raise OrderError(422, "This request has no GPS point: send lng and lat to say where to go.")

        target["label"] = target["label"] or request.get("area_name") or request.get("reference")

    elif target["kind"] == "demo_person":
        person = next((p for p in demo_world.people(demo_world.DAY) if p["id"] == target["ref"]), None)

        if person is None:
            raise OrderError(404, "Demo person not found")

        target.update(lng=person["lng"], lat=person["lat"], label=target["label"] or person["place"])

    end = (target["lng"], target["lat"])

    if route is None:
        start = await _position(team, now)

        if start is None:
            raise OrderError(422, "This team has no base or position yet: set its base first.")

        route, distance, eta = _straight(start, end)
        estimated = True
    else:
        length = sum(geo.haversine_m(route[i], route[i + 1]) for i in range(len(route) - 1))
        distance = distance_m if distance_m is not None else length
        eta = eta_s if eta_s is not None else distance / demo_world.SPEED_MS
        estimated = False

    undo: list = []
    previous = _linked_sos(team)
    new_sos = target["ref"] if target["kind"] == "sos" else None

    try:
        # Sent somewhere else before reaching the old SOS: put that one back on the board FIRST, because a
        # team holds one active request at a time (F-08). If the new claim then fails, the undo takes it back.
        if previous and previous != new_sos:
            await _release_before_arrival(previous, team, actor, "other", "sent elsewhere by moderator", undo)
        if new_sos and as_support:
            await rescue_service.join_support_for_team(new_sos, team, actor)
            undo.append(partial(rescue_service.leave_support_for_team, new_sos, team))
        elif new_sos:
            await _claim(new_sos, team, actor, undo)
    except Exception as error:
        raise await _undone(error, undo) from error

    order = {"target": target, "route": route, "distance_m": distance, "eta_s": eta, "started_at": now,
             "by": _by(actor), "leg": "out", "estimated": estimated}

    if as_support:
        order["as_support"] = True

    return await _save(team, {"order": order, "status": "en_route",
                                 "position": {"lng": route[0][0], "lat": route[0][1]}}, undo, now)


async def recall(team_id: str, actor: dict) -> dict:

    now = rescue_repository.now()
    team = await _team_for(team_id, actor)
    position = await _position(team, now)
    undo: list = []
    linked = _linked_sos(team)

    try:
        if linked:
            await _release_before_arrival(linked, team, actor, "unable_to_reach", "recalled by moderator", undo)
    except Exception as error:
        raise await _undone(error, undo) from error

    saved = await _save(team, _homeward(team, position, now, actor), undo, now)

    if undo:  # a real SOS went back on the board: a moderator intervention, so audit it
        await audit.record(actor, "rescue_released_by_moderator", "sos_request", linked, None,
                           reason="unable_to_reach: recalled by moderator", details={"team": team["name"]})

    return saved


# ==========================================
# TEAM MEMBER: STATUS BUTTONS
# ==========================================

async def set_status(actor: dict, status: str, location: dict | None, outcome: dict | None) -> dict:

    # Only an active member, for their own team.
    if access.viewer_kind(actor) != "member":
        raise OrderError(403, "Only a team member can report their team's status.")

    team_id = actor["team"]["id"]
    team = await repository.find_team(team_id)

    if team is None:
        raise OrderError(404, "Team not found")

    now = rescue_repository.now()
    order = team.get("order")
    linked = _linked_sos(team)
    target = (order or {}).get("target") or {}
    at_target = {"lng": target["lng"], "lat": target["lat"]} if target.get("lng") is not None else None
    undo: list = []

    try:
        if status == "on_site":
            if linked:
                await _move_sos(linked, team, actor, "arrived", None, undo)
            fields = {"status": "on_site", "position": location or at_target or await _position(team, now)}

        elif status == "done":
            if linked and await _sos_still_ours(linked, team):
                if outcome is None:
                    raise OrderError(422, "Say how many people were helped when finishing a request.")
                await _move_sos(linked, team, actor, "completed", outcome, undo)
            fields = _homeward(team, location or at_target or await _position(team, now), now, actor)

        else:  # returning / available
            if linked and await _sos_still_ours(linked, team):
                raise OrderError(409, "Mark the request done first, or ask the moderator to recall the team.")
            position = location or await _position(team, now)
            fields = _homeward(team, position, now, actor) if status == "returning" else \
                {"status": "available", "order": None, "position": location or team.get("base") or position}

    except Exception as error:
        raise await _undone(error, undo) from error

    return await _save(team, fields, undo, now)


# ==========================================
# ASSIGNMENTS: FINISH A MISSION
# ==========================================

async def finish(team_id: str, actor: dict, outcome: dict | None) -> dict:

    """The team's mission is complete (confirmed by the team, or by the moderator on the team's word):
    close the linked SOS as completed and send the team home. The same steps as the team's "done" button."""

    now = rescue_repository.now()
    team = await repository.find_team(team_id)

    if team is None:
        raise OrderError(404, "Team not found")

    order = team.get("order")
    linked = _linked_sos(team)
    target = (order or {}).get("target") or {}
    at_target = {"lng": target["lng"], "lat": target["lat"]} if target.get("lng") is not None else None
    undo: list = []

    try:
        if linked and await _sos_still_ours(linked, team):
            await _move_sos(linked, team, actor, "completed", outcome or {"people_helped": 0}, undo)
        position = at_target or await _position(team, now)
        fields = _homeward(team, position, now, actor)
    except Exception as error:
        raise await _undone(error, undo) from error

    return await _save(team, fields, undo, now)
