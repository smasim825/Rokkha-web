"""
One shared picture for every screen: teams, people in need, coverage and suggestions (GET /ops/state),
a privacy-safe public version (GET /ops/public) and the change version that lets clients poll cheaply.

Per request: one query per collection (SOS, teams, chat, settings, predictions) plus the SOS "newest
change" lookup; nothing per item. The demo world is computed, not stored.
"""

from datetime import datetime, timezone

from app.core.config import settings
from app.core.database import get_db
from app.modules.operations import access, assignments, coverage, demo_world, repository, teams
from app.modules.operations import people as persons_view
from app.modules.scenario import service as scenario_service
from app.modules.rescue import repository as rescue_repository
from app.modules.rescue import service as rescue_service

CHAT = "ops_chat"
BUCKET_S = 30  # while the demo world runs, the picture changes on its own: a new version every 30 s
MAX_REQUESTS = 2000
ACTIVE = ("en_route", "on_site", "returning")


# ==========================================
# VERSION
# ==========================================

def _aware(moment: datetime) -> datetime:

    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _compose(stamps: list, demo_on: bool, now: datetime) -> str:

    known = [_aware(s) for s in stamps if s]
    text = max(known).astimezone(timezone.utc).isoformat(timespec="milliseconds") if known else "0"

    # Always move with time: team positions, arrivals and waiting times change
    # even when nobody writes anything (real operations run with the demo world off).
    bucket = int(_aware(now).timestamp()) // BUCKET_S * BUCKET_S
    text += ("~demo-" if demo_on else "~t-") + datetime.fromtimestamp(bucket, timezone.utc).isoformat()

    return text


async def _settings() -> tuple[datetime | None, bool]:

    # The newest settings change and whether the demo world is on (same rule as demo_world.enabled()).
    documents = await repository.settings_documents()
    latest = max((_aware(d["updated_at"]) for d in documents if d.get("updated_at")), default=None)
    toggle = next((d for d in documents if d["_id"] == "demo_world"), None)
    on = settings.DEMO_WORLD_ENABLED and (toggle is None or bool(toggle.get("enabled", True)))

    return latest, on


async def version(now: datetime | None = None) -> str:

    """Changes whenever any SOS, team, chat message or setting changes, and every 30 s (positions and waiting times move with time)."""

    now = now or rescue_repository.now()
    stamps = [await repository.latest_update(c) for c in (rescue_repository.REQUESTS, rescue_repository.TEAMS, CHAT, assignments.ASSIGNMENTS)]
    latest, demo_on = await _settings()

    return _compose(stamps + [latest], demo_on, now)


# ==========================================
# THE PICTURE
# ==========================================

def _simulated(team: dict) -> bool:

    return bool(team.get("demo")) and str(team["id"]).startswith(demo_world.ID_PREFIX)


async def _risk(now: datetime, demo_on: bool) -> dict[str, float]:

    # The same district chance every other screen shows (the scenario's day in demo, the real model's today in live).
    return await scenario_service.probabilities(demo_on, now)


async def _current(now: datetime) -> tuple[str, bool, list[dict]]:

    # The version, whether the demo world is on, and every team (one query per collection).
    await assignments.tick(now)  # closed requests and simulated teams' answers, before the version is read
    sos_latest = await repository.latest_update(rescue_repository.REQUESTS)
    assignments_latest = await assignments.latest_update()
    chat_latest = await repository.latest_update(CHAT)
    settings_latest, demo_on = await _settings()

    if demo_on:
        await demo_world.ensure_demo_teams()  # once per process

    all_teams = await repository.list_teams()
    stamps = [sos_latest, chat_latest, settings_latest, assignments_latest] + [t.get("updated_at") for t in all_teams]

    return _compose(stamps, demo_on, now), demo_on, all_teams


def _split(items, test=lambda item: True) -> dict:

    return {"real": sum(1 for i in items if test(i) and not i["demo"]), "demo": sum(1 for i in items if test(i) and i["demo"])}


