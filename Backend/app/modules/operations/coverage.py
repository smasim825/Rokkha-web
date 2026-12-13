"""Which areas need help, which are covered, and which team to suggest (pure scoring, no I/O)."""

from datetime import datetime, timezone

from app.modules.operations import geo
from app.modules.operations.demo_world import DETOUR, SPEED_MS, priority_rank
from app.modules.scenario import data as scenario_data
from app.modules.scenario import levels

PRIORITY_BY_RANK = ("critical", "urgent", "standard")
WEIGHT = {"critical": 5, "urgent": 3, "standard": 1}
UNITS_PER_TEAM = 10

# What each capability can do for a waiting need ("other" is covered by any team).
COVERS = {
    "food_water": {"food_water"},
    "medical": {"medical"},
    "evacuation": {"evacuation", "house_danger"},
    "boat": {"evacuation", "house_danger"},
    "swimming": {"evacuation"},
    "first_aid": {"medical"},
}
CAPABILITY_EN = {"boat": "a boat", "medical": "medical help", "food_water": "food and water", "evacuation": "evacuation",
                 "swimming": "swimmers", "first_aid": "first aid"}
CAPABILITY_BN = {"boat": "নৌকা", "medical": "চিকিৎসা", "food_water": "খাবার ও পানি", "evacuation": "উদ্ধার",
                 "swimming": "সাঁতারু", "first_aid": "প্রাথমিক চিকিৎসা"}
BN_DIGITS = str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯")


def priority(person: dict) -> str:

    # One rule: the same triage as the demo world and the rescue portal.
    return PRIORITY_BY_RANK[priority_rank(person)]


def _aware(moment: datetime) -> datetime:

    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _covers(team: dict, needs) -> bool:

    capabilities = team.get("capabilities") or []

    if not capabilities:
        return True

    return any(n == "other" or n in COVERS.get(c, ()) for c in capabilities for n in needs)


def _match(team: dict, needs) -> int:

    capabilities = team.get("capabilities") or []

    return sum(1 for n in needs if n == "other" or any(n in COVERS.get(c, ()) for c in capabilities))


def _target_area(team: dict):

    target = (team.get("order") or {}).get("target")

    if not target or target.get("lng") is None or target.get("lat") is None:
        return None

    return geo.area_of(target["lng"], target["lat"])


def _eta_min(team: dict, now: datetime) -> float:

    eta_at = team.get("eta_at")

    return 0.0 if eta_at is None else max(0.0, (_aware(eta_at) - _aware(now)).total_seconds() / 60)


def _state(need: float, help_units: float, team_count: int) -> str:

    if need <= 0:
        return "none"
    if help_units < 0.25 * need:
        return "red"
    if help_units < need:
        return "amber"
    if help_units >= 2 * need and team_count >= 2:
        return "over"
    return "green"


def _build(people: list[dict], teams: list[dict], risk_by_district: dict, demo: bool, now: datetime) -> list[dict]:

    found: dict[str, dict] = {}

    for person in people:
        area = geo.area_of(person["lng"], person["lat"])

        if area is None:
            continue

        chance = risk_by_district.get(area["district_pcode"])
        entry = found.setdefault(area["pcode"], {**area, "need": 0.0, "waiting": 0, "being_helped": 0, "by_need": {}, "_pts": [],
                                                 # The district's flood level, exactly as the map shows it.
                                                 "flood_chance": chance,
                                                 "flood_level": levels.from_probability(chance, scenario_data.thresholds())})
        risk = chance or 0
        entry["need"] += WEIGHT[priority(person)] * (1.5 if person.get("vulnerable") else 1) * (1 + risk)
        count = person.get("people", 1)
        # "Waiting" is people nobody is helping yet; people with a team on the way or there are "being helped".
        if person.get("status", "available") == "available":
            entry["waiting"] += count
        else:
            entry["being_helped"] += count
        entry["_pts"].append((person["lng"], person["lat"]))

        for need in person.get("needs", []):
            entry["by_need"][need] = entry["by_need"].get(need, 0) + count

    team_areas = [(t, _target_area(t)) for t in teams if bool(t.get("demo")) == demo and t.get("status") in ("on_site", "en_route")]
    result = []

    for pcode, entry in found.items():
        on_site, coming, help_ = [], [], 0.0

        for team, area in team_areas:
            if area is None or area["pcode"] != pcode or not _covers(team, entry["by_need"]):
                continue
            if team["status"] == "on_site":
                on_site.append(team["id"])
                help_ += 1.0
            else:
                coming.append(team["id"])
                help_ += 0.6 * max(0.3, 1 - _eta_min(team, now) / 120)

        pts = entry.pop("_pts")
        result.append({
            **entry,
            "need": round(entry["need"], 2),
            "help": round(help_, 2),
            "state": _state(entry["need"], help_ * UNITS_PER_TEAM, len(on_site) + len(coming)),
            "teams_on_site": on_site,
            "teams_coming": coming,
            "demo": demo,
            "center": {"lng": sum(p[0] for p in pts) / len(pts), "lat": sum(p[1] for p in pts) / len(pts)},
        })

    return result


