from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from app.modules.assistant import service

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
