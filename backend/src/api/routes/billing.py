"""Paddle Billing endpoints. See services/billing_service.py for the rules."""
import asyncio
import json
import logging

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from src.api.middleware.tenant_auth import TenantContext, get_current_tenant, require_tenant_admin
from src.services import billing_service, plan_service, shopify_billing
from src.lib.supabase_client import supabase_select

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/billing", tags=["Billing"])


class CheckoutBody(BaseModel):
    plan: str


async def _run(func, *args):
    try:
        return await asyncio.to_thread(func, *args)
    except billing_service.BillingError as e:
        raise HTTPException(status_code=e.status_code, detail=str(e))
    except Exception as e:
        logger.error(f"[Billing] {func.__name__} failed: {type(e).__name__}")
        raise HTTPException(status_code=502, detail="Billing is temporarily unavailable. Please try again.")


@router.get("/offer")
async def offer():
    """Public: whether the holiday plan can genuinely be bought right now."""
    return billing_service.public_offer()


@router.get("/config")
async def config():
    """Public: what Paddle.js needs on the payment page. The client token is
    designed to be public; no secret is returned."""
    ready = billing_service.is_configured()
    return {
        "enabled": ready,
        "environment": billing_service.environment(),
        "client_token": billing_service._setting("CLIENT_TOKEN") if ready else None,
    }


@router.get("/plans")
async def plans(tenant: TenantContext = Depends(get_current_tenant)):
    """Plans this account can buy now."""
    can_pay = billing_service.may_checkout(tenant.email)
    rows = []
    for plan_id in billing_service.SELLABLE_PLANS:
        if plan_id == "holiday" and not billing_service.holiday_offer_open():
            continue
        rows.append({
            "id": plan_id,
            **plan_service.PLAN_LIMITS[plan_id],
            "available": can_pay and bool(billing_service.price_id(plan_id)),
        })
    return {"plans": rows, "environment": billing_service.environment(),
            "offer_ends_at": billing_service.holiday_offer_ends_at()}


@router.post("/checkout")
async def checkout(body: CheckoutBody, tenant: TenantContext = Depends(require_tenant_admin)):
    return await _run(billing_service.create_checkout, tenant.tenant_id, tenant.email, body.plan)


@router.post("/portal")
async def portal(tenant: TenantContext = Depends(require_tenant_admin)):
    return {"url": await _run(billing_service.create_portal_url, tenant.tenant_id)}


@router.get("/shopify")
async def shopify_plan_page(tenant: TenantContext = Depends(require_tenant_admin)):
    """Where to choose a plan in Shopify admin, once Shopify billing is on."""
    if not shopify_billing.enabled():
        return {"enabled": False}
    brands = await asyncio.to_thread(supabase_select, "brands",
                                     {"tenant_id": f"eq.{tenant.tenant_id}", "shopify_connected": "is.true"})
    if not brands:
        return {"enabled": True, "url": None, "reason": "not_connected"}
    return {"enabled": True, "url": shopify_billing.plan_page_url(brands[0]["shopify_domain"])}


@router.post("/shopify/sync")
async def shopify_sync(tenant: TenantContext = Depends(require_tenant_admin)):
    """Verify the subscription with Shopify (after plan selection, renewal or cancellation)."""
    if not shopify_billing.enabled():
        raise HTTPException(status_code=503, detail="Shopify billing isn't open yet.")
    return await _run(shopify_billing.sync, tenant.tenant_id)


@router.post("/webhooks/paddle")
async def paddle_webhook(request: Request):
    raw = await request.body()
    if len(raw) > 512_000 or not billing_service.verify_signature(raw, request.headers.get("Paddle-Signature", "")):
        raise HTTPException(status_code=401, detail="Invalid signature")
    try:
        event = json.loads(raw)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid JSON")
    try:
        outcome = await asyncio.to_thread(billing_service.handle_event, event)
    except Exception as e:
        logger.error(f"[Billing] webhook {event.get('event_type')} failed: {type(e).__name__}: {e}")
        raise HTTPException(status_code=500, detail="Processing failed")  # Paddle retries
    return {"status": outcome}
