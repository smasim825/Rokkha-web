"""
The demo world: simulated people in need and demo teams that move on their own.

Everything is a pure function of the day and the clock (nothing is stored per tick), so
every viewer sees the same map. Rules ported from Frontend/src/lib/rescueSim.ts.
"""

import random
from datetime import date, datetime, timedelta, timezone
from math import asin, atan2, cos, degrees, radians, sin

from app.core.config import settings
from app.core.database import get_db
from app.modules.operations import geo, repository
from app.modules.scenario import clock as scenario_clock
from app.modules.scenario.derived import operating_areas

ORGANIZATION = "Rokkha Response Network"
ID_PREFIX = "demo-team:"  # only teams with this id are simulated (not the one-click demo team)
_ensured_for = None  # the database the teams were last created in (once per process)
DHAKA = timezone(timedelta(hours=6))

# The scenario's day (fixed, simulated) and the six districts it puts in most danger that day:
# people in need appear where the flood map shows red. Names follow the boundary file.
DAY = scenario_clock.DEMO_DAY
OPERATING_AREAS = [dict(a) for a in operating_areas(DAY)]
BANGLADESH = (88.0, 20.6, 92.7, 26.7)  # lng_min, lat_min, lng_max, lat_max

PLACES = ["Uttar Para", "Dakshin Para", "Purba Para", "Paschim Para", "Haor Para", "Char Para", "Ghat Para",
          "Bazar Para", "Mia Bari", "Khan Bari", "Bandh Para", "Notun Gram", "Majher Char", "Kandi Para"]
LANDMARKS = ["near the mosque", "behind the primary school", "by the embankment", "near the bazar",
             "beside the pond", "next to the tube well", "near the bridge"]
# Each note says what it implies, and the person's flags are raised to match, so the note, the flags
# and the priority always agree (someone on a roof with water rising is never "standard").
NOTES = {
    "injury": [("Man fell from the roof, leg badly hurt.", {"needs": ["medical"]}),
               ("Child with high fever and breathing trouble.", {"needs": ["medical"], "vulnerable": ["children"]}),
               ("Old woman unconscious since morning.", {"needs": ["medical"], "vulnerable": ["elderly"]})],
    "pregnant": [("Woman in labour, needs a hospital.", {"needs": ["medical"], "vulnerable": ["pregnant"]})],
    "house": [("House wall cracking, water at window level.", {"needs": ["house_danger"], "rising": True}),
              ("On the tin roof, water still rising.", {"needs": ["house_danger", "evacuation"], "rising": True})],
    "evacuation": [("Family on the roof, need a boat.", {"needs": ["evacuation"], "rising": True}),
                   ("Cannot leave, road under water.", {"needs": ["evacuation"]})],
    "food": [("No food or clean water for two days.", {"needs": ["food_water"]}),
             ("Tube well flooded, children drinking flood water.", {"needs": ["food_water"], "vulnerable": ["children"]})],
}

TEAM_NAMES = [
    ("Rescue Team Alpha", "#0ea5e9", ["boat", "evacuation", "swimming"]),
    ("Rescue Team Beta", "#f97316", ["food_water", "boat"]),
    ("Rescue Team Gamma", "#ef4444", ["medical", "first_aid"]),

]
# Each demo team's roster: rescuers on duty and what they carry.
ROSTER = {
    "Rescue Team Alpha": (6, ["2 country boats", "life jackets x12", "throw ropes"]),
    "Rescue Team Beta": (5, ["engine boat", "dry food for 60", "water purification tablets"]),
    "Rescue Team Gamma": (4, ["trauma kit", "stretcher", "oxygen cylinder"]),
    "Jaago Boat Unit": (6, ["2 country boats", "life jackets x12", "throw ropes"]),
    "Haor Relief Squad": (5, ["engine boat", "dry food for 60", "water purification tablets"]),
    "Medic Mercy Team": (4, ["trauma kit", "stretcher", "oxygen cylinder"]),
    "Sylhet Flood Watch": (8, ["pickup truck", "life jackets x20", "first-aid kits"]),
    "Northern Char Rescue": (7, ["speed boat", "medical kit", "life jackets x15"]),
    "Brahmaputra Response": (6, ["2 engine boats", "life rings", "rescue ropes"]),
    "Riverbank Aid Corps": (5, ["relief van", "medical kit", "water for 80"]),
    "Delta Quick Response": (9, ["engine boat", "ambulance", "first-aid kits", "relief packs"]),
}

SPEED_MS = 15_000 / 3600  # 15 km/h
DETOUR = 1.3
ON_SITE = timedelta(minutes=12)
REST = timedelta(minutes=5)


# ==========================================
# PEOPLE
# ==========================================

def _destination(lng: float, lat: float, bearing: float, km: float) -> tuple[float, float]:

    d, b, p1, l1 = km / 6371.0, radians(bearing), radians(lat), radians(lng)
    p2 = asin(sin(p1) * cos(d) + cos(p1) * sin(d) * cos(b))
    l2 = l1 + atan2(sin(b) * sin(d) * cos(p1), cos(d) - sin(p1) * sin(p2))

    return degrees(l2), degrees(p2)


