"""
One-click demo entry: POST /api/v1/auth/demo gives a session for a ready-made
demo account, without a password (local test database, see conftest.py).
"""

AUTH = "/api/v1/auth"


def demo(client, role):
    response = client.post(f"{AUTH}/demo", json={"role": role})
    assert response.status_code == 200, response.text
    return response.json()


def test_demo_rescuer_is_in_a_team_and_sees_the_board(client):

    session = demo(client, "rescuer")

    assert session["user"]["role"] == "rescuer"
    assert session["user"]["team"]["name"] == "Rokkha Rapid Response Team"
    board = client.get("/api/v1/sos", headers={"Authorization": f"Bearer {session['token']}"})
    assert board.status_code == 200, board.text


def test_each_click_reuses_the_same_account_and_team(client):

    first = demo(client, "rescuer")
    second = demo(client, "rescuer")

    assert first["user"]["id"] == second["user"]["id"]
    assert first["user"]["team"]["id"] == second["user"]["team"]["id"]
    assert first["token"] != second["token"]


def test_demo_admin_and_citizen(client):

    admin = demo(client, "admin")
    citizen = demo(client, "user")

    assert admin["user"]["role"] == "admin" and admin["user"]["team"] is None
    assert citizen["user"]["role"] == "user"
    users = client.get("/api/v1/admin/users", headers={"Authorization": f"Bearer {admin['token']}"})
    assert users.status_code == 200, users.text


def test_demo_accounts_have_no_password(client):

    demo(client, "admin")

    for password in ["demo$no-password-login", "password123", "x"]:
        response = client.post(f"{AUTH}/login", json={"email": "duty-officer@ops.rokkha.app", "password": password})
        assert response.status_code == 401


def test_a_changed_demo_account_is_put_back(client):

    # A real admin does this (the demo admin is not allowed to change accounts).
    from tests.test_api_rescue import account
    headers = account(client, "real-admin@example.org", "admin")
    rescuer = demo(client, "rescuer")

    # Someone demotes the demo rescuer and takes it out of its team.
    user_id = rescuer["user"]["id"]
    assert client.patch(f"/api/v1/admin/users/{user_id}/team", json={"team_id": None}, headers=headers).status_code == 200
    assert client.patch(f"/api/v1/admin/users/{user_id}/role", json={"role": "user"}, headers=headers).status_code == 200

    again = demo(client, "rescuer")
    assert again["user"]["role"] == "rescuer"
    assert again["user"]["team"] is not None


def test_unknown_role_is_refused(client):

    assert client.post(f"{AUTH}/demo", json={"role": "superuser"}).status_code == 422


def test_demo_login_always_enabled(client, monkeypatch):

    monkeypatch.setenv("DEMO_LOGIN_ENABLED", "false")
    from app.core.config import Settings
    assert not hasattr(Settings(), "DEMO_LOGIN_ENABLED")

    response = client.post(f"{AUTH}/demo", json={"role": "rescuer"})
    assert response.status_code == 200, response.text
