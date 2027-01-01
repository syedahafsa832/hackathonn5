"""Public, unauthenticated "Interview Luna" endpoints."""
import asyncio
import logging
import os

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from src.services import preview_service

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/preview", tags=["Interview preview"])
_reading = asyncio.Semaphore(4)  # crawls hold a thread; don't let them pile up


class SessionBody(BaseModel):
    url: str = Field(..., max_length=300)


class Turn(BaseModel):
    question: str = Field("", max_length=preview_service.MAX_QUESTION_CHARS)
    answer: str = Field("", max_length=1200)


class AskBody(BaseModel):
    token: str = Field(..., max_length=100)
    question: str = Field(..., max_length=preview_service.MAX_QUESTION_CHARS)
    history: list[Turn] = Field(default_factory=list, max_length=10)


def client_ip(request: Request) -> str:
    """The address our proxy saw. The last X-Forwarded-For entry is the one the
    proxy appended; earlier ones are whatever the caller claimed."""
    header = os.getenv("PREVIEW_TRUSTED_IP_HEADER", "cf-connecting-ip")
    forwarded = request.headers.get("x-forwarded-for", "")
    return (
        request.headers.get(header)
        or forwarded.split(",")[-1].strip()
        or (request.client.host if request.client else "unknown")
    )


def _http(e: preview_service.PreviewError) -> HTTPException:
    return HTTPException(status_code=e.status_code, detail={"code": e.code, "message": str(e)})


@router.post("/sessions")
async def create_session(body: SessionBody, request: Request):
    if _reading.locked():
        raise _http(preview_service.PreviewError("busy", "Luna is in another interview. Try again in a moment.", 503))
    async with _reading:
        try:
            return await asyncio.to_thread(preview_service.create_session, body.url, client_ip(request))
        except preview_service.PreviewError as e:
            raise _http(e)
        except Exception as e:
            logger.error(f"[Preview] session failed: {type(e).__name__}")
            raise _http(preview_service.PreviewError("limit", preview_service.LIMIT_MESSAGE, 503))


@router.post("/ask")
async def ask(body: AskBody, request: Request):
    try:
        return await preview_service.ask(body.token, body.question, client_ip(request),
                                         [turn.model_dump() for turn in body.history])
    except preview_service.PreviewError as e:
        raise _http(e)