def _inside_bangladesh(lng: float, lat: float) -> bool:

    return BANGLADESH[0] < lng < BANGLADESH[2] and BANGLADESH[1] < lat < BANGLADESH[3]


def _area_people(area: dict, day: date) -> list[dict]:

    rnd = random.Random(f"{area['id']}|{day}")
    out = []

    for i in range(area.get("people", 40)):
        lng, lat = _destination(area["lng"], area["lat"], rnd.random() * 360, 1.2 + rnd.random() ** 0.8 * 9.5)
        roll = rnd.random()
        people = 1 if roll < 0.15 else 2 + int(rnd.random() * 4) if roll < 0.75 else 6 + int(rnd.random() * 6)
        vulnerable = [name for name, chance in (("children", 0.45), ("elderly", 0.35), ("pregnant", 0.08), ("disability", 0.08))
                      if rnd.random() < chance]
        serious = rnd.random() < 0.14
        rising = rnd.random() < 0.35
        needs = []
        if serious or "pregnant" in vulnerable or rnd.random() < 0.12:
            needs.append("medical")
        if rnd.random() < 0.6 or rising:
            needs.append("evacuation")
        if rnd.random() < 0.45:
            needs.append("food_water")
        if rnd.random() < 0.2:
            needs.append("house_danger")
        needs = needs or ["food_water"]

        kind = ("injury" if serious else "pregnant" if "pregnant" in vulnerable else "house" if "house_danger" in needs
                else "evacuation" if "evacuation" in needs else "food")
        note, implied = rnd.choice(NOTES[kind])
        needs += [n for n in implied.get("needs", []) if n not in needs]
        vulnerable += [v for v in implied.get("vulnerable", []) if v not in vulnerable]
        rising = rising or implied.get("rising", False)
        place = f"{rnd.choice(PLACES)}, {rnd.choice(LANDMARKS)}"
        waited = 6 + int(rnd.random() ** 1.4 * 260)

        if _inside_bangladesh(lng, lat):
            out.append({"id": f"demo:{area['id']}:{i}", "area_id": area["id"], "lng": lng, "lat": lat, "people": people,
                        "needs": needs, "vulnerable": vulnerable, "serious_injury": serious, "water_rising": rising,
                        "waited_min": waited, "place": place, "note": note, "demo": True})

    return out


def people(day: date = DAY) -> list[dict]:

    return [p for area in OPERATING_AREAS for p in _area_people(area, day)]


def priority_rank(person: dict) -> int:

    # critical 0, urgent 1, standard 2 (the same plain rules as the rescue portal).
    if person["serious_injury"] or ("pregnant" in person["vulnerable"] and "medical" in person["needs"]) \
            or ("house_danger" in person["needs"] and person["water_rising"]):
        return 0

    if person["vulnerable"] or person["water_rising"] or person["waited_min"] >= 180:
        return 1

    return 2


def priority_reasons(person: dict) -> list[str]:

    # WHY a request has its priority: the same three rules as priority_rank, spelled out one by one.
    # Codes, not sentences, so every screen words them in its own language.
    why = []

    if person["serious_injury"]:
        why.append("serious_injury")

    if "pregnant" in person["vulnerable"] and "medical" in person["needs"]:
        why.append("pregnant_medical")

    if "house_danger" in person["needs"] and person["water_rising"]:
        why.append("house_danger_water_rising")

    if person["vulnerable"]:
        why.append("vulnerable")

    if person["water_rising"]:
        why.append("water_rising")

    if person["waited_min"] >= 180:
        why.append("waited_3h")

    return why


# ==========================================
# TEAMS
# ==========================================

async def enabled() -> bool:

    return settings.DEMO_WORLD_ENABLED and await repository.demo_enabled()


async def ensure_demo_teams() -> None:

    global _ensured_for
    db = get_db()

    if _ensured_for is db:
        return

    for (name, color, capabilities), area in zip(TEAM_NAMES, OPERATING_AREAS + OPERATING_AREAS[:2]):
        await repository.ensure_team(ID_PREFIX + name, name, ORGANIZATION, {
            "color": color, "capabilities": capabilities, "demo": True, "status": "available", "order": None,
            "position": None, "base": {"lng": area["lng"], "lat": area["lat"]},
        })
        # Bases follow the scenario's areas (teams made before the scenario existed are moved once).
        await db[repository.TEAMS].update_one({"_id": ID_PREFIX + name}, {"$set": {"base": {"lng": area["lng"], "lat": area["lat"]}}})
        # Roster and capabilities for teams made before they were recorded (an edited roster is kept).
        size, equipment = ROSTER.get(name, (4, []))
        await db[repository.TEAMS].update_one({"_id": ID_PREFIX + name, "size": {"$exists": False}},
                                              {"$set": {"size": size, "equipment": equipment, "capabilities": capabilities}})

    _ensured_for = db


def _aware(moment: datetime) -> datetime:

    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _area_of(base: dict) -> str:

    return min(OPERATING_AREAS, key=lambda a: geo.haversine_m((a["lng"], a["lat"]), (base["lng"], base["lat"])))["id"]


