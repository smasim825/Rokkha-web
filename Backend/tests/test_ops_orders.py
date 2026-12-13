"""
Orders, recall and team status kept in step with the SOS board (/ops/teams/*).

Run from the Backend folder:  python -m pytest tests/test_ops_orders.py -v
"""

from datetime import datetime

import pytest

from app.modules.operations import demo_world, geo
from app.modules.operations import repository as ops_repository
from app.modules.rescue import service as rescue_service
from tests.test_api_ops_accounts import AUTH, OPS, new_team
from tests.test_api_rescue import SOS, account, database
from tests.test_api_rescue_board import send, setup_two_teams, status_of, team_member

BASE = {"lng": 91.0, "lat": 24.9}
HAOR = [91.1428, 24.8474]  # the SOS point used by the board tests


def with_base(client, admin, team, base=BASE):
    r = client.patch(f"{OPS}/teams/{team['id']}", json={"base": base}, headers=admin)
    assert r.status_code == 200, r.text


def order(client, headers, team_id, target, **extra):
    return client.post(f"{OPS}/teams/{team_id}/order", json={"target": target, **extra}, headers=headers)


def sos_target(rid):
    return {"kind": "sos", "ref": rid}


def set_status(client, headers, status, **extra):
    return client.post(f"{OPS}/teams/me/status", json={"status": status, **extra}, headers=headers)


def demo_moderator(client):
    demo = client.post(f"{AUTH}/demo", json={"role": "admin"}).json()
    return {"Authorization": f"Bearer {demo['token']}"}


def demo_team(client, admin, name="Demo Boat"):
    team = new_team(client, admin, name)
    database()["rescue_teams"].update_one({"_id": team["id"]}, {"$set": {"demo": True}})
    with_base(client, admin, team)
    return team


def stored_team(team_id):
    return database()["rescue_teams"].find_one({"_id": team_id})


def test_sending_a_real_team_to_an_sos_accepts_it_and_sets_en_route(client):

    admin, alpha, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    body, receipt = send(client)
    rid = receipt["id"]

    r = order(client, admin, alpha_team["id"], sos_target(rid))
    assert r.status_code == 200, r.text
    team = r.json()
    assert team["status"] == "en_route"
    assert team["order"]["target"]["kind"] == "sos" and team["order"]["target"]["ref"] == rid
    assert team["order"]["target"]["lng"] == pytest.approx(HAOR[0]) and team["order"]["target"]["lat"] == pytest.approx(HAOR[1])
    assert team["order"]["by"]["name"] == "admin" and team["order"]["leg"] == "out"

    seen = status_of(client, body)
    assert seen["status"] == "en_route"
    assert seen["team"]["name"] == "Rescue Team Alpha"
    assert [s["event"] for s in seen["history"]] == ["received", "accepted", "en_route"]

    # The team's own board shows it as theirs.
    mine = client.get(f"{SOS}?mine=true", headers=alpha).json()["requests"]
    assert [m["id"] for m in mine] == [rid]


def test_order_to_sos_taken_by_another_team_conflicts_and_changes_nothing(client):

    admin, _, bravo, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    _, receipt = send(client)
    rid = receipt["id"]
    assert client.post(f"{SOS}/{rid}/accept", headers=bravo).status_code == 200

    r = order(client, admin, alpha_team["id"], sos_target(rid))
    assert r.status_code == 409, r.text
    assert r.json()["detail"]["owner"] == "Rescue Team Bravo"

    assert stored_team(alpha_team["id"]).get("order") is None
    stored = database().sos_requests.find_one({"_id": rid})
    assert stored["team"]["name"] == "Rescue Team Bravo" and stored["status"] == "accepted"

    # Unknown SOS: 404.
    assert order(client, admin, alpha_team["id"], sos_target("nope")).status_code == 404
    assert order(client, admin, "nope", sos_target(rid)).status_code == 404


def test_demo_team_to_real_sos_is_refused(client):

    admin = account(client, "admin@example.org", "admin")
    team = demo_team(client, admin)
    _, receipt = send(client)

    assert order(client, admin, team["id"], sos_target(receipt["id"])).status_code == 409
    assert order(client, demo_moderator(client), team["id"], sos_target(receipt["id"])).status_code == 409
    assert database().sos_requests.find_one({"_id": receipt["id"]})["status"] == "available"
    assert stored_team(team["id"]).get("order") is None


