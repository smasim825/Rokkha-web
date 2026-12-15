"""
The coordinator's assistant: POST /api/v1/assistant/ask.
Groq is faked in tests (never online); what matters is what the server SENDS, who may ask, and what is thrown away.
"""
import json

import httpx
import pytest

from app.core.config import settings
from app.modules.assistant import service
from tests.test_api_rescue import SOS, account, sos

URL = "/api/v1/assistant/ask"


def groq_says(text, seen=None, status=200):
    def handler(request):
        if seen is not None:
            seen.append(json.loads(request.content))
        return httpx.Response(status, json={"choices": [{"message": {"content": text}}]})
    return httpx.MockTransport(handler)


@pytest.fixture(autouse=True)
def isolate(monkeypatch):
    monkeypatch.setattr(settings, "GROQ_API_KEY", "test-key")
    monkeypatch.setattr(service, "_ask_calls", service.defaultdict(service.deque))
    yield
    monkeypatch.setattr(service, "_transport", None)


def admin_headers(client):
    admin = account(client, "ask-admin@test.local", "admin")
    return admin


def test_anonymous_and_non_admin_users_are_refused(client, monkeypatch):
    monkeypatch.setattr(service, "_transport", httpx.MockTransport(lambda r: pytest.fail("called Groq")))
    assert client.post(URL, json={"question": "Which district needs attention?"}).status_code in (401, 403)
    citizen = account(client, "ask-citizen@test.local")
    assert client.post(URL, json={"question": "Which district needs attention?"}, headers=citizen).status_code in (401, 403)


def test_the_model_gets_server_built_labelled_context_without_personal_data(client, monkeypatch):
    admin = admin_headers(client)
    body = sos(contact_name="Rahima Secret", contact_phone="+880 1711 999888", note="my private note")
    assert client.post(SOS, json=body).status_code == 201
    seen = []
    monkeypatch.setattr(service, "_transport", groq_says("Not known.", seen))

    r = client.post(URL, json={"question": "Which requests are still unassigned?", "context": "FAKE FACT 999"}, headers=admin)

    assert r.status_code == 200
    sent = seen[0]["messages"][1]["content"]
    assert "EMERGENCY REQUESTS" in sent and "NOT KNOWN" in sent and "FLOOD ESTIMATES" in sent
    assert "Rahima" not in sent and "1711" not in sent and "private note" not in sent
    assert "FAKE FACT" not in sent  # the browser cannot supply facts
    assert "advisory only" in seen[0]["messages"][0]["content"] and seen[0]["max_tokens"] <= 500


def test_a_grounded_answer_is_returned_with_what_it_was_based_on(client, monkeypatch):
    admin = admin_headers(client)
    monkeypatch.setattr(service, "_transport", groq_says("No request is open. Flood data is district-level."))
    body = client.post(URL, json={"question": "Summarise the situation", "lang": "en"}, headers=admin).json()
    assert body["source"] == "ai" and body["text"].startswith("No request")
    assert {s["label"] for s in body["sections"]} >= {"District flood estimates", "Emergency requests", "Rescue teams"}
    assert body["generated_at"]


@pytest.mark.parametrize("answer", [
    "I have assigned Team Alpha to RK-ABC123.",                       # claims an action
    "There are 87 critical requests right now.",                      # invented figure
    "An official warning has been issued for Sunamganj.",             # claims an official warning (no number, still refused)
    "",                                                               # empty
])
def test_unsupported_claims_are_thrown_away(client, monkeypatch, answer):
    admin = admin_headers(client)
    monkeypatch.setattr(service, "_transport", groq_says(answer))
    body = client.post(URL, json={"question": "What should I do?"}, headers=admin).json()
    assert body["source"] == "unavailable" and body["reason"] == "rejected" and body["text"] is None


def test_timeout_failure_and_missing_key_fall_back_softly(client, monkeypatch):
    admin = admin_headers(client)

    def timeout(request):
        raise httpx.ReadTimeout("slow")

    monkeypatch.setattr(service, "_transport", httpx.MockTransport(timeout))
    assert client.post(URL, json={"question": "Summarise"}, headers=admin).json()["reason"] == "timeout"
    monkeypatch.setattr(service, "_transport", groq_says("x", status=500))
    assert client.post(URL, json={"question": "Summarise"}, headers=admin).json()["reason"] == "unavailable"
    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(service, "_transport", httpx.MockTransport(lambda r: pytest.fail("called Groq")))
    assert client.post(URL, json={"question": "Summarise"}, headers=admin).json()["reason"] == "not_configured"


def test_questions_are_validated_and_rate_limited(client, monkeypatch):
    admin = admin_headers(client)
    monkeypatch.setattr(service, "_transport", groq_says("Not known."))
    assert client.post(URL, json={"question": "x"}, headers=admin).status_code == 422
    assert client.post(URL, json={"question": "q" * 301}, headers=admin).status_code == 422
    assert client.post(URL, json={"question": "Summarise", "lang": "fr"}, headers=admin).status_code == 422
    for _ in range(service.ASK_RATE_LIMIT):
        client.post(URL, json={"question": "Summarise"}, headers=admin)
    assert client.post(URL, json={"question": "Summarise"}, headers=admin).json()["reason"] == "rate_limited"


def test_the_demo_moderator_gets_only_the_demo_world_never_real_requests(client, monkeypatch):
    from tests.test_ops_orders import demo_moderator
    assert client.post(SOS, json=sos(contact_name="Real Person")).status_code == 201
    seen = []
    monkeypatch.setattr(service, "_transport", groq_says("Not known.", seen))
    assert client.post(URL, json={"question": "Which requests are unassigned?"}, headers=demo_moderator(client)).status_code == 200
    sent = seen[0]["messages"][1]["content"]
    assert "SIMULATED demo groups" in sent and "LIVE REPORTS from real SOS" not in sent
    assert "RK-" not in sent  # no real request reference
