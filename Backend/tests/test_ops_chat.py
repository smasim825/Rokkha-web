"""
Team chat (/ops/chat): moderator and teams, one team or all, the public channel and the demo channel.

Run from the Backend folder:  python -m pytest tests/test_ops_chat.py -v
"""

import time

from tests.test_api_ops_accounts import OPS
from tests.test_api_rescue import database
from tests.test_api_rescue_board import setup_two_teams
from tests.test_ops_orders import demo_moderator

CHAT = f"{OPS}/chat"


def post(client, headers, channel, text="Water is rising near the bridge"):
    return client.post(CHAT, json={"channel": channel, "text": text}, headers=headers)


def read(client, headers, channel, **params):
    r = client.get(CHAT, headers=headers, params={"channel": channel, **params})
    assert r.status_code == 200, r.text
    return r.json()["messages"]


def test_member_posts_to_all_and_own_team_but_not_other_teams(client):

    admin, alpha, bravo, alpha_team, bravo_team = setup_two_teams(client)

    sent = post(client, alpha, "all")
    assert sent.status_code == 201
    message = sent.json()
    assert message["channel"] == "all" and message["auto"] is False
    assert message["sender"] == {"name": "alpha", "team_name": "Rescue Team Alpha", "role_label": "Team"}
    assert post(client, alpha, f"team:{alpha_team['id']}").status_code == 201

    assert post(client, alpha, f"team:{bravo_team['id']}").status_code == 403
    assert post(client, alpha, "public").status_code == 403
    assert post(client, alpha, "demo").status_code == 403
    assert client.get(CHAT, headers=alpha, params={"channel": f"team:{bravo_team['id']}"}).status_code == 403

    # Bravo cannot read Alpha's team channel; everyone in a team reads "all".
    assert client.get(CHAT, headers=bravo, params={"channel": f"team:{alpha_team['id']}"}).status_code == 403
    assert [m["text"] for m in read(client, bravo, "all")] == ["Water is rising near the bridge"]
    assert read(client, admin, f"team:{alpha_team['id']}")[0]["sender"]["role_label"] == "Team"

    # A public (not logged in) visitor and a pending volunteer are refused.
    assert client.get(CHAT, params={"channel": "all"}).status_code == 401
    assert client.post(CHAT, json={"channel": "all", "text": "hi"}).status_code == 401


def test_moderator_posts_anywhere_and_public_creates_an_announcement(client):

    admin, _, _, alpha_team, _ = setup_two_teams(client)

    reply = post(client, admin, f"team:{alpha_team['id']}", "Go to the north bank")
    assert reply.status_code == 201
    assert reply.json()["sender"] == {"name": "admin", "team_name": None, "role_label": "Moderator"}
    assert post(client, admin, "all").status_code == 201
    assert client.post(CHAT, json={"channel": "team:nobody", "text": "x"}, headers=admin).status_code == 404
    assert client.post(CHAT, json={"channel": "weird", "text": "x"}, headers=admin).status_code == 422

    text = "Boats are on their way to Sunamganj, stay on high ground and keep your phone charged."
    sent = post(client, admin, "public", text)
    assert sent.status_code == 201, sent.text

    announcements = client.get("/api/v1/announcements").json()
    items = announcements["announcements"] if isinstance(announcements, dict) else announcements
    assert len(items) == 1
    assert items[0]["body"] == text and items[0]["title"] == text[:60].strip() and items[0]["level"] == "info"

    # The message is also echoed into "all".
    assert text in [m["text"] for m in read(client, admin, "all")]
    assert [m["text"] for m in read(client, admin, "public")] == [text]

    # Announcement rules apply: no official-warning claims (422, not 500), and nothing is stored.
    bad = post(client, admin, "public", "This is an official warning from the government")
    assert bad.status_code == 422
    assert database()["announcements"].count_documents({}) == 1
    assert post(client, admin, "public", "ok").status_code == 422  # too short for an announcement


def test_demo_moderator_is_limited_to_the_demo_channel(client):

    admin, _, _, alpha_team, _ = setup_two_teams(client)
    demo = demo_moderator(client)

    assert post(client, demo, "demo", "Practice message").status_code == 201
    assert [m["text"] for m in read(client, demo, "demo") if not m["auto"]] == ["Practice message"]

    for channel in ("all", "public", f"team:{alpha_team['id']}"):
        assert post(client, demo, channel).status_code == 403
        assert client.get(CHAT, headers=demo, params={"channel": channel}).status_code == 403

    assert database()["announcements"].count_documents({}) == 0


