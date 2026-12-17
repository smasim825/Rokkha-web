"""People in need as the Command centre shows them, and what each viewer may see (personal fields, exact points)."""

from datetime import datetime, timezone

from app.modules.operations import access, coverage, demo_world, geo
from app.modules.rescue import service as rescue_service
from app.modules.rescue.schemas import Place

FAKE_NAMES = ["Rahim", "Karima", "Abdul", "Shirin", "Jamal", "Nasima", "Habib", "Fatema", "Rafiq", "Morjina"]


def _aware(moment: datetime) -> datetime:

    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


# ==========================================
# PEOPLE
# ==========================================

def core(id_: str, kind: str, lng: float, lat: float, approximate: bool, source: dict, waited_min: float,
         status: str, team_id: str | None, demo: bool) -> dict:

    # What every viewer with a people list sees, plus the fields the triage rule needs.
    return {"id": id_, "kind": kind, "lng": lng, "lat": lat, "approximate": approximate,
            "status": status, "needs": source.get("needs") or [], "people": source.get("people", 1),
            "vulnerable": source.get("vulnerable") or [], "team_id": team_id, "demo": demo,
            "serious_injury": bool(source.get("serious_injury")), "water_rising": bool(source.get("water_rising")),
            "waited_min": waited_min}


def real(request: dict, now: datetime) -> dict | None:

    location = request.get("location")

    if location:
        lng, lat = location["coordinates"]
        approximate = False
    else:  # described place only: its upazila, else its district (drawn as approximate)
        place = request.get("place") or {}
        district = place.get("district_pcode") or (request.get("district") or {}).get("pcode")
        point = geo.approximate_point(district, place.get("upazila"))
        if point is None:
            return None
        lng, lat, _ = point
        approximate = True

    waited = (_aware(now) - _aware(request.get("received_at") or now)).total_seconds() / 60

    return core(request["id"], "sos", lng, lat, approximate, request, waited, request["status"],
                 (request.get("team") or {}).get("id"), False)


def real_details(request: dict, user: dict, kind: str) -> dict:

    if kind == "demo_moderator" or access.is_demo(user):  # anonymous pins only (6.6), demo rescuers too
        return {}

    shown = rescue_service.for_viewer(request, user)  # contact details only for the teams on it, and moderators
    place = shown.get("place")

    # The same fields the board's SosResponse shows (stored extras never leak).
    return {"name": shown.get("contact_name"), "phone": shown.get("contact_phone"),
            "place": Place.model_validate(place).model_dump() if place else None,
            "note": shown.get("note"), "reference": shown.get("reference"),
            # The sender's own answers, and a separate AI-written summary. Neither feeds priority.
            "quick_answers": shown.get("quick_answers"), "ai_summary": _summary(shown.get("ai_summary"))}


def _summary(value: dict | None) -> dict | None:

    if not value:
        return None

    moment = value.get("generated_at")

    return {**value, "generated_at": moment.isoformat() if hasattr(moment, "isoformat") else moment}


def demo_details(person: dict) -> dict:

    # Made up, like the person: safe for every viewer with a people list.
    n = int(person["id"].rsplit(":", 1)[1])
    area, _, landmark = person["place"].partition(", ")

    return {"name": f"{FAKE_NAMES[n % len(FAKE_NAMES)]} (demo)", "phone": f"+880 1000-{n:06d}",
            "place": {"area": area, "landmark": landmark or None}, "note": person["note"],
            "reference": f"RK-{person['area_id'][:3].upper()}{n:03d}"}


def helped(team_views: list[dict]) -> dict[str, tuple[str, str]]:

    # Demo people a team is heading to / working at: person id -> (status, team id).
    out = {}

    for team in team_views:
        target = (team.get("order") or {}).get("target") or {}
        if team["status"] in ("en_route", "on_site") and str(target.get("ref") or "").startswith("demo:"):
            out[target["ref"]] = ("en_route" if team["status"] == "en_route" else "arrived", team["id"])

    return out


def anonymous_order(team: dict) -> dict:

    # A real team's order label can be an SOS reference or a typed place: not for the demo moderator.
    order = team.get("order")

    if team.get("demo") or not order or not order.get("target"):
        return team

    return {**team, "order": {**order, "target": {**order["target"], "label": None}}}


def shown(person: dict) -> dict:

    area = geo.area_of(person["lng"], person["lat"])
    hidden = ("serious_injury", "water_rising", "waited_min")

    return {**{k: v for k, v in person.items() if k not in hidden},
            "priority": coverage.priority(person), "area_pcode": area["pcode"] if area else None,
            "priority_why": demo_world.priority_reasons(person), "waiting_min": round(person["waited_min"])}



def public_position(team: dict) -> dict | None:

    # A real team at or heading to an SOS would give away the person's exact point: show the upazila centre.
    position = team.get("position")

    if team.get("demo") or not position:
        return position

    target = (team.get("order") or {}).get("target") or {}
    base = team.get("base")

    if target.get("kind") == "sos" and target.get("lng") is not None:
        return geo.blurred(target["lng"], target["lat"])

    if base and (position["lng"], position["lat"]) == (base["lng"], base["lat"]):
        return position  # at its base: not a person's location

    return geo.blurred(position["lng"], position["lat"])
