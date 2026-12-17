"""
Rescue operations decision support (GET /ops/intelligence, POST /ops/intelligence/ask).

Run from the Backend folder:  python -m pytest tests/test_ops_intelligence.py -v
"""

import asyncio
import json

import httpx
import pytest

from app.core.config import settings
from app.modules.assistant import service as assistant
from app.modules.operations import assignments, intelligence
from tests.test_api_ops_accounts import OPS
from tests.test_api_rescue import database
from tests.test_ops_assignments import assign, ready
from tests.test_ops_orders import demo_moderator

INTEL = f"{OPS}/intelligence"


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setattr(assignments, "TICK_EVERY_S", 0)
    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    intelligence._route_cache.clear()
    assistant._ask_calls.clear()


def team(id_, caps, minutes, size=5, roads=1):
    distance = minutes * 250  # 15 km/h
    routes = [{"distance_m": distance + i * 1000, "dry_s": 600, "eta_s": 0, "coordinates": [[91.0, 24.0], [91.1, 24.1]]} for i in range(roads)]
    return {"team_id": id_, "name": id_, "color": None, "capabilities": caps, "equipment": [], "size": size,
            "position": {"lng": 91.0, "lat": 24.0}, "available": True, "unavailable_reason": None, "straight_m": distance,
            "travel": {"distance_m": distance, "eta_s": minutes * 60, "source": "road" if roads else "estimated"}, "routes": routes}


GROUP = {"needs": ["evacuation", "medical"], "people": 9, "vulnerable": ["children"], "water_rising": True}


# ---------- situation assessment ----------

def test_assessment_keeps_reported_estimated_and_unknown_apart():
    source = {"quick_answers": {"trapped": "yes", "water_entering": "unsure"}}
    out = intelligence.assess({**GROUP, "approximate": True}, source, "danger", "critical", 42, demo=False)
    basis = {f["key"]: f["basis"] for f in out["facts"]}
    assert basis["waiting"] == "verified"
    assert basis["trapped"] == "reported" and basis["water_entering"] == "unknown"
    assert basis["location"] == "estimated" and basis["flood_level"] == "estimated" and basis["roads"] == "unknown"
    assert any("Exact location" in m["en"] for m in out["missing"])
    assert any("trapped" in h["en"] for h in out["hazards"])


def test_missing_data_is_listed_and_never_filled_in():
    out = intelligence.assess({"people": 2}, {}, None, "standard", None, demo=False)
    keys = {f["key"] for f in out["facts"]}
    assert "flood_level" not in keys and "injured" not in keys and "waiting" not in keys
    text = " | ".join(m["en"] for m in out["missing"])
    assert "Flood level" in text and "Someone injured: not answered" in text and "What help is needed" in text


# ---------- routes ----------

def test_router_answer_is_parsed_with_alternatives():
    body = {"code": "Ok", "routes": [
        {"distance": 12000.4, "duration": 900, "geometry": {"coordinates": [[91, 24], [91.1, 24.1]]}},
        {"distance": 15000, "duration": 1100, "geometry": {"coordinates": [[91, 24], [91.2, 24.1], [91.1, 24.1]]}}]}
    routes = intelligence.parse_routes(body)
    assert [r["distance_m"] for r in routes] == [12000, 15000] and routes[0]["dry_s"] == 900


@pytest.mark.parametrize("body", [{}, {"code": "NoRoute"}, {"code": "Ok", "routes": [{"distance": 5}]}, []])
def test_unusable_router_answers_give_no_route(body):
    assert intelligence.parse_routes(body) == []


def test_router_failure_falls_back_to_a_labelled_straight_line(monkeypatch):
    def down(request):
        raise httpx.ConnectError("down")
    monkeypatch.setattr(settings, "OPS_ROAD_ROUTING", True)
    monkeypatch.setattr(intelligence, "_transport", httpx.MockTransport(down))
    t = {"id": "a", "name": "A", "position": {"lng": 91.0, "lat": 24.0}}
    group = {"lng": 91.1, "lat": 24.1}
    routes = asyncio.run(intelligence._routes_for(group, [t]))
    view = intelligence.team_view(t, group, routes["a"])
    assert view["routes"] == [] and view["travel"]["source"] == "estimated"
    assert view["travel"]["distance_m"] > view["straight_m"] > 0


