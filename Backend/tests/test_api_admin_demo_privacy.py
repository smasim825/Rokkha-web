"""
The one-click demo admin is open to any anonymous visitor (POST /auth/demo). It has the admin role,
so every admin read that carries real people's account data must refuse it or leave that data out.
"""

import pytest


API = "/api/v1"
NAME = "Privatename Rahman"
EMAIL = "private.person@example.org"


def bearer(session):
    return {"Authorization": f"Bearer {session['token']}"}


def demo(client, role):
    response = client.post(f"{API}/auth/demo", json={"role": role})
    assert response.status_code == 200, response.text
    return bearer(response.json())


@pytest.fixture
def real_admin(client):
    """A real admin, plus a real person whose name is in the accounts, the audit log and an announcement."""

    from tests.test_api_rescue import account, database

    admin = account(client, "real-admin@example.org", "admin")
    registered = client.post(f"{API}/auth/register", json={"name": NAME, "email": EMAIL, "password": "a-long-password-1"})
    assert registered.status_code == 201, registered.text
    user_id = registered.json()["user"]["id"]

    for role in ["admin", "user"]:  # writes audit events that name the person
        changed = client.patch(f"{API}/admin/users/{user_id}/role", json={"role": role}, headers=admin)
        assert changed.status_code == 200, changed.text

    published = client.post(f"{API}/admin/announcements", json={"title": "Boat points", "body": "Boats wait at the school."}, headers=admin)
    assert published.status_code == 201, published.text
    database()["announcements"].update_one({}, {"$set": {"published_by.name": NAME, "history.0.by.name": NAME}})

    return admin


@pytest.mark.parametrize("path", [
    "/admin/users",
    f"/admin/users?q={EMAIL}",
    "/admin/users?role=admin",
    "/admin/audit",
    f"/admin/audit?q={NAME}",
])
def test_demo_admin_is_refused(client, real_admin, path):
    response = client.get(f"{API}{path}", headers=demo(client, "admin"))

    assert response.status_code == 403, response.text
    assert set(response.json()) == {"detail"}
    assert NAME not in response.text and EMAIL not in response.text


def test_demo_admin_overview_has_no_admin_activity(client, real_admin):
    response = client.get(f"{API}/admin/overview", headers=demo(client, "admin"))

    assert response.status_code == 200, response.text
    assert response.json()["recent_admin_activity"] == []
    assert NAME not in response.text and EMAIL not in response.text


def test_demo_admin_sees_announcements_without_their_authors(client, real_admin):
    response = client.get(f"{API}/admin/announcements", headers=demo(client, "admin"))

    assert response.status_code == 200, response.text
    [announcement] = response.json()["announcements"]
    assert announcement["title"] == "Boat points"
    assert "published_by" not in announcement and "history" not in announcement
    assert NAME not in response.text


@pytest.mark.parametrize("path", ["/admin/users", "/admin/audit", "/admin/overview", "/admin/announcements"])
def test_anonymous_and_non_admin_roles_are_refused(client, real_admin, path):
    from tests.test_api_rescue import account

    assert client.get(f"{API}{path}").status_code == 401
    callers = [
        account(client, "plain@example.org", "user"),
        account(client, "boat@example.org", "rescuer"),
        demo(client, "user"),
        demo(client, "rescuer"),
    ]
    for headers in callers:
        assert client.get(f"{API}{path}", headers=headers).status_code == 403


def test_real_admin_keeps_full_access(client, real_admin):
    users = client.get(f"{API}/admin/users", params={"q": EMAIL}, headers=real_admin)
    assert users.status_code == 200
    assert [(u["name"], u["email"]) for u in users.json()["users"]] == [(NAME, EMAIL)]

    audit = client.get(f"{API}/admin/audit", headers=real_admin)
    assert audit.status_code == 200 and NAME in audit.text

    overview = client.get(f"{API}/admin/overview", headers=real_admin)
    assert overview.status_code == 200 and overview.json()["recent_admin_activity"]

    announcements = client.get(f"{API}/admin/announcements", headers=real_admin)
    assert announcements.status_code == 200
    assert announcements.json()["announcements"][0]["published_by"]["name"] == NAME