def areas(people: list[dict], teams: list[dict], risk_by_district: dict[str, float], now: datetime | None = None) -> list[dict]:

    # Demo people are only helped by demo teams, real people by real teams.
    now = now or datetime.now(timezone.utc)
    result = []

    for demo in (True, False):
        result += _build([p for p in people if bool(p.get("demo")) == demo], teams, risk_by_district, demo, now)

    return result


def _reason(area: dict, team: dict, distance_m: float) -> tuple[str, str]:

    """One plain question naming the place, e.g.
    "Netrakona Sadar: 101 people, no team. Send Brahmaputra Response (1.3 km, has a boat)?" """

    caps = [c for c in (team.get("capabilities") or []) if c in CAPABILITY_EN]
    km = f"{distance_m / 1000:.1f}"
    has_team = bool(area["teams_on_site"] or area["teams_coming"])
    people = area["waiting"]
    place = area.get("name") or area["pcode"]
    en_people = "1 person" if people == 1 else f"{people} people"
    en = f"{place}: {en_people}, {'help is short' if has_team else 'no team'}. Send {team['name']} ({km} km"
    bn = f"{place}: {people} জন, {'সহায়তা কম' if has_team else 'কোনো দল নেই'}। {team['name']} পাঠাবেন? ({km} কিমি"

    if caps:
        en += ", has " + " and ".join(CAPABILITY_EN[c] for c in caps)
        bn += ", সাথে " + ", ".join(CAPABILITY_BN[c] for c in caps)

    return en + ")?", (bn + ")").translate(BN_DIGITS)


def _free(team: dict) -> bool:

    if team.get("status") == "available":
        return True

    # The demo world keeps every demo team busy on its own automatic rounds (orders with no `by`), so
    # none is ever "available": those rounds may be interrupted. A moderator's order (with `by`) may not.
    return bool(team.get("demo")) and not (team.get("order") or {}).get("by")


def suggest(areas: list[dict], teams: list[dict], now: datetime) -> list[dict]:

    by_id = {t["id"]: t for t in teams}
    pool = {t["id"]: t for t in teams if _free(t) and t.get("position")}

    for area in areas:  # a team on site in an over-served area can be spared
        if area["state"] == "over":
            for tid in area["teams_on_site"]:
                if tid in by_id and by_id[tid].get("position"):
                    pool.setdefault(tid, by_id[tid])

    needy = sorted((a for a in areas if a["state"] in ("red", "amber")), key=lambda a: (a["state"] != "red", -a["need"]))
    used, out = set(), []

    for area in needy:
        needs = list(area["by_need"])
        target = (area["center"]["lng"], area["center"]["lat"])
        ranked = []

        for team in pool.values():
            if team["id"] in used or bool(team.get("demo")) != area["demo"] or not _covers(team, needs):
                continue
            pos = (team["position"]["lng"], team["position"]["lat"])
            distance = geo.haversine_m(pos, target) * DETOUR
            ranked.append((distance / SPEED_MS / 60, -_match(team, needs), team["id"], team, distance))

        if not ranked:
            continue

        eta, _, _, team, distance = min(ranked, key=lambda r: r[:3])
        used.add(team["id"])
        reason_en, reason_bn = _reason(area, team, distance)
        out.append({"area_pcode": area["pcode"], "team_id": team["id"], "distance_m": round(distance), "eta_min": round(eta),
                    "reason_en": reason_en, "reason_bn": reason_bn, "demo": area["demo"]})

        if len(out) == 3:
            break

    return out
