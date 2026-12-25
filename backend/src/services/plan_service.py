"""
Plan / Trial / Usage Service
=============================
Single source of truth for subscription plans, trial status, super-admin
bypass, and usage limits. Every place that used to check a tenant's email or
plan by hand, or duplicate a limit-counting query, should call into this
module instead — specifically:

    check_limit(tenant_id, resource, email=None)   -> is one more X allowed?
    record_usage(tenant_id, resource)              -> count one X as used
    get_usage_summary(tenant_id)                   -> everything for the UI

Do not add a new `if plan == "free": ...` anywhere else in the codebase.
Add/adjust numbers in PLAN_LIMITS instead.

Design notes:
- No new tables for limits/usage. Trial dates and daily usage counters live on
  `tenants` (migration 022) — cheap: one row read + one conditional write per
  check, no aggregation queries, no cron job (usage resets lazily whenever
  read/written and the stored `usage_date` isn't today).
- Fails open on any DB error, consistent with the rest of the codebase's
  guardrails (email filters, auth checks, etc.) — a billing/limits bug must
  never be the reason a real customer is dropped.
- Paid AI usage is counted per conversation and reserved atomically in the
  database (migration 068, reserve_ai_turn / commit_ai_turn).
- Paddle subscription state lives on `tenants` and is written only by
  billing_service.py from verified Paddle data. This module only reads it.
"""
import os
import math
import logging
import threading
from datetime import datetime, timezone, timedelta
from typing import Optional, Dict, Any

from src.lib.supabase_client import supabase_select, supabase_update, supabase_insert, supabase_rpc

logger = logging.getLogger(__name__)

TRIAL_DAYS = 14

# Paid plans expire: on the Paddle paid_until date, or 30 days after a manual
# activation. free/trial/founding_free never need a renewal check.
PAID_PLANS = {"holiday", "starter", "growth", "enterprise"}
PAID_PLAN_DURATION_DAYS = 30

def _parse_dt(v) -> Optional[datetime]:
    if not v:
        return None
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except Exception:
        return None

# Platform-level super admin(s) — always unlimited, regardless of plan/trial/
# billing state. Overridable via env for adding more without a code change;
# this email is always included so it can never be accidentally removed.
_env_admins = {e.strip().lower() for e in os.getenv("SUPER_ADMIN_EMAILS", "").split(",") if e.strip()}
SUPER_ADMIN_EMAILS = {"syedahafsa772@gmail.com", "syedahafsa1983@gmail.com"} | _env_admins

# Daily-counter resources (tracked via tenants.usage_*_today, reset per day)
# vs. point-in-time count resources (brands/users/gmail — counted live from
# their own tables, no daily reset).
_DAILY_RESOURCES = {"tickets", "ai_replies", "emails", "shopify_actions"}
_COUNT_RESOURCES = {"brands", "users", "gmail_accounts"}

_DAILY_LIMIT_KEY = {
    "tickets": "tickets_per_day",
    "ai_replies": "ai_replies_per_day",
    "emails": "emails_per_day",
    "shopify_actions": "shopify_actions_per_day",
}
_DAILY_USAGE_COLUMN = {
    "tickets": "usage_tickets_today",
    "ai_replies": "usage_ai_replies_today",
    "emails": "usage_emails_today",
    "shopify_actions": "usage_shopify_actions_today",
}
_COUNT_LIMIT_KEY = {
    "brands": "brands",
    "users": "users",
    "gmail_accounts": "gmail_accounts",
}

