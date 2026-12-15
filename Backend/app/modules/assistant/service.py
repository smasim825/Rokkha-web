"""Plain-language answers from Groq, grounded ONLY in facts the page already retrieved.

Groq writes words; it is never a source of flood predictions or places. The caller
sends the facts (report passages, nearby places). We hand the model only those, then
check its answer: if it contains a number that is not in the facts, is empty, or is
too long, we throw it away and the caller keeps its own deterministic answer.
"""
import re
import time
from collections import defaultdict, deque

import httpx

from app.core.config import settings

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"

MAX_FACTS = 6
MAX_FACT_CHARS = 500
MAX_QUESTION_CHARS = 300
MAX_ANSWER_CHARS = 700
MAX_OUTPUT_TOKENS = 220
TIMEOUT_SECONDS = 8.0

# Tests replace this with httpx.MockTransport so they never go online.
_transport: httpx.AsyncBaseTransport | None = None

# Small in-memory limit per caller (the model call costs money and quota).
RATE_LIMIT = 12
RATE_WINDOW_SECONDS = 60
_calls: dict[str, deque] = defaultdict(deque)

_NUMBER = re.compile(r"\d+(?:[.,]\d+)?")
_LIST_MARKER = re.compile(r"(?m)^\s*[\d০-৯]+[.)]\s+")
_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


def configured() -> bool:
    return bool(settings.GROQ_API_KEY)


def allowed(caller: str) -> bool:
    now = time.monotonic()
    window = _calls[caller]
    while window and now - window[0] > RATE_WINDOW_SECONDS:
        window.popleft()
    if len(window) >= RATE_LIMIT:
        return False
    window.append(now)
    return True


def _numbers(text: str) -> set[str]:
    return {n.replace(",", ".") for n in _NUMBER.findall(text.translate(_BN_DIGITS))}


def check_answer(answer: str, facts: list[str]) -> str | None:
    """The answer, tidied, if it is safe to show; otherwise None."""
    # Plain text only: the model sometimes adds markdown stars.
    answer = _LIST_MARKER.sub("", answer or "")  # "1. " list markers are not facts
    answer = " ".join(answer.replace("*", "").replace("#", "").split())
    if not answer or len(answer) > MAX_ANSWER_CHARS:
        return None
    # No invented figures: every number must appear in the facts we sent.
    if not _numbers(answer) <= _numbers(" ".join(facts)):
        return None
    return answer


async def explain(question: str, facts: list[str], bangla: bool) -> str | None:
    """A short plain-language answer, or None (not configured, failed, or failed the check)."""
    if not configured():
        return None

    numbered = "\n".join(f"[{i + 1}] {f}" for i, f in enumerate(facts))
    system = (
        "You are Rokkha's flood-safety assistant for people in Bangladesh. Answer ONLY from the "
        "numbered facts. Never add places, numbers, dates, forecasts or advice that are not in them. "
        "If the facts do not answer the question, say so in one sentence. At most 3 short sentences, plain text, no lists or numbering. "
        + ("Reply in Bangla." if bangla else "Reply in simple English.")
    )
    body = {
        "model": settings.GROQ_MODEL,
        "temperature": 0.1,
        "max_tokens": MAX_OUTPUT_TOKENS,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": f"Facts:\n{numbered}\n\nQuestion: {question}"},
        ],
    }
    if settings.GROQ_MODEL.startswith("openai/gpt-oss"):
        body["reasoning_effort"] = "low"  # keeps the short answer from being eaten by hidden reasoning
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_SECONDS, transport=_transport) as client:
            response = await client.post(
                GROQ_URL, json=body, headers={"Authorization": f"Bearer {settings.GROQ_API_KEY}"}
            )
        response.raise_for_status()
        text = response.json()["choices"][0]["message"]["content"]
    except (httpx.HTTPError, KeyError, IndexError, ValueError):
        return None
    return check_answer(text, facts)
