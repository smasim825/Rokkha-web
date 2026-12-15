"""
Groq assistant: POST /api/v1/assistant/explain words facts the page already holds.
It must never reach the internet in tests, never invent numbers, and fail soft.
"""
import json

import httpx
import pytest

from app.core.config import settings
from app.modules.assistant import service

URL = "/api/v1/assistant/explain"
FACTS = ["In 2022 the Surma at Sylhet peaked at 10.8 m on 18 June.", "The danger level there is 9.5 m."]
BODY = {"question": "How high did the Surma get?", "facts": FACTS, "lang": "en"}


def groq_says(text, seen=None, status=200):
    def handler(request):
        if seen is not None:
            seen.append(json.loads(request.content))
        return httpx.Response(status, json={"choices": [{"message": {"content": text}}]})
    return httpx.MockTransport(handler)


@pytest.fixture(autouse=True)
def isolate(monkeypatch):
    monkeypatch.setattr(settings, "GROQ_API_KEY", "test-key")
    monkeypatch.setattr(service, "_calls", service.defaultdict(service.deque))
    yield
    monkeypatch.setattr(service, "_transport", None)


def test_returns_a_grounded_answer(client, monkeypatch):
    seen = []
    monkeypatch.setattr(service, "_transport", groq_says("It peaked at 10.8 m, above the 9.5 m danger level.", seen))

    r = client.post(URL, json=BODY)

    assert r.json() == {"source": "ai", "text": "It peaked at 10.8 m, above the 9.5 m danger level."}
    assert seen[0]["max_tokens"] <= 300 and "10.8 m" in seen[0]["messages"][1]["content"]


def test_an_invented_number_is_thrown_away(client, monkeypatch):
    monkeypatch.setattr(service, "_transport", groq_says("It peaked at 12.4 m."))

    assert client.post(URL, json=BODY).json() == {"source": "unavailable", "text": None}


def test_no_key_means_unavailable_and_no_call(client, monkeypatch):
    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(service, "_transport", httpx.MockTransport(lambda r: pytest.fail("called Groq")))

    assert client.post(URL, json=BODY).json()["source"] == "unavailable"


def test_groq_failure_is_soft(client, monkeypatch):
    monkeypatch.setattr(service, "_transport", groq_says("x", status=500))

    r = client.post(URL, json=BODY)

    assert r.status_code == 200 and r.json()["source"] == "unavailable"


def test_input_is_bounded(client):
    assert client.post(URL, json={**BODY, "question": "x" * 301}).status_code == 422
    assert client.post(URL, json={**BODY, "facts": ["a"] * 7}).status_code == 422
    assert client.post(URL, json={**BODY, "lang": "fr"}).status_code == 422


def test_rate_limited_per_caller(client, monkeypatch):
    monkeypatch.setattr(service, "_transport", groq_says("It peaked at 10.8 m."))

    results = [client.post(URL, json=BODY).json()["source"] for _ in range(service.RATE_LIMIT + 2)]

    assert results[: service.RATE_LIMIT] == ["ai"] * service.RATE_LIMIT
    assert results[-1] == "unavailable"


def test_bangla_digits_count_as_the_same_numbers():
    assert service.check_answer("সর্বোচ্চ ১০.৮ মিটার", ["peak 10.8 m"]) is not None


def test_timeout_is_soft(client, monkeypatch):
    def slow(request):
        raise httpx.ReadTimeout("slow", request=request)
    monkeypatch.setattr(service, "_transport", httpx.MockTransport(slow))

    r = client.post(URL, json=BODY)

    assert r.status_code == 200 and r.json() == {"source": "unavailable", "text": None}
    assert service.TIMEOUT_SECONDS <= 10


def test_markdown_stars_are_removed():
    assert service.check_answer("**4** gauges", ["4 of 6 gauges"]) == "4 gauges"


def test_list_numbering_is_not_mistaken_for_facts():
    assert service.check_answer("১. হাসপাতাল ১.২ কিমি দূরে।\n২. ক্ষমতা নেই।", ["hospital 1.2 km"]) is not None
    assert service.check_answer("1. It is 5 km away.", ["hospital 1.2 km"]) is None
