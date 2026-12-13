"""
Pending volunteers and moderator approval (/ops/accounts/*).

Run from the Backend folder:  python -m pytest tests/test_api_ops_accounts.py -v
"""

from app.core.config import settings
from tests.test_api_rescue import ADMIN, AUTH, account, database


OPS = "/api/v1/ops"


def register(client, email="vol@example.org", role="rescuer"):
    response = client.post(f"{AUTH}/register", json={"name": "Volunteer", "email": email, "password": "monsoon-2026", "role": role})
    assert response.status_code == 201, response.text
    return response.json()


def login(client, email):
    return client.post(f"{AUTH}/login", json={"email": email, "password": "monsoon-2026"})


def new_team(client, admin, name="Jaago Boat 1"):
    created = client.post(f"{ADMIN}/teams", json={"name": name, "organization": "Jaago"}, headers=admin)
    assert created.status_code == 201, created.text
    return created.json()


def test_a_new_rescuer_sign_up_is_pending_and_can_log_in(client):

    body = register(client)

    assert body["user"]["role"] == "rescuer"
    assert body["user"]["status"] == "pending"
    assert login(client, "vol@example.org").status_code == 200


def test_a_citizen_sign_up_stays_active(client):

    assert register(client, "c@example.org", "user")["user"]["status"] == "active"


def test_moderator_lists_and_approves_into_existing_team(client):

    admin = account(client, "admin@example.org", "admin")
    team = new_team(client, admin)
    volunteer = register(client)
    register(client, "citizen@example.org", "user")

    pending = client.get(f"{OPS}/accounts/pending", headers=admin)
    assert pending.status_code == 200, pending.text
    rows = pending.json()["accounts"]
    assert [r["email"] for r in rows] == ["vol@example.org"]
    assert set(rows[0]) == {"id", "name", "email", "created_at"}

    approved = client.post(f"{OPS}/accounts/{volunteer['user']['id']}/approve", json={"team_id": team["id"]}, headers=admin)
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "active"
    assert approved.json()["team"]["id"] == team["id"]
    assert client.get(f"{OPS}/accounts/pending", headers=admin).json()["accounts"] == []


def test_approve_can_create_a_new_team(client):

    admin = account(client, "admin@example.org", "admin")
    volunteer = register(client)

    approved = client.post(
        f"{OPS}/accounts/{volunteer['user']['id']}/approve",
        json={"new_team": {"name": "Jaago Boat 1", "organization": "Jaago"}}, headers=admin,
    )

    assert approved.status_code == 200, approved.text
    assert approved.json()["team"]["name"] == "Jaago Boat 1"
    teams = client.get(f"{ADMIN}/teams", headers=admin).json()["teams"]
    assert [t["name"] for t in teams] == ["Jaago Boat 1"]


def test_approve_needs_exactly_one_of_team_id_or_new_team(client):

    admin = account(client, "admin@example.org", "admin")
    team = new_team(client, admin)
    volunteer = register(client)
    url = f"{OPS}/accounts/{volunteer['user']['id']}/approve"

    assert client.post(url, json={}, headers=admin).status_code == 422
    both = {"team_id": team["id"], "new_team": {"name": "Other Team", "organization": "Jaago"}}
    assert client.post(url, json=both, headers=admin).status_code == 422


def test_approve_unknown_team_or_account_is_404_and_demo_team_is_refused(client):

    admin = account(client, "admin@example.org", "admin")
    volunteer = register(client)
    url = f"{OPS}/accounts/{volunteer['user']['id']}/approve"

    assert client.post(url, json={"team_id": "nope"}, headers=admin).status_code == 404
    assert client.post(f"{OPS}/accounts/nope/approve", json={"new_team": {"name": "Team X", "organization": "Org"}}, headers=admin).status_code == 404

    team = new_team(client, admin)
    database()["rescue_teams"].update_one({"_id": team["id"]}, {"$set": {"demo": True}})
    assert client.post(url, json={"team_id": team["id"]}, headers=admin).status_code == 422


def test_reject_suspends_and_suspended_cannot_log_in(client):

    admin = account(client, "admin@example.org", "admin")
    volunteer = register(client)

    rejected = client.post(f"{OPS}/accounts/{volunteer['user']['id']}/reject", headers=admin)

    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["status"] == "suspended"
    assert login(client, "vol@example.org").status_code == 403


def test_only_moderators_use_the_routes(client):

    volunteer = register(client)
    headers = {"Authorization": f"Bearer {volunteer['token']}"}

    assert client.get(f"{OPS}/accounts/pending").status_code == 401
    assert client.get(f"{OPS}/accounts/pending", headers=headers).status_code == 403


def test_demo_moderator_cannot_approve_or_reject(client):

    demo = client.post(f"{AUTH}/demo", json={"role": "admin"}).json()
    headers = {"Authorization": f"Bearer {demo['token']}"}
    volunteer = register(client)
    uid = volunteer["user"]["id"]

    assert client.get(f"{OPS}/accounts/pending", headers=headers).status_code == 403
    assert client.post(f"{OPS}/accounts/{uid}/approve", json={"new_team": {"name": "Team X", "organization": "Org"}}, headers=headers).status_code == 403
    assert client.post(f"{OPS}/accounts/{uid}/reject", headers=headers).status_code == 403


def test_a_pending_rescuer_cannot_work_requests_until_approved(client):

    from tests.test_api_rescue_board import request

    admin = account(client, "admin@example.org", "admin")
    team = new_team(client, admin)
    volunteer = register(client)
    headers = {"Authorization": f"Bearer {volunteer['token']}"}
    uid = volunteer["user"]["id"]
    # Even with a team stored, a pending account is not a member.
    database()["users"].update_one({"_id": uid}, {"$set": {"team_id": team["id"]}})

    sent = client.post("/api/v1/sos", json=request()).json()
    assert client.post(f"/api/v1/sos/{sent['id']}/accept", headers=headers).status_code == 403

    client.post(f"{OPS}/accounts/{uid}/approve", json={"team_id": team["id"]}, headers=admin)
    assert client.post(f"/api/v1/sos/{sent['id']}/accept", headers=headers).status_code == 200


def test_admin_team_assignment_counts_as_approval(client):

    admin = account(client, "admin@example.org", "admin")
    team = new_team(client, admin)
    volunteer = register(client)
    uid = volunteer["user"]["id"]

    done = client.patch(f"{ADMIN}/users/{uid}/team", json={"team_id": team["id"]}, headers=admin)

    assert done.status_code == 200
    assert done.json()["status"] == "active"


def test_ops_writes_pass_the_public_read_only_guard(client, monkeypatch):

    admin = account(client, "admin@example.org", "admin")
    volunteer = register(client)
    monkeypatch.setattr(settings, "PUBLIC_READ_ONLY", True)

    approved = client.post(
        f"{OPS}/accounts/{volunteer['user']['id']}/approve",
        json={"new_team": {"name": "Jaago Boat 1", "organization": "Jaago"}}, headers=admin,
    )

    assert approved.status_code == 200, approved.text


def test_a_real_volunteer_cannot_be_approved_into_the_demo_team(client):

    admin = account(client, "admin@example.org", "admin")
    demo_team = client.post(f"{AUTH}/demo", json={"role": "rescuer"}).json()["user"]["team"]
    volunteer = register(client)

    refused = client.post(f"{OPS}/accounts/{volunteer['user']['id']}/approve", json={"team_id": demo_team["id"]}, headers=admin)

    assert refused.status_code == 422, refused.text
