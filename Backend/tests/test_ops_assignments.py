"""
Rescue assignments (docs/RESCUE_ASSIGNMENTS_API.md): recommendation, the lifecycle
UNASSIGNED -> ASSIGNED -> ACCEPTED -> RESCUED (+ REJECTED, CANCELLED, reassignment),
audit trail, duplicate notifications and concurrent assignment.

Run from the Backend folder:  python -m pytest tests/test_ops_assignments.py -v
"""

import pytest
from pymongo.errors import DuplicateKeyError

from app.modules.operations import assignments, recommend
from tests.test_api_ops_accounts import OPS
from tests.test_api_rescue import SOS, database
from tests.test_api_rescue_board import send, setup_two_teams, status_of
from tests.test_ops_orders import BASE, demo_moderator, with_base

ASG = f"{OPS}/assignments"


@pytest.fixture(autouse=True)
def tick_every_request(monkeypatch):
    # The keep-in-step tick runs on every /ops/state read in tests (no 4-second throttle).
    monkeypatch.setattr(assignments, "TICK_EVERY_S", 0)


def ready(client):
    """A moderator, two real teams with bases (Alpha with a boat and medics), and one real SOS."""
    admin, alpha, bravo, alpha_team, bravo_team = setup_two_teams(client)
    with_base(client, admin, alpha_team)
    with_base(client, admin, bravo_team, {"lng": 91.3, "lat": 24.7})
    client.patch(f"{OPS}/teams/{alpha_team['id']}", json={"capabilities": ["boat", "medical"], "size": 6}, headers=admin)
    body, receipt = send(client)
    return admin, alpha, bravo, alpha_team, bravo_team, body, receipt["id"]


def assign(client, admin, team_id, group_id, **extra):
    return client.post(ASG, json={"team_id": team_id, "group_id": group_id, **extra}, headers=admin)


def state(client, headers):
    return client.get(f"{OPS}/state", headers=headers).json()


def notifications(recipient):
    return list(database()["ops_notifications"].find({"recipient": recipient}))


# ==========================================
# RECOMMENDATIONS
# ==========================================

def test_recommendations_rank_capable_team_first_and_never_call_a_route_safe(client):

    admin, _, _, alpha_team, bravo_team, _, rid = ready(client)

    r = client.get(f"{OPS}/recommendations", params={"group_id": rid}, headers=admin)
    assert r.status_code == 200, r.text
    body = r.json()
    ranked = body["recommendations"]

    assert [x["team_id"] for x in ranked][:2] == [alpha_team["id"], bravo_team["id"]]
    top = ranked[0]
    assert top["rank"] == 1 and top["route_safety"] == "unverified"
    assert top["distance_source"] == "estimated"  # no road router in tests: said so, not hidden
    assert any("medical" in reason for reason in top["reasons"])
    assert any("unverified" in w for w in top["warnings"])
    # Bravo has no capabilities and no size recorded: both are warned about, not invented.
    bravo = ranked[1]
    assert any("Team size not recorded" in w for w in bravo["warnings"])
    assert all("safe" != x["route_safety"] for x in ranked)


def test_rank_prefers_the_capable_team_over_the_merely_closer_one():

    group = {"needs": ["evacuation"], "people": 4, "vulnerable": [], "water_rising": True}
    near = {"id": "near", "capabilities": ["food_water"], "size": 5, "travel": {"distance_m": 2000, "eta_s": 480, "source": "road"}}
    boat = {"id": "boat", "capabilities": ["boat"], "size": 5, "travel": {"distance_m": 9000, "eta_s": 2160, "source": "road"}}

    ranked = recommend.rank(group, [near, boat])

    assert [r["team_id"] for r in ranked] == ["boat", "near"]
    assert any("Cannot provide getting people out" in w for w in ranked[1]["warnings"])


def test_rank_warns_when_the_group_is_large_for_the_team():

    group = {"needs": ["food_water"], "people": 20, "vulnerable": ["children"]}
    small = {"id": "s", "capabilities": ["food_water"], "size": 2, "travel": {"distance_m": 1000, "eta_s": 240, "source": "estimated"}}

    out = recommend.rank(group, [small])[0]

    assert any("20 people is large for 2 rescuers" in w for w in out["warnings"])
    assert any("children" in w for w in out["warnings"])


