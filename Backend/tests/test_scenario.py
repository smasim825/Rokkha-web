"""
One picture for every screen: /scenario, /scenario/day and the rescue panel agree for a day and district.

Run from the Backend folder:  python -m pytest tests/test_scenario.py -v
"""

from datetime import date, timedelta

from app.modules.operations import demo_world
from app.modules.scenario import clock, data, levels
from app.modules.scenario.world import world
from tests.test_api_rescue import account
from tests.test_ops_snapshot import demo_off, state

API = "/api/v1/scenario"
DAY = clock.DEMO_DAY.isoformat()
NETRAKONA = "BD4572"


def get(client, path, **params):
    r = client.get(API + path, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def test_demo_week_is_fixed_labelled_and_complete(client):

    week = get(client, "")

    assert week["mode"] == "demo" and week["simulated"] is True
    assert week["today"] == DAY == clock.DEMO_DAY.isoformat()
    assert week["days"][0]["date"] == (clock.DEMO_DAY - timedelta(days=2)).isoformat()
    assert week["end"] == (clock.DEMO_DAY + timedelta(days=5)).isoformat()
    assert "999" in week["disclaimer"]["en"] and "1090" in week["disclaimer"]["en"]
    for day in week["days"]:
        assert sum(day["counts"].values()) == 64
        assert day["counts"]["no_data"] == 64 - len(data.supported())


def test_levels_follow_the_models_own_cut_offs(client):

    cut = data.thresholds()
    for row in get(client, "/day", day=DAY)["predictions"]:
        if row["probability"] is None:
            assert row["level"] == levels.NO_DATA
        else:
            assert row["level"] == levels.from_probability(row["probability"], cut)
            assert levels.BY_ALERT[row["alert_level"]] == row["level"]
    assert "safe" not in str(levels.WORDS).lower()


def test_every_view_of_a_day_and_district_agrees(client):

    week = get(client, "")
    for day in week["days"]:
        one = get(client, "/day", day=day["date"])
        assert one["counts"] == day["counts"]
        assert [r["level"] for r in one["predictions"]] == [r["level"] for r in day["predictions"]]
        flagged = day["counts"]["danger"] + day["counts"]["get_ready"]
        assert len(one["alerts"]) == flagged and all(a["simulated"] for a in one["alerts"])

    row = next(r for r in get(client, "/day", day=DAY)["predictions"] if r["pcode"] == NETRAKONA)
    assert row["name"] == "Netrakona" and row["level"] == levels.DANGER


def test_rescue_panel_uses_the_same_district_chance(client):

    admin = account(client, "admin@example.org", "admin")
    picture = state(client, admin)
    chance = {r["pcode"]: r["probability"] for r in get(client, "/day", day=DAY)["predictions"]}

    assert picture["areas"], "the demo world should have people in need"
    for area in picture["areas"]:
        assert area["flood_chance"] == chance[area["district_pcode"]]
        assert area["flood_level"] == levels.from_probability(chance[area["district_pcode"]], data.thresholds())
    # People in need are where the map is red on the scenario day.
    assert {a["pcode"] for a in demo_world.OPERATING_AREAS} <= {p for p, c in chance.items()
                                                                if c is not None and c >= data.thresholds()["alert"]}


def test_observed_satellite_does_not_move_with_the_forecast_day():

    w = world(clock.DEMO_DAY)
    today = {s["pcode"]: s["observation"] for s in w.satellite(clock.DEMO_DAY)}
    for later in (clock.DEMO_DAY + timedelta(days=1), clock.DEMO_DAY + timedelta(days=4)):
        assert {s["pcode"]: s["observation"] for s in w.satellite(later)} == today


def test_live_mode_never_shows_simulated_numbers(client):

    admin = account(client, "admin@example.org", "admin")
    demo_off(client, admin)
    week = get(client, "")

    assert week["mode"] == "live" and week["simulated"] is False
    assert all(d["predictions"] == [] for d in week["days"])  # nothing stored in the test database
    assert get(client, "/rivers")["stations"] == []


def test_demo_notes_flags_and_priority_agree():

    for p in demo_world.people():
        rank = demo_world.priority_rank(p)
        if "roof" in p["note"] or "rising" in p["note"]:
            assert rank < 2, p  # never "standard"
        if "rising" in p["note"] or "window" in p["note"]:
            assert p["water_rising"] and "house_danger" in p["needs"], p
        if "labour" in p["note"]:
            assert "pregnant" in p["vulnerable"] and "medical" in p["needs"] and rank == 0
        if "children" in p["note"].lower() or "Child" in p["note"]:
            assert "children" in p["vulnerable"]


def test_every_demo_area_has_demo_shelters_nearby(client):

    from app.modules.operations import geo

    found = get(client, "/shelters")["shelters"]
    for area in demo_world.OPERATING_AREAS:
        near = [s for s in found if s["area_id"] == area["id"]]
        assert len(near) >= 3 and all(s["demo"] for s in near)
        assert all(geo.haversine_m((area["lng"], area["lat"]), (s["lng"], s["lat"])) < 8000 for s in near)


def test_people_waiting_counts_people_not_requests(client):

    admin = account(client, "admin@example.org", "admin")
    picture = state(client, admin)
    waiting = sum(p.get("people", 1) for p in picture["people"] if p["demo"] and p["status"] == "available")
    assert picture["counts"]["people_waiting"]["demo"] == waiting
    assert sum(a["waiting"] for a in picture["areas"] if a["demo"]) <= waiting


def test_alert_text_says_what_the_number_means_and_never_calls_a_simulation_real(client):

    alerts = get(client, "/day", day=DAY)["alerts"]
    assert alerts

    for a in alerts:
        text = a["message"]
        assert a["simulated"] is True
        assert "chance of flooding" not in text                      # not "the chance of flooding"
        assert "satellite pass will observe unusual flooding" in text
        assert "not for a house or road" in text
        assert "Simulated scenario, not a real forecast" in text
        assert "Rokkha flood model" not in text                      # a simulation is not the real model
        assert "Not an official warning" in text