# ---------- team suitability and plans ----------

def test_three_distinct_plans_fastest_equipped_and_coordinated():
    teams = [team("near", ["evacuation"], 15, size=3), team("boat", ["boat"], 50), team("medic", ["medical", "first_aid"], 40, roads=2)]
    plans = intelligence.make_plans(teams, GROUP, "critical", None)
    assert [p["id"] for p in plans] == ["A", "B", "C"]
    assert len({tuple(sorted(t["team_id"] for t in p["teams"])) for p in plans}) == 3
    kinds = {k for p in plans for k in p["kinds"]}
    assert {"fastest", "capability", "coordinated"} <= kinds
    assert [p["recommended"] for p in plans] == [True, False, False]
    assert plans[0]["score"] >= plans[1]["score"] >= plans[2]["score"]
    pair = next(p for p in plans if "coordinated" in p["kinds"])
    assert [t["role"] for t in pair["teams"]] == ["lead", "support"]


def test_one_free_team_gives_one_plan_and_no_invented_second():
    plans = intelligence.make_plans([team("only", ["boat", "medical"], 20)], GROUP, "critical", None)
    assert len(plans) == 1 and plans[0]["kinds"] == ["fastest", "capability"]
    assert any("No other team is free" in c["en"] for c in plans[0]["contingencies"])


def test_a_team_that_meets_none_of_the_needs_is_in_no_plan():
    assert intelligence.make_plans([team("food", ["food_water"], 5)], {"needs": ["medical"], "people": 2}, "urgent", None) == []


def test_score_is_the_weighted_sum_times_reach_and_weights_total_100():
    assert sum(intelligence.WEIGHTS.values()) == 100
    plan = intelligence.make_plans([team("a", ["boat", "medical"], 30)], GROUP, "critical", None)[0]
    assert plan["score"] == round(sum(b["points"] for b in plan["breakdown"]) * plan["reach"])


def test_speed_does_not_beat_capability_and_a_late_team_is_penalised():
    fast = intelligence.make_plans([team("fast", ["evacuation"], 10), team("fit", ["boat", "medical"], 35)], GROUP, "critical", None)
    score = {tuple(t["name"] for t in p["teams"]): p["score"] for p in fast}
    assert score[("fit",)] > score[("fast",)]
    late = intelligence.make_plans([team("far", ["boat", "medical"], 170)], GROUP, "critical", None)[0]
    assert late["reach"] < 1 and any("past the 60 min limit" in c["en"] for c in late["cons"])


def test_every_plan_states_that_the_road_is_unverified_and_invents_no_boat_route():
    plans = intelligence.make_plans([team("boat", ["boat", "medical"], 20, roads=0)], GROUP, "critical", "danger")
    p = plans[0]
    assert any("unverified" in r["en"] for r in p["risks"]) and any("straight-line" in r["en"] for r in p["risks"])
    assert any("No boat route or time is calculated" in c["en"] for c in p["contingencies"])
    assert p["teams"][0]["route"] is None


# ---------- the endpoints: authorisation, isolation, availability, conflicts ----------

def get(client, headers, group_id):
    return client.get(INTEL, params={"group_id": group_id}, headers=headers)


def test_a_moderator_gets_plans_for_a_real_request_without_contact_details(client):
    admin, _, _, alpha_team, _, body, rid = ready(client)
    r = get(client, admin, rid)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["plans"] and out["plans"][0]["recommended"] and out["demo"] is False
    raw = json.dumps(out)
    stored = database()["sos_requests"].find_one({"id": rid}) or database()["sos_requests"].find_one({})
    for key in ("contact_phone", "contact_name"):
        if stored and stored.get(key):
            assert stored[key] not in raw
    assert alpha_team["id"] in {t["team_id"] for t in out["teams"]}


def test_only_a_moderator_can_read_plans_or_ask(client):
    _, alpha, _, _, _, _, rid = ready(client)
    assert client.get(INTEL, params={"group_id": rid}).status_code == 401
    assert get(client, alpha, rid).status_code == 403
    assert client.post(f"{INTEL}/ask", json={"group_id": rid, "question": "Who should go?"}, headers=alpha).status_code == 403