def test_busy_and_held_teams_are_listed_as_unavailable_with_the_reason(client):

    admin, _, _, alpha_team, bravo_team, _, rid = ready(client)
    _, second = send(client)
    assert assign(client, admin, alpha_team["id"], rid).status_code == 201

    body = client.get(f"{OPS}/recommendations", params={"group_id": second["id"]}, headers=admin).json()

    assert [x["team_id"] for x in body["recommendations"]] == [bravo_team["id"]]
    held = next(u for u in body["unavailable"] if u["team_id"] == alpha_team["id"])
    assert held["reason"] == "Already assigned to another group"


# ==========================================
# ASSIGNMENT
# ==========================================

def test_assigning_records_who_and_when_notifies_the_team_once_and_links_map_items(client):

    admin, _, _, alpha_team, _, _, rid = ready(client)

    r = assign(client, admin, alpha_team["id"], rid, note="Boat needed")
    assert r.status_code == 201, r.text
    a = r.json()
    assert a["status"] == "assigned" and a["reference"].startswith("AS-")
    assert a["team"]["id"] == alpha_team["id"] and a["group"]["id"] == rid
    assert a["history"][0]["status"] == "assigned" and a["history"][0]["by"]["role"] == "moderator"
    assert a["route"]["safety"] == "unverified"
    assert a["recommendation"]["rank"] == 1 and a["override"] is False

    assert len(notifications(f"team:{alpha_team['id']}")) == 1

    picture = state(client, admin)
    person = next(p for p in picture["people"] if p["id"] == rid)
    team = next(t for t in picture["teams"] if t["id"] == alpha_team["id"])
    assert person["assignment"]["id"] == a["id"] == team["assignment"]["id"]
    assert any(x["id"] == a["id"] for x in picture["assignments"])


def test_choosing_a_lower_ranked_team_is_recorded_as_an_override(client):

    admin, _, _, _, bravo_team, _, rid = ready(client)

    a = assign(client, admin, bravo_team["id"], rid).json()

    assert a["override"] is True and a["recommendation"]["rank"] == 2


def test_a_busy_team_cannot_be_assigned_a_second_group(client):

    admin, _, _, alpha_team, _, _, rid = ready(client)
    _, second = send(client)
    assert assign(client, admin, alpha_team["id"], rid).status_code == 201

    r = assign(client, admin, alpha_team["id"], second["id"])

    assert r.status_code == 409
    assert r.json()["detail"]["reason"] == "Already assigned to another group"


def test_a_group_cannot_be_assigned_twice_and_a_double_click_notifies_once(client):

    admin, _, _, alpha_team, bravo_team, _, rid = ready(client)

    assert assign(client, admin, alpha_team["id"], rid).status_code == 201
    again = assign(client, admin, bravo_team["id"], rid)

    assert again.status_code == 409
    assert database()["ops_assignments"].count_documents({"group.id": rid}) == 1
    assert len(notifications(f"team:{alpha_team['id']}")) == 1
    assert notifications(f"team:{bravo_team['id']}") == []


def test_concurrent_assignments_of_one_team_only_one_wins(client, monkeypatch):

    # Two moderators pass the "is it free?" check at the same moment: the database index decides.
    admin, _, _, alpha_team, _, _, rid = ready(client)
    _, second = send(client)

    async def nobody_held():
        return {}
    monkeypatch.setattr(assignments, "_held", nobody_held)

    first = assign(client, admin, alpha_team["id"], rid)
    racing = assign(client, admin, alpha_team["id"], second["id"])

    assert first.status_code == 201
    assert racing.status_code == 409 and racing.json()["detail"]["reason"] == "team"
    assert database()["ops_assignments"].count_documents({"active_team": alpha_team["id"]}) == 1


