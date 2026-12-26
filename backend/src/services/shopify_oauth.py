"""
Shopify OAuth State Signing
===========================
Mirrors brand_gmail_service.py's HMAC-signed-state pattern exactly — the
state parameter carries brand_id + the requested shop domain through
Shopify's redirect so the callback (which has no user-auth context, Shopify
drives that request) can verify which brand initiated the connection
without trusting anything client-supplied.
"""
import os
import re
import json
import base64
import hmac
import hashlib
import time
import logging
from typing import Optional
import secrets
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

from src.lib.shop_domain import normalize_shop_domain  # noqa: F401  (re-exported)

logger = logging.getLogger(__name__)

_STATE_TTL = 600  # 10-minute OAuth window, same as the Gmail flow
_VALID_RETURN_TO = {"onboarding", "settings"}  # allowlist — return_to feeds a redirect URL


def _state_key() -> bytes:
    key = os.getenv("SECRET_KEY") or os.getenv("JWT_SECRET")
    if not key:
        raise ValueError("SECRET_KEY is not configured")
    return key.encode()


def sign_state(brand_id: str, shop_domain: str, return_to: str = "onboarding") -> str:
    """HMAC-signed state token: base64(payload).signature — tampering is detectable,
    so the callback never has to trust a bare brand_id/shop from the query string.
    return_to tells the callback which dashboard page to redirect back to
    (Settings' Shopify tab and onboarding both start this same flow)."""
    if return_to not in _VALID_RETURN_TO:
        return_to = "onboarding"
    payload = json.dumps({
        "brand_id": brand_id,
        "shop": shop_domain,
        "return_to": return_to,
        "exp": int(time.time()) + _STATE_TTL,
        "nonce": secrets.token_urlsafe(18),
    }).encode()
    sig = hmac.new(_state_key(), payload, hashlib.sha256).hexdigest()
    b64 = base64.urlsafe_b64encode(payload).decode().rstrip("=")
    return f"{b64}.{sig}"


def verify_state(state: str) -> Optional[dict]:
    """Verify a signed state token. Returns {"brand_id", "shop", "return_to"}
    or None if invalid, expired, or tampered with."""
    try:
        b64, sig = state.rsplit(".", 1)
        pad = 4 - len(b64) % 4
        if pad != 4:
            b64 += "=" * pad
        payload = base64.urlsafe_b64decode(b64.encode())
        expected = hmac.new(_state_key(), payload, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            logger.warning("[ShopifyOAuth] State signature mismatch — possible tampering")
            return None
        data = json.loads(payload)
        if data.get("exp", 0) < int(time.time()):
            logger.warning("[ShopifyOAuth] State expired")
            return None
        return_to = data.get("return_to") or "onboarding"
        if return_to not in _VALID_RETURN_TO:
            return_to = "onboarding"
        return {"brand_id": data.get("brand_id"), "shop": data.get("shop"), "return_to": return_to, "nonce": data.get("nonce")}
    except Exception as e:
        logger.warning(f"[ShopifyOAuth] State verification error: {e}")
        return None


def callback_uri() -> str:
    base = os.getenv("API_BASE_URL", "http://localhost:8001")
    return f"{base}/shopify/oauth/callback"


def remember_state(state: str) -> None:
    """Persist the state's nonce so the callback can use it exactly once."""
    from src.lib.supabase_client import supabase_insert
    data = verify_state(state)
    supabase_insert("shopify_oauth_states", {
        "nonce": data["nonce"],
        "brand_id": data["brand_id"],
        "shop": data["shop"],
        "expires_at": (datetime.now(timezone.utc) + timedelta(seconds=_STATE_TTL)).isoformat(),
    })


def consume_state(nonce: str) -> bool:
    """Atomically mark a nonce used. False if unknown, already used, or the
    database cannot be reached (fail closed)."""
    from src.lib.supabase_client import supabase_update
    if not nonce:
        return False
    try:
        return bool(supabase_update(
            "shopify_oauth_states",
            {"nonce": f"eq.{nonce}", "used_at": "is.null"},
            {"used_at": datetime.now(timezone.utc).isoformat()},
        ))
    except Exception:
        return False


def signing_secrets(current: str) -> list:
    """The current secret, plus the previous one while a rotation is in progress.
    Shopify keeps signing with the oldest unrevoked secret until it is revoked."""
    return [s for s in (current, os.getenv("SHOPIFY_CLIENT_SECRET_PREVIOUS")) if s]


def verify_callback_hmac(params: list, client_secret: str) -> bool:
    """Shopify signs every callback query string with the app's client secret."""
    received = next((v for k, v in params if k == "hmac"), None)
    if not received or not client_secret:
        return False
    message = "&".join(f"{k}={v}" for k, v in sorted(params) if k not in ("hmac", "signature"))
    return any(
        hmac.compare_digest(hmac.new(s.encode(), message.encode(), hashlib.sha256).hexdigest().encode(), received.encode())
        for s in signing_secrets(client_secret)
    )


_NEEDED_SCOPES = ("read_products,read_inventory,read_content,read_legal_policies,"
                  "read_orders,write_orders,write_draft_orders")


def default_scopes() -> str:
    """What tResolv needs, plus any extra Admin scopes in SHOPIFY_SCOPES. An old
    env value can therefore never drop a needed scope. customer_* scopes belong
    to the Customer Account API, which tResolv does not use."""
    extra = os.getenv("SHOPIFY_SCOPES", "")
    wanted = [s.strip() for s in f"{_NEEDED_SCOPES},{extra}".split(",")]
    return ",".join(dict.fromkeys(s for s in wanted if s and not s.startswith("customer_")))


def get_authorize_url(brand_id: str, shop: str, return_to: str = "onboarding") -> str:
    """Build the Shopify OAuth authorization URL a merchant is redirected to."""
    client_id = os.getenv("SHOPIFY_CLIENT_ID")
    if not client_id:
        raise ValueError("SHOPIFY_CLIENT_ID is not configured")
    shop_domain = normalize_shop_domain(shop)
    state = sign_state(brand_id, shop_domain, return_to)
    remember_state(state)
    query = urlencode({
        "client_id": client_id,
        "scope": default_scopes(),
        "redirect_uri": callback_uri(),
        "state": state,
    })
    return f"https://{shop_domain}/admin/oauth/authorize?{query}"