def test_demo_moderator_cannot_order_real_teams(client):

    admin = account(client, "admin@example.org", "admin")
    real = new_team(client, admin)
    with_base(client, admin, real)
    demo = demo_team(client, admin)
    headers = demo_moderator(client)
    point = {"kind": "point", "lng": 91.05, "lat": 24.95, "label": "Ghat"}

    assert order(client, headers, real["id"], point).status_code == 403
    assert client.post(f"{OPS}/teams/{real['id']}/recall", headers=headers).status_code == 403

    # Demo teams to demo people (and a real team to a demo person, for practice) are fine.
    person = demo_world.people(demo_world.DAY)[0]
    r = order(client, headers, demo["id"], {"kind": "demo_person", "ref": person["id"]})
    assert r.status_code == 200, r.text
    assert r.json()["order"]["target"]["lng"] == pytest.approx(person["lng"])
    assert order(client, admin, real["id"], {"kind": "demo_person", "ref": person["id"]}).status_code == 200
    assert order(client, admin, real["id"], {"kind": "demo_person", "ref": "demo:nowhere:1"}).status_code == 404

    citizen = account(client, "c@example.org")
    assert order(client, citizen, real["id"], point).status_code == 403
    assert client.post(f"{OPS}/teams/{real['id']}/recall", headers=citizen).status_code == 403


def test_on_site_moves_the_sos_to_arrived_and_done_completes_it(client):

    admin, alpha, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    body, receipt = send(client)
    rid = receipt["id"]
    order(client, admin, alpha_team["id"], sos_target(rid))

    # Only a member, for their own team.
    assert set_status(client, admin, "on_site").status_code == 403

    here = {"lng": 91.143, "lat": 24.847}
    r = set_status(client, alpha, "on_site", location=here)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "on_site" and r.json()["position"] == here
    assert status_of(client, body)["status"] == "arrived"

    # Done on a real SOS needs an outcome.
    assert set_status(client, alpha, "done").status_code == 422
    r = set_status(client, alpha, "done", outcome={"people_helped": 4, "note": "To the school shelter"})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "returning" and r.json()["order"]["leg"] == "back"
    assert r.json()["order"]["route"][-1] == [BASE["lng"], BASE["lat"]]

    seen = status_of(client, body)
    assert seen["status"] == "completed"
    assert [s["event"] for s in seen["history"]] == ["received", "accepted", "en_route", "arrived", "completed"]
    assert database().sos_requests.find_one({"_id": rid})["outcome"]["people_helped"] == 4

    # Home again; no SOS is touched any more.
    r = set_status(client, alpha, "available")
    assert r.status_code == 200 and r.json()["status"] == "available" and r.json()["order"] is None


def test_done_without_an_sos_needs_no_outcome(client):

    admin = account(client, "admin@example.org", "admin")
    member, team = team_member(client, admin, "m@example.org", "Solo Team")
    with_base(client, admin, team)
    assert order(client, admin, team["id"], {"kind": "point", "lng": 91.05, "lat": 24.95}).status_code == 200

    r = set_status(client, member, "done")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "returning"


def test_recall_before_arrival_puts_the_sos_back_on_the_board(client):

    admin, _, bravo, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    body, receipt = send(client)
    rid = receipt["id"]
    order(client, admin, alpha_team["id"], sos_target(rid))

    r = client.post(f"{OPS}/teams/{alpha_team['id']}/recall", headers=admin)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "returning" and r.json()["order"]["leg"] == "back"

    seen = status_of(client, body)
    assert seen["status"] == "available" and seen["team"] is None
    assert seen["history"][-1]["reason"] == "unable_to_reach"
    stored = database().sos_requests.find_one({"_id": rid})
    assert stored["history"][-1]["note"] == "recalled by moderator"
    assert stored["releases"][-1]["reason"] == "unable_to_reach"
    assert client.post(f"{SOS}/{rid}/accept", headers=bravo).status_code == 200
    audit = database()["admin_audit"].find_one({"action": "rescue_released_by_moderator", "target.id": rid})
    assert audit is not None and audit["details"]["team"] == "Rescue Team Alpha"

    # Recalling again changes no SOS (it belongs to Bravo now).
    assert client.post(f"{OPS}/teams/{alpha_team['id']}/recall", headers=admin).status_code == 200
    assert database().sos_requests.find_one({"_id": rid})["team"]["name"] == "Rescue Team Bravo"


def test_order_without_route_uses_an_estimated_straight_line(client):

    admin = account(client, "admin@example.org", "admin")
    team = new_team(client, admin)
    target = {"kind": "point", "lng": 91.1, "lat": 25.0, "label": "Ghat"}

    # No base and no position: nowhere to start from.
    assert order(client, admin, team["id"], target).status_code == 422

    with_base(client, admin, team)
    r = order(client, admin, team["id"], target)
    assert r.status_code == 200, r.text
    o = r.json()["order"]
    distance = geo.haversine_m((BASE["lng"], BASE["lat"]), (91.1, 25.0)) * demo_world.DETOUR
    assert o["route"] == [[BASE["lng"], BASE["lat"]], [91.1, 25.0]]
    assert o["distance_m"] == pytest.approx(distance)
    assert o["eta_s"] == pytest.approx(distance / demo_world.SPEED_MS)
    assert o["estimated"] is True

    # A route given by the caller is kept and not "estimated".
    route = [[91.0, 24.9], [91.05, 24.95], [91.1, 25.0]]
    r = order(client, admin, team["id"], target, route=route, distance_m=15000, eta_s=1800)
    o = r.json()["order"]
    assert o["route"] == route and o["distance_m"] == 15000 and o["eta_s"] == 1800 and o["estimated"] is False


