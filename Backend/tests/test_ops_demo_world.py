"""
The deterministic demo world: simulated people in need and demo teams that move on their own.

Run from the Backend folder:  python -m pytest tests/test_ops_demo_world.py -v
"""

from datetime import date, datetime, timedelta, timezone

from app.core.config import settings
from app.modules.operations import demo_world, repository
from app.modules.operations.teams import view
from tests.test_api_ops_accounts import AUTH, OPS
from tests.test_api_rescue import account, database

DAY = date(2026, 12, 7)
DHAKA = timezone(timedelta(hours=6))


def at(hour, minute=0):
    return datetime(2026, 12, 7, hour, minute, tzinfo=DHAKA)


def world_teams():
    return [{"id": f"demo-team:t{i}", "name": f"T{i}", "demo": True, "status": "available", "order": None,
             "position": None, "base": {"lng": a["lng"], "lat": a["lat"]}}
            for i, a in enumerate(demo_world.OPERATING_AREAS)]


def test_same_day_gives_the_same_people_and_another_day_differs():
    assert demo_world.people(DAY) == demo_world.people(DAY)
    assert demo_world.people(DAY) != demo_world.people(date(2026, 12, 8))
    assert len(demo_world.people(DAY)) > 150


def test_demo_people_ids_are_prefixed_and_stay_in_bangladesh():
    rows = demo_world.people(DAY)
    assert len({r["id"] for r in rows}) == len(rows)
    for r in rows:
        assert r["id"].startswith(f"demo:{r['area_id']}:")
        assert r["demo"] is True
        assert 88.0 < r["lng"] < 92.7 and 20.6 < r["lat"] < 26.7
        assert set(r["needs"]) <= {"food_water", "medical", "house_danger", "evacuation", "other"} and r["needs"]


def test_ensure_demo_teams_is_idempotent(client):
    for _ in range(2):
        client.portal.call(demo_world.ensure_demo_teams)
    docs = list(database()["rescue_teams"].find({"demo": True}))
    assert len(docs) == len(demo_world.TEAM_NAMES)
    assert all(d["base"] and d["color"] and d["capabilities"] for d in docs)
    assert len({d["name"] for d in docs}) == len(demo_world.TEAM_NAMES)


def test_advance_is_deterministic_and_serves_people_over_time():
    teams, people = world_teams(), demo_world.people(DAY)
    a = demo_world.advance(teams, people, at(10))
    assert a == demo_world.advance(teams, people, at(10))
    early, late = a[1], demo_world.advance(teams, people, at(14))[1]
    assert early and early < late
    assert all(i.startswith("demo:") for i in late)
    assert not demo_world.advance(teams, people, at(5))[1]
    moving = [t for t in a[0] if t["status"] in ("en_route", "on_site", "returning")]
    assert moving and all(view(t, at(10))["position"] for t in a[0])


def test_moderator_order_on_demo_team_overrides_cycle_until_done():
    teams, people = world_teams(), demo_world.people(DAY)
    base = teams[0]["base"]
    route = [[base["lng"], base["lat"]], [base["lng"] + 0.1, base["lat"]]]
    order = {"target": {"kind": "point", "ref": None, "lng": route[1][0], "lat": route[1][1], "label": "x"},
             "route": route, "distance_m": 11000.0, "eta_s": 3600, "started_at": at(9), "by": {"id": "u", "name": "m"}, "leg": "out"}
    teams[0] = {**teams[0], "status": "en_route", "order": order}

    during = {t["id"]: t for t in demo_world.advance(teams, people, at(9, 30))[0]}["demo-team:t0"]
    assert during["order"] == order and during["status"] == "en_route"

    after = {t["id"]: t for t in demo_world.advance(teams, people, at(12))[0]}["demo-team:t0"]
    assert after["order"] is None or after["order"]["by"] is None
    assert after["order"] != order


def test_demo_world_toggle_needs_a_real_moderator(client):
    admin = account(client, "admin@example.org", "admin")
    demo = {"Authorization": "Bearer " + client.post(f"{AUTH}/demo", json={"role": "admin"}).json()["token"]}

    assert client.put(f"{OPS}/demo-world", json={"enabled": False}, headers=demo).status_code == 403
    assert client.put(f"{OPS}/demo-world", json={"enabled": False}).status_code == 401
    assert client.put(f"{OPS}/demo-world", json={"enabled": False}, headers=admin).json() == {"enabled": False}
    assert client.put(f"{OPS}/demo-world", json={"enabled": True}, headers=admin).json() == {"enabled": True}


def test_disabled_demo_world_returns_no_demo_people_or_teams(client, monkeypatch):
    assert client.portal.call(demo_world.snapshot, at(10))["teams"]
    client.portal.call(repository.set_demo_enabled, False)
    assert client.portal.call(demo_world.snapshot, at(10)) == {"teams": [], "people": [], "served": set()}
    client.portal.call(repository.set_demo_enabled, True)
    monkeypatch.setattr(settings, "DEMO_WORLD_ENABLED", False)
    assert client.portal.call(demo_world.enabled) is False


def test_one_click_demo_team_with_a_base_is_not_simulated(client):
    own = {**world_teams()[0], "id": "one-click"}
    assert [t["id"] for t in demo_world.advance([own], demo_world.people(DAY), at(10))[0]] == []
    database()["rescue_teams"].insert_one({"_id": "x", "name": "Rokkha Demo Rescue Team", "organization": "Rokkha (demo)",
                                           "demo": True, "base": own["base"]})
    client.portal.call(demo_world.ensure_demo_teams)
    teams = client.portal.call(repository.list_demo_teams, demo_world.ID_PREFIX)
    assert len(teams) == len(demo_world.TEAM_NAMES) and all(t["id"].startswith(demo_world.ID_PREFIX) for t in teams)
