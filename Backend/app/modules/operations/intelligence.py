"""
Rescue operations decision support: what is known about one request, which free teams could go, and up to three
ways of responding, scored and explained. GET /ops/intelligence, POST /ops/intelligence/ask.

Read-only. Nothing here assigns or moves a team: a moderator authorises a plan through the existing
POST /ops/assignments (role check, demo isolation, one-active-team lock, audit log), and a second team joins
through the existing support order once the first has accepted.

Everything is computed from stored records and the road router. The language model (see `ask`) only words
these results; it never produces a distance, time, capability or score.

Plan suitability (0-100) = sum of the weighted criteria below x reach.

    capability   30  share of the group's needs the plan's teams can meet, by recorded capability
    response     25  time until the first team arrives: exp(-minutes / 36)
    care         10  medical or first-aid skills when children, elderly, disabled or pregnant people are reported
    capacity     10  rescuers x 3 against the number of people (unknown team size counts half)
    route        10  road route to a GPS point 1.0, road route to an approximate point 0.5, no road route 0.2
    redundancy   10  a second team 1.0, one team with an alternative road 0.4, otherwise 0
    simplicity    5  one team 1.0, two teams 0.4 (two teams have to be coordinated)

reach is recommend.reach(): 1 while the first team arrives within the priority's waiting limit, down to 0.4.
A suitability score compares plans for this request. It is not a probability that the rescue succeeds.
"""

import asyncio
import logging
import re
import time
from math import exp

import httpx

from app.core.config import settings
from app.core.database import get_db
from app.modules.assistant import service as assistant
from app.modules.operations import access, assignments, geo, recommend
from app.modules.operations.assignments import AssignmentError
from app.modules.rescue import repository as rescue_repository

log = logging.getLogger(__name__)

WEIGHTS = {"capability": 30, "response": 25, "care": 10, "capacity": 10, "route": 10, "redundancy": 10, "simplicity": 5}
MAX_ROUTED_TEAMS = 6
MAX_PLANS = 3
ROUTE_TIMEOUT_S = 5.0
CACHE_TTL_S = 300
MAX_POINTS = 400

_route_cache: dict = {}
# Tests replace this with httpx.MockTransport so they never go online.
_transport: httpx.AsyncBaseTransport | None = None


def T(en: str, bn: str) -> dict:
    return {"en": en, "bn": bn}


def _bn(value) -> str:
    return str(value).translate(recommend.BN_DIGITS)


def _minutes(seconds: float) -> int:
    return max(1, round(seconds / 60))


# ==========================================
# ROUTES
# ==========================================