def test_route_outside_bangladesh_or_too_long_is_rejected(client):

    admin = account(client, "admin@example.org", "admin")
    team = new_team(client, admin)
    with_base(client, admin, team)
    target = {"kind": "point", "lng": 91.1, "lat": 25.0}

    assert order(client, admin, team["id"], target, route=[[91.0, 24.9], [77.2, 28.6]]).status_code == 422
    assert order(client, admin, team["id"], target, route=[[91.0, 24.9]] * 2001).status_code == 422
    assert order(client, admin, team["id"], target, route=[[91.0, 24.9, 3.0], [91.1, 25.0]]).status_code == 422
    assert order(client, admin, team["id"], {"kind": "point", "lng": 77.2, "lat": 28.6}).status_code == 422
    assert order(client, admin, team["id"], {"kind": "point"}).status_code == 422
    assert order(client, admin, team["id"], {"kind": "sos"}).status_code == 422
    assert order(client, admin, team["id"], target, route=[[91.0, 24.9]] * 2000).status_code == 200


def test_a_failed_team_write_undoes_the_sos_change(client, monkeypatch):

    admin, _, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    body, receipt = send(client)

    async def broken(team_id, rev, fields):
        raise RuntimeError("database hiccup")

    monkeypatch.setattr(ops_repository, "update_team_if", broken)
    r = order(client, admin, alpha_team["id"], sos_target(receipt["id"]))
    assert r.status_code == 500

    stored = database().sos_requests.find_one({"_id": receipt["id"]})
    assert stored["status"] == "available" and stored["team"] is None
    assert stored_team(alpha_team["id"]).get("order") is None


def test_existing_board_accept_progress_release_still_work(client):

    admin, alpha, bravo, _, _ = setup_two_teams(client)
    body, receipt = send(client)
    rid = receipt["id"]

    assert client.post(f"{SOS}/{rid}/accept", headers=alpha).status_code == 200
    assert client.post(f"{SOS}/{rid}/accept", headers=bravo).status_code == 409
    assert client.post(f"{SOS}/{rid}/progress", json={"status": "en_route"}, headers=bravo).status_code == 403
    assert client.post(f"{SOS}/{rid}/progress", json={"status": "arrived"}, headers=alpha).status_code == 409
    assert client.post(f"{SOS}/{rid}/progress", json={"status": "en_route"}, headers=alpha).status_code == 200
    assert client.post(f"{SOS}/{rid}/release", json={"reason": "other"}, headers=bravo).status_code == 403
    released = client.post(f"{SOS}/{rid}/release", json={"reason": "unable_to_reach", "note": "Road under water"}, headers=alpha)
    assert released.status_code == 200 and released.json()["status"] == "available"

    assert client.post(f"{SOS}/{rid}/accept", headers=bravo).status_code == 200
    assert client.post(f"{SOS}/{rid}/release", json={"reason": "other", "note": "stuck"}, headers=admin).status_code == 200
    assert [s["event"] for s in status_of(client, body)["history"]] == \
        ["received", "accepted", "en_route", "released", "accepted", "released"]


def test_sending_elsewhere_before_arrival_frees_the_old_sos(client):

    admin, alpha, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    _, first = send(client)
    _, second = send(client)
    order(client, admin, alpha_team["id"], sos_target(first["id"]))

    # Re-sending to the same SOS (e.g. a better route) keeps it.
    assert order(client, admin, alpha_team["id"], sos_target(first["id"])).status_code == 200
    assert database().sos_requests.find_one({"_id": first["id"]})["status"] == "en_route"

    assert order(client, admin, alpha_team["id"], sos_target(second["id"])).status_code == 200
    old = database().sos_requests.find_one({"_id": first["id"]})
    assert old["status"] == "available" and old["team"] is None
    assert database().sos_requests.find_one({"_id": second["id"]})["status"] == "en_route"

    # Heading home with an open SOS is refused; done first.
    assert set_status(client, alpha, "returning").status_code == 409
    assert set_status(client, alpha, "available").status_code == 409