# Centralized plan limits — the ONLY place these numbers should live.
# `None` means unlimited for that dimension.
PLAN_LIMITS: Dict[str, Dict[str, Optional[int]]] = {
    "trial": {
        # Full evaluation access — unlimited tickets, onboarding, Shopify
        # import, Knowledge Base, dashboard, and Chat Widget installs. The
        # only metered resource is AI-generated customer replies, capped as
        # a lifetime total across the whole trial (not a daily allowance —
        # see ai_replies_total below, checked via the "ai_replies" resource
        # in check_limit()/record_usage()'s lifetime-counter branch).
        "tickets_per_day": None,
        "ai_replies_total": 25,
        "emails_per_day": 1000,
        "shopify_actions_per_day": 100,
        "brands": 1,
        "users": 1,
        "gmail_accounts": 1,
        "label": "Trial",
    },
    "free": {
        "tickets_per_day": 10,
        # Mirrors tickets_per_day, not a separate customer-facing cap — the
        # tickets check runs first in message_processor.py and always trips
        # before this one, so it's never the effective bottleneck. Kept equal
        # so the pricing page can show a single "tickets/day" number without
        # that number being inaccurate for AI-handled tickets specifically.
        "ai_replies_per_day": 10,
        "emails_per_day": 50,
        "shopify_actions_per_day": 5,
        "brands": 1,
        "users": 1,
        "gmail_accounts": 1,
        "price_monthly": 0,
        "label": "Free",
    },
    # Holiday offer: $9/month. Enrollment window is controlled by
    # billing_service (HOLIDAY_OFFER_*); existing subscribers keep this plan
    # and their Paddle price for as long as they stay subscribed.
    "holiday": {
        "conversations_per_month": 50,
        "ai_replies_per_day": None,
        "emails_per_day": 2000,
        "shopify_actions_per_day": 200,
        "brands": 1,
        "users": 1,
        "gmail_accounts": 1,
        "price_monthly": 9,
        "label": "Holiday",
    },
    "starter": {
        "conversations_per_month": 100,
        "ai_replies_per_day": None,
        "emails_per_day": 2000,
        "shopify_actions_per_day": 200,
        "brands": 1,
        "users": 1,
        "gmail_accounts": 1,
        "price_monthly": 49,
        "label": "Starter",
    },
    "growth": {
        "conversations_per_month": 250,
        "ai_replies_per_day": None,
        "emails_per_day": 20000,
        "shopify_actions_per_day": 2000,
        # tResolv is single-store-per-account: every plan is capped at 1
        # Shopify brand/store. Growth used to allow up to 3 as a manual,
        # onboarding-time setup — removed along with the rest of the
        # multi-brand UI/API (Add Brand, brand switcher, org-wide brand
        # lists). Usage/feature limits still differ by plan; store count
        # does not.
        "brands": 1,
        "users": 1,
        "gmail_accounts": 3,
        "price_monthly": 99,
        "label": "Growth",
    },
    "enterprise": {
        "tickets_per_day": None,
        "ai_replies_per_day": None,
        "emails_per_day": None,
        "shopify_actions_per_day": None,
        # Store count is 1 even on Scale — single-store-per-account is a
        # product-wide rule, not a plan dimension. "Custom" on this plan
        # means usage/feature limits, not brand/store count.
        "brands": 1,
        "users": None,
        "gmail_accounts": None,
        # $249/month is the anchor/starting price shown on the pricing page
        # ("$249/month+") for this higher/custom-volume plan — actual usage
        # limits stay uncapped/custom above (None), never a fixed invented
        # number. Internal plan id kept as "enterprise" (DB rows,
        # PAID_PLANS, etc. all reference this string) — only the
        # customer-facing label changed to match the landing page's rename
        # to "Scale".
        "price_monthly": 249,
        "label": "Scale",
    },
    # Legacy plan predating this system (migration 021) — kept so existing
    # founding-cohort tenants don't change behavior; new signups never get it.
    "founding_free": {
        "tickets_per_day": 5,
        "ai_replies_per_day": 25,
        "emails_per_day": 100,
        "shopify_actions_per_day": 10,
        "brands": 1,
        "users": 1,
        "gmail_accounts": 1,
        "label": "Founding (Free)",
    },
}

DEFAULT_PLAN = "free"


def is_super_admin(email: Optional[str]) -> bool:
    """Centralized super-admin check. Use this everywhere instead of comparing
    an email inline — it's the only place the admin list should ever live."""
    if not email:
        return False
    return email.strip().lower() in SUPER_ADMIN_EMAILS


def get_trial_dates(tenant: dict) -> tuple[Optional[datetime], Optional[datetime]]:
    return _parse_dt(tenant.get("trial_start_at")), _parse_dt(tenant.get("trial_end_at"))


def get_paid_plan_expiry(tenant: dict) -> Optional[datetime]:
    """When this tenant's current paid access ends. Paddle subscriptions use
    the server-verified paid_until; manual activations last 30 days. None
    means no expiry is known (e.g. legacy rows from before this)."""
    if tenant.get("billing_provider") == "paddle":
        # A Paddle tenant with no paid_until has no access, never open-ended.
        return _parse_dt(tenant.get("paid_until")) or datetime.min.replace(tzinfo=timezone.utc)
    activated_at = _parse_dt(tenant.get("plan_activated_at"))
    if not activated_at:
        return None
    return activated_at + timedelta(days=PAID_PLAN_DURATION_DAYS)