def _thin(coords: list) -> list:
    step = -(-len(coords) // MAX_POINTS)
    out = coords[::step]
    if out[-1] != coords[-1]:
        out.append(coords[-1])
    return out


def parse_routes(body: dict) -> list[dict]:
    """The router's answer as [{distance_m, dry_s, coordinates}], best first; [] for anything unusable."""
    if not isinstance(body, dict) or body.get("code") != "Ok":
        return []
    out = []
    for route in (body.get("routes") or [])[:3]:
        coords = (route.get("geometry") or {}).get("coordinates") or []
        distance, duration = route.get("distance"), route.get("duration")
        if len(coords) < 2 or not isinstance(distance, (int, float)) or distance < 0:
            continue
        out.append({"distance_m": round(distance),
                    "dry_s": round(duration) if isinstance(duration, (int, float)) else None,
                    "coordinates": _thin(coords)})
    return out


async def _fetch_routes(client: httpx.AsyncClient, start: dict, end: dict) -> list[dict]:
    key = (round(start["lng"], 4), round(start["lat"], 4), round(end["lng"], 4), round(end["lat"], 4))
    cached = _route_cache.get(key)
    if cached and time.monotonic() - cached[0] < CACHE_TTL_S:
        return cached[1]
    url = (f"{settings.OPS_ROUTER_URL}/route/v1/driving/{start['lng']:.5f},{start['lat']:.5f};{end['lng']:.5f},{end['lat']:.5f}"
           "?alternatives=true&overview=simplified&geometries=geojson")
    try:
        response = await client.get(url)
        routes = parse_routes(response.json())
    except (httpx.HTTPError, ValueError):
        log.info("Road router unavailable; using a straight-line estimate")
        return []  # not cached: the router may be back on the next look
    if len(_route_cache) > 1000:
        _route_cache.clear()
    _route_cache[key] = (time.monotonic(), routes)
    return routes


async def _routes_for(group: dict, teams: list[dict]) -> dict[str, list[dict]]:
    if not settings.OPS_ROAD_ROUTING or not teams:
        return {}
    async with httpx.AsyncClient(timeout=ROUTE_TIMEOUT_S, transport=_transport) as client:
        found = await asyncio.gather(*(_fetch_routes(client, t["position"], group) for t in teams))
    return {t["id"]: routes for t, routes in zip(teams, found)}


# ==========================================
# SITUATION
# ==========================================

NEED_LABEL = {"evacuation": ("evacuation", "সরিয়ে নেওয়া"), "house_danger": ("house unsafe", "ঘর অনিরাপদ"),
              "medical": ("medical help", "চিকিৎসা"), "food_water": ("food and water", "খাবার ও পানি"), "other": ("other help", "অন্য সাহায্য")}
QUESTIONS = {
    "water_entering": ("Water entering the building", "ঘরে পানি ঢুকছে"),
    "water_rising": ("Water rising quickly", "পানি দ্রুত বাড়ছে"),
    "trapped": ("Someone trapped", "কেউ আটকে আছেন"),
    "injured": ("Someone injured", "কেউ আহত"),
    "needs_evacuation_help": ("Extra help needed to evacuate", "সরাতে বাড়তি সাহায্য লাগবে"),
}
ANSWER = {"yes": ("yes", "হ্যাঁ"), "no": ("no", "না"), "unsure": ("not sure", "নিশ্চিত নন")}
PRIORITY = {"critical": ("Critical", "সংকটাপন্ন"), "urgent": ("Urgent", "জরুরি"), "standard": ("Standard", "সাধারণ")}
LEVEL = {"low": ("low risk", "কম ঝুঁকি"), "get_ready": ("get ready", "প্রস্তুত থাকুন"), "danger": ("danger", "বিপদ")}


def assess(group: dict, source: dict, flood_level: str | None, priority: str, waited_min: float | None, demo: bool) -> dict:
    """What is known about the request, each fact with where it comes from:
    reported (the sender said so), verified (the server recorded it), estimated (computed), unknown."""
    facts: list[dict] = []
    missing: list[dict] = []

    def add(key, basis, label, value):
        facts.append({"key": key, "basis": basis, "label": label, "value": value})

    add("priority", "estimated", T("Priority (triage rule)", "অগ্রাধিকার (নিয়ম অনুযায়ী)"), T(*PRIORITY.get(priority, (priority, priority))))
    if waited_min is not None:
        m = round(waited_min)
        add("waiting", "verified", T("Waiting", "অপেক্ষায়"), T(f"{m} min", f"{_bn(m)} মিনিট"))
    needs = group.get("needs") or []
    if needs:
        add("needs", "reported", T("Needs", "প্রয়োজন"),
            T(", ".join(NEED_LABEL.get(x, (x, x))[0] for x in needs), ", ".join(NEED_LABEL.get(x, (x, x))[1] for x in needs)))
    else:
        missing.append(T("What help is needed", "কী সাহায্য লাগবে"))
    people = int(group.get("people") or 1)
    add("people", "reported", T("People", "মানুষ"), T(str(people), _bn(people)))

    vulnerable = [v for v in group.get("vulnerable") or [] if v in recommend.WHO_EN]
    if vulnerable:
        add("vulnerable", "reported", T("Vulnerable people", "ঝুঁকিতে থাকা মানুষ"),
            T(", ".join(recommend.WHO_EN[v] for v in vulnerable), ", ".join(recommend.WHO_BN[v] for v in vulnerable)))
    else:
        missing.append(T("Whether children, elderly or disabled people are present (none reported)",
                         "শিশু, বয়স্ক বা প্রতিবন্ধী কেউ আছেন কি না (কিছু জানানো হয়নি)"))

    answers = source.get("quick_answers") or {}
    flags = {"water_rising": group.get("water_rising"), "injured": group.get("serious_injury")}
    for key, (en, bn) in QUESTIONS.items():
        answer = answers.get(key) or ("yes" if flags.get(key) else None)
        if answer in ("yes", "no"):
            add(key, "reported", T(en, bn), T(*ANSWER[answer]))
        elif answer == "unsure":
            add(key, "unknown", T(en, bn), T(*ANSWER["unsure"]))
        else:
            missing.append(T(f"{en}: not answered", f"{bn}: উত্তর নেই"))

    if group.get("approximate"):
        add("location", "estimated", T("Location", "অবস্থান"), T("approximate: centre of the named upazila or district", "আনুমানিক: বলা উপজেলা বা জেলার মাঝামাঝি"))
        missing.append(T("Exact location (no GPS point was sent)", "সঠিক অবস্থান (জিপিএস পাঠানো হয়নি)"))
    else:
        add("location", "reported", T("Location", "অবস্থান"), T("point sent with the request, not checked on the ground", "অনুরোধের সঙ্গে পাঠানো বিন্দু, মাঠে যাচাই হয়নি"))

    if flood_level and flood_level in LEVEL:
        label = T("Flood level in the area (simulated week)", "এলাকার বন্যার মাত্রা (সিমুলেটেড সপ্তাহ)") if demo else T("Flood level in the area (district model)", "এলাকার বন্যার মাত্রা (জেলার মডেল)")
        add("flood_level", "estimated", label, T(*LEVEL[flood_level]))
    else:
        missing.append(T("Flood level for this area", "এই এলাকার বন্যার মাত্রা"))

    add("roads", "unknown", T("Road closures and water depth", "রাস্তা বন্ধ ও পানির গভীরতা"), T("no live source is connected", "কোনো লাইভ উৎস যুক্ত নেই"))

    hazards = []
    if answers.get("water_rising") == "yes" or group.get("water_rising"):
        hazards.append(T("Water reported to be rising quickly", "পানি দ্রুত বাড়ছে বলে জানানো হয়েছে"))
    if answers.get("trapped") == "yes":
        hazards.append(T("Someone is reported trapped", "কেউ আটকে আছেন বলে জানানো হয়েছে"))
    if answers.get("injured") == "yes" or group.get("serious_injury"):
        hazards.append(T("An injury is reported", "আঘাতের কথা জানানো হয়েছে"))
    if flood_level == "danger":
        hazards.append(T("The area is at flood Danger level: roads may be under water", "এলাকাটি বন্যার বিপদ স্তরে: রাস্তা পানির নিচে থাকতে পারে"))

    return {"facts": facts, "missing": missing, "hazards": hazards}


# ==========================================
# TEAMS
# ==========================================

def team_view(team: dict, group: dict, routes: list[dict]) -> dict:
    straight = geo.haversine_m((team["position"]["lng"], team["position"]["lat"]), (group["lng"], group["lat"]))
    travel = recommend.road_travel(routes[0]["distance_m"]) if routes else recommend.straight_travel(team["position"], group)
    return {
        "team_id": team["id"], "name": team["name"], "color": team.get("color"),
        "capabilities": team.get("capabilities") or [], "equipment": team.get("equipment") or [], "size": team.get("size"),
        "position": team["position"], "available": True, "unavailable_reason": None,
        "straight_m": round(straight), "travel": travel,
        "routes": [{**r, "eta_s": round(r["distance_m"] / recommend.SPEED_MS)} for r in routes],
    }


# ==========================================
# PLANS
# ==========================================

def _need_coverage(teams: list[dict], rules: list[dict]) -> tuple[float, list[str]]:
    """(share of the needs met by the best team for each need, needs nobody in the plan can meet at all)."""
    total = sum(r["weight"] for r in rules)
    got, uncovered = 0.0, []
    for rule in rules:
        if rule.get("any"):
            got += rule["weight"]
            continue
        best = 0.0
        for team in teams:
            caps = set(team["capabilities"])
            best = max(best, 1.0 if caps & set(rule["full"]) else 0.5 if caps & set(rule["part"]) else 0.0)
        got += rule["weight"] * best
        if best == 0:
            uncovered.append(rule["key"])
    return (got / total if total else 1.0), uncovered


def score_plan(teams: list[dict], group: dict, rules: list[dict], priority: str) -> dict:
    coverage, uncovered = _need_coverage(teams, rules)
    first = min(teams, key=lambda t: t["travel"]["eta_s"])
    minutes = first["travel"]["eta_s"] / 60
    people = max(1, int(group.get("people") or 1))
    sizes = [t["size"] for t in teams]
    capacity = 0.5 if not all(sizes) else min(1.0, sum(sizes) * recommend.PEOPLE_PER_RESCUER / people)
    caps = {c for t in teams for c in t["capabilities"]}
    care = 1.0 if not group.get("vulnerable") or caps & {"medical", "first_aid"} else 0.3
    on_road = all(t["routes"] for t in teams)
    route = 0.2 if not on_road else 0.5 if group.get("approximate") else 1.0
    redundancy = 1.0 if len(teams) > 1 else 0.4 if len(first["routes"]) > 1 else 0.0
    values = {"capability": coverage, "response": exp(-minutes / recommend.TRAVEL_SCALE_MIN), "care": care, "capacity": capacity,
              "route": route, "redundancy": redundancy, "simplicity": 1.0 if len(teams) == 1 else 0.4}
    breakdown = [{"key": k, "weight": w, "points": round(w * values[k], 1)} for k, w in WEIGHTS.items()]
    reach = recommend.reach(minutes, priority)
    return {"score": round(sum(b["points"] for b in breakdown) * reach), "reach": round(reach, 2), "breakdown": breakdown,
            "coverage": coverage, "uncovered": uncovered}


def _describe(kind: str, teams: list[dict], scored: dict, group: dict, rules: list[dict], priority: str, spare: list[dict]) -> dict:
    lead = teams[0]
    etas = [_minutes(t["travel"]["eta_s"]) for t in teams]
    first = min(etas)
    people = max(1, int(group.get("people") or 1))
    limit = recommend.LIMIT_MIN.get(priority, 180)
    caps = {c for t in teams for c in t["capabilities"]}
    pros, cons, risks, contingencies = [], [], [], []

    for rule in rules:
        if rule.get("any"):
            continue
        holder = next((t for t in teams if set(t["capabilities"]) & set(rule["full"])), None)
        need_en, need_bn = recommend.NEED_EN[rule["key"]], recommend.NEED_BN[rule["key"]]
        if holder:
            pros.append(T(f"{holder['name']} is equipped for {need_en}", f"{holder['name']} {need_bn}-এর জন্য প্রস্তুত"))
        elif rule["key"] in scored["uncovered"]:
            cons.append(T(f"No capability recorded for {need_en}", f"{need_bn}-এর দক্ষতা নথিভুক্ত নেই"))
        else:
            cons.append(T(f"Only a partial match for {need_en}", f"{need_bn}-এর জন্য আংশিক মিল"))

    if first <= limit:
        pros.append(T(f"First team expected in about {first} min, inside the {limit} min limit for this priority",
                      f"প্রথম দল প্রায় {_bn(first)} মিনিটে, এই অগ্রাধিকারের {_bn(limit)} মিনিট সীমার মধ্যে"))
    else:
        cons.append(T(f"First team expected in about {first} min, past the {limit} min limit for this priority",
                      f"প্রথম দল প্রায় {_bn(first)} মিনিটে, এই অগ্রাধিকারের {_bn(limit)} মিনিট সীমা ছাড়িয়ে"))

    sizes = [t["size"] for t in teams]
    rescuers = sum(sizes) if all(sizes) else None
    if rescuers is None:
        cons.append(T("Team size is not recorded, so capacity is unknown", "দলের আকার নথিভুক্ত নেই, তাই সামর্থ্য অজানা"))
    elif rescuers * recommend.PEOPLE_PER_RESCUER >= people:
        pros.append(T(f"{rescuers} rescuers for {people} {'person' if people == 1 else 'people'}", f"{_bn(people)} জনের জন্য {_bn(rescuers)} জন উদ্ধারকারী"))
    else:
        cons.append(T(f"{rescuers} rescuers may need more than one trip for {people} people", f"{_bn(people)} জনের জন্য {_bn(rescuers)} জন উদ্ধারকারীর একাধিকবার যেতে হতে পারে"))

    if group.get("vulnerable") and not caps & {"medical", "first_aid"}:
        cons.append(T("Vulnerable people reported, but no medical or first-aid skill in this plan", "ঝুঁকিতে থাকা মানুষ আছেন, কিন্তু এই পরিকল্পনায় চিকিৎসা বা প্রাথমিক চিকিৎসা নেই"))
    if len(teams) > 1:
        pros.append(T("If one team is delayed, the other is still on its way", "একটি দল দেরি করলেও অন্যটি পথে থাকবে"))
        cons.append(T("Two teams must be coordinated, and one more team is tied up", "দুটি দলকে সমন্বয় করতে হবে, আর একটি দল বেশি ব্যস্ত থাকবে"))

    risks.append(T("Road safety is unverified: there is no live road-closure or water-depth data", "পথের নিরাপত্তা যাচাই হয়নি: রাস্তা বন্ধ বা পানির গভীরতার লাইভ তথ্য নেই"))
    for t in teams:
        if not t["routes"]:
            risks.append(T(f"No road route was found for {t['name']}: its distance is a straight-line estimate", f"{t['name']}-এর জন্য সড়কপথ পাওয়া যায়নি: দূরত্বটি সোজা রেখার আনুমান"))
    if group.get("approximate"):
        risks.append(T("The location is approximate: the team may need to search after arriving", "অবস্থান আনুমানিক: পৌঁছে দলকে খুঁজতে হতে পারে"))
    if group.get("water_rising"):
        risks.append(T("Water is reported to be rising: conditions may be worse on arrival", "পানি বাড়ছে বলে জানানো হয়েছে: পৌঁছাতে পৌঁছাতে অবস্থা খারাপ হতে পারে"))

    alternative = lead["routes"][1] if len(lead["routes"]) > 1 else None
    if alternative:
        km = f"{alternative['distance_m'] / 1000:.1f}"
        contingencies.append(T(f"If the main road is blocked, the router knows another road for {lead['name']}: {km} km (also unverified)",
                               f"প্রধান রাস্তা বন্ধ হলে {lead['name']}-এর জন্য আরেকটি রাস্তা আছে: {_bn(km)} কিমি (এটিও যাচাই হয়নি)"))
    else:
        contingencies.append(T(f"If the road is blocked, no alternative road is known for {lead['name']}: confirm the approach with the team before it leaves",
                               f"রাস্তা বন্ধ হলে {lead['name']}-এর জন্য বিকল্প রাস্তা জানা নেই: রওনার আগে দলের সঙ্গে পথ নিশ্চিত করুন"))
    boat = next((t for t in [*teams, *spare] if "boat" in t["capabilities"]), None)
    if boat:
        contingencies.append(T(f"If the area can only be reached by water, {boat['name']} has a boat. No boat route or time is calculated",
                               f"শুধু পানিপথে পৌঁছানো গেলে {boat['name']}-এর নৌকা আছে। নৌপথ বা সময় হিসাব করা হয়নি"))
    else:
        contingencies.append(T("No free team has a boat recorded: if roads flood, ask another agency for a boat", "কোনো খালি দলের নৌকা নথিভুক্ত নেই: রাস্তা ডুবলে অন্য সংস্থার কাছে নৌকা চান"))
    if spare:
        contingencies.append(T(f"If {lead['name']} does not accept, the next free team is {spare[0]['name']}", f"{lead['name']} গ্রহণ না করলে পরের খালি দল {spare[0]['name']}"))
    else:
        contingencies.append(T("No other team is free as a fallback", "বিকল্প হিসেবে আর কোনো দল খালি নেই"))

    members = []
    for i, t in enumerate(teams):
        role = T("Lead: reaches the people and runs the rescue", "প্রধান: মানুষের কাছে পৌঁছে উদ্ধার চালাবে") if i == 0 else \
               T("Support: joins after the lead team has accepted", "সহায়ক: প্রধান দল গ্রহণ করার পর যোগ দেবে")
        best = t["routes"][0] if t["routes"] else None
        members.append({"team_id": t["team_id"], "name": t["name"], "color": t["color"], "role": "lead" if i == 0 else "support",
                        "responsibility": role, "distance_m": t["travel"]["distance_m"], "eta_s": t["travel"]["eta_s"],
                        "distance_source": t["travel"]["source"], "straight_m": t["straight_m"],
                        "dry_road_s": best["dry_s"] if best else None,
                        "position": t["position"], "route": best["coordinates"] if best else None,
                        "alternative": t["routes"][1]["coordinates"] if len(t["routes"]) > 1 else None})

    return {"kinds": [kind], "teams": members, "first_eta_s": min(t["travel"]["eta_s"] for t in teams),
            "resources": {"teams": len(teams), "rescuers": rescuers, "people": people,
                          "equipment": sorted({e for t in teams for e in t["equipment"]})},
            "pros": pros, "cons": cons, "risks": risks, "contingencies": contingencies,
            **{k: scored[k] for k in ("score", "reach", "breakdown")}}


KIND_LABEL = {"fastest": T("Fastest response", "দ্রুততম সাড়া"), "capability": T("Best equipped", "সবচেয়ে উপযুক্ত সরঞ্জাম"),
              "coordinated": T("Two teams together", "দুই দল একসঙ্গে"), "alternative": T("Backup team", "বিকল্প দল")}


def make_plans(teams: list[dict], group: dict, priority: str, flood_level: str | None) -> list[dict]:
    """Up to three different sets of teams, best suitability first. Only free teams that can meet at least one need."""
    rules = recommend._need_rules(group, flood_level)
    able = [t for t in teams if _need_coverage([t], rules)[0] > 0]
    if not able:
        return []

    by_time = sorted(able, key=lambda t: (t["travel"]["eta_s"], t["team_id"]))
    scored = {t["team_id"]: score_plan([t], group, rules, priority) for t in able}
    by_skill = sorted(able, key=lambda t: (-scored[t["team_id"]]["coverage"], -scored[t["team_id"]]["score"], t["team_id"]))

    picks: list[tuple[str, list[dict]]] = [("fastest", [by_time[0]]), ("capability", [by_skill[0]])]
    if len(able) > 1:
        lead = by_skill[0]
        partner = max((t for t in able if t is not lead),
                      key=lambda t: (score_plan([lead, t], group, rules, priority)["score"], -t["travel"]["eta_s"], t["team_id"]))
        picks.append(("coordinated", [lead, partner]))
        if by_time[0] is by_skill[0]:  # one team is both: offer the next one as the single-team fallback
            picks.insert(2, ("alternative", [next(t for t in by_skill if t is not lead)]))

    merged: dict[tuple, tuple[list[str], list[dict]]] = {}
    for kind, members in picks:
        key = tuple(sorted(t["team_id"] for t in members))
        if key in merged:
            merged[key][0].append(kind)
        elif len(merged) < MAX_PLANS:
            merged[key] = ([kind], members)

    plans = []
    for kinds, members in merged.values():
        ids = {t["team_id"] for t in members}
        spare = [t for t in by_skill if t["team_id"] not in ids]
        plan = _describe(kinds[0], members, score_plan(members, group, rules, priority), group, rules, priority, spare)
        plan["kinds"] = kinds
        plan["labels"] = [KIND_LABEL[k] for k in kinds]
        plans.append(plan)

    plans.sort(key=lambda p: (-p["score"], len(p["teams"]), p["first_eta_s"]))
    for i, plan in enumerate(plans):
        plan["id"] = "ABC"[i]
        plan["recommended"] = i == 0
    top = plans[0]
    for plan in plans:
        best = max(plan["breakdown"], key=lambda b: b["points"] / b["weight"] * (b["key"] != "simplicity"))
        if plan is top:
            names = " + ".join(t["name"] for t in plan["teams"])
            plan["why"] = T(f"Highest suitability for this request ({plan['score']} of 100): {names}, first team in about {_minutes(plan['first_eta_s'])} min.",
                            f"এই অনুরোধের জন্য সবচেয়ে উপযুক্ত ({_bn(100)}-এ {_bn(plan['score'])}): {names}, প্রথম দল প্রায় {_bn(_minutes(plan['first_eta_s']))} মিনিটে।")
        else:
            mine = {b["key"]: b["points"] for b in plan["breakdown"]}
            gap = max(top["breakdown"], key=lambda b: b["points"] - mine[b["key"]])
            name_en, name_bn = CRITERION[gap["key"]]
            plan["why"] = T(f"Scores {plan['score']} against {top['score']} for Plan A. The largest difference is {name_en}.",
                            f"স্কোর {_bn(plan['score'])}, পরিকল্পনা A-র {_bn(top['score'])}। সবচেয়ে বড় পার্থক্য: {name_bn}।")
    return plans


CRITERION = {"capability": ("team capability", "দলের দক্ষতা"), "response": ("response time", "সাড়ার সময়"),
             "care": ("care for vulnerable people", "ঝুঁকিতে থাকা মানুষের যত্ন"), "capacity": ("capacity", "সামর্থ্য"),
             "route": ("route confidence", "পথের নির্ভরযোগ্যতা"), "redundancy": ("redundancy", "বিকল্প ব্যবস্থা"),
             "simplicity": ("coordination effort", "সমন্বয়ের ঝামেলা")}


# ==========================================
# THE ANSWER FOR ONE REQUEST
# ==========================================

async def analyse(user: dict, group_id: str) -> dict:
    if user.get("role") != "admin":
        raise AssignmentError(403, "Only a moderator can do this.")

    picture = await assignments._picture()
    group = assignments._group_of(picture, group_id)
    if group is None:
        raise AssignmentError(404, "This group is not waiting any more (rescued, closed or unknown).")
    if access.is_demo(user) and not group["demo"]:
        raise AssignmentError(403, "A demo account cannot plan for a real request.")

    source = picture["sources"].get(group_id) or {}
    flood_level = assignments._flood_level(picture, group)
    priority = group.get("priority") or "standard"

    held = await assignments._held()
    free, unavailable = [], []
    for team in picture["teams"]:
        if bool(team.get("demo")) != bool(group["demo"]):
            continue
        reason = assignments._free_reason(team, held)
        if reason:
            unavailable.append({"team_id": team["id"], "name": team["name"], "color": team.get("color"), "available": False,
                                "unavailable_reason": reason, "capabilities": team.get("capabilities") or [],
                                "equipment": team.get("equipment") or [], "size": team.get("size")})
        else:
            free.append(team)

    # Road routes are asked for the nearest few only; the rest keep a labelled straight-line estimate.
    free.sort(key=lambda t: geo.haversine_m((t["position"]["lng"], t["position"]["lat"]), (group["lng"], group["lat"])))
    routes = await _routes_for(group, free[:MAX_ROUTED_TEAMS])
    teams = [team_view(t, group, routes.get(t["id"], [])) for t in free]
    teams.sort(key=lambda t: t["travel"]["eta_s"])

    active = await get_db()[assignments.ASSIGNMENTS].find_one({"active_group": group_id})
    open_for_dispatch = active is None and group["status"] == "available"
    plans = make_plans(teams, group, priority, flood_level) if open_for_dispatch else []

    no_plan = None
    if open_for_dispatch and not plans:
        no_plan = T("No team is free right now.", "এখন কোনো দল খালি নেই।") if not teams else \
                  T("No free team has a recorded capability that meets this request's needs. Check the teams' capabilities or ask another agency.",
                    "এই অনুরোধের প্রয়োজন মেটানোর মতো দক্ষতা কোনো খালি দলের নথিতে নেই। দলের দক্ষতা দেখুন বা অন্য সংস্থাকে বলুন।")
    elif not open_for_dispatch:
        no_plan = T("A team is already on this request.", "এই অনুরোধে একটি দল ইতিমধ্যে আছে।")

    return {
        "group_id": group_id, "kind": group["kind"], "demo": bool(group["demo"]), "priority": priority,
        "point": {"lng": group["lng"], "lat": group["lat"]},
        "assessment": assess(group, source, flood_level, priority, group.get("waiting_min"), bool(group["demo"])),
        "teams": [{k: v for k, v in t.items() if k != "routes"} | {"road_routes": len(t["routes"])} for t in teams] + unavailable,
        "plans": plans, "no_plan": no_plan,
        "assignment": {"id": active["_id"], "status": active["status"], "team_id": active["team"]["id"], "team_name": active["team"]["name"]} if active else None,
        "method": {"weights": WEIGHTS, "planning_speed_kmh": round(recommend.SPEED_MS * 3.6),
                   "note": T("Scores compare how suitable the plans are. They are not the chance that a rescue succeeds.",
                             "স্কোর পরিকল্পনাগুলো কতটা উপযুক্ত তা তুলনা করে। এটি উদ্ধার সফল হওয়ার সম্ভাবনা নয়।")},
        "ai_available": assistant.configured(),
        "generated_at": rescue_repository.now().isoformat(),
    }


# ==========================================
# QUESTIONS TO THE LANGUAGE MODEL
# ==========================================

_PRIVATE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+|\+?[\d০-৯](?:[\d০-৯\s().-]{6,})[\d০-৯]")
_UNSUPPORTED = re.compile(r"\b(route|road|path|way) (is|looks|remains) (safe|clear|open|passable)\b|\b(safe|clear) (route|road)\b|\bwill (succeed|be rescued)\b|নিরাপদ (পথ|রাস্তা)", re.I)


def context_text(result: dict) -> str:
    """What the model is allowed to know: the computed result, without names of people, phone numbers,
    addresses, notes or coordinates."""
    lines = ["SIMULATED DEMO REQUEST." if result["demo"] else "LIVE REQUEST."]
    lines.append("SITUATION:")
    for fact in result["assessment"]["facts"]:
        lines.append(f"- {fact['label']['en']}: {fact['value']['en']} [{fact['basis']}]")
    for item in result["assessment"]["missing"]:
        lines.append(f"- Missing: {item['en']}")
    for item in result["assessment"]["hazards"]:
        lines.append(f"- Known hazard: {item['en']}")
    lines.append("TEAMS:")
    for t in result["teams"]:
        skills = ", ".join(t["capabilities"]) or "no capabilities recorded"
        size = f"{t['size']} rescuers" if t.get("size") else "size not recorded"
        if t["available"]:
            how = "by road" if t["travel"]["source"] == "road" else "straight-line estimate, no road route"
            lines.append(f"- {t['name']}: free; {skills}; {size}; {t['travel']['distance_m'] / 1000:.1f} km ({how}); about {_minutes(t['travel']['eta_s'])} min; straight line {t['straight_m'] / 1000:.1f} km")
        else:
            lines.append(f"- {t['name']}: not available ({t['unavailable_reason']}); {skills}; {size}")
    lines.append(f"Times assume {result['method']['planning_speed_kmh']} km/h flood travel speed.")
    lines.append("PLANS (suitability out of 100, not a success probability):")
    for p in result["plans"]:
        lines.append(f"Plan {p['id']}{' (recommended)' if p['recommended'] else ''}: {' / '.join(x['en'] for x in p['labels'])}; teams {' + '.join(t['name'] for t in p['teams'])}; suitability {p['score']}; first team about {_minutes(p['first_eta_s'])} min. {p['why']['en']}")
        for b in p["breakdown"]:
            lines.append(f"  score {CRITERION[b['key']][0]}: {b['points']} of {b['weight']}")
        for title, key in (("advantage", "pros"), ("disadvantage", "cons"), ("risk", "risks"), ("contingency", "contingencies")):
            for item in p[key]:
                lines.append(f"  {title}: {item['en']}")
    if result["no_plan"]:
        lines.append(f"NO PLAN: {result['no_plan']['en']}")
    return "\n".join(lines)


async def ask(user: dict, group_id: str, question: str, bangla: bool) -> dict:
    result = await analyse(user, group_id)  # authorisation and demo isolation happen here, before anything is sent
    if not assistant.configured():
        return {"source": "unavailable", "text": None, "reason": "not_configured"}
    if not assistant.ask_allowed(str(user.get("id") or "admin")):
        return {"source": "unavailable", "text": None, "reason": "rate_limited"}
    text, reason = await assistant.ask(_PRIVATE.sub("[removed]", question), context_text(result), bangla)
    if text and _UNSUPPORTED.search(text):
        text, reason = None, "rejected"
    return {"source": "ai" if text else "unavailable", "text": text, "reason": reason}