def test_a_failed_status_write_undoes_the_sos_steps(client, monkeypatch):

    admin, alpha, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    _, receipt = send(client)
    rid = receipt["id"]
    order(client, admin, alpha_team["id"], sos_target(rid))

    async def broken(team_id, rev, fields):
        raise RuntimeError("database hiccup")

    monkeypatch.setattr(ops_repository, "update_team_if", broken)
    assert set_status(client, alpha, "done", outcome={"people_helped": 2}).status_code == 500

    stored = database().sos_requests.find_one({"_id": rid})
    assert stored["status"] == "en_route" and stored["outcome"] is None
    assert [s["event"] for s in stored["history"]] == ["received", "accepted", "en_route"]


def test_a_concurrent_order_wins_and_the_slower_one_is_undone(client, monkeypatch):

    admin, _, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    _, x = send(client)
    _, y = send(client)
    real = ops_repository.update_team_if

    # Another moderator's order to X lands between our read of the team and our write.
    async def raced(team_id, rev, fields):
        other = {**fields, "order": {**fields["order"], "target": {"kind": "sos", "ref": x["id"]}}}
        assert await real(team_id, rev, other) is not None
        return await real(team_id, rev, fields)

    monkeypatch.setattr(ops_repository, "update_team_if", raced)
    r = order(client, admin, alpha_team["id"], sos_target(y["id"]))
    assert r.status_code == 409, r.text

    stored = database().sos_requests.find_one({"_id": y["id"]})
    assert stored["status"] == "available" and stored["team"] is None
    assert stored_team(alpha_team["id"])["order"]["target"]["ref"] == x["id"]


def test_a_failure_between_sos_steps_undoes_the_first_step(client, monkeypatch):

    admin, alpha, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    _, receipt = send(client)
    rid = receipt["id"]

    async def not_ours(*args, **kwargs):
        raise rescue_service.NotYourRequest()

    # Accepted, then "en route" fails: the accept is undone and nothing is left half-applied.
    monkeypatch.setattr(rescue_service, "progress_for_team", not_ours)
    r = order(client, admin, alpha_team["id"], sos_target(rid))
    assert r.status_code == 409, r.text
    stored = database().sos_requests.find_one({"_id": rid})
    assert stored["status"] == "available" and stored["team"] is None
    assert stored_team(alpha_team["id"]).get("order") is None


# ==========================================
# SEND AS SUPPORT
# ==========================================

def test_sending_as_support_joins_the_sos_and_leaves_it_with_the_primary_team(client):

    admin, alpha, bravo, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    body, receipt = send(client)
    rid = receipt["id"]
    assert client.post(f"{SOS}/{rid}/accept", headers=bravo).status_code == 200

    # No open support request is needed: the moderator is directing.
    r = order(client, admin, alpha_team["id"], sos_target(rid), as_support=True)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "en_route" and r.json()["order"]["as_support"] is True

    stored = database().sos_requests.find_one({"_id": rid})
    assert stored["team"]["name"] == "Rescue Team Bravo" and stored["status"] == "accepted"
    assert [t["name"] for t in stored["support_teams"]] == ["Rescue Team Alpha"]
    assert stored["history"][-1]["event"] == "support_joined"

    # The support team's on site / done leave the SOS to the primary team.
    assert set_status(client, alpha, "on_site").status_code == 200
    assert status_of(client, body)["status"] == "accepted"
    r = set_status(client, alpha, "done")
    assert r.status_code == 200, r.text  # no outcome needed: not their request
    assert status_of(client, body)["status"] == "accepted"

    # Not twice, and the primary team cannot "support" itself.
    assert order(client, admin, alpha_team["id"], sos_target(rid), as_support=True).status_code == 409


def test_support_needs_an_active_sos_and_an_sos_target(client):

    admin, _, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    _, receipt = send(client)
    rid = receipt["id"]

    # Nobody has it yet: there is nothing to support.
    r = order(client, admin, alpha_team["id"], sos_target(rid), as_support=True)
    assert r.status_code == 409, r.text
    assert stored_team(alpha_team["id"]).get("order") is None
    assert not database().sos_requests.find_one({"_id": rid}).get("support_teams")

    point = {"kind": "point", "lng": 91.1, "lat": 24.9}
    assert order(client, admin, alpha_team["id"], point, as_support=True).status_code == 422


def test_a_failed_team_write_undoes_the_support_join(client, monkeypatch):

    admin, _, bravo, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    _, receipt = send(client)
    rid = receipt["id"]
    assert client.post(f"{SOS}/{rid}/accept", headers=bravo).status_code == 200
    before = len(database().sos_requests.find_one({"_id": rid})["history"])

    async def broken(team_id, rev, fields):
        raise RuntimeError("database hiccup")

    monkeypatch.setattr(ops_repository, "update_team_if", broken)
    assert order(client, admin, alpha_team["id"], sos_target(rid), as_support=True).status_code == 500

    stored = database().sos_requests.find_one({"_id": rid})
    assert not stored.get("support_teams") and len(stored["history"]) == before
    assert stored["team"]["name"] == "Rescue Team Bravo"
