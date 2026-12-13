"""A team's live state: stored facts plus a position computed from its order and the clock."""

from datetime import datetime, timedelta, timezone

from app.modules.operations import geo

TEAM_DEFAULTS = {"color": None, "capabilities": [], "equipment": [], "size": None, "base": None, "status": "available", "position": None, "order": None, "demo": False}


def _aware(moment: datetime) -> datetime:

    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _point(lng_lat) -> dict:

    return {"lng": lng_lat[0], "lat": lng_lat[1]}


def view(team: dict, now: datetime) -> dict:

    result = {**{k: (list(v) if isinstance(v, list) else v) for k, v in TEAM_DEFAULTS.items()}, **team}
    order = result.get("order")
    result["progress"] = None
    result["eta_at"] = None

    if order and order.get("route") and result["status"] in ("en_route", "returning"):
        started = _aware(order["started_at"])
        eta_s = order.get("eta_s") or 0
        elapsed = (_aware(now) - started).total_seconds()
        fraction = 1.0 if eta_s <= 0 else min(1.0, max(0.0, elapsed / eta_s))
        route = order["route"]
        result["progress"] = fraction
        result["eta_at"] = started + timedelta(seconds=eta_s)

        if fraction >= 1.0:
            if result["status"] == "en_route":
                result["status"] = "on_site"
                result["position"] = _point(route[-1])
            else:
                result["status"] = "available"
                result["position"] = result["base"]
        else:
            result["position"] = _point(geo.position_along(route, fraction))

    elif result["position"] is None:  # idle, or a stored order without a usable route
        # Idle teams sit at their base; with no base they are listed but not drawn.
        result["position"] = result["base"]

    return result
