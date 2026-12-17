"""
M07.6 F-08: a rescue team is the primary team on at most one active SOS at a time, on every path that
gives a team a request (the board's accept, a moderator's order). Enforced atomically by a unique index.

Run from the Backend folder:  python -m pytest tests/test_team_one_active_request.py -v
"""

from concurrent.futures import ThreadPoolExecutor

from tests.test_api_rescue import SOS, account, database
from tests.test_api_rescue_board import send, setup_two_teams, team_member
from tests.test_ops_orders import order, sos_target, with_base


def accept(client, headers, rid):
    return client.post(f"{SOS}/{rid}/accept", headers=headers)


def progress(client, headers, rid, status, **extra):
    return client.post(f"{SOS}/{rid}/progress", json={"status": status, **extra}, headers=headers)


def two_requests(client):
    return send(client)[1]["id"], send(client)[1]["id"]


def test_a_team_cannot_take_a_second_request_until_it_completes_the_first(client):

    _, alpha, _, _, _ = setup_two_teams(client)
    a, b = two_requests(client)

    assert accept(client, alpha, a).status_code == 200
    refused = accept(client, alpha, b)
    assert refused.status_code == 409, refused.text
    assert "already responding to another request" in refused.json()["detail"]
    assert database().sos_requests.find_one({"_id": b})["status"] == "available"

    for step in ("en_route", "arrived", "in_progress"):
        assert progress(client, alpha, a, step).status_code == 200
    assert progress(client, alpha, a, "completed", outcome={"people_helped": 3}).status_code == 200

    assert accept(client, alpha, b).status_code == 200


def test_releasing_frees_the_team(client):

    _, alpha, _, _, _ = setup_two_teams(client)
    a, b = two_requests(client)

    assert accept(client, alpha, a).status_code == 200
    assert accept(client, alpha, b).status_code == 409
    released = client.post(f"{SOS}/{a}/release", json={"reason": "unable_to_reach"}, headers=alpha)
    assert released.status_code == 200, released.text

    assert accept(client, alpha, b).status_code == 200


def test_another_team_is_not_affected(client):

    _, alpha, bravo, _, _ = setup_two_teams(client)
    a, b = two_requests(client)

    assert accept(client, alpha, a).status_code == 200
    assert accept(client, bravo, b).status_code == 200


def test_cancelled_or_closed_requests_free_the_team(client):

    admin, alpha, _, _, _ = setup_two_teams(client)
    a, b = two_requests(client)

    assert accept(client, alpha, a).status_code == 200
    closed = client.post(f"{SOS}/{a}/close", json={"reason": "duplicate", "note": "same people"}, headers=admin)
    assert closed.status_code == 200, closed.text

    assert accept(client, alpha, b).status_code == 200


def test_simultaneous_accepts_of_different_requests_leave_the_team_with_one(client):

    admin = account(client, "admin@example.org", "admin")
    # Several sessions of the same team (its members' phones), each accepting a different request at once.
    members = [team_member(client, admin, f"m{i}@example.org", "Boat 1")[0] for i in range(6)]
    requests = [send(client)[1]["id"] for _ in range(6)]

    with ThreadPoolExecutor(max_workers=6) as pool:
        codes = list(pool.map(lambda pair: accept(client, *pair).status_code, zip(members, requests)))

    assert sorted(codes) == [200] + [409] * 5
    held = list(database().sos_requests.find({"team.name": "Boat 1", "status": {"$in": ["accepted", "en_route", "arrived", "in_progress"]}}))
    assert len(held) == 1


def test_a_request_taken_before_the_rule_still_counts(client):

    _, alpha, _, alpha_team, _ = setup_two_teams(client)
    a, b = two_requests(client)
    # Held from before this change: no active_team_id on the stored request.
    database().sos_requests.update_one({"_id": a}, {"$set": {"status": "accepted", "team": {
        "id": alpha_team["id"], "name": alpha_team["name"], "organization": alpha_team["organization"]}}})

    assert accept(client, alpha, b).status_code == 409


def test_the_internal_field_is_never_shown(client):

    admin, alpha, _, _, _ = setup_two_teams(client)
    a, _ = two_requests(client)

    taken = accept(client, alpha, a).json()
    assert "active_team_id" not in taken
    assert all("active_team_id" not in r for r in client.get(SOS, headers=admin).json()["requests"])


# ---------------------------------------------------------------- the moderator's order path

def test_a_moderator_cannot_order_a_busy_team_onto_a_second_request(client):

    admin, alpha, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    a, b = two_requests(client)

    assert accept(client, alpha, a).status_code == 200  # the team took A on the board
    refused = order(client, admin, alpha_team["id"], sos_target(b))
    assert refused.status_code == 409, refused.text
    assert database().sos_requests.find_one({"_id": b})["status"] == "available"


def test_redirecting_an_ordered_team_moves_it_to_the_new_request(client):

    admin, _, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    a, b = two_requests(client)

    assert order(client, admin, alpha_team["id"], sos_target(a)).status_code == 200
    moved = order(client, admin, alpha_team["id"], sos_target(b))
    assert moved.status_code == 200, moved.text

    store = database().sos_requests
    assert store.find_one({"_id": a})["status"] == "available"
    assert store.find_one({"_id": b})["team"]["id"] == alpha_team["id"]
