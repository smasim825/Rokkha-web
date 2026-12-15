"""What the coordinator's assistant is allowed to know.

The server builds this itself from the shared picture (/ops) and the flood scenario; nothing the browser sends
is treated as a fact. It is minimal and de-identified: no names, phones, notes, exact places or coordinates leave
this file. Every block says what kind of information it is, so the model (and the coordinator) can tell an
observation from a model estimate, a simulation or something that is simply not available.
"""
from datetime import datetime, timezone

from app.modules.operations import access, coverage, demo_world, snapshot
from app.modules.scenario import clock, service as scenario

MAX_REQUESTS = 25
MAX_TEAMS = 20
MAX_DISTRICTS = 8
STALE_DAYS = 3

_WHY = {
    "serious_injury": "serious injury reported",
    "pregnant_medical": "pregnant person who needs medical help",
    "house_danger_water_rising": "home in danger and water rising",
    "vulnerable": "children, elderly, disabled or pregnant people",
    "water_rising": "water rising",
    "waited_3h": "waiting 3 hours or more",
}
_RANK = {"critical": 0, "urgent": 1, "standard": 2}


def _pct(p) -> str:
    return "unavailable" if p is None else f"{round(min(p, 0.95) * 100)}%{'+' if p > 0.95 else ''}"


async def build(user: dict) -> tuple[str, dict]:
    """(the labelled context text, a small description of what it holds for the screen)."""
    kind = access.viewer_kind(user)
    demo_only = kind == "demo_moderator"  # sees only the demo world; real requests are anonymous pins for it
    now = datetime.now(timezone.utc)
    lines: list[str] = []
    meta = {"generated_at": now.isoformat(timespec="seconds"), "sections": []}

    # ---- flood estimates for the shown day
    mode = await clock.mode()
    today = clock.today_for(mode)
    day = await scenario.day_view(today)
    simulated = bool(day.get("simulated"))
    preds = day.get("predictions", [])
    label = "SIMULATED scenario (not real conditions)" if simulated else "MODEL ESTIMATE (not an official warning)"
    lines.append(f"TIME: now {now:%Y-%m-%d %H:%M} UTC. Flood data day: {today.isoformat()}. Mode: {'simulated' if simulated else 'live'}.")
    names = {p["pcode"]: p.get("name", p["pcode"]) for p in preds}
    flagged = sorted((p for p in preds if p.get("level") in ("danger", "get_ready")), key=lambda p: -(p.get("probability") or 0))
    missing = [p for p in preds if p.get("status") != "predicted"]
    if not preds:
        lines.append("FLOOD ESTIMATES: UNAVAILABLE (none loaded). This is not an all-clear.")
    else:
        lines.append(f"FLOOD ESTIMATES [{label}], district-level only, {len(preds)} districts, {len(flagged)} at Get ready or Danger:")
        for p in flagged[:MAX_DISTRICTS]:
            through = p.get("data_through")
            stale = " STALE inputs" if through and (today - datetime.fromisoformat(str(through)[:10]).date()).days > STALE_DAYS else ""
            lines.append(f"- {p.get('name')} ({p['pcode']}): {p['level']}, chance {_pct(p.get('probability'))}, inputs through {through or 'unknown'}{stale}")
        if len(flagged) > MAX_DISTRICTS:
            lines.append(f"- ... and {len(flagged) - MAX_DISTRICTS} more flagged districts not listed")
        if missing:
            lines.append(f"- {len(missing)} districts have NO estimate today (UNAVAILABLE; not safe, not zero risk)")
    meta["sections"].append({"kind": "simulated" if simulated else "model_estimate", "label": "District flood estimates", "as_of": str(today)})

    # ---- the live picture
    picture = await snapshot.current_picture()
    areas = {a["pcode"]: a for a in picture["areas"]}

    level_of = {p["pcode"]: f"{p.get('level')} {_pct(p.get('probability'))}" for p in preds if p.get("status") == "predicted"}

    def district_flood(person: dict) -> str:
        a = areas.get(person.get("area_pcode") or "")
        return level_of.get((a or {}).get("district_pcode") or "", "no estimate (unavailable)")

    def district_of(person: dict) -> str:
        a = areas.get(person.get("area_pcode") or "")
        if a:
            return names.get(a.get("district_pcode") or "", a.get("name", "unknown area"))
        return "unknown area"

    people = picture["people"]  # already carries priority, reasons, waiting time and area; names never come from here
    real = [p for p in people if not p["demo"]]
    demo = [p for p in people if p["demo"]]
    scope = demo if demo_only else real
    scope_name = "SIMULATED demo groups (not real people)" if demo_only else "LIVE REPORTS from real SOS requests"
    waiting = [p for p in scope if p["status"] == "available" and not p.get("assignment")]
    lines.append(f"EMERGENCY REQUESTS [{scope_name}]: {len(scope)} open, {len(waiting)} without a team, "
                 f"{sum(1 for p in waiting if p['priority'] == 'critical')} critical among those waiting.")
    ranked = sorted(scope, key=lambda p: (_RANK[p["priority"]], -(p.get("waiting_min") or 0)))
    by_id = {}
    for i, p in enumerate(ranked[:MAX_REQUESTS], 1):
        ref = None
        src = picture["sources"].get(p["id"]) or {}
        ref = src.get("reference") if not p["demo"] else None
        tag = ref or f"G{i}"
        by_id[p["id"]] = tag
        why = "; ".join(_WHY[c] for c in p.get("priority_why", []) if c in _WHY) or "no reason sent"
        assigned = "assigned to a team" if p.get("assignment") else ("being helped" if p["status"] != "available" else "UNASSIGNED")
        approx = ", location approximate" if p.get("approximate") else ""
        lines.append(f"- {tag}: {p['priority']}, {p.get('people', 1)} people, {district_of(p)} (that district's flood estimate: {district_flood(p)}), waiting {p.get('waiting_min', 'unknown')} min, "
                     f"{assigned}, needs {','.join(p.get('needs') or []) or 'not stated'}; why: {why}{approx}")
    if len(ranked) > MAX_REQUESTS:
        lines.append(f"- ... and {len(ranked) - MAX_REQUESTS} more requests not listed")
    if not demo_only and demo:
        lines.append(f"NOTE: {len(demo)} SIMULATED demo groups exist in the demo world. They are not real and are excluded from every number above.")
    meta["sections"].append({"kind": "simulated" if demo_only else "observed", "label": "Emergency requests", "as_of": now.isoformat(timespec="seconds")})

    # ---- teams
    teams = [t for t in picture["teams"] if bool(t.get("demo")) == demo_only]
    free = [t for t in teams if t["status"] == "available" and not t.get("assignment")]
    lines.append(f"RESCUE TEAMS [{'SIMULATED' if demo_only else 'LIVE REPORTS'}]: {len(teams)} registered, {len(free)} free.")
    for t in teams[:MAX_TEAMS]:
        caps = ",".join(t.get("capabilities") or []) or "none recorded"
        pos = "position known" if t.get("position") else "NO position recorded"
        lines.append(f"- {t['name']}: {t['status']}{' (on a mission)' if t.get('assignment') else ''}, capabilities {caps}, {pos}")
    meta["sections"].append({"kind": "simulated" if demo_only else "observed", "label": "Rescue teams", "as_of": now.isoformat(timespec="seconds")})

    lines.append("NOT KNOWN: road, bridge and water-depth conditions; village-level flood risk; whether a team can really reach a place.")
    return "\n".join(lines), meta
