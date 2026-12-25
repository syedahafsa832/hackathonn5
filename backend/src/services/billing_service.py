"""
Paddle Billing subscriptions.

Rules this module keeps:
- Sandbox unless PADDLE_ENV=live AND PADDLE_LIVE_ENABLED=true. Each
  environment has its own variables (PADDLE_SANDBOX_* / PADDLE_LIVE_*).
- Nothing from the browser changes a plan. Access changes only from a signed
  webhook, and even then the current state is re-read from Paddle's API, so
  events arriving late or out of order cannot move an account backwards.
- A payment is attributed to a tenant only through a checkout this server
  created (billing_checkouts) or a subscription already linked that way.
- No card data is ever received or stored.
"""
import hashlib
import hmac
import logging
import os
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

import requests

from src.lib import supabase_client as db
from src.services import plan_service

logger = logging.getLogger(__name__)

SELLABLE_PLANS = ("holiday", "starter", "growth")
_LIVE_STATUSES = ("active", "trialing", "past_due", "paused")
RENEWAL_GRACE = timedelta(days=2)     # covers a late renewal webhook
PAST_DUE_GRACE = timedelta(days=7)    # while Paddle retries a failed payment
SIGNATURE_TOLERANCE_SECONDS = 300


class BillingError(Exception):
    """A message safe to show the merchant."""

    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


# ---- Configuration -----------------------------------------------------------

def environment() -> str:
    return "live" if os.getenv("PADDLE_ENV", "sandbox").strip().lower() == "live" else "sandbox"


def _setting(name: str) -> str:
    return os.getenv(f"PADDLE_{environment().upper()}_{name}", "").strip()


def price_id(plan: str) -> str:
    return _setting(f"PRICE_{plan.upper()}")


def is_configured() -> bool:
    env = environment()
    if env == "live" and os.getenv("PADDLE_LIVE_ENABLED", "").lower() != "true":
        return False
    key_prefix = "pdl_live_" if env == "live" else "pdl_sdbx_"
    token_prefix = "live_" if env == "live" else "test_"
    return (
        _setting("API_KEY").startswith(key_prefix)
        and _setting("CLIENT_TOKEN").startswith(token_prefix)
        and bool(_setting("WEBHOOK_SECRET"))
    )


def holiday_offer_ends_at() -> Optional[str]:
    return os.getenv("HOLIDAY_OFFER_ENDS_AT", "").strip() or None


def holiday_offer_open() -> bool:
    """Enrollment window only. Existing subscribers keep their plan and price."""
    if os.getenv("HOLIDAY_OFFER_ENABLED", "").lower() != "true":
        return False
    raw = holiday_offer_ends_at()
    if not raw:
        return True
    ends = plan_service._parse_dt(raw)
    if not ends:
        logger.error("HOLIDAY_OFFER_ENDS_AT is not a valid ISO date; offer is closed")
        return False
    if ends.tzinfo is None:
        ends = ends.replace(tzinfo=timezone.utc)
    return datetime.now(timezone.utc) < ends


def public_offer() -> Dict[str, Any]:
    """What the marketing site may announce: only an offer that can really be
    bought, so never true while in sandbox."""
    available = bool(
        may_checkout(None) and environment() == "live" and price_id("holiday") and holiday_offer_open()
    )
    return {
        "available": available,
        "price_usd": plan_service.PLAN_LIMITS["holiday"]["price_monthly"],
        "conversations": plan_service.PLAN_LIMITS["holiday"]["conversations_per_month"],
        "ends_at": holiday_offer_ends_at() if available else None,
    }


def may_checkout(email: Optional[str]) -> bool:
    """Sandbox accepts test cards, so on a shared database only named testers
    may use it; otherwise anyone could give themselves a free paid plan."""
    if not is_configured():
        return False
    if environment() == "live":
        # Shopify requires its own billing for apps installed by merchants.
        # Live Paddle stays off unless Shopify has granted a written exception.
        return os.getenv("PADDLE_SHOPIFY_EXCEPTION", "").lower() == "true"
    testers = {e.strip().lower() for e in os.getenv("PADDLE_SANDBOX_TESTERS", "").split(",") if e.strip()}
    return (
        os.getenv("PADDLE_SANDBOX_OPEN", "").lower() == "true"
        or plan_service.is_super_admin(email)
        or (email or "").strip().lower() in testers
    )