def test_the_database_refuses_two_active_assignments_for_one_team(client):

    collection = database()["ops_assignments"]
    collection.insert_one({"_id": "a1", "active_team": "t1", "active_group": "g1"})
    collection.insert_one({"_id": "closed", "group": {"id": "g1"}})  # closed ones carry no active_* fields

    with pytest.raises(DuplicateKeyError):
        collection.insert_one({"_id": "a2", "active_team": "t1", "active_group": "g2"})


def test_duplicate_notification_events_are_stored_once(client):

    database()["ops_notifications"].insert_one({"_id": "n1", "key": "x:assigned:team:t", "recipient": "team:t"})

    with pytest.raises(DuplicateKeyError):
        database()["ops_notifications"].insert_one({"_id": "n2", "key": "x:assigned:team:t", "recipient": "team:t"})


# ==========================================
# TEAM: ACCEPT, REJECT, COMPLETE
# ==========================================

def test_accepting_moves_the_team_and_claims_the_sos_on_the_board(client):

    admin, alpha, _, alpha_team, _, body, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()

    r = client.post(f"{ASG}/{a['id']}/accept", headers=alpha)
    assert r.status_code == 200, r.text
    accepted = r.json()
    assert accepted["status"] == "accepted" and accepted["accepted_at"]
    assert [h["status"] for h in accepted["history"]] == ["assigned", "accepted"]
    assert accepted["history"][1]["by"]["role"] == "team"

    seen = status_of(client, body)
    assert seen["status"] == "en_route" and seen["team"]["name"] == "Rescue Team Alpha"
    team = next(t for t in state(client, admin)["teams"] if t["id"] == alpha_team["id"])
    assert team["status"] == "en_route" and team["order"]["target"]["ref"] == rid
    assert any(n["event"] == "accepted" for n in notifications("moderators"))


def test_only_the_assigned_team_can_answer(client):

    admin, _, bravo, alpha_team, _, _, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()

    assert client.post(f"{ASG}/{a['id']}/accept", headers=bravo).status_code == 403
    assert client.post(f"{ASG}/{a['id']}/accept", headers=admin).status_code == 403


def test_rejecting_frees_the_group_for_another_team(client):

    admin, alpha, _, alpha_team, bravo_team, _, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()

    r = client.post(f"{ASG}/{a['id']}/reject", json={"reason": "lacks_equipment", "note": "Boat engine broken"}, headers=alpha)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "rejected" and r.json()["history"][-1]["reason"] == "lacks_equipment"
    assert any(n["event"] == "rejected" for n in notifications("moderators"))

    person = next(p for p in state(client, admin)["people"] if p["id"] == rid)
    assert person["assignment"] is None
    assert assign(client, admin, bravo_team["id"], rid).status_code == 201


def test_completing_marks_rescued_closes_the_sos_and_sends_the_team_home(client):

    admin, alpha, _, alpha_team, _, body, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()
    client.post(f"{ASG}/{a['id']}/accept", headers=alpha)

    r = client.post(f"{ASG}/{a['id']}/complete", json={"people_helped": 5}, headers=alpha)
    assert r.status_code == 200, r.text
    done = r.json()
    assert done["status"] == "rescued" and done["outcome"]["people_helped"] == 5 and done["closed_at"]
    assert [h["status"] for h in done["history"]] == ["assigned", "accepted", "rescued"]

    assert status_of(client, body)["status"] == "completed"
    team = next(t for t in state(client, admin)["teams"] if t["id"] == alpha_team["id"])
    assert team["status"] == "returning" and team["assignment"] is None


def test_rescued_needs_an_accepted_assignment_and_an_explicit_confirmation(client):

    admin, alpha, _, alpha_team, _, _, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()

    early = client.post(f"{ASG}/{a['id']}/complete", json={"people_helped": 5}, headers=alpha)
    assert early.status_code == 409

    client.post(f"{ASG}/{a['id']}/accept", headers=alpha)
    # A moderator may record the team's confirmation, but must say how it came in.
    no_note = client.post(f"{ASG}/{a['id']}/complete", json={"people_helped": 5}, headers=admin)
    assert no_note.status_code == 422
    ok = client.post(f"{ASG}/{a['id']}/complete", json={"people_helped": 5, "note": "Team leader by phone 14:20"}, headers=admin)
    assert ok.status_code == 200 and ok.json()["history"][-1]["by"]["role"] == "moderator"


