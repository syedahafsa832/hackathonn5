"""
Shopify App Pricing
===================
Shopify hosts the plan page and charges the merchant. This module only asks
Shopify what is active and mirrors it onto the tenant. Off until
SHOPIFY_BILLING_ENABLED=true and SHOPIFY_APP_HANDLE is set.
"""
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Optional

from src.lib.shop_domain import normalize_shop_domain
from src.lib.supabase_client import supabase_select, supabase_update
from src.services.shopify_service import ShopifyClient
from src.services.shopify_tokens import access_token_for

logger = logging.getLogger(__name__)

# Plan names must match the names typed into the Partner Dashboard.
PLAN_NAMES = {"holiday": "holiday", "starter": "starter", "growth": "growth"}

_QUERY = """{ currentAppInstallation { activeSubscriptions {
  name status test createdAt currentPeriodEnd } } }"""


def enabled() -> bool:
    return os.getenv("SHOPIFY_BILLING_ENABLED", "").lower() == "true" and bool(os.getenv("SHOPIFY_APP_HANDLE"))


def plan_page_url(shop_domain: str) -> str:
    store = normalize_shop_domain(shop_domain).removesuffix(".myshopify.com")
    return f"https://admin.shopify.com/store/{store}/charges/{os.getenv('SHOPIFY_APP_HANDLE')}/pricing_plans"


def _allow_test_charges() -> bool:
    return os.getenv("SHOPIFY_BILLING_ALLOW_TEST", "").lower() == "true"


def active_subscription(brand: dict) -> Optional[dict]:
    """The active plan Shopify reports, or None. Raises if Shopify can't be asked."""
    client = ShopifyClient(brand["shopify_domain"], access_token_for(brand))
    body = client._request_sync("POST", "graphql.json", {"query": _QUERY})
    data = body.get("data") or {}
    data = data.get("data", data)
    install = data["currentAppInstallation"]
    for sub in install["activeSubscriptions"]:
        plan = PLAN_NAMES.get(str(sub.get("name", "")).strip().lower())
        if plan and sub.get("status") == "ACTIVE" and (not sub.get("test") or _allow_test_charges()):
            return {**sub, "plan": plan}
    return None


def sync(tenant_id: str) -> dict:
    """Ask Shopify and update the tenant. Cancelling removes access; a failed
    lookup changes nothing."""
    brands = supabase_select("brands", {"tenant_id": f"eq.{tenant_id}", "shopify_connected": "is.true"})
    tenants = supabase_select("tenants", {"id": f"eq.{tenant_id}"})
    if not brands or not tenants:
        return {"plan": None, "reason": "not_connected"}
    sub = active_subscription(brands[0])
    now = datetime.now(timezone.utc)
    if not sub:
        if tenants[0].get("billing_provider") == "shopify":
            supabase_update("tenants", {"id": f"eq.{tenant_id}"}, {"plan": "free", "paid_until": now.isoformat()})
        return {"plan": None, "reason": "no_active_subscription"}

    end_raw = sub.get("currentPeriodEnd")
    end = datetime.fromisoformat(end_raw.replace("Z", "+00:00")) if end_raw else now + timedelta(days=30)
    supabase_update("tenants", {"id": f"eq.{tenant_id}"}, {
        "plan": sub["plan"],
        "billing_provider": "shopify",
        "billing_period_start": (end - timedelta(days=30)).isoformat(),
        "billing_period_end": end.isoformat(),
        # Three days' grace so a late renewal sync never cuts a paying store off.
        "paid_until": (end + timedelta(days=3)).isoformat(),
    })
    return {"plan": sub["plan"], "renews_at": end.isoformat()}