async def _build(now: datetime, current: str, demo_on: bool, all_teams: list[dict]) -> dict:

    """The picture shared by every viewer (no personal field applied yet). Never mutated after building."""

    requests = await rescue_repository.list_requests({"status": {"$in": rescue_service.OPEN}}, MAX_REQUESTS)
    risk = await _risk(now, demo_on)

    missions = await assignments.for_picture()
    simulated, persons, served = [], [], set()
    if demo_on:
        rescued = await assignments.rescued_demo_groups()
        persons = [p for p in demo_world.people(demo_world.DAY) if p["id"] not in rescued]
        simulated, served = demo_world.advance([t for t in all_teams if _simulated(t) and t.get("base")],
                                               demo_world.cycling(persons), now)

    team_views = [teams.view(t, now) for t in simulated + [t for t in all_teams if not _simulated(t)]]
    helped = persons_view.helped(team_views)

    people, sources = [], {}
    for request in requests:
        core = persons_view.real(request, now)
        if core is not None:  # an SOS that cannot be placed has no pin, but still counts below
            people.append(core)
            sources[core["id"]] = request
    for person in persons:
        if person["id"] not in served:
            status, team_id = helped.get(person["id"], ("available", None))
            people.append(persons_view.core(person["id"], "demo", person["lng"], person["lat"], False, person,
                                person["waited_min"], status, team_id, True))
            sources[person["id"]] = person

    areas = coverage.areas(people, team_views, risk, now)
    # Each group and team linked to its active assignment, so every screen can tie them together.
    active = {m["group"]["id"]: m for m in missions if m["status"] in assignments.ACTIVE}
    by_team = {m["team"]["id"]: m for m in active.values()}
    shown = [{**persons_view.shown(p), "assignment": _link(active.get(p["id"]))} for p in people]
    team_views = [{**t, "assignment": _link(by_team.get(t["id"]))} for t in team_views]

    return {
        "version": current,
        "teams": team_views,
        "people": shown,
        "sources": sources,
        "areas": areas,
        "suggestions": coverage.suggest(areas, team_views, now),
        "assignments": missions,
        "demo_world": demo_on,
        # Real and demo apart, so made-up need never looks like real totals.
        "counts": {
            "teams_active": _split(team_views, lambda t: t["status"] in ACTIVE),
            "under_served": _split(areas, lambda a: a["state"] in ("red", "amber")),
            "open_requests": {"real": len(requests), "demo": sum(1 for p in shown if p["demo"])},
            # People (not requests) that no team is helping yet: what "people waiting" means on screen.
            "people_waiting": {"real": sum(p.get("people", 1) for p in people if not p["demo"] and p["status"] == "available"),
                               "demo": sum(p.get("people", 1) for p in people if p["demo"] and p["status"] == "available")},
        },
    }


def _link(mission: dict | None) -> dict | None:

    return None if mission is None else {"id": mission["id"], "status": mission["status"], "team_id": mission["team"]["id"],
                                         "group_id": mission["group"]["id"], "color": mission["team"].get("color")}


_built: dict = {"key": None, "picture": None}  # the latest picture only: repeated polls of one version reuse it


async def _picture(since: str | None) -> dict | None:

    now = rescue_repository.now()
    current, demo_on, all_teams = await _current(now)

    if since is not None and since == current:
        return None

    key = (id(get_db()), current)

    if _built["key"] != key:
        picture = await _build(now, current, demo_on, all_teams)
        _built.update(key=key, picture=picture)

    return _built["picture"]


async def current_picture() -> dict:

    """The latest shared picture (teams, people with their source records, areas), for the assignment service."""

    return await _picture(None)


async def state(user: dict, since: str | None = None) -> dict | None:

    """The member / moderator view; None when `since` is still the current version (answer 304)."""

    picture = await _picture(since)

    if picture is None:
        return None

    kind = access.viewer_kind(user)
    team = user.get("team") if kind == "member" else None
    sources = picture["sources"]
    shown_people = [{**p, **(persons_view.demo_details(sources[p["id"]]) if p["demo"]
                             else persons_view.real_details(sources[p["id"]], user, kind))} for p in picture["people"]]

    if kind == "demo_moderator" or access.is_demo(user):  # real requests are anonymous pins for any demo account
        shown_people = [p if p["demo"] else {**p, "priority_why": [], "waiting_min": None} for p in shown_people]
    team_views, suggestions, missions = picture["teams"], picture["suggestions"], picture["assignments"]

    if kind == "demo_moderator":  # it can only act on the demo world, and sees real SOS anonymously
        suggestions = [s for s in suggestions if s["demo"]]
        team_views = [persons_view.anonymous_order(t) for t in team_views]
        missions = [m for m in missions if m["demo"]]
    elif kind == "member":  # a team sees its own assignments only
        missions = [m for m in missions if m["team"]["id"] == team["id"]]

    return {"version": picture["version"], "viewer": {"kind": kind, "team_id": team["id"] if team else None},
            "teams": team_views, "people": shown_people, "areas": picture["areas"], "suggestions": suggestions,
            "assignments": missions, "demo_world": picture["demo_world"], "counts": picture["counts"]}


async def public(since: str | None = None) -> dict | None:

    """Aggregates only: teams, area coverage and counts. No people list, no personal field, no exact SOS point."""

    picture = await _picture(since)

    if picture is None:
        return None

    return {
        "version": picture["version"],
        "teams": [{**{k: t.get(k) for k in ("id", "name", "color", "status", "demo")}, "position": persons_view.public_position(t)}
                  for t in picture["teams"]],
        "areas": [{k: a[k] for k in ("pcode", "name", "state", "waiting", "by_need", "demo")} for a in picture["areas"]],
        "counts": picture["counts"],
    }