# ---- I/O ---------------------------------------------------------------------

def _paddle(method: str, path: str, **kwargs) -> Any:
    base = "https://api.paddle.com" if environment() == "live" else "https://sandbox-api.paddle.com"
    resp = requests.request(
        method, base + path, timeout=15,
        headers={"Authorization": f"Bearer {_setting('API_KEY')}", "Paddle-Version": "1"},
        **kwargs,
    )
    if resp.status_code >= 400:
        code = ""
        try:
            code = resp.json().get("error", {}).get("code", "")
        except ValueError:
            pass
        logger.error(f"[Billing] Paddle {method} {path.split('?')[0]} failed: {resp.status_code} {code}")
        resp.raise_for_status()
    return resp.json().get("data")


def _select(table: str, params: dict) -> list:
    """Like supabase_select, but raises. A failed lookup must never look like
    "no such record" here, or a paid event would be discarded."""
    resp = db._session.get(db._rest_url(table), headers=db._headers(), params=params, timeout=15)
    resp.raise_for_status()
    return resp.json()


def _update_tenant(tenant: dict, data: dict) -> None:
    db.supabase_update("tenants", {"id": f"eq.{tenant['id']}"}, data)
    tenant.update(data)


def _alert_admin(subject: str, message: str) -> None:
    try:
        from src.services.admin_alert_service import ADMIN_ALERT_EMAIL
        from src.services.system_email_service import _send
        _send(ADMIN_ALERT_EMAIL, f"[tResolv billing] {subject}", f"<p>{message}</p>", message)
    except Exception as e:
        logger.warning(f"[Billing] admin alert failed: {e}")


# ---- Checkout and portal -----------------------------------------------------

def create_checkout(tenant_id: str, email: Optional[str], plan: str) -> Dict[str, str]:
    if plan not in SELLABLE_PLANS:
        raise BillingError("That plan can't be bought online.")
    if not may_checkout(email):
        raise BillingError("Online payments aren't open yet. Please email hello@tresolv.online.", 503)
    if not price_id(plan):
        raise BillingError("That plan isn't available right now.", 503)
    if plan == "holiday" and not holiday_offer_open():
        raise BillingError("The holiday offer has closed.")

    rows = _select("tenants", {"id": f"eq.{tenant_id}"})
    if not rows:
        raise BillingError("Account not found.", 404)
    tenant = rows[0]
    if tenant.get("paddle_subscription_status") in _LIVE_STATUSES:
        raise BillingError("You already have a subscription. Use Manage Subscription to change it.", 409)

    body: Dict[str, Any] = {
        "items": [{"price_id": price_id(plan), "quantity": 1}],
        "custom_data": {"tenant_id": tenant_id},
    }
    if tenant.get("paddle_customer_id"):
        body["customer_id"] = tenant["paddle_customer_id"]
    if os.getenv("PADDLE_CHECKOUT_URL"):
        body["checkout"] = {"url": os.environ["PADDLE_CHECKOUT_URL"]}
    txn = _paddle("POST", "/transactions", json=body)
    url = (txn.get("checkout") or {}).get("url")
    if not url:
        raise BillingError("Checkout isn't available. Please try again later.", 502)
    db.supabase_insert("billing_checkouts", {
        "transaction_id": txn["id"], "tenant_id": tenant_id, "plan": plan, "environment": environment(),
    })
    return {"checkout_url": url, "transaction_id": txn["id"]}


def create_portal_url(tenant_id: str) -> str:
    rows = _select("tenants", {"id": f"eq.{tenant_id}"})
    customer = rows[0].get("paddle_customer_id") if rows else None
    if not customer or not is_configured():
        raise BillingError("There's no online subscription on this account.", 404)
    sub = rows[0].get("paddle_subscription_id")
    data = _paddle("POST", f"/customers/{customer}/portal-sessions", json={"subscription_ids": [sub]} if sub else {})
    return data["urls"]["general"]["overview"]


# ---- Webhooks ----------------------------------------------------------------

