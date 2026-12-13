"""
What follows from the district levels: where the simulated people in need are.

The demo rescue world works in the districts the scenario puts in the most danger on its day,
so the rescue panel always shows people where the flood map shows red.
"""

from datetime import date
from functools import lru_cache

from app.modules.scenario import data, levels
from app.modules.scenario.world import js_round, world

AREA_COUNT = 6


@lru_cache(maxsize=4)
def operating_areas(today: date) -> tuple[dict, ...]:

    """The six districts with the highest chance on `today` (danger first), each with a centre point."""

    rows = world(today).days[today]["predictions"]
    rank = {levels.DANGER: 0, levels.GET_READY: 1, levels.LOW: 2}
    ranked = sorted((r for r in rows if r["level"] in rank and r["pcode"] in data.centres()),
                    key=lambda r: (rank[r["level"]], -r["probability"], r["name"]))

    out = []
    for row in ranked[:AREA_COUNT]:
        lng, lat = data.centres()[row["pcode"]]
        out.append({"id": row["name"].lower().replace(" ", "-"), "name": row["name"], "pcode": row["pcode"],
                    "lng": lng, "lat": lat, "level": row["level"], "probability": row["probability"],
                    # More water, more people asking for help.
                    "people": js_round(20 + 40 * row["probability"])})

    return tuple(out)


SHELTER_KINDS = [
    ("cyclone", "Multipurpose Cyclone Shelter", "বহুমুখী আশ্রয়কেন্দ্র", 1200),
    ("primary", "Govt. Primary School", "সরকারি প্রাথমিক বিদ্যালয়", 350),
    ("high", "High School", "উচ্চ বিদ্যালয়", 650),
    ("killa", "Raised Ground (killa)", "মাটির কিল্লা", 900),
]
SHELTER_PLACES = [("Uttar Para", "উত্তর পাড়া"), ("Dakshin Para", "দক্ষিণ পাড়া"), ("Bazar Para", "বাজার পাড়া"),
                  ("Char Para", "চর পাড়া"), ("Ghat Para", "ঘাট পাড়া"), ("Notun Gram", "নতুন গ্রাম")]


@lru_cache(maxsize=4)
def shelters(today: date) -> tuple[dict, ...]:

    """Four simulated shelters around every demo area, always marked demo (no real shelter list is connected)."""

    from app.modules.operations.demo_world import _destination  # same geometry as the demo people
    from app.modules.scenario.world import seeded

    out = []
    for area in operating_areas(today):
        for i, (kind, en, bn, cap) in enumerate(SHELTER_KINDS):
            key = f"shelter|{area['id']}|{i}"
            bearing = 90 * i + 60 * seeded(key + "|b")
            km = 1.5 + 5 * seeded(key + "|km")
            lng, lat = _destination(area["lng"], area["lat"], bearing, km)
            place_en, place_bn = SHELTER_PLACES[int(seeded(key + "|p") * len(SHELTER_PLACES))]
            share = seeded(key + "|fill")
            out.append({"id": f"demo-shelter:{area['id']}:{i}", "area_id": area["id"], "district_pcode": area["pcode"],
                        "name_en": f"{place_en} {en}", "name_bn": f"{place_bn} {bn}", "kind": kind, "capacity": cap,
                        "status": "full" if share > 0.85 else "filling" if share > 0.55 else "open",
                        "lng": lng, "lat": lat, "demo": True})

    return tuple(out)
