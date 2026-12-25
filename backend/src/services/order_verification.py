"""
Proof of identity before private order details are shared.

An order number and an email address are not secrets. Email conversations are
proven by delivery (the reply goes to the sender's own mailbox). Everyone else
must enter a one-time code sent to the address on the order.
"""
import asyncio
import hashlib
import hmac
import logging
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from src.lib.supabase_client import supabase_insert, supabase_select, supabase_update

logger = logging.getLogger(__name__)

TABLE = "chat_verifications"
CODE_TTL = timedelta(minutes=10)
SESSION_TTL = timedelta(minutes=30)
MAX_ATTEMPTS = 5
MAX_CODES_PER_HOUR_PER_CHAT = 3
MAX_CODES_PER_HOUR_PER_EMAIL = 5

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_ORDER = re.compile(r"#\s?(\d{3,8})\b|\border\b\D{0,20}?(\d{3,8})\b", re.IGNORECASE)
_CODE = re.compile(r"^\D{0,20}?(\d{6})\W*$")


def identity_email(customer_info: Dict[str, Any]) -> str:
    """The only address order data may be released to, or "" when unproven."""
    verified = customer_info.get("verified_email")
    if verified:
        return verified
    # Every live caller names its channel; an unnamed one is the email pipeline.
    if (customer_info.get("channel") or "email").lower() == "email":
        return customer_info.get("email") or ""
    return ""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _time(value: Optional[str]) -> Optional[datetime]:
    return datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None


def _hash(ticket_id: str, code: str) -> str:
    from src.services.shopify_service import _get_encryption_secret
    return hmac.new(_get_encryption_secret().encode(), f"{ticket_id}:{code}".encode(), hashlib.sha256).hexdigest()


def _rows(**filters) -> list:
    rows = supabase_select(TABLE, {k: f"eq.{v}" for k, v in filters.items()}) or []
    return sorted(rows, key=lambda r: r.get("created_at") or "", reverse=True)


def verified_email(ticket_id: str, brand_id: str) -> Optional[str]:
    for row in _rows(ticket_id=ticket_id, brand_id=brand_id):
        until = _time(row.get("verified_until"))
        if until and until > _now():
            return row.get("email")
    return None


def _order_matches(brand: dict, order_number: str, email: str):
    """Synchronous Shopify check; True only when the order carries this email."""
    from src.services import shopify_graphql
    from src.services.shopify_tokens import access_token_for

    orders = shopify_graphql.call(
        brand.get("shopify_domain"), access_token_for(brand), "GET", "orders.json",
        {"name": order_number, "limit": 1})["orders"]
    return bool(orders) and (orders[0].get("email") or "").strip().lower() == email


def _request_code(ticket_id: str, brand: dict, email: str, order_number: str) -> str:
    from src.services import system_email_service

    hour_ago = _now() - timedelta(hours=1)
    recent = lambda rows: [r for r in rows if (_time(r.get("created_at")) or hour_ago) > hour_ago]
    if (len(recent(_rows(ticket_id=ticket_id))) >= MAX_CODES_PER_HOUR_PER_CHAT
            or len(recent(_rows(email=email, brand_id=brand["id"]))) >= MAX_CODES_PER_HOUR_PER_EMAIL):
        return ("I've already sent several codes. Please wait an hour, or email us from the "
                "address you used for the order and we'll help you there.")

    code = f"{secrets.randbelow(1_000_000):06d}"
    supabase_insert(TABLE, {
        "ticket_id": ticket_id, "brand_id": brand["id"], "email": email, "order_number": order_number,
        "code_hash": _hash(ticket_id, code), "expires_at": (_now() + CODE_TTL).isoformat(),
        "attempts": 0, "created_at": _now().isoformat(),
    })
    # The reply is the same whether or not the pair matched, so nobody can use
    # this chat to find out who ordered what.
    if _order_matches(brand, order_number, email):
        if not system_email_service.send_order_verification_code(email, code, brand.get("name") or "the store"):
            return ("I can't send a verification code right now. Please email us from the address "
                    "you used for the order and we'll help you there.")
    return (f"To protect your order details, I've sent a 6-digit code to that address if it matches "
            f"order #{order_number}. Type the code here to continue. It expires in 10 minutes.")


def _confirm(ticket_id: str, row: dict, code: str) -> bool:
    attempts = int(row.get("attempts") or 0)
    expires = _time(row.get("expires_at"))
    if attempts >= MAX_ATTEMPTS or not expires or expires < _now():
        return False
    # Count the attempt first, conditionally, so parallel guesses cannot share one.
    if not supabase_update(TABLE, {"id": f"eq.{row['id']}", "attempts": f"eq.{attempts}"},
                           {"attempts": attempts + 1}):
        return False
    if not hmac.compare_digest(row.get("code_hash") or "", _hash(ticket_id, code)):
        return False
    supabase_update(TABLE, {"id": f"eq.{row['id']}"}, {
        "verified_until": (_now() + SESSION_TTL).isoformat(), "expires_at": _now().isoformat()})
    return True


def _handle(ticket: dict, brand: dict, message: str, form_email: Optional[str]) -> Dict[str, Any]:
    ticket_id, brand_id = str(ticket["id"]), brand["id"]
    code = _CODE.match(message.strip())
    if code:
        pending = next((r for r in _rows(ticket_id=ticket_id, brand_id=brand_id)
                        if not r.get("verified_until")), None)
        if pending:
            if _confirm(ticket_id, pending, code.group(1)):
                return {"email": pending["email"], "order_number": pending["order_number"]}
            return {"reply": "That code didn't work or has expired. Check the latest email, or send "
                             "your order number again for a new code."}

    email = verified_email(ticket_id, brand_id)
    if email:
        return {"email": email}

    typed_email = _EMAIL.search(message)
    typed_order = _ORDER.search(message) or re.match(r"^\s*(\d{3,5})\s*$", message)
    if not (typed_email or typed_order):
        return {}
    messages = ticket.get("messages") if isinstance(ticket.get("messages"), list) else []
    earlier = " ".join(str(m.get("body", "")) for m in messages if m.get("direction") == "inbound")
    address = typed_email.group(0) if typed_email else (
        form_email or ticket.get("customer_email") or next(iter(_EMAIL.findall(earlier)[::-1]), None))
    order = typed_order or next(iter(list(_ORDER.finditer(earlier))[::-1]), None)
    if not (address and order and brand.get("shopify_domain")):
        return {}
    number = next(g for g in order.groups() if g)
    return {"reply": _request_code(ticket_id, brand, address.strip().lower(), number)}


async def handle(ticket: dict, brand: dict, message: str, form_email: Optional[str] = None) -> Dict[str, Any]:
    """Returns {"reply": ...} to answer without the AI, or {"email": ...} once proven.
    Any failure leaves the visitor unverified."""
    try:
        return await asyncio.to_thread(_handle, ticket, brand, message, form_email)
    except Exception as error:
        logger.error(f"[Verification] Check failed; error_type={type(error).__name__}")
        return {}
