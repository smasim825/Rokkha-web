from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.modules.assistant import context, service
from app.modules.operations import access

router = APIRouter(prefix="/assistant", tags=["Assistant"])


class ExplainRequest(BaseModel):
    question: str = Field(min_length=2, max_length=service.MAX_QUESTION_CHARS)
    facts: list[str] = Field(min_length=1, max_length=service.MAX_FACTS)
    lang: str = Field(default="en", pattern="^(en|bn)$")


class ExplainResponse(BaseModel):
    # "ai" = written by the language model from the facts; "unavailable" = show the facts as they are.
    source: str
    text: str | None = None


def _caller(request: Request) -> str:
    # Cloudflare overwrites CF-Connecting-IP; X-Forwarded-For can be faked, so it is not used.
    return request.headers.get("cf-connecting-ip", "").strip() or (request.client.host if request.client else "unknown")


@router.post("/explain", response_model=ExplainResponse)
async def explain(data: ExplainRequest, request: Request):
    """Plain-language wording of facts the page already holds. Never a forecast, never new places."""
    facts = [f.strip()[: service.MAX_FACT_CHARS] for f in data.facts if f.strip()]
    if not facts or not service.configured() or not service.allowed(_caller(request)):
        return ExplainResponse(source="unavailable")
    text = await service.explain(data.question.strip(), facts, data.lang == "bn")
    return ExplainResponse(source="ai", text=text) if text else ExplainResponse(source="unavailable")


class AskRequest(BaseModel):
    question: str = Field(min_length=2, max_length=service.MAX_QUESTION_CHARS)
    lang: str = Field(default="en", pattern="^(en|bn)$")


class AskSection(BaseModel):
    kind: str
    label: str
    as_of: str


class AskResponse(BaseModel):
    # "ai" = written by the language model from the records listed in `sections`; "unavailable" = the reason says why.
    source: str
    text: str | None = None
    reason: str = "ok"
    generated_at: str | None = None
    sections: list[AskSection] = []


@router.post("/ask", response_model=AskResponse)
async def ask(data: AskRequest, user: dict = Depends(access.moderator)):
    """A coordinator's question, answered by the language model from facts the SERVER collects (never the browser).

    Advisory only: it reads the shared picture and the flood estimates, de-identified, and changes nothing."""
    if not service.configured():
        return AskResponse(source="unavailable", reason="not_configured")
    if not service.ask_allowed(str(user.get("id") or user.get("email") or "admin")):
        return AskResponse(source="unavailable", reason="rate_limited")
    text, meta = await context.build(user)
    answer, reason = await service.ask(data.question.strip(), text, data.lang == "bn")
    if answer is None:
        return AskResponse(source="unavailable", reason=reason, generated_at=meta["generated_at"], sections=meta["sections"])
    return AskResponse(source="ai", text=answer, generated_at=meta["generated_at"], sections=meta["sections"])