def _travel(a: tuple[float, float], b: tuple[float, float]) -> timedelta:

    return timedelta(seconds=geo.haversine_m(a, b) * DETOUR / SPEED_MS)


def _cycle_order(team: dict, start: datetime, pos, person: dict, out: timedelta, back: timedelta, leg: str) -> dict:

    target = (person["lng"], person["lat"])
    base = (team["base"]["lng"], team["base"]["lat"])
    route, duration, begin = ([list(pos), list(target)], out, start) if leg == "out" else ([list(target), list(base)], back, start + out + ON_SITE)
    length = geo.haversine_m(route[0], route[1]) * DETOUR

    return {"target": {"kind": "sos", "ref": person["id"], "lng": person["lng"], "lat": person["lat"], "label": person["place"]},
            "route": route, "distance_m": length, "eta_s": duration.total_seconds(), "started_at": begin, "by": None, "leg": leg}


def advance(teams: list[dict], persons: list[dict], now: datetime) -> tuple[list[dict], set[str]]:

    """Replay each demo team's cycles from 06:00 Dhaka until now. Pure: same inputs, same output."""

    now = _aware(now)
    day_start = datetime.combine(now.astimezone(DHAKA).date(), datetime.min.time(), tzinfo=DHAKA) + timedelta(hours=6)
    claimed, served = set(), set()
    results: dict[str, dict] = {}
    state = []  # per team: [next_decision_time, position, team, current_cycle]

    for team in sorted((t for t in teams if t.get("demo") and t.get("base") and str(t["id"]).startswith(ID_PREFIX)), key=lambda t: t["id"]):
        order = team.get("order")
        base = (team["base"]["lng"], team["base"]["lat"])
        start, pos = day_start, base

        if order and order.get("by"):  # a moderator's order wins until it is done
            end = _aware(order["started_at"]) + timedelta(seconds=order.get("eta_s") or 0)
            if now < end:
                results[team["id"]] = team
                continue
            if end > day_start and order.get("route"):  # ended earlier than today: start from base
                start, pos = end, tuple(order["route"][-1])

        results[team["id"]] = {**team, "status": "available", "order": None, "position": team["base"]}
        state.append({"t": start, "pos": pos, "team": team, "area": _area_of(team["base"]), "cycle": None})

    while True:
        live = [s for s in state if s["t"] is not None and s["t"] < now]
        if not live:
            break

        s = min(live, key=lambda s: (s["t"], s["team"]["id"]))
        free = [p for p in persons if p["area_id"] == s["area"] and p["id"] not in claimed]

        if not free:
            s["t"] = None
            if s["pos"] != (s["team"]["base"]["lng"], s["team"]["base"]["lat"]):
                results[s["team"]["id"]]["position"] = {"lng": s["pos"][0], "lat": s["pos"][1]}
            continue

        person = min(free, key=lambda p: (priority_rank(p), geo.haversine_m(s["pos"], (p["lng"], p["lat"])), p["id"]))
        claimed.add(person["id"])
        target = (person["lng"], person["lat"])
        base = (s["team"]["base"]["lng"], s["team"]["base"]["lat"])
        out, back = _travel(s["pos"], target), _travel(target, base)
        arrive = s["t"] + out

        if arrive <= now:
            served.add(person["id"])

        end = arrive + ON_SITE + back + REST
        if end > now:
            s["cycle"] = (s["t"], s["pos"], person, out, back, arrive)
            s["t"] = None
        else:
            s["t"], s["pos"] = end, base

    for s in state:
        if s["cycle"] is None:
            continue

        start, pos, person, out, back, arrive = s["cycle"]
        team = s["team"]
        base_pt = team["base"]

        if now < arrive:
            order, status, position = _cycle_order(team, start, pos, person, out, back, "out"), "en_route", {"lng": pos[0], "lat": pos[1]}
        elif now < arrive + ON_SITE:
            order, status, position = _cycle_order(team, start, pos, person, out, back, "out"), "on_site", {"lng": person["lng"], "lat": person["lat"]}
        elif now < arrive + ON_SITE + back:
            order, status, position = _cycle_order(team, start, pos, person, out, back, "back"), "returning", {"lng": person["lng"], "lat": person["lat"]}
        else:
            order, status, position = None, "available", base_pt

        results[team["id"]] = {**team, "status": status, "order": order, "position": position}

    return list(results.values()), served


async def snapshot(now: datetime) -> dict:

    """Demo people and teams as they are at `now`; empty when the demo world is switched off."""

    if not await enabled():
        return {"teams": [], "people": [], "served": set()}

    await ensure_demo_teams()
    persons = people(DAY)
    teams, served = advance(await repository.list_demo_teams(ID_PREFIX), cycling(persons), now)

    return {"teams": teams, "people": [p for p in persons if p["id"] not in served], "served": served}


def cycling(persons: list[dict]) -> list[dict]:

    """The people demo teams go to on their own: none unless self-dispatch is on (then moderators assign)."""

    return persons if settings.DEMO_TEAMS_SELF_DISPATCH else []