def test_demo_channel_includes_automatic_demo_team_messages(client):

    admin = demo_moderator(client)
    messages = read(client, admin, "demo")

    auto = [m for m in messages if m["auto"]]
    assert auto, "demo teams change status all the time: some automatic messages are expected"
    assert all(m["channel"] == "demo" and m["sender"]["team_name"] and m["sender"]["role_label"] == "Team" for m in auto)
    assert all(m["text"].startswith("Reached ") or m["text"] == "Returning to base" for m in auto)
    assert [m["at"] for m in messages] == sorted(m["at"] for m in messages)

    # Deterministic and never stored.
    again = read(client, admin, "demo")
    assert {m["id"] for m in auto} <= {m["id"] for m in again}
    assert database()["ops_chat"].count_documents({}) == 0

    # `after` also filters the automatic ones.
    last = messages[-1]["at"]
    assert all(m["at"] > last for m in read(client, admin, "demo", after=last))


def test_after_returns_only_newer_messages_and_text_is_limited(client):

    admin, alpha, _, _, _ = setup_two_teams(client)

    first = post(client, admin, "all", "one").json()
    time.sleep(0.01)
    second = post(client, alpha, "all", "  two  ").json()
    assert second["text"] == "two"

    assert [m["text"] for m in read(client, admin, "all")] == ["one", "two"]
    assert [m["text"] for m in read(client, admin, "all", after=first["at"])] == ["two"]
    assert client.get(CHAT, headers=admin, params={"channel": "all", "after": "yesterday"}).status_code == 422

    assert post(client, admin, "all", "   ").status_code == 422
    assert post(client, admin, "all", "x" * 1001).status_code == 422
    assert post(client, admin, "all", "x" * 1000).status_code == 201


def test_a_chat_message_changes_the_state_version(client):

    admin, alpha, _, _, _ = setup_two_teams(client)
    before = client.get(f"{OPS}/state", headers=admin).json()["version"]

    time.sleep(0.01)
    sent = post(client, alpha, "all").json()

    after = client.get(f"{OPS}/state", headers=admin).json()["version"]
    assert after != before
    stored = database()["ops_chat"].find_one({"_id": sent["id"]})
    assert stored["updated_at"] == stored["at"]


def test_a_demo_rescuer_is_limited_to_the_demo_channel(client):

    demo = client.post(f"{OPS.replace('/ops', '/auth')}/demo", json={"role": "rescuer"}).json()
    headers = {"Authorization": f"Bearer {demo['token']}"}

    assert post(client, headers, "demo", "Practice").status_code == 201
    assert read(client, headers, "demo")
    for channel in ("all", "public"):
        assert post(client, headers, channel).status_code == 403
        assert client.get(CHAT, headers=headers, params={"channel": channel}).status_code == 403
    assert post(client, headers, f"team:{demo['user']['team']['id']}").status_code == 403


def test_public_needs_the_announcement_permission(client, monkeypatch):

    from app.modules.admin import permissions

    admin, _, _, _, _ = setup_two_teams(client)
    monkeypatch.setitem(permissions.ROLE_PERMISSIONS, "admin", permissions.ADMIN_PERMISSIONS - {"announcements.publish"})

    assert post(client, admin, "public", "Stay on high ground").status_code == 403
    assert post(client, admin, "all").status_code == 201
    assert database()["announcements"].count_documents({}) == 0


def test_the_demo_replay_is_computed_once_a_minute(client, monkeypatch):

    from app.modules.operations import chat, demo_world
    from app.modules.rescue import repository as rescue_repository
    from datetime import datetime, timezone

    admin = demo_moderator(client)
    fixed = datetime(2026, 12, 7, 6, 0, 10, tzinfo=timezone.utc)
    monkeypatch.setattr(rescue_repository, "now", lambda: fixed)
    monkeypatch.setattr(chat, "_cache", None)
    calls = []
    real = demo_world.advance
    monkeypatch.setattr(demo_world, "advance", lambda *a: calls.append(1) or real(*a))

    first = read(client, admin, "demo")
    computed = len(calls)
    assert computed > 0
    assert read(client, admin, "demo") == first
    assert len(calls) == computed

    monkeypatch.setattr(rescue_repository, "now", lambda: fixed.replace(minute=1))
    read(client, admin, "demo")
    assert len(calls) > computed
