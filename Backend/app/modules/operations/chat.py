"""
Team chat: channels `all`, `team:{id}`, `demo` and `public`.

Rights: a real moderator may use every channel (`public` publishes an announcement and is echoed
into `all`); a team member uses `all` and their own team; the demo moderator only `demo`. The demo
channel also shows automatic messages synthesised from the demo teams' status changes in the last
two hours (replayed from the simulation, never stored).
"""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from app.core.database import get_db
from app.modules.admin import audit
from app.modules.admin import service as admin_service
from app.modules.admin.permissions import has_permission
from app.modules.operations import access, demo_world, repository
from app.modules.operations.snapshot import CHAT
from app.modules.rescue import repository as rescue_repository

LIMIT = 200
AUTO_WINDOW = timedelta(hours=2)
AUTO_STEP = timedelta(minutes=5)


class ChatError(Exception):

    def __init__(self, status_code: int, detail: str):
        self.status_code = status_code
        self.detail = detail


def _aware(moment: datetime) -> datetime:

    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _own_team(user: dict) -> str | None:

    return (user.get("team") or {}).get("id")


async def _check(user: dict, channel: str) -> None:

    kind = access.viewer_kind(user)

    # Any demo account (moderator or one-click rescuer) stays in the demo channel: demo and real never mix.
    if access.is_demo(user):
        if channel != "demo":
            raise ChatError(403, "Demo accounts can only use the demo channel.")
        if kind in ("member", "demo_moderator"):
            return

    if channel not in ("all", "demo", "public") and not (channel.startswith("team:") and len(channel) > 5 and len(channel) <= 80):
        raise ChatError(422, "Unknown channel.")

    if kind == "moderator":
        if channel.startswith("team:") and await repository.find_team(channel[5:]) is None:
            raise ChatError(404, "Team not found")
        return

    if kind == "member" and (channel == "all" or channel == f"team:{_own_team(user)}"):
        return

    raise ChatError(403, "You cannot use this channel.")


def _out(document: dict) -> dict:

    return {"id": document["_id"], "channel": document["channel"], "text": document["text"], "at": _aware(document["at"]),
            "sender": document["sender"], "auto": bool(document.get("auto", False))}


def _document(channel: str, text: str, user: dict, at: datetime) -> dict:

    # updated_at = at: a message is part of the shared change version.
    sender = {"name": user["name"], "team_name": (user.get("team") or {}).get("name"),
              "role_label": "Moderator" if user["role"] == "admin" else "Team"}

    return {"_id": str(uuid4()), "channel": channel, "text": text, "at": at, "updated_at": at, "sender": sender, "user_id": user["id"]}


async def post(user: dict, channel: str, text: str) -> dict:

    await _check(user, channel)
    at = rescue_repository.now()
    document = _document(channel, text, user, at)

    if channel == "public":
        # The same permission the announcements screen needs.
        if not has_permission(user, "announcements.publish"):
            raise ChatError(403, "Your account is not allowed to publish announcements.")

        # Announcement rules apply (not an official warning, 3+ characters): refused as 422 before anything is stored.
        from app.modules.admin.router import check_not_official

        title = text[:60].strip()

        try:
            check_not_official(text)
        except ValueError as error:
            raise ChatError(422, str(error))

        if len(title) < 3 or len(text) < 3:
            raise ChatError(422, "A public message must be at least 3 characters.")

        ann = await admin_service.publish_announcement(user, title, text, "info", [])
        await audit.record(user, "announcement_published", "announcement", ann["id"], ann["title"], details={"level": "info", "districts": "all", "via": "chat"})
        await get_db()[CHAT].insert_one({**_document("all", text, user, at), "_id": str(uuid4())})

    await get_db()[CHAT].insert_one(document)

    return _out(document)


def _parse_after(after: str | None) -> datetime | None:

    if not after:
        return None

    try:
        return _aware(datetime.fromisoformat(after.strip().replace(" ", "+").replace("Z", "+00:00")))
    except ValueError:
        raise ChatError(422, "after must be an ISO date and time.")


_cache: tuple | None = None  # (key, messages): only the latest entry is kept


def _automatic(now: datetime, teams: list[dict], day_people) -> list[dict]:

    # Replay the simulation every few minutes and report each status change of a demo team.
    now = _aware(now)
    seen: dict[str, str] = {}
    messages = []
    instant = now - AUTO_WINDOW - AUTO_STEP

    while instant <= now:
        persons = day_people(demo_world.DAY)
        advanced, _ = demo_world.advance(teams, persons, instant)

        for team in advanced:
            status = team["status"]
            before = seen.get(team["id"])
            seen[team["id"]] = status

            if before is None or before == status or instant < now - AUTO_WINDOW:
                continue

            if status == "on_site":
                where = ((team.get("order") or {}).get("target") or {}).get("label") or "the site"
                text = f"Reached {where}"
            elif status == "returning":
                text = "Returning to base"
            else:
                continue

            messages.append({"_id": f"auto:{team['id']}:{instant.strftime('%Y%m%dT%H%M')}:{status}", "channel": "demo", "text": text,
                             "at": instant, "sender": {"name": team["name"], "team_name": team["name"], "role_label": "Team"}, "auto": True})

        instant += AUTO_STEP

    return messages


async def read(user: dict, channel: str, after: str | None) -> list[dict]:

    await _check(user, channel)
    since = _parse_after(after)
    query: dict = {"channel": channel}

    if since is not None:
        query["at"] = {"$gt": since}

    # Newest 200 (or, when following from `after`, the oldest 200 after it so none is skipped); oldest first.
    cursor = get_db()[CHAT].find(query).sort("at", 1 if since is not None else -1).limit(LIMIT)
    messages = [_out(d) async for d in cursor]
    messages.sort(key=lambda m: m["at"])

    if channel == "demo" and await demo_world.enabled():
        global _cache
        now = rescue_repository.now()
        key = (id(get_db()), int(now.timestamp() // 60), True)

        # The replay is CPU-bound and the page polls every few seconds: compute it once a minute.
        if _cache is None or _cache[0] != key:
            await demo_world.ensure_demo_teams()
            teams = await repository.list_demo_teams(demo_world.ID_PREFIX)
            _cache = (key, [_out(d) for d in _automatic(now, teams, demo_world.people)])

        automatic = _cache[1]
        messages += [m for m in automatic if since is None or m["at"] > since]
        messages.sort(key=lambda m: (m["at"], m["id"]))
        messages = messages[-LIMIT:] if since is None else messages[:LIMIT]

    return messages
