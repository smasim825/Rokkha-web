"""
The one-click demo moderator can look but never changes real data
(older /admin/* and /sos write routes).

Run from the Backend folder:  python -m pytest tests/test_ops_demo_limits.py -v
"""

import pytest

from tests.test_api_demo_login import demo
from tests.test_api_rescue import ADMIN, AUTH, SOS, account, sos


OPS = "/api/v1/ops"
REFUSED = "Demo moderators can only direct demo teams."


def headers(session):
    return {"Authorization": f"Bearer {session['token']}"}


def setup_world(client):
    real = account(client, "admin@example.org", "admin")
    volunteer = client.post(f"{AUTH}/register", json={"name": "Vol", "email": "vol@example.org", "password": "monsoon-2026", "role": "rescuer"}).json()["user"]
    team = client.post(f"{ADMIN}/teams", json={"name": "Boat 1", "organization": "Jaago"}, headers=real).json()
    receipt = client.post(SOS, json=sos())
    assert receipt.status_code == 201, receipt.text
    request_id = client.get(SOS, headers=real).json()["requests"][0]["id"]
    ann = client.post(f"{ADMIN}/announcements", json={"title": "Water rising", "body": "Move to shelters."}, headers=real).json()
    return {"volunteer": volunteer, "team": team, "request_id": request_id, "ann": ann}


CASES = {
    "create_team": lambda c, h, w: c.post(f"{ADMIN}/teams", json={"name": "Boat 9", "organization": "Jaago"}, headers=h),
    "assign_team": lambda c, h, w: c.patch(f"{ADMIN}/users/{w['volunteer']['id']}/team", json={"team_id": w["team"]["id"]}, headers=h),
    "change_role": lambda c, h, w: c.patch(f"{ADMIN}/users/{w['volunteer']['id']}/role", json={"role": "user"}, headers=h),
    "change_status": lambda c, h, w: c.patch(f"{ADMIN}/users/{w['volunteer']['id']}/status", json={"status": "suspended", "reason": "testing"}, headers=h),
    "publish_announcement": lambda c, h, w: c.post(f"{ADMIN}/announcements", json={"title": "Another", "body": "Stay safe."}, headers=h),
    "correct_announcement": lambda c, h, w: c.patch(f"{ADMIN}/announcements/{w['ann']['id']}", json={"title": "Water rising fast", "body": "Move now.", "reason": "typo"}, headers=h),
    "withdraw_announcement": lambda c, h, w: c.post(f"{ADMIN}/announcements/{w['ann']['id']}/withdraw", json={"reason": "wrong"}, headers=h),
    "release_sos": lambda c, h, w: c.post(f"{SOS}/{w['request_id']}/release", json={"reason": "other", "note": "x"}, headers=h),
    "close_sos": lambda c, h, w: c.post(f"{SOS}/{w['request_id']}/close", json={"reason": "duplicate", "note": "x"}, headers=h),
    "approve_account": lambda c, h, w: c.post(f"{OPS}/accounts/{w['volunteer']['id']}/approve", json={"new_team": {"name": "Boat 7", "organization": "Jaago"}}, headers=h),
}


@pytest.mark.parametrize("name", list(CASES))
def test_demo_moderator_is_refused_on_real_admin_routes(client, name):

    world = setup_world(client)
    demo_admin = headers(demo(client, "admin"))

    refused = CASES[name](client, demo_admin, world)

    assert refused.status_code == 403, refused.text
    if name != "approve_account":
        assert refused.json()["detail"] == REFUSED


@pytest.mark.parametrize("name", [n for n in CASES if n not in ("release_sos", "close_sos")])
def test_real_admin_still_works_on_the_same_routes(client, name):

    world = setup_world(client)
    real = account(client, "second@example.org", "admin")

    assert CASES[name](client, real, world).status_code in (200, 201)


def test_real_admin_can_close_a_sos(client):

    world = setup_world(client)
    real = account(client, "second@example.org", "admin")

    assert CASES["close_sos"](client, real, world).status_code == 200


def test_the_refusal_is_audited_and_reads_stay_open(client):

    setup_world(client)
    demo_admin = headers(demo(client, "admin"))

    assert client.get(f"{ADMIN}/users", headers=demo_admin).status_code == 200
    assert client.get(f"{ADMIN}/overview", headers=demo_admin).status_code == 200
    assert client.get(f"{ADMIN}/teams", headers=demo_admin).status_code == 200
    client.post(f"{ADMIN}/teams", json={"name": "Boat 9", "organization": "Jaago"}, headers=demo_admin)

    real = account(client, "second@example.org", "admin")
    events = client.get(f"{ADMIN}/audit", headers=real).json()["events"]
    assert any(e["action"] == "permission_denied" and (e.get("details") or {}).get("why") == "demo account" for e in events)