def test_the_demo_moderator_cannot_plan_or_ask_about_a_real_request(client, monkeypatch):
    _, _, _, _, _, _, rid = ready(client)
    demo = demo_moderator(client)
    assert get(client, demo, rid).status_code == 403

    called = []
    async def spy(*args):
        called.append(args)
        return "x", "ok"
    monkeypatch.setattr(settings, "GROQ_API_KEY", "test")
    monkeypatch.setattr(assistant, "ask", spy)
    r = client.post(f"{INTEL}/ask", json={"group_id": rid, "question": "Who should go?"}, headers=demo)
    assert r.status_code == 403 and called == []


def test_an_unknown_request_is_404(client):
    admin, *_ = ready(client)
    assert get(client, admin, "nope").status_code == 404


def test_reading_plans_assigns_nothing(client):
    admin, *_, rid = ready(client)
    assert get(client, admin, rid).status_code == 200
    assert database()["ops_assignments"].count_documents({}) == 0


def test_an_assigned_request_offers_no_new_plan_and_its_team_is_unavailable_elsewhere(client):
    admin, _, _, alpha_team, _, _, rid = ready(client)
    assert assign(client, admin, alpha_team["id"], rid).status_code == 201
    out = get(client, admin, rid).json()
    assert out["plans"] == [] and out["assignment"]["team_id"] == alpha_team["id"]
    held = next(t for t in out["teams"] if t["team_id"] == alpha_team["id"])
    assert held["available"] is False and "Already assigned" in held["unavailable_reason"]
    assert assign(client, admin, alpha_team["id"], rid).status_code == 409


# ---------- the language model ----------

def ask(client, admin, rid, question="Why is this plan recommended?"):
    return client.post(f"{INTEL}/ask", json={"group_id": rid, "question": question}, headers=admin)


def groq(monkeypatch, handler):
    monkeypatch.setattr(settings, "GROQ_API_KEY", "test")
    monkeypatch.setattr(assistant, "_transport", httpx.MockTransport(handler))


def reply(text):
    return lambda request: httpx.Response(200, json={"choices": [{"message": {"content": text}}]})


def test_without_a_key_the_plans_still_work_and_ask_says_so(client):
    admin, *_, rid = ready(client)
    assert get(client, admin, rid).json()["plans"]
    assert ask(client, admin, rid).json() == {"source": "unavailable", "text": None, "reason": "not_configured"}


def test_a_grounded_answer_is_returned(client, monkeypatch):
    admin, *_, rid = ready(client)
    groq(monkeypatch, reply("Plan A has the best match between recorded skills and the reported needs."))
    assert ask(client, admin, rid).json()["source"] == "ai"


@pytest.mark.parametrize("text", [
    "Team Alpha will arrive in 7919 minutes.",   # a number that was never calculated
    "I have dispatched Team Alpha.",             # claims to have acted
    "The road is safe, send them now.",          # claims a safety nobody checked
    "",
])
def test_invented_or_unsafe_answers_are_thrown_away(client, monkeypatch, text):
    admin, *_, rid = ready(client)
    groq(monkeypatch, reply(text))
    assert ask(client, admin, rid).json()["source"] == "unavailable"


@pytest.mark.parametrize("handler", [
    lambda request: httpx.Response(500),
    lambda request: httpx.Response(200, json={"unexpected": True}),
])
def test_a_failing_model_is_reported_not_raised(client, monkeypatch, handler):
    admin, *_, rid = ready(client)
    groq(monkeypatch, handler)
    r = ask(client, admin, rid)
    assert r.status_code == 200 and r.json()["reason"] == "unavailable"


def test_the_model_is_sent_no_contact_details_or_coordinates(client, monkeypatch):
    admin, _, _, _, _, body, rid = ready(client)
    database()["sos_requests"].update_many({}, {"$set": {"contact_name": "Zubaida Secretname", "contact_phone": "01712345678", "note": "behind the blue mosque"}})
    sent = []
    def capture(request):
        sent.append(request.content.decode())
        return httpx.Response(200, json={"choices": [{"message": {"content": "Not known."}}]})
    groq(monkeypatch, capture)
    ask(client, admin, rid, "Call them on 01798765432 or mail someone@example.com, who should go?")
    assert sent
    for secret in ("Secretname", "01712345678", "blue mosque", "01798765432", "someone@example.com", "91.8"):
        assert secret not in sent[0]
