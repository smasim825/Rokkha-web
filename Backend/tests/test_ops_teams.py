"""
Team state and computed positions (/ops/teams).

Run from the Backend folder:  python -m pytest tests/test_ops_teams.py -v
"""

from datetime import datetime, timedelta, timezone

import pytest

from app.modules.operations import geo
from app.modules.operations.teams import view
from tests.test_api_ops_accounts import AUTH, OPS, new_team
from tests.test_api_rescue import account, database

T0 = datetime(2026, 12, 7, 6, 0, tzinfo=timezone.utc)
BASE = {"lng": 90.0, "lat": 24.0}


def moving_team(status="en_route", route=None, eta_s=600, started=T0, leg="out"):
    route = route or [[90.0, 24.0], [90.0, 24.1]]
    order = {"target": {"kind": "point", "ref": None, "lng": route[-1][0], "lat": route[-1][1], "label": "x"},
             "route": route, "distance_m": 1000.0, "eta_s": eta_s, "started_at": started,
             "by": {"id": "u", "name": "m"}, "leg": leg}
    return {"id": "t", "name": "T", "status": status, "order": order, "base": BASE}


def test_position_is_halfway_at_half_the_eta():
    v = view(moving_team(), T0 + timedelta(seconds=300))
    assert v["position"]["lat"] == pytest.approx(24.05, abs=1e-4)
    assert v["status"] == "en_route"
    assert v["progress"] == pytest.approx(0.5)
    assert v["eta_at"] == T0 + timedelta(seconds=600)


def test_arrival_turns_status_on_site_at_target():
    v = view(moving_team(), T0 + timedelta(seconds=601))
    assert v["status"] == "on_site"
    assert v["position"] == {"lng": 90.0, "lat": 24.1}


def test_returning_team_becomes_available_at_base():
    team = moving_team("returning", route=[[90.0, 24.1], [90.0, 24.0]], leg="back")
    assert view(team, T0 + timedelta(seconds=100))["status"] == "returning"
    v = view(team, T0 + timedelta(seconds=700))
    assert v["status"] == "available"
    assert v["position"] == BASE


def test_position_handles_zero_eta_and_single_point_routes():
    v = view(moving_team(eta_s=0), T0)
    assert v["status"] == "on_site" and v["position"]["lat"] == 24.1
    assert geo.position_along([[90.0, 24.0]], 0.5) == (90.0, 24.0)
    v = view(moving_team(), T0 - timedelta(seconds=60))
    assert v["position"] == {"lng": 90.0, "lat": 24.0}
    assert geo.position_along([[90, 24], [90, 25]], 7) == (90, 25)


def test_team_without_base_or_position_is_not_drawn():
    v = view({"id": "t", "name": "T"}, T0)
    assert v["position"] is None and v["status"] == "available" and v["capabilities"] == []


def test_haversine_one_degree_of_latitude():
    assert geo.haversine_m((90, 24), (90, 25)) == pytest.approx(111_195, rel=1e-3)


def test_patch_team_sets_capabilities_and_base(client):
    admin = account(client, "admin@example.org", "admin")
    team = new_team(client, admin)
    r = client.patch(f"{OPS}/teams/{team['id']}", json={"capabilities": ["boat", "medical"], "base": {"lng": 91.1, "lat": 24.8}, "color": "#aa00ff"}, headers=admin)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["capabilities"] == ["boat", "medical"] and body["color"] == "#aa00ff"
    assert body["base"] == {"lng": 91.1, "lat": 24.8} and body["position"] == body["base"]
    assert body["status"] == "available"
    assert client.patch(f"{OPS}/teams/nope", json={}, headers=admin).status_code == 404


def test_patch_rejects_unknown_capability_and_points_outside_bangladesh(client):
    admin = account(client, "admin@example.org", "admin")
    team = new_team(client, admin)
    url = f"{OPS}/teams/{team['id']}"
    assert client.patch(url, json={"capabilities": ["helicopter"]}, headers=admin).status_code == 422
    assert client.patch(url, json={"base": {"lng": 77.2, "lat": 28.6}}, headers=admin).status_code == 422


def test_demo_moderator_only_changes_demo_teams_and_citizens_nothing(client):
    admin = account(client, "admin@example.org", "admin")
    real, demo_team = new_team(client, admin), new_team(client, admin, "Demo Boat")
    database()["rescue_teams"].update_one({"_id": demo_team["id"]}, {"$set": {"demo": True}})
    demo = client.post(f"{AUTH}/demo", json={"role": "admin"}).json()
    headers = {"Authorization": f"Bearer {demo['token']}"}
    assert client.patch(f"{OPS}/teams/{real['id']}", json={"capabilities": ["boat"]}, headers=headers).status_code == 403
    assert client.patch(f"{OPS}/teams/{demo_team['id']}", json={"capabilities": ["boat"]}, headers=headers).status_code == 200
    citizen = account(client, "c@example.org")
    assert client.patch(f"{OPS}/teams/{real['id']}", json={}, headers=citizen).status_code == 403


def test_empty_route_does_not_crash_and_falls_back_to_base():
    team = moving_team(route=[])
    team["order"]["route"] = []
    v = view(team, T0 + timedelta(seconds=10))
    assert v["position"] == BASE
    with pytest.raises(ValueError):
        geo.position_along([], 0.5)