def verify_signature(raw_body: bytes, header: str, now: Optional[float] = None) -> bool:
    secret = _setting("WEBHOOK_SECRET")
    if not secret or not header:
        return False
    parts = [p.split("=", 1) for p in header.split(";") if "=" in p]
    ts = next((v for k, v in parts if k == "ts"), "")
    if not ts.isdigit() or abs((now or time.time()) - int(ts)) > SIGNATURE_TOLERANCE_SECONDS:
        return False
    expected = hmac.new(secret.encode(), ts.encode() + b":" + raw_body, hashlib.sha256).hexdigest()
    return any(k == "h1" and hmac.compare_digest(v.encode(), expected.encode()) for k, v in parts)


def handle_event(event: Dict[str, Any]) -> str:
    """Process one verified event. Raising makes Paddle retry it; the event is
    recorded as processed only after it succeeded."""
    event_id, event_type = event.get("event_id"), event.get("event_type") or ""
    data = event.get("data") or {}
    if not event_id:
        return "ignored"
    if _select("paddle_events", {"event_id": f"eq.{event_id}"}):
        return "duplicate"

    outcome = "ignored"
    if event_type.startswith("subscription."):
        outcome = _sync_subscription(data.get("id"), data.get("transaction_id"))
    elif event_type.startswith("transaction.") and data.get("subscription_id"):
        outcome = _sync_subscription(data["subscription_id"], data.get("id"))
    elif event_type.startswith("adjustment."):
        outcome = _apply_adjustment(data)

    try:
        db.supabase_insert("paddle_events", {
            "event_id": event_id, "event_type": event_type, "occurred_at": event.get("occurred_at"),
        })
    except Exception as e:
        if "409" not in str(e):
            raise
    return outcome


def _find_tenant(subscription_id: str, transaction_id: Optional[str]) -> Optional[dict]:
    rows = _select("tenants", {"paddle_subscription_id": f"eq.{subscription_id}"})
    if rows:
        return rows[0]
    ids = [transaction_id] if transaction_id else []
    checkout = _select("billing_checkouts", {"transaction_id": f"eq.{ids[0]}"}) if ids else []
    if not checkout:
        # e.g. subscription.updated arriving before subscription.created
        txns = _paddle("GET", f"/transactions?subscription_id={subscription_id}&per_page=30") or []
        ids = [t["id"] for t in txns]
        if ids:
            checkout = _select("billing_checkouts", {"transaction_id": f"in.({','.join(ids)})"})
    if not checkout or checkout[0].get("environment") != environment():
        return None
    rows = _select("tenants", {"id": f"eq.{checkout[0]['tenant_id']}"})
    return rows[0] if rows else None


def _sync_subscription(subscription_id: Optional[str], transaction_id: Optional[str] = None) -> str:
    """Make the tenant match Paddle's current view of the subscription."""
    if not subscription_id:
        return "ignored"
    tenant = _find_tenant(subscription_id, transaction_id)
    if not tenant:
        logger.warning(f"[Billing] No tenant for subscription {subscription_id}; ignoring")
        return "unknown_subscription"
    sub = _paddle("GET", f"/subscriptions/{subscription_id}")
    status = sub.get("status")
    current = tenant.get("paddle_subscription_id")
    replaced = bool(current and current != subscription_id)
    if replaced:
        if status in ("canceled", "paused"):
            return "stale_subscription"
        if tenant.get("paddle_subscription_status") in ("active", "trialing", "past_due"):
            _alert_admin("Possible duplicate subscription",
                         f"Tenant {tenant['id']} has subscriptions {current} and {subscription_id}. Check Paddle.")

    prices = {(i.get("price") or {}).get("id") for i in sub.get("items") or []}
    plan = next((p for p in SELLABLE_PLANS if price_id(p) and price_id(p) in prices), None)
    if not plan:
        _alert_admin("Unknown price on a subscription",
                     f"Subscription {subscription_id} uses a price that isn't configured. No access was changed.")
        return "unknown_price"

    now = datetime.now(timezone.utc)
    period = sub.get("current_billing_period") or {}
    start = plan_service._parse_dt(period.get("starts_at"))
    end = plan_service._parse_dt(period.get("ends_at"))
    change = sub.get("scheduled_change") or {}
    update: Dict[str, Any] = {
        "billing_provider": "paddle",
        "paddle_customer_id": sub.get("customer_id"),
        "paddle_subscription_id": subscription_id,
        "paddle_subscription_status": status,
        "billing_cancel_at": change.get("effective_at") if change.get("action") in ("cancel", "pause") else None,
    }
    if replaced:  # a fresh purchase clears any earlier refund/chargeback hold
        update.update({"billing_hold": None, "billing_hold_txn": None,
                       "billing_hold_plan": None, "billing_hold_until": None})
        tenant.update(update)
    if start and end:
        update.update({"billing_period_start": start.isoformat(), "billing_period_end": end.isoformat()})

    restored_until = plan_service._parse_dt(tenant.get("billing_hold_until"))
    if tenant.get("billing_hold"):
        update.update({"plan": "free", "paid_until": now.isoformat()})
    elif status in ("active", "trialing") and end:
        until = plan_service._parse_dt(update["billing_cancel_at"]) or end + RENEWAL_GRACE
        update.update({"plan": plan, "paid_until": until.isoformat()})
    elif status == "past_due" and start:
        update.update({"plan": plan, "paid_until": (start + PAST_DUE_GRACE).isoformat()})
    elif tenant.get("billing_hold_plan") and restored_until and restored_until > now:
        # A reversed chargeback: the paid period is honoured to its end.
        update.update({"plan": tenant["billing_hold_plan"], "paid_until": restored_until.isoformat()})
    else:
        update.update({"plan": "free", "paid_until": now.isoformat()})
    _update_tenant(tenant, update)
    return "synced"


