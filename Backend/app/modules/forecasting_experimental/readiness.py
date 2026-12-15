"""Is a water-level forecast possible? Answered from the stored station and observation records, never assumed."""

MIN_DAYS_PER_STATION = 3 * 365       # at least three years of daily readings, a minimum for any seasonal model
MIN_STATIONS = 3


def water_level_target_readiness(stations: list[dict], observations: list[dict]) -> dict:
    """
    A station can supply a training target only if it has an official id, official coordinates, and a long run of
    valid (non-flagged, non-null) readings on distinct days. Suspect zeros and nulls never count.
    """
    valid = {}
    for o in observations:
        if o.get("variable") == "water_level" and o.get("kind") == "observed" and o.get("value") is not None and not o.get("quality_flags"):
            valid.setdefault(o["station_key"], set()).add(o["observed_at"].date() if hasattr(o["observed_at"], "date") else str(o["observed_at"])[:10])
    rows = []
    for s in stations:
        days = len(valid.get(s["_id"], ()))
        problems = []
        if not s.get("official_station_id"):
            problems.append("no official station id")
        if not s.get("location"):
            problems.append("no official coordinates")
        if days < MIN_DAYS_PER_STATION:
            problems.append(f"{days} valid day(s), fewer than {MIN_DAYS_PER_STATION}")
        rows.append({"station": s["_id"], "valid_days": days, "usable": not problems, "problems": problems})
    usable = [r for r in rows if r["usable"]]
    return {"stations": len(rows), "usable_stations": len(usable), "ready": len(usable) >= MIN_STATIONS,
            "stations_with_any_valid_reading": sum(1 for r in rows if r["valid_days"] > 0),
            "max_valid_days_at_one_station": max((r["valid_days"] for r in rows), default=0), "detail": rows}