def _resolve_plan(tenant: dict) -> str:
    """Effective plan for this tenant right now. If the tenant is on 'trial'
    and the trial has expired, or on a paid plan more than 30 days past its
    plan_activated_at, this also persists the downgrade to 'free' — the one
    place expiration is actually enforced for either case.

    plan_activated_at is deliberately left in place after a paid-plan
    downgrade (not cleared) so callers can tell "this tenant's plan just
    lapsed" apart from "this tenant has never paid" — see get_usage_summary's
    was_previously_paid.
    """
    plan = (tenant.get("plan") or DEFAULT_PLAN).lower()

    if plan == "trial":
        _, trial_end = get_trial_dates(tenant)
        if trial_end and datetime.now(timezone.utc) >= trial_end:
            try:
                supabase_update("tenants", {"id": f"eq.{tenant['id']}"}, {"plan": DEFAULT_PLAN})
                logger.info(f"[Plan] Tenant {tenant['id']} trial expired — moved to {DEFAULT_PLAN}")
            except Exception as e:
                logger.warning(f"[Plan] Failed to downgrade expired trial for {tenant.get('id')}: {e}")
            return DEFAULT_PLAN
        return "trial"

    if plan in PAID_PLANS:
        expires_at = get_paid_plan_expiry(tenant)
        if expires_at and datetime.now(timezone.utc) >= expires_at:
            try:
                supabase_update("tenants", {"id": f"eq.{tenant['id']}"}, {"plan": DEFAULT_PLAN})
                logger.info(f"[Plan] Tenant {tenant['id']} paid plan '{plan}' expired — reverted to {DEFAULT_PLAN}")
            except Exception as e:
                logger.warning(f"[Plan] Failed to revert expired paid plan for {tenant.get('id')}: {e}")
            return DEFAULT_PLAN
        return plan

    return plan if plan in PLAN_LIMITS else DEFAULT_PLAN


def _reset_usage_if_new_day(tenant: dict) -> dict:
    """Returns tenant's daily usage counters, zeroed (and persisted) if the
    stored usage_date isn't today."""
    today = datetime.now(timezone.utc).date().isoformat()
    if tenant.get("usage_date") == today:
        return {
            "tickets": tenant.get("usage_tickets_today") or 0,
            "ai_replies": tenant.get("usage_ai_replies_today") or 0,
            "emails": tenant.get("usage_emails_today") or 0,
            "shopify_actions": tenant.get("usage_shopify_actions_today") or 0,
        }
    reset = {
        "usage_date": today,
        "usage_tickets_today": 0,
        "usage_ai_replies_today": 0,
        "usage_emails_today": 0,
        "usage_shopify_actions_today": 0,
    }
    try:
        supabase_update("tenants", {"id": f"eq.{tenant['id']}"}, reset)
    except Exception as e:
        logger.warning(f"[Plan] Failed to reset daily usage for {tenant.get('id')}: {e}")
    return {"tickets": 0, "ai_replies": 0, "emails": 0, "shopify_actions": 0}


