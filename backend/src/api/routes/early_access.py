"""Public early-access application. Lives under /preview so the marketing site's
CORS rule and the preview's persistent rate limiter apply to it."""
import asyncio
import logging
from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from src.api.routes.preview import client_ip
from src.lib.supabase_client import supabase_insert, supabase_select, supabase_update
from src.services import preview_service

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/preview", tags=["Early access"])


class Application(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    email: str = Field(..., max_length=200, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    store_url: str = Field(..., min_length=3, max_length=300)
    monthly_tickets: Optional[str] = Field(None, max_length=40)
    note: Optional[str] = Field(None, max_length=1000)
    website: str = Field("", max_length=200)  # honeypot: people never see it


def _save(body: Application, ip: str) -> None:
    if not preview_service._take(f"apply:ip:{preview_service._visitor(ip)}", 1, 5):
        raise HTTPException(status_code=429, detail="Too many applications today. Please email hello@tresolv.online.")
    email = body.email.strip().lower()
    row = {
        "name": body.name.strip(), "email": email, "store_url": body.store_url.strip(),
        "monthly_tickets": body.monthly_tickets, "note": body.note,
    }
    if supabase_select("early_access_applications", {"email": f"eq.{email}"}):
        supabase_update("early_access_applications", {"email": f"eq.{email}"}, row)
    else:
        supabase_insert("early_access_applications", row)
        from src.services import admin_alert_service as alerts
        alerts.send_admin_notification(
            alerts.ADMIN_ALERT_EMAIL, "New early-access application",
            "A store applied for early access. Review it on the tResolv admin page.")


@router.post("/early-access")
async def apply(body: Application, request: Request):
    if not body.website:
        try:
            await asyncio.to_thread(_save, body, client_ip(request))
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"[EarlyAccess] save failed: {type(e).__name__}")
            raise HTTPException(status_code=503, detail="We couldn't save that. Please email hello@tresolv.online.")
    return {"received": True}
