"""
The one shared picture: /ops/state (members and moderators), /ops/public (everyone) and the change version.

Run from the Backend folder:  python -m pytest tests/test_ops_snapshot.py -v
"""

from datetime import datetime, timedelta, timezone

import pytest

from app.modules.operations import geo, snapshot
from tests.test_api_ops_accounts import OPS, register
from tests.test_api_rescue import SOS, account, database
from tests.test_api_rescue_board import MANUAL_PLACE, send, setup_two_teams, team_member
from tests.test_ops_orders import HAOR, demo_moderator, order, set_status, sos_target, with_base

PERSONAL = {"name", "phone", "place", "note", "reference", "email", "contact_name", "contact_phone"}
STATE = f"{OPS}/state"


def demo_off(client, admin):
    assert client.put(f"{OPS}/demo-world", json={"enabled": False}, headers=admin).status_code == 200


def state(client, headers, **params):
    r = client.get(STATE, headers=headers, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def person(body, rid):
    return next(p for p in body["people"] if p["id"] == rid)


def keys_in(value):
    if isinstance(value, dict):
        for k, v in value.items():
            yield k
            yield from keys_in(v)
    elif isinstance(value, list):
        for v in value:
            yield from keys_in(v)


def no_gps(**place):
    return {"location": None, "location_source": None, "accuracy_m": None, "place": {**MANUAL_PLACE, **place}}


def test_state_contains_real_sos_and_demo_people_with_versions(client):

    admin = account(client, "admin@example.org", "admin")
    _, receipt = send(client)

    body = state(client, admin)

    assert body["version"] and body["demo_world"] is True
    assert body["viewer"] == {"kind": "moderator", "team_id": None}
    real = person(body, receipt["id"])
    assert real["kind"] == "sos" and real["demo"] is False and real["approximate"] is False
    assert real["lng"] == pytest.approx(91.1428) and real["lat"] == pytest.approx(24.8474)
    assert real["priority"] == "critical"  # serious injury
    assert real["status"] == "available" and real["team_id"] is None and real["area_pcode"]
    assert real["name"] == "Rahima" and real["phone"] == "+880 1700 000000"
    assert real["reference"] == receipt["reference"] and real["note"]

    demo = [p for p in body["people"] if p["demo"]]
    assert demo and all(p["kind"] == "demo" and p["id"].startswith("demo:") for p in demo)
    assert all(PERSONAL - {"email", "contact_name", "contact_phone"} <= set(p) for p in demo)
    assert any(t["demo"] for t in body["teams"])
    assert body["areas"] and {"state", "center", "demo", "pcode"} <= set(body["areas"][0])
    assert set(body["counts"]) == {"teams_active", "under_served", "open_requests", "people_waiting"}
    assert body["counts"]["people_waiting"]["real"] >= 1  # Rahima waits; demo people never add to it
    counts = body["counts"]
    assert counts["open_requests"] == {"real": 1, "demo": len(demo)}
    assert counts["teams_active"]["real"] == 0 and counts["teams_active"]["demo"] >= 0
    assert isinstance(body["suggestions"], list)


def test_state_returns_304_when_nothing_changed(client):

    admin = account(client, "admin@example.org", "admin")
    demo_off(client, admin)
    send(client)

    first = state(client, admin)
    again = client.get(STATE, headers=admin, params={"since": first["version"]})

    assert again.status_code == 304
    assert client.get(STATE, headers=admin, params={"since": "old"}).status_code == 200


def test_a_new_sos_changes_the_version_and_appears(client):

    admin = account(client, "admin@example.org", "admin")
    demo_off(client, admin)
    first = state(client, admin)
    assert first["demo_world"] is False and first["people"] == []

    _, receipt = send(client)
    r = client.get(STATE, headers=admin, params={"since": first["version"]})

    assert r.status_code == 200
    assert r.json()["version"] != first["version"]
    assert [p["id"] for p in r.json()["people"]] == [receipt["id"]]


def test_team_and_demo_toggle_changes_change_the_version(client):

    admin = account(client, "admin@example.org", "admin")
    demo_off(client, admin)
    _, team = team_member(client, admin, "alpha@example.org", "Alpha")
    v1 = state(client, admin)["version"]

    with_base(client, admin, team)
    v2 = state(client, admin)["version"]
    assert v2 != v1

    assert client.put(f"{OPS}/demo-world", json={"enabled": True}, headers=admin).status_code == 200
    assert state(client, admin)["version"] != v2


def test_while_the_demo_world_is_on_the_version_moves_every_30_seconds(client):

    now = datetime(2026, 12, 7, 6, 0, 1, tzinfo=timezone.utc)
    versions = [client.portal.call(snapshot.version, now + timedelta(seconds=s)) for s in (0, 20, 31)]

    assert versions[0] == versions[1] != versions[2]


def test_public_view_has_no_personal_fields(client):

    send(client)
    send(client, location=None, location_source=None, accuracy_m=None, place=MANUAL_PLACE)

    r = client.get(f"{OPS}/public")
    assert r.status_code == 200, r.text
    body = r.json()

    assert set(body) == {"version", "teams", "areas", "counts"}
    # The only "name"s allowed are a team's name and an upazila's name; nothing personal anywhere.
    rest = {**body, "teams": [{k: v for k, v in t.items() if k != "name"} for t in body["teams"]],
            "areas": [{k: v for k, v in a.items() if k != "name"} for a in body["areas"]]}
    assert not PERSONAL & set(keys_in(rest))
    assert "people" not in body
    assert all(set(t) == {"id", "name", "color", "status", "position", "demo"} for t in body["teams"])
    assert all(set(a) == {"pcode", "name", "state", "waiting", "being_helped", "by_need", "demo"} for a in body["areas"])
    real = [a for a in body["areas"] if not a["demo"]]
    assert sum(a["waiting"] for a in real) == 5 + 5
    assert body["counts"]["open_requests"]["real"] == 2 and body["counts"]["open_requests"]["demo"] > 0


def test_pending_or_anonymous_cannot_read_state(client):

    assert client.get(STATE).status_code == 401
    volunteer = register(client)
    pending = {"Authorization": f"Bearer {volunteer['token']}"}
    assert client.get(STATE, headers=pending).status_code == 403
    citizen = account(client, "citizen@example.org")
    assert client.get(STATE, headers=citizen).status_code == 403


def test_member_sees_contact_details_only_for_own_requests(client):

    admin, alpha, bravo, alpha_team, _ = setup_two_teams(client)
    _, receipt = send(client)
    assert client.post(f"{SOS}/{receipt['id']}/accept", headers=alpha).status_code == 200

    mine = state(client, alpha)
    assert mine["viewer"] == {"kind": "member", "team_id": alpha_team["id"]}
    seen = person(mine, receipt["id"])
    assert seen["name"] == "Rahima" and seen["team_id"] == alpha_team["id"] and seen["status"] == "accepted"

    # Only the fields the board's SosResponse shows, even if the stored place has extras.
    database()["sos_requests"].update_one({"_id": receipt["id"]}, {"$set": {"place": {"village": "X", "secret": "s"}}})
    database()["sos_requests"].update_one({"_id": receipt["id"]}, {"$currentDate": {"updated_at": True}})
    place = person(state(client, alpha), receipt["id"])["place"]
    assert place["village"] == "X" and "secret" not in place

    other = person(state(client, bravo), receipt["id"])
    assert other["name"] is None and other["phone"] is None
    assert other["reference"] == receipt["reference"] and other["note"]  # the board shows these to every team


def test_demo_moderator_sees_real_people_without_personal_details(client):

    _, receipt = send(client)
    demo = demo_moderator(client)

    body = state(client, demo)

    assert body["viewer"]["kind"] == "demo_moderator"
    real = person(body, receipt["id"])
    assert not PERSONAL & set(real)
    assert real["priority"] and real["lng"]
    fake = next(p for p in body["people"] if p["demo"])
    assert fake["name"] and fake["place"] and fake["note"]


def test_sos_without_gps_is_placed_at_its_upazila_centroid(client):

    admin = account(client, "admin@example.org", "admin")
    _, receipt = send(client, **no_gps(upazila="  tahir PUR "))

    real = person(state(client, admin), receipt["id"])
    expected = geo.approximate_point("BD6090", "Tahirpur")

    assert expected[2] == "upazila"
    assert real["approximate"] is True
    assert (real["lng"], real["lat"]) == pytest.approx(expected[:2])
    assert real["area_pcode"] == geo.area_of(real["lng"], real["lat"])["pcode"]
    assert geo.area_of(real["lng"], real["lat"])["name"] == "Tahirpur"


def test_sos_without_gps_and_unknown_upazila_uses_district_centroid(client):

    admin = account(client, "admin@example.org", "admin")
    _, receipt = send(client, **no_gps(upazila="Nowhere Upazila"))

    real = person(state(client, admin), receipt["id"])
    expected = geo.approximate_point("BD6090", "Nowhere Upazila")

    assert expected[2] == "district"
    assert real["approximate"] is True
    assert (real["lng"], real["lat"]) == pytest.approx(expected[:2])
    assert geo.area_of(real["lng"], real["lat"])["district_pcode"] == "BD6090"
    assert geo.approximate_point("BD9999", None) is None


def test_board_and_state_report_the_same_version(client):

    admin = account(client, "admin@example.org", "admin")
    demo_off(client, admin)
    send(client)

    board = client.get(SOS, headers=admin).json()

    assert board["version"] == state(client, admin)["version"]


def test_order_on_command_centre_shows_on_board_and_state(client):

    admin, alpha, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    _, receipt = send(client)
    before = state(client, admin)["version"]

    assert order(client, admin, alpha_team["id"], sos_target(receipt["id"])).status_code == 200

    board = client.get(SOS, headers=alpha).json()
    on_board = next(r for r in board["requests"] if r["id"] == receipt["id"])
    assert on_board["status"] == "en_route" and on_board["team"]["id"] == alpha_team["id"]

    after = state(client, admin)
    assert after["version"] != before
    team = next(t for t in after["teams"] if t["id"] == alpha_team["id"])
    assert team["status"] == "en_route" and team["order"]["target"]["ref"] == receipt["id"]
    seen = person(after, receipt["id"])
    assert seen["status"] == "en_route" and seen["team_id"] == alpha_team["id"]
    assert after["counts"]["teams_active"]["real"] == 1
    assert team["order"]["target"]["label"]

    # The demo moderator sees the real team moving, but not the SOS reference it is labelled with.
    anonymous = state(client, demo_moderator(client))
    real_team = next(t for t in anonymous["teams"] if t["id"] == alpha_team["id"])
    assert real_team["status"] == "en_route" and real_team["order"]["target"]["label"] is None


def public_points(client):
    body = client.get(f"{OPS}/public").json()
    return [(t["position"]["lng"], t["position"]["lat"]) for t in body["teams"] if t["position"]]


def test_public_never_shows_a_point_near_a_real_sos(client):

    admin, alpha, _, alpha_team, _ = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    _, receipt = send(client)
    assert order(client, admin, alpha_team["id"], sos_target(receipt["id"])).status_code == 200

    en_route = public_points(client)
    assert set_status(client, alpha, "on_site").status_code == 200
    on_site = public_points(client)

    # The moderator sees the team exactly at the person; the public only the upazila centre.
    team = next(t for t in state(client, admin)["teams"] if t["id"] == alpha_team["id"])
    assert (team["position"]["lng"], team["position"]["lat"]) == pytest.approx(tuple(HAOR))
    assert en_route and on_site
    for point in en_route + on_site:
        assert geo.haversine_m(point, tuple(HAOR)) > 500


def test_an_sos_that_cannot_be_placed_still_counts(client):

    admin = account(client, "admin@example.org", "admin")
    demo_off(client, admin)
    _, receipt = send(client)
    database()["sos_requests"].update_one({"_id": receipt["id"]}, {"$set": {
        "location": None, "place": {"district_pcode": "BD9999", "village": "X"}, "district": {"pcode": "BD9999"}}})
    database()["sos_requests"].update_one({"_id": receipt["id"]}, {"$currentDate": {"updated_at": True}})

    body = state(client, admin)

    assert body["people"] == []
    assert body["counts"]["open_requests"] == {"real": 1, "demo": 0}
    assert client.get(f"{OPS}/public").json()["counts"]["open_requests"] == {"real": 1, "demo": 0}


def test_repeated_polls_of_one_version_build_the_picture_once(client, monkeypatch):

    admin = account(client, "admin@example.org", "admin")
    demo_off(client, admin)
    send(client)
    builds = []
    real_build = snapshot._build

    async def counting(*args):
        builds.append(args[1])
        return await real_build(*args)

    monkeypatch.setattr(snapshot, "_build", counting)

    first = client.get(f"{OPS}/public", params={"since": "bogus"}).json()
    again = client.get(f"{OPS}/public", params={"since": "older"}).json()
    seen = state(client, admin)

    assert first == again and seen["version"] == first["version"]
    assert len(builds) == 1

    send(client)  # a change: a new version, built once more
    client.get(f"{OPS}/public")
    assert len(builds) == 2


# ==========================================
# WHY A REQUEST HAS ITS PRIORITY
# ==========================================

def test_priority_reasons_spell_out_the_same_rules_as_the_priority(client):

    from app.modules.operations import coverage, demo_world

    def case(**over):
        base = {"serious_injury": False, "vulnerable": [], "needs": ["food_water"], "water_rising": False, "waited_min": 10}
        return {**base, **over}

    cases = [
        case(), case(serious_injury=True), case(vulnerable=["children"]), case(water_rising=True),
        case(waited_min=200), case(vulnerable=["pregnant"], needs=["medical"]),
        case(needs=["house_danger"], water_rising=True),
    ]
    for c in cases:
        why = demo_world.priority_reasons(c)
        critical = {"serious_injury", "pregnant_medical", "house_danger_water_rising"} & set(why)
        urgent = {"vulnerable", "water_rising", "waited_3h"} & set(why)
        expected = "critical" if critical else "urgent" if urgent else "standard"
        assert coverage.priority(c) == expected, (c, why)


def test_the_state_says_why_and_how_long_but_not_to_the_anonymous_demo_moderator(client):

    admin = account(client, "admin@example.org", "admin")
    _, receipt = send(client)  # serious injury, children and elderly, from the board's own sample request

    real = person(state(client, admin), receipt["id"])
    assert real["priority"] == "critical" and "serious_injury" in real["priority_why"] and "vulnerable" in real["priority_why"]
    assert isinstance(real["waiting_min"], int) and real["waiting_min"] >= 0

    anonymous = person(state(client, demo_moderator(client)), receipt["id"])
    assert anonymous["priority_why"] == [] and anonymous["waiting_min"] is None


def test_public_view_survives_a_demo_team_missing_from_the_roster(client, monkeypatch):
    # Hosted failure: /ops/public returned 500 (KeyError 'Rescue Team Alpha') when a team name had no roster entry.
    from app.modules.operations import demo_world
    monkeypatch.setattr(demo_world, "ROSTER", {})
    monkeypatch.setattr(demo_world, "_ensured_for", None)
    r = client.get(f"{OPS}/public")
    assert r.status_code == 200, r.text