def test_closed_assignments_cannot_change_again(client):

    admin, alpha, _, alpha_team, _, _, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()
    client.post(f"{ASG}/{a['id']}/reject", json={"reason": "team_unavailable"}, headers=alpha)

    assert client.post(f"{ASG}/{a['id']}/accept", headers=alpha).status_code == 409
    assert client.post(f"{ASG}/{a['id']}/cancel", json={"reason": "other"}, headers=admin).status_code == 409


# ==========================================
# MODERATOR: CANCEL AND REASSIGN
# ==========================================

def test_cancelling_an_accepted_mission_recalls_the_team_and_reopens_the_sos(client):

    admin, alpha, _, alpha_team, _, body, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()
    client.post(f"{ASG}/{a['id']}/accept", headers=alpha)

    r = client.post(f"{ASG}/{a['id']}/cancel", json={"reason": "no_longer_needed"}, headers=admin)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "cancelled"

    assert status_of(client, body)["status"] == "available"
    team = next(t for t in state(client, admin)["teams"] if t["id"] == alpha_team["id"])
    assert team["status"] in ("returning", "available")
    assert any(n["event"] == "cancelled" for n in notifications(f"team:{alpha_team['id']}"))


def test_reassigning_cancels_the_old_one_and_links_both(client):

    admin, alpha, _, alpha_team, bravo_team, _, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()
    client.post(f"{ASG}/{a['id']}/accept", headers=alpha)

    r = client.post(f"{ASG}/{a['id']}/reassign", json={"team_id": bravo_team["id"], "note": "Alpha stuck"}, headers=admin)
    assert r.status_code == 201, r.text
    new = r.json()
    assert new["status"] == "assigned" and new["team"]["id"] == bravo_team["id"] and new["replaces"] == a["id"]

    old = client.get(f"{ASG}/{a['id']}", headers=admin).json()
    assert old["status"] == "cancelled" and old["replaced_by"] == new["id"]
    assert old["history"][-1]["reason"] == "reassigned"


def test_a_request_closed_by_its_sender_cancels_the_assignment(client):

    admin, _, _, alpha_team, _, body, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()

    assert client.post(f"{SOS}/status/{body['client_id']}/cancel").status_code == 200
    state(client, admin)  # the shared picture keeps assignments in step

    after = client.get(f"{ASG}/{a['id']}", headers=admin).json()
    assert after["status"] == "cancelled" and after["history"][-1]["by"]["role"] == "system"


def test_a_mission_the_team_gives_back_on_the_sos_board_is_cancelled_and_the_team_freed(client, monkeypatch):

    admin, alpha, bravo, alpha_team, bravo_team, body, rid = ready(client)
    from datetime import timedelta

    monkeypatch.setattr(assignments, "ACCEPT_SETTLE", timedelta(0))
    a = assign(client, admin, alpha_team["id"], rid).json()
    client.post(f"{ASG}/{a['id']}/accept", headers=alpha)

    released = client.post(f"{SOS}/{rid}/release", json={"reason": "unable_to_reach"}, headers=alpha)
    assert released.status_code == 200
    state(client, admin)  # the shared picture keeps assignments in step

    after = client.get(f"{ASG}/{a['id']}", headers=admin).json()
    assert after["status"] == "cancelled" and after["history"][-1]["reason"] == "request_released"
    assert client.get(f"{SOS}/status/{body['client_id']}").json()["status"] == "available"
    team = next(t for t in state(client, admin)["teams"] if t["id"] == alpha_team["id"])
    assert team["status"] != "en_route" and (team.get("order") or {}).get("leg") != "out"  # not still heading to the released SOS
    assert assign(client, admin, bravo_team["id"], rid).status_code == 201  # open for assignment again


def test_an_assignment_that_was_just_accepted_is_not_cancelled_while_the_mission_starts(client):

    admin, alpha, _, alpha_team, _, _, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()
    client.post(f"{ASG}/{a['id']}/accept", headers=alpha)
    state(client, admin)
    assert client.get(f"{ASG}/{a['id']}", headers=admin).json()["status"] == "accepted"


