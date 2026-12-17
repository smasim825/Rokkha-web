"""
The five quick questions and the AI summary on a help request.

Rules under test: answers are stored exactly as given and kept apart from everything
else; unanswered is never guessed; old clients still work; the AI summary is written
only after the request is saved, never sees contact details or coordinates, and any
failure leaves the request untouched.
"""
import json
import uuid

import httpx
import pytest

from app.core.config import settings
from app.modules.assistant import service as groq
from app.modules.rescue import summary
from tests.test_api_rescue import ADMIN, SOS, account, database, sos


ANSWERS = {"water_entering": "yes", "water_rising": "unsure", "trapped": "no", "injured": "yes"}


@pytest.fixture(autouse=True)
def isolate(monkeypatch):
    monkeypatch.setattr(settings, "GROQ_API_KEY", "test-key")
    monkeypatch.setattr(settings, "SOS_AI_SUMMARY", True)
    monkeypatch.setattr(groq, "_transport", None)
    yield


def groq_says(text, seen=None, status=200):
    def handler(request):
        if seen is not None:
            seen.append(json.loads(request.content))
        return httpx.Response(status, json={"choices": [{"message": {"content": text}}]})
    return httpx.MockTransport(handler)


def stored():
    return database()["sos_requests"].find_one({})


_admins = {}


def moderator_view(client):
    if id(client) not in _admins:
        _admins[id(client)] = account(client, f"mod-{uuid.uuid4().hex[:8]}@example.org", "admin")
    return client.get(SOS, headers=_admins[id(client)]).json()["requests"][0]


def test_answers_are_stored_exactly_and_only_the_answered_ones(client, monkeypatch):
    monkeypatch.setattr(groq, "_transport", groq_says("Two answers given."))
    assert client.post(SOS, json=sos(quick_answers=ANSWERS)).status_code == 201

    assert stored()["quick_answers"] == ANSWERS
    assert "needs_evacuation_help" not in stored()["quick_answers"]  # unanswered is not guessed
    assert moderator_view(client)["quick_answers"] == ANSWERS


def test_a_request_without_answers_is_still_accepted_and_has_none(client, monkeypatch):
    monkeypatch.setattr(settings, "SOS_AI_SUMMARY", False)
    assert client.post(SOS, json=sos()).status_code == 201  # an old client

    assert stored()["quick_answers"] is None
    assert moderator_view(client)["quick_answers"] is None


def test_unknown_answer_or_question_is_refused(client):
    assert client.post(SOS, json=sos(quick_answers={"trapped": "maybe"})).status_code == 422
    assert client.post(SOS, json=sos(quick_answers={"priority": "yes"})).status_code == 422
    assert database()["sos_requests"].count_documents({}) == 0


def test_summary_is_saved_apart_from_the_answers_and_labelled_ai(client, monkeypatch):
    monkeypatch.setattr(groq, "_transport", groq_says("Floodwater is entering the building. Someone is injured."))
    client.post(SOS, json=sos(quick_answers=ANSWERS))

    view = moderator_view(client)
    assert view["quick_answers"] == ANSWERS
    assert view["ai_summary"]["status"] == "ready"
    assert view["ai_summary"]["ai_generated"] is True
    assert "injured" in view["ai_summary"]["text"]
    assert view["status"] == "available" and view["team"] is None  # nothing decided by the AI


def test_the_model_never_sees_contact_details_or_coordinates(client, monkeypatch):
    seen = []
    monkeypatch.setattr(groq, "_transport", groq_says("Someone is injured.", seen))
    client.post(SOS, json=sos(quick_answers=ANSWERS, contact_name="Rahima", contact_phone="+880 1700 000000"))

    sent = json.dumps(seen)
    assert seen, "the model should have been asked"
    assert "Rahima" not in sent and "1700" not in sent
    assert "91.14" not in sent and "24.84" not in sent
    assert "not sure" in sent and "not answered" in sent  # uncertainty is passed on, not resolved


def test_a_failing_model_never_blocks_or_changes_the_request(client, monkeypatch):
    monkeypatch.setattr(groq, "_transport", groq_says("boom", status=500))
    answer = client.post(SOS, json=sos(quick_answers=ANSWERS))

    assert answer.status_code == 201
    assert stored()["status"] == "available"
    assert moderator_view(client)["ai_summary"]["status"] == "unavailable"
    assert moderator_view(client)["quick_answers"] == ANSWERS


@pytest.mark.parametrize("bad", [
    "Send 12 teams now.",                       # invented number
    "This is the most urgent case.",           # ranks it
    "This request should be assigned to Alpha.",  # assigns
    "Looks like a fake request.",              # judges it
])
def test_summaries_that_invent_or_judge_are_thrown_away(client, monkeypatch, bad):
    monkeypatch.setattr(groq, "_transport", groq_says(bad))
    client.post(SOS, json=sos(quick_answers=ANSWERS))

    assert moderator_view(client)["ai_summary"]["status"] == "unavailable"


def test_off_by_default_nothing_is_sent_and_nothing_stored(client, monkeypatch):
    monkeypatch.setattr(settings, "SOS_AI_SUMMARY", False)
    monkeypatch.setattr(groq, "_transport", httpx.MockTransport(lambda r: pytest.fail("called Groq")))
    assert client.post(SOS, json=sos(quick_answers=ANSWERS)).status_code == 201

    assert moderator_view(client)["ai_summary"] is None


def test_a_retry_does_not_summarise_twice(client, monkeypatch):
    calls = []
    monkeypatch.setattr(groq, "_transport", groq_says("Someone is injured.", calls))
    body = sos(quick_answers=ANSWERS)
    client.post(SOS, json=body)
    assert client.post(SOS, json=body).status_code == 200

    assert len(calls) == 1


def test_senders_never_see_the_answers_summary_or_contact(client, monkeypatch):
    monkeypatch.setattr(groq, "_transport", groq_says("Someone is injured."))
    body = sos(quick_answers=ANSWERS)
    client.post(SOS, json=body)
    status = client.get(f"{SOS}/status/{body['client_id']}").json()

    assert "ai_summary" not in status and "contact_phone" not in status


@pytest.mark.parametrize("typed,secret", [
    ("call me on 01712-345678 please", "345678"),
    ("ফোন ০১৭১২৩৪৫৬৭৮", "৩৪৫৬৭৮"),
    ("+880 1712 345 678 second floor", "345"),
    ("mail rahima@example.org", "rahima@example.org"),
    ("we are at 24.84741, 91.14283", "91.14283"),
    ("Rahima Khatun is with her mother", "Rahima"),
])
def test_contact_details_typed_into_the_note_are_not_sent_to_the_model(typed, secret):
    facts = summary.facts_for({"people": 4, "needs": ["evacuation"], "note": typed, "contact_name": "Rahima Khatun",
                               "place": {"landmark": typed}})
    assert secret not in "\n".join(facts)


def test_redaction_keeps_ordinary_numbers():
    assert summary.redact("house 12, 3 children, floor 2") == "house 12, 3 children, floor 2"