def _next_reset_at() -> str:
    tomorrow = (datetime.now(timezone.utc) + timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    return tomorrow.isoformat()


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


def get_billing_period(tenant: dict, plan: str) -> tuple[datetime, datetime]:
    """The period usage is counted in, following the customer's own billing
    cycle: Paddle's current period, else 30-day cycles from manual activation,
    else the trial window, else the calendar month."""
    now = datetime.now(timezone.utc)
    if plan in PAID_PLANS and tenant.get("billing_provider") == "paddle":
        start = _parse_dt(tenant.get("billing_period_start"))
        end = _parse_dt(tenant.get("billing_period_end"))
        if start and end:
            return start, end
    activated = _parse_dt(tenant.get("plan_activated_at"))
    if plan in PAID_PLANS and activated:
        return activated, activated + timedelta(days=PAID_PLAN_DURATION_DAYS)
    if plan == "trial":
        start, end = get_trial_dates(tenant)
        if start and end:
            return start, end
    start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    end = (start + timedelta(days=32)).replace(day=1)
    return start, end


def _count_conversations(tenant_id: str, period_start: datetime) -> int:
    """Conversations Luna successfully assisted in the period."""
    rows: list = []
    while True:  # the database returns at most 1000 rows per request
        page = supabase_select("ai_usage_turns", {
            "tenant_id": f"eq.{tenant_id}", "unit": "eq.conversation", "status": "eq.success",
            "period_start": f"eq.{_iso(period_start)}", "select": "group_id",
            "order": "id", "limit": "1000", "offset": str(len(rows)),
        }) or []
        rows += page
        if len(page) < 1000:
            break
    return len({r.get("group_id") for r in rows if r.get("group_id")})


def _count_resource(tenant_id: str, resource: str) -> int:
    """Live row count for count-based resources. Kept to single, cheap,
    already-filtered selects — no joins, no aggregation."""
    if resource == "brands":
        return len(supabase_select("brands", {"tenant_id": f"eq.{tenant_id}", "select": "id"}) or [])
    if resource == "gmail_accounts":
        return len(supabase_select("brands", {
            "tenant_id": f"eq.{tenant_id}", "gmail_connected": "is.true", "select": "id",
        }) or [])
    if resource == "users":
        # +1 for the tenant/owner account itself, which has no row in `users`
        # for v1 tenants — "users: 1" means solo, zero additional invites.
        team = supabase_select("users", {"organization_id": f"eq.{tenant_id}", "select": "id"}) or []
        return len(team) + 1
    raise ValueError(f"Unknown count resource: {resource}")


def check_limit(tenant_id: Optional[str], resource: str, email: Optional[str] = None) -> Dict[str, Any]:
    """The one function every gate in the app should call.

    resource: one of "tickets", "ai_replies", "emails", "shopify_actions"
              (daily, auto-resetting) or "brands", "users", "gmail_accounts"
              (live count against a static cap).

    Returns: allowed (bool), remaining (int|None), reason (str|None),
             limit (int|None), used (int), plan (str), reset_at (iso str|None),
             upgrade_required (bool)
    """
    base = {
        "allowed": True,
        "remaining": None,
        "reason": None,
        "limit": None,
        "used": 0,
        "plan": "trial",
        "reset_at": _next_reset_at() if resource in _DAILY_RESOURCES else None,
        "upgrade_required": False,
    }

    if not tenant_id:
        return base  # unresolvable tenant — fail open, matches existing behavior

    try:
        tenants = supabase_select("tenants", {"id": f"eq.{tenant_id}"})
        if not tenants:
            return base
        tenant = tenants[0]

        # Admin bypass happens BEFORE any trial/plan/usage check — unconditional.
        if is_super_admin(email) or is_super_admin(tenant.get("email")):
            base["plan"] = "super_admin"
            return base

        plan = _resolve_plan(tenant)
        limits = PLAN_LIMITS.get(plan, PLAN_LIMITS[DEFAULT_PLAN])
        base["plan"] = plan

        # Trial's AI-reply cap is a lifetime total across the whole trial, not
        # a daily allowance — a plan signals this by defining ai_replies_total
        # instead of ai_replies_per_day. No reset logic at all: the counter
        # only ever goes up, read straight off tenants.ai_replies_used_total.
        is_lifetime_ai_replies = resource == "ai_replies" and "ai_replies_total" in limits
        if resource == "conversations":
            limit = limits.get("conversations_per_month")
            if limit is None:
                return base
            start, end = get_billing_period(tenant, plan)
            used = _count_conversations(tenant_id, start)
            base["reset_at"] = _iso(end)
        elif is_lifetime_ai_replies:
            limit = limits["ai_replies_total"]
            if limit is None:
                return base
            used = tenant.get("ai_replies_used_total") or 0
            base["reset_at"] = None
        elif resource in _DAILY_RESOURCES:
            limit = limits.get(_DAILY_LIMIT_KEY[resource])
            if limit is None:
                return base
            usage = _reset_usage_if_new_day(tenant)
            used = usage[resource]
        elif resource in _COUNT_RESOURCES:
            limit = limits.get(_COUNT_LIMIT_KEY[resource])
            if limit is None:
                return base
            used = _count_resource(tenant_id, resource)
        else:
            raise ValueError(f"Unknown resource: {resource}")

        remaining = max(0, limit - used)
        base.update({
            "allowed": used < limit,
            "remaining": remaining,
            "limit": limit,
            "used": used,
            "upgrade_required": used >= limit,
        })
        if used >= limit:
            base["reason"] = (
                "monthly_limit_reached" if resource == "conversations"
                else "trial_limit_reached" if is_lifetime_ai_replies
                else "daily_limit_reached" if resource in _DAILY_RESOURCES
                else "plan_limit_reached"
            )
        return base

    except Exception as e:
        logger.warning(f"[Plan] check_limit({resource}) failed for tenant {tenant_id}: {e} — allowing")
        return base


def check_ai_entitlement(tenant_id: Optional[str], email: Optional[str] = None) -> Dict[str, Any]:
    """Whether this tenant may use AI generation AT ALL right now — call this
    FIRST, before any RAG/LLM/Shopify-tool work and before check_limit(...,
    "ai_replies"), so every AI-generating entry point (Gmail/webform/
    WhatsApp via message_processor.py, the chat widget) rejects an expired
    trial outright instead of falling through to the "free" plan's own
    10/day quota.

    This is deliberately a different question than check_limit("ai_replies"):
    that function asks "how many replies does this tenant have left on
    their current plan" and, for a tenant _resolve_plan() has downgraded to
    "free" (the automatic landing spot for both an expired trial and a
    lapsed paid plan — see _resolve_plan), it still answers "allowed" up to
    the Free tier's own quota. Free is a real, separately-purchasable
    product tier (see PLAN_LIMITS["free"], upgrade_requests.py's public
    /plans listing, and platform_admin.py's manual-activation flow) — this
    function does not touch it or its numbers. It only distinguishes an
    active entitlement (trial still running, an active paid plan, or the
    legacy always-on founding_free grant) from having none, which is what
    "expired trial with no paid subscription" collapses to today.

    Returns a check_limit()-shaped dict (allowed/reason/plan) so callers can
    reuse the same "if not result['allowed']: ..." handling they already
    have. Fails open on any DB error — consistent with check_limit() and
    every other guardrail in this module; a billing bug must never be why a
    real, entitled customer is dropped.
    """
    base = {"allowed": True, "reason": None, "plan": "trial", "trial_expired": False}
    if not tenant_id:
        return base  # unresolvable tenant — fail open, matches check_limit()

    try:
        tenants = supabase_select("tenants", {"id": f"eq.{tenant_id}"})
        if not tenants:
            return base
        tenant = tenants[0]

        if is_super_admin(email) or is_super_admin(tenant.get("email")):
            base["plan"] = "super_admin"
            return base

        plan = _resolve_plan(tenant)
        base["plan"] = plan
        _, trial_end = get_trial_dates(tenant)
        base["trial_expired"] = bool(trial_end) and datetime.now(timezone.utc) >= trial_end

        # founding_free is a legacy, always-on grant (see PLAN_LIMITS) that
        # _resolve_plan() never expires and never downgrades into — distinct
        # from "free", which is exactly what an expired trial/lapsed paid
        # plan becomes.
        base["allowed"] = plan == "trial" or plan in PAID_PLANS or plan == "founding_free"
        if not base["allowed"]:
            base["reason"] = "trial_expired" if base["trial_expired"] else "no_active_plan"
        return base

    except Exception as e:
        logger.warning(f"[Plan] check_ai_entitlement failed for tenant {tenant_id}: {e} — allowing")
        return base


def record_usage(tenant_id: Optional[str], resource: str) -> None:
    """Increment the usage counter for a daily resource. No-op for count-based
    resources (brands/users/gmail_accounts are counted live from their own
    tables, nothing to increment)."""
    if not tenant_id or resource not in _DAILY_RESOURCES:
        return
    try:
        tenants = supabase_select("tenants", {"id": f"eq.{tenant_id}"})
        if not tenants:
            return
        tenant = tenants[0]

        if resource == "ai_replies":
            plan = _resolve_plan(tenant)
            limits = PLAN_LIMITS.get(plan, PLAN_LIMITS[DEFAULT_PLAN])
            if "ai_replies_total" in limits:
                used = tenant.get("ai_replies_used_total") or 0
                supabase_update("tenants", {"id": f"eq.{tenant_id}"}, {"ai_replies_used_total": used + 1})
                return

        usage = _reset_usage_if_new_day(tenant)
        column = _DAILY_USAGE_COLUMN[resource]
        supabase_update("tenants", {"id": f"eq.{tenant_id}"}, {column: usage[resource] + 1})
    except Exception as e:
        logger.warning(f"[Plan] Failed to record {resource} usage for tenant {tenant_id}: {e}")


# ---- Atomic AI-turn reservations ---------------------------------------------

def reserve_ai_turn(tenant_id: Optional[str], conversation_key: Optional[str], email: Optional[str] = None) -> Dict[str, Any]:
    """Claim capacity BEFORE calling the model. Paid plans are limited by
    conversations, the trial by replies; other plans need no reservation.

    Returns {allowed, reservation_id, unit, used, limit, reason}. Follow with
    record_ai_reply_event(..., reservation=...) on success or
    release_ai_turn() on failure (an abandoned one expires by itself).
    Fails open on a database error, like every other gate in this module."""
    free = {"allowed": True, "reservation_id": None, "unit": None, "reason": None}
    if not tenant_id:
        return free
    try:
        rows = supabase_select("tenants", {"id": f"eq.{tenant_id}"})
        if not rows:
            return free
        tenant = rows[0]
        if is_super_admin(email) or is_super_admin(tenant.get("email")):
            return free
        plan = _resolve_plan(tenant)
        limits = PLAN_LIMITS.get(plan, PLAN_LIMITS[DEFAULT_PLAN])
        if "conversations_per_month" in limits:
            unit, limit = "conversation", limits["conversations_per_month"]
        elif "ai_replies_total" in limits:
            unit, limit = "reply", limits["ai_replies_total"]
        else:
            return free
        start, end = get_billing_period(tenant, plan)
        result = supabase_rpc("reserve_ai_turn", {
            "p_tenant": tenant_id, "p_key": str(conversation_key or "unknown"), "p_unit": unit,
            "p_limit": limit, "p_period_start": _iso(start),
        })
        if not isinstance(result, dict):
            logger.error(f"[Plan] reserve_ai_turn unavailable for tenant {tenant_id} — allowing")
            return free
        if not result.get("allowed"):
            _notify_usage(tenant, unit, limit, limit, start, end)
            return {"allowed": False, "reservation_id": None, "unit": unit, "used": result.get("used"), "limit": limit,
                    "reason": "trial_limit_reached" if unit == "reply" else "monthly_limit_reached"}
        return {"allowed": True, "reservation_id": result.get("reservation_id"), "unit": unit,
                "limit": limit, "period_end": _iso(end), "reason": None}
    except Exception as e:
        logger.warning(f"[Plan] reserve_ai_turn failed for tenant {tenant_id}: {e} — allowing")
        return free


def release_ai_turn(reservation: Optional[Dict[str, Any]]) -> None:
    """Give the slot back: the reply failed, or the case is human-only."""
    if not reservation or not reservation.get("reservation_id"):
        return
    try:
        supabase_update("ai_usage_turns", {"id": f"eq.{reservation['reservation_id']}", "status": "eq.reserved"},
                        {"status": "released"})
    except Exception as e:
        logger.warning(f"[Plan] release_ai_turn failed: {e}")


def luna_assisted(result: Dict[str, Any]) -> bool:
    """Whether this turn counts toward a paid plan: a real generated reply that
    is not a pure hand-off to a human. Preparing an action for the merchant's
    approval is assistance."""
    if not (result.get("reply_body") and result.get("ai_reply_generated")):
        return False
    return not (result.get("escalate") and not result.get("action_taken"))


def _commit_ai_turn(tenant_id: str, reservation: Dict[str, Any]) -> None:
    result = supabase_rpc("commit_ai_turn", {"p_id": reservation["reservation_id"]})
    if not isinstance(result, dict) or not result.get("committed"):
        return
    used, limit = result.get("used"), reservation.get("limit")
    if used is None or not limit or used < math.ceil(limit * 0.8):
        return
    rows = supabase_select("tenants", {"id": f"eq.{tenant_id}"})
    if rows:
        start = _parse_dt(result.get("period_start"))
        end = _parse_dt(reservation.get("period_end"))
        _notify_usage(rows[0], reservation["unit"], used, limit, start, end)


def _notify_usage(tenant: dict, unit: str, used: int, limit: int,
                  period_start: Optional[datetime], period_end: Optional[datetime]) -> None:
    """Email the merchant once at 80% and once at 100% per period. The primary
    key on usage_notifications is what makes it "once"."""
    if not period_start:
        return
    threshold = 100 if used >= limit else 80
    try:
        supabase_insert("usage_notifications", {
            "tenant_id": tenant["id"], "period_start": _iso(period_start), "threshold": threshold,
        })
    except Exception:
        return  # already sent for this period
    if not tenant.get("email"):
        return
    from src.services.system_email_service import send_usage_notice
    renews = period_end.strftime("%d %B %Y") if period_end and unit == "conversation" else None
    threading.Thread(
        target=send_usage_notice, args=(tenant["email"], threshold, used, limit, unit, renews), daemon=True,
    ).start()


def build_limit_error(resource: str, result: Dict[str, Any]) -> Dict[str, Any]:
    """Standard 402 error body shape used by every limit-gated endpoint."""
    return {
        "error": "PLAN_LIMIT_REACHED",
        "resource": resource,
        "current": result.get("used"),
        "limit": result.get("limit"),
        "upgrade_required": True,
    }


# ---- Backward-compatible thin wrappers (existing call sites) ----------------

def can_process_ticket(tenant_id: Optional[str], email: Optional[str] = None) -> Dict[str, Any]:
    return check_limit(tenant_id, "tickets", email)


def check_brand_limit(tenant_id: str, email: Optional[str] = None) -> Dict[str, Any]:
    r = check_limit(tenant_id, "brands", email)
    return {"allowed": r["allowed"], "limit": r["limit"], "used": r["used"]}


def check_gmail_limit(tenant_id: str, email: Optional[str] = None) -> Dict[str, Any]:
    r = check_limit(tenant_id, "gmail_accounts", email)
    return {"allowed": r["allowed"], "limit": r["limit"], "used": r["used"]}


def check_user_limit(tenant_id: str, email: Optional[str] = None) -> Dict[str, Any]:
    r = check_limit(tenant_id, "users", email)
    return {"allowed": r["allowed"], "limit": r["limit"], "used": r["used"]}


def record_ticket_created(tenant_id: Optional[str]) -> None:
    record_usage(tenant_id, "tickets")


def record_ai_reply(tenant_id: Optional[str]) -> None:
    record_usage(tenant_id, "ai_replies")


def record_ai_reply_event(
    tenant_id: Optional[str],
    *,
    channel: str,
    brand_id: Optional[str] = None,
    ticket_id: Optional[str] = None,
    customer_identifier: Optional[str] = None,
    model_used: Optional[str] = None,
    reservation: Optional[Dict[str, Any]] = None,
) -> None:
    """The one call every AI-reply-generating channel makes after a successful
    generation — increments the same tenant-scoped counter record_ai_reply()
    always has (so the quota is channel-agnostic, not per-channel) and logs an
    append-only event row for analytics/abuse investigation. Both Gmail
    (message_processor.py) and Chat Widget (v2_chat_widget.py) call this
    instead of record_ai_reply() directly, so neither can drift out of sync
    with the other's counting."""
    if tenant_id and reservation and reservation.get("reservation_id"):
        try:
            _commit_ai_turn(tenant_id, reservation)
        except Exception as e:
            logger.warning(f"[Plan] Failed to commit AI turn for tenant {tenant_id}: {e}")
        # The trial counter is incremented inside commit_ai_turn.
        if reservation.get("unit") != "reply":
            record_usage(tenant_id, "ai_replies")
    else:
        record_usage(tenant_id, "ai_replies")
    if not tenant_id:
        return
    try:
        supabase_insert("ai_reply_events", {
            "tenant_id": tenant_id,
            "brand_id": brand_id,
            "channel": channel,
            "ticket_id": ticket_id,
            "customer_identifier": customer_identifier,
            "model_used": model_used,
        })
    except Exception as e:
        logger.warning(f"[Plan] Failed to log ai_reply_event for tenant {tenant_id} channel={channel}: {e}")


def record_email_processed(tenant_id: Optional[str]) -> None:
    record_usage(tenant_id, "emails")


def record_shopify_action(tenant_id: Optional[str]) -> None:
    record_usage(tenant_id, "shopify_actions")


def _ai_replies_breakdown(tenant_id: str) -> Dict[str, int]:
    """{channel: count} of every AI reply ever generated for this tenant,
    tallied from the ai_reply_events ledger. Powers the dashboard's
    "Gmail: X · Chat Widget: Y" line. Cheap while the only metered plan
    (trial) caps at 25 total events — revisit (e.g. a cached per-channel
    counter) if/when a paid plan starts metering AI replies at real
    monthly volume."""
    try:
        rows = supabase_select("ai_reply_events", {"tenant_id": f"eq.{tenant_id}", "select": "channel"}) or []
    except Exception as e:
        logger.warning(f"[Plan] Failed to load ai_replies_breakdown for tenant {tenant_id}: {e}")
        return {}
    breakdown: Dict[str, int] = {}
    for row in rows:
        ch = row.get("channel") or "unknown"
        breakdown[ch] = breakdown.get(ch, 0) + 1
    return breakdown


def get_usage_summary(tenant_id: str) -> Dict[str, Any]:
    """Everything the dashboard's plan/usage widget needs in one call."""
    try:
        tenants = supabase_select("tenants", {"id": f"eq.{tenant_id}"})
        if not tenants:
            return {"plan": DEFAULT_PLAN, "is_super_admin": False}
        tenant = tenants[0]

        admin = is_super_admin(tenant.get("email"))
        plan = "super_admin" if admin else _resolve_plan(tenant)
        # Admin has no PLAN_LIMITS entry of its own — display it as unlimited
        # using the "enterprise" numbers rather than duplicating a second
        # all-None dict.
        limits = PLAN_LIMITS["enterprise"] if admin else PLAN_LIMITS.get(plan, PLAN_LIMITS[DEFAULT_PLAN])
        usage = _reset_usage_if_new_day(tenant)

        tickets_limit = limits.get("tickets_per_day")
        tickets_used = usage["tickets"]

        period_start, period_end = get_billing_period(tenant, plan)
        conversations_limit = None if admin else limits.get("conversations_per_month")
        conversations_used = (
            _count_conversations(tenant_id, period_start) if conversations_limit is not None else None
        )

        trial_start, trial_end = get_trial_dates(tenant)
        trial_days_remaining = None
        if plan == "trial" and trial_end:
            trial_days_remaining = max(0, (trial_end - datetime.now(timezone.utc)).days)

        # Independent of the *current* resolved plan — trial_end_at is never
        # cleared, so this stays True even after _resolve_plan() has already
        # downgraded the tenant to 'free'. Lets the frontend tell "the 14-day
        # window ran out" apart from "still on trial, out of AI replies".
        trial_expired = bool(trial_end) and datetime.now(timezone.utc) >= trial_end

        ai_replies_used_trial = None
        ai_replies_trial_limit = None
        ai_replies_trial_remaining = None
        if "ai_replies_total" in limits:
            ai_replies_trial_limit = limits["ai_replies_total"]
            ai_replies_used_trial = tenant.get("ai_replies_used_total") or 0
            ai_replies_trial_remaining = max(0, ai_replies_trial_limit - ai_replies_used_trial)

        plan_days_remaining = None
        if plan in PAID_PLANS:
            expires_at = get_paid_plan_expiry(tenant)
            if expires_at:
                plan_days_remaining = max(0, (expires_at - datetime.now(timezone.utc)).days)

        # plan_activated_at survives a paid-plan revert (see _resolve_plan), so
        # its presence on a tenant now sitting on the free plan means their
        # paid plan lapsed — distinct from a tenant that has never paid, so
        # the frontend can show "resubscribe" instead of a generic upgrade nag.
        was_previously_paid = (not admin) and plan == DEFAULT_PLAN and bool(tenant.get("plan_activated_at"))

        ai_limit = limits.get("ai_replies_per_day")
        emails_limit = limits.get("emails_per_day")

        ai_quota_exhausted = ai_replies_trial_remaining is not None and ai_replies_trial_remaining <= 0
        tickets_exhausted = tickets_limit is not None and tickets_used >= tickets_limit
        conversations_exhausted = conversations_limit is not None and conversations_used >= conversations_limit
        upgrade_required = False if admin else (ai_quota_exhausted or tickets_exhausted or conversations_exhausted)

        return {
            "plan": plan,
            "plan_label": limits.get("label", plan.title()),
            "is_super_admin": admin,
            "trial_days_remaining": trial_days_remaining,
            "trial_expired": trial_expired,
            "plan_activated_at": tenant.get("plan_activated_at"),
            "plan_days_remaining": plan_days_remaining,
            "was_previously_paid": was_previously_paid,
            "usage_today": usage,
            "limits": limits,
            "tickets_used_this_period": tickets_used,
            "tickets_period": "day",
            "conversations_used": conversations_used,
            "conversations_limit": conversations_limit,
            "conversations_remaining": (
                None if conversations_limit is None else max(0, conversations_limit - conversations_used)
            ),
            "period_end": _iso(period_end),
            "billing_provider": tenant.get("billing_provider"),
            "renews_at": tenant.get("billing_period_end") if plan in PAID_PLANS and not tenant.get("billing_cancel_at") else None,
            "cancels_at": tenant.get("billing_cancel_at"),
            "billing_status": tenant.get("paddle_subscription_status"),
            "tickets_remaining_today": None if tickets_limit is None else max(0, tickets_limit - tickets_used),
            "ai_replies_remaining_today": None if ai_limit is None else max(0, ai_limit - usage["ai_replies"]),
            "emails_remaining_today": None if emails_limit is None else max(0, emails_limit - usage["emails"]),
            # Trial-specific lifetime AI-reply quota — None for every other plan.
            "ai_replies_used_trial": ai_replies_used_trial,
            "ai_replies_trial_limit": ai_replies_trial_limit,
            "ai_replies_trial_remaining": ai_replies_trial_remaining,
            # tenant["ai_replies_used_total"] (not the plan-gated local var
            # above) so this still populates after a trial expires and
            # downgrades to 'free' — the counter itself is never cleared.
            "ai_replies_breakdown": _ai_replies_breakdown(tenant_id) if tenant.get("ai_replies_used_total") else {},
            "upgrade_required": upgrade_required,
        }
    except Exception as e:
        logger.warning(f"[Plan] get_usage_summary failed for tenant {tenant_id}: {e}")
        return {"plan": DEFAULT_PLAN, "is_super_admin": False}