# ==========================================
# REAL-TIME SYNC AND THE TEAM APP
# ==========================================

def test_every_transition_changes_the_shared_version(client):

    admin, alpha, _, alpha_team, _, _, rid = ready(client)
    before = state(client, admin)["version"]
    a = assign(client, admin, alpha_team["id"], rid).json()

    r = client.get(f"{OPS}/state", params={"since": before}, headers=admin)
    assert r.status_code == 200 and r.json()["version"] != before
    after_assign = r.json()["version"]

    client.post(f"{ASG}/{a['id']}/accept", headers=alpha)
    assert client.get(f"{OPS}/state", params={"since": after_assign}, headers=admin).status_code == 200


def test_the_team_app_sees_its_own_assignments_and_notifications_only(client):

    admin, alpha, bravo, alpha_team, _, _, rid = ready(client)
    a = assign(client, admin, alpha_team["id"], rid).json()

    mine = client.get(f"{ASG}/mine", headers=alpha).json()["assignments"]
    assert [m["id"] for m in mine] == [a["id"]]
    assert client.get(f"{ASG}/mine", headers=bravo).json()["assignments"] == []
    assert client.get(f"{ASG}/{a['id']}", headers=bravo).status_code == 404

    notes = client.get(f"{OPS}/notifications", headers=alpha).json()["notifications"]
    assert len(notes) == 1 and notes[0]["event"] == "assigned" and notes[0]["read_at"] is None
    assert client.post(f"{OPS}/notifications/{notes[0]['id']}/read", headers=alpha).status_code == 204
    assert client.get(f"{OPS}/notifications?unread=true", headers=alpha).json()["notifications"] == []


def test_a_simulated_team_answers_and_confirms_on_its_own(client, monkeypatch):

    from datetime import timedelta

    monkeypatch.setattr(assignments, "SIM_ACCEPT_AFTER", timedelta(0))
    monkeypatch.setattr(assignments, "SIM_ON_SCENE", timedelta(0))
    demo = demo_moderator(client)
    picture = state(client, demo)
    team = next(t for t in picture["teams"] if t["id"].startswith("demo-team:") and t["status"] == "available")
    person = next(p for p in picture["people"] if p["demo"] and p["status"] == "available")

    a = assign(client, demo, team["id"], person["id"])
    assert a.status_code == 201, a.text
    state(client, demo)  # tick: the team accepts
    accepted = client.get(f"{ASG}/{a.json()['id']}", headers=demo).json()
    assert accepted["status"] == "accepted" and accepted["history"][-1]["by"]["name"] == team["name"]

    database()["ops_assignments"].update_one({"_id": accepted["id"]}, {"$set": {"order.eta_s": 0}})
    state(client, demo)  # tick: arrived and confirmed
    done = client.get(f"{ASG}/{a.json()['id']}", headers=demo).json()
    assert done["status"] == "rescued"
    assert all(p["id"] != person["id"] for p in state(client, demo)["people"])


def test_the_demo_moderator_cannot_assign_real_teams(client):

    _, _, _, alpha_team, _, _, rid = ready(client)
    demo = demo_moderator(client)

    assert assign(client, demo, alpha_team["id"], rid).status_code in (403, 404)


def test_a_fully_equipped_team_hours_away_does_not_outrank_a_close_capable_one():

    group = {"needs": ["medical", "evacuation"], "people": 3, "vulnerable": ["children"], "priority": "critical", "water_rising": True}
    far = {"id": "far", "capabilities": ["boat", "medical"], "size": 7, "travel": {"distance_m": 105000, "eta_s": 25200, "source": "road"}}
    near = {"id": "near", "capabilities": ["boat"], "size": 6, "travel": {"distance_m": 8500, "eta_s": 2040, "source": "road"}}

    ranked = recommend.rank(group, [far, near], "danger")

    assert [r["team_id"] for r in ranked] == ["near", "far"]
    assert ranked[1]["parts"]["reach"] == recommend.MIN_REACH
    assert ranked[1]["warnings"][0].startswith("About 7.0 h away")