def _apply_adjustment(data: Dict[str, Any]) -> str:
    """Full refunds and chargebacks end access; a reversed chargeback restores
    it. Decided from Paddle's current adjustment list, not the event alone."""
    subscription_id, transaction_id = data.get("subscription_id"), data.get("transaction_id")
    if not subscription_id or not transaction_id:
        return "ignored"
    tenant = _find_tenant(subscription_id, transaction_id)
    if not tenant or tenant.get("paddle_subscription_id") not in (None, subscription_id):
        return "ignored"

    items = _paddle("GET", f"/adjustments?transaction_id={transaction_id}&per_page=50") or []
    approved = [a for a in items if a.get("status") == "approved"]
    actions = {a.get("action") for a in approved}
    charged_back = "chargeback" in actions and "chargeback_reverse" not in actions
    refunded = any(a.get("action") == "refund" and a.get("type") == "full" for a in approved)
    if refunded and not charged_back:
        latest = _paddle("GET", f"/transactions?subscription_id={subscription_id}&status=completed"
                                "&order_by=created_at[DESC]&per_page=1") or []
        refunded = not latest or latest[0]["id"] == transaction_id  # refunding an old month keeps access

    if charged_back or refunded:
        if tenant.get("billing_hold"):
            return "already_held"
        reason = "chargeback" if charged_back else "refunded"
        _update_tenant(tenant, {
            "billing_hold": reason,
            "billing_hold_txn": transaction_id,
            "billing_hold_plan": tenant.get("plan") if tenant.get("plan") in SELLABLE_PLANS else None,
            "billing_hold_until": tenant.get("billing_period_end"),
            "plan": "free",
            "paid_until": datetime.now(timezone.utc).isoformat(),
        })
        try:
            _paddle("POST", f"/subscriptions/{subscription_id}/cancel", json={"effective_from": "immediately"})
        except requests.RequestException:
            _alert_admin("Cancel this subscription by hand",
                         f"Access for tenant {tenant['id']} was removed ({reason}) but Paddle subscription "
                         f"{subscription_id} could not be cancelled automatically.")
        _alert_admin(f"Access removed: {reason}", f"Tenant {tenant['id']}, transaction {transaction_id}.")
        return reason

    if (tenant.get("billing_hold") == "chargeback" and tenant.get("billing_hold_txn") == transaction_id
            and "chargeback_reverse" in actions):
        until = plan_service._parse_dt(tenant.get("billing_hold_until"))
        update: Dict[str, Any] = {"billing_hold": None, "billing_hold_txn": None}
        if until and until > datetime.now(timezone.utc) and tenant.get("billing_hold_plan"):
            update.update({"plan": tenant["billing_hold_plan"], "paid_until": until.isoformat()})
        _update_tenant(tenant, update)
        return "chargeback_reversed"
    return "ignored"
