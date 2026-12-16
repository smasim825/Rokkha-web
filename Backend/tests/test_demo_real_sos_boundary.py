"""
M07.6 F-01: one-click demo accounts never act on, or read the private details of, a real SOS request.

Every request in /sos is a real person's (the simulated people live in the demo world). Public access stays:
the one-click demo login needs no email, the public picture needs no login, and a demo account still sees
the board and the Command centre (real requests as anonymous pins). A real rescuer keeps every permission.

Run from the Backend folder:  python -m pytest tests/test_demo_real_sos_boundary.py -v
"""

import pytest

from tests.test_api_demo_login import demo
from tests.test_api_rescue import SOS, account, database
from tests.test_api_rescue_board import request, setup_two_teams, team_member


OPS = "/api/v1/ops"
DEMO_RESCUER_REFUSED = "Demo accounts cannot act on real help requests. Try the simulated requests in the Command centre."
DEMO_ADMIN_REFUSED = "Demo moderators can only direct demo teams."
PRIVATE = ("contact_name", "contact_phone", "note", "ai_summary", "message_to_sender")

# Every action a rescuer can take on one request.
ACTIONS = {
    "accept": lambda rid: (f"{SOS}/{rid}/accept", None),
    "progress": lambda rid: (f"{SOS}/{rid}/progress", {"status": "en_route", "message_to_sender": "Coming"}),
    "release": lambda rid: (f"{SOS}/{rid}/release", {"reason": "other", "note": "x"}),
    "support_request": lambda rid: (f"{SOS}/{rid}/support-request", {"note": "Need a second boat"}),
    "support": lambda rid: (f"{SOS}/{rid}/support", None),
}


def bearer(session):
    return {"Authorization": f"Bearer {session['token']}"}


def post(client, name, rid, headers=None):
    path, body = ACTIONS[name](rid)
    return client.post(path, json=body, headers=headers or {}) if body is not None else client.post(path, headers=headers or {})


def real_request(client):
    """A real SOS with a contact and a note, its id, and a real admin's header."""
    sent = client.post(SOS, json=request())
    assert sent.status_code == 201, sent.text
    admin = account(client, "admin@example.org", "admin")
    rid = client.get(SOS, headers=admin).json()["requests"][0]["id"]
    return rid, admin


def stored(rid):
    return database()["sos_requests"].find_one({"_id": rid})


# ---------------------------------------------------------------- public access stays

def test_public_access_needs_no_email(client):

    for role in ("rescuer", "admin", "user"):
        session = demo(client, role)  # one click, no email, no password
        assert session["token"]
    assert client.get(f"{OPS}/public").status_code == 200


def test_demo_rescuer_still_sees_the_board_and_command_centre_without_private_details(client):

    rid, _ = real_request(client)
    session = bearer(demo(client, "rescuer"))

    board = client.get(SOS, headers=session)
    assert board.status_code == 200, board.text
    row = next(r for r in board.json()["requests"] if r["id"] == rid)
    assert all(row.get(field) is None for field in PRIVATE)
    assert row["contact_hidden"] is True

    state = client.get(f"{OPS}/state", headers=session)
    assert state.status_code == 200, state.text
    person = next(p for p in state.json()["people"] if p["id"] == rid)
    assert "phone" not in person and "name" not in person and "note" not in person
    assert person["priority_why"] == [] and person["waiting_min"] is None

    assert client.get(f"{OPS}/assignments/mine", headers=session).status_code == 200


# ---------------------------------------------------------------- the boundary on every action

@pytest.mark.parametrize("name", list(ACTIONS))
def test_demo_rescuer_is_refused_and_nothing_changes(client, name):

    rid, _ = real_request(client)
    before = stored(rid)
    session = bearer(demo(client, "rescuer"))

    refused = post(client, name, rid, session)

    assert refused.status_code == 403, refused.text
    assert refused.json()["detail"] == DEMO_RESCUER_REFUSED
    assert "Rahima" not in refused.text and "1700" not in refused.text
    after = stored(rid)
    assert after["status"] == before["status"] == "available"
    assert after.get("team") is None and after.get("support_teams", []) == []
    assert len(after["history"]) == len(before["history"])


@pytest.mark.parametrize("name", list(ACTIONS))
def test_demo_admin_is_refused_too(client, name):

    rid, _ = real_request(client)
    refused = post(client, name, rid, bearer(demo(client, "admin")))

    assert refused.status_code == 403, refused.text
    assert refused.json()["detail"] == DEMO_ADMIN_REFUSED
    assert stored(rid)["status"] == "available"


@pytest.mark.parametrize("name", list(ACTIONS))
def test_not_logged_in_gives_401(client, name):

    rid, _ = real_request(client)
    assert post(client, name, rid).status_code == 401
    assert stored(rid)["status"] == "available"


@pytest.mark.parametrize("name", list(ACTIONS))
def test_an_ordinary_account_gives_403(client, name):

    rid, _ = real_request(client)
    citizen = account(client, "citizen@example.org", "user")
    assert post(client, name, rid, citizen).status_code == 403


@pytest.mark.parametrize("name", list(ACTIONS))
def test_unknown_request_demo_gets_403_real_rescuer_gets_404(client, name):

    admin = account(client, "admin@example.org", "admin")
    rescuer, _ = team_member(client, admin, "boat@example.org", "Boat 1")

    assert post(client, name, "not-a-request", bearer(demo(client, "rescuer"))).status_code == 403
    assert post(client, name, "not-a-request", rescuer).status_code == 404


def test_the_refusal_is_audited(client):

    rid, admin = real_request(client)
    post(client, "accept", rid, bearer(demo(client, "rescuer")))

    entries = database()["admin_audit"].find({"action": "permission_denied"})
    assert any((e.get("details") or {}).get("required") == "real rescuer" for e in entries)


# ---------------------------------------------------------------- a request the demo team already held

def test_a_real_request_already_held_by_the_demo_team_stays_private_and_frozen(client):

    rid, admin = real_request(client)
    session = demo(client, "rescuer")
    team = session["user"]["team"]
    # As if accepted before the boundary existed (possible on the hosted server).
    database()["sos_requests"].update_one({"_id": rid}, {"$set": {"status": "accepted", "team": {
        "id": team["id"], "name": team["name"], "organization": team["organization"]}}})

    row = next(r for r in client.get(SOS, headers=bearer(session)).json()["requests"] if r["id"] == rid)
    assert all(row.get(field) is None for field in PRIVATE)
    assert post(client, "progress", rid, bearer(session)).status_code == 403
    assert post(client, "release", rid, bearer(session)).status_code == 403

    # A real admin can take it back for real teams.
    freed = client.post(f"{SOS}/{rid}/release", json={"reason": "other", "note": "demo team held it"}, headers=admin)
    assert freed.status_code == 200, freed.text
    assert freed.json()["status"] == "available"


# ---------------------------------------------------------------- real rescuers keep every permission

def test_a_real_rescuer_runs_the_whole_flow(client):

    sent = client.post(SOS, json=request())
    assert sent.status_code == 201
    admin, alpha, beta, _, _ = setup_two_teams(client)
    rid = client.get(SOS, headers=admin).json()["requests"][0]["id"]

    accepted = post(client, "accept", rid, alpha)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["contact_phone"]  # the responsible team sees the contact

    assert post(client, "progress", rid, alpha).status_code == 200
    assert post(client, "support_request", rid, alpha).status_code == 200
    joined = post(client, "support", rid, beta)
    assert joined.status_code == 200, joined.text
    assert post(client, "release", rid, alpha).status_code == 200
    assert stored(rid)["status"] == "available"
