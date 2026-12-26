"""
Expiring offline access tokens
==============================
Shopify access tokens last one hour and come with a 90-day refresh token that
is replaced on every use. Call access_token_for(brand) instead of decrypting
brands.shopify_access_token directly; it refreshes when needed.

Legacy and manually pasted tokens have no refresh token and are returned as is.
"""
import logging
import os
import threading
from datetime import datetime, timedelta, timezone
from typing import Optional

import requests

from src.lib.shop_domain import normalize_shop_domain
from src.lib.supabase_client import supabase_select, supabase_update
from src.services import shopify_service as _crypto  # looked up per call, so it can be patched

logger = logging.getLogger(__name__)

_REFRESH_MARGIN = timedelta(minutes=5)
_locks: dict = {}
_locks_guard = threading.Lock()


def token_fields(payload: dict) -> dict:
    """brands columns for a Shopify token response. Every column is always set,
    so a reconnect never leaves a stale refresh token behind."""
    now = datetime.now(timezone.utc)

    def at(seconds):
        return (now + timedelta(seconds=int(seconds))).isoformat() if seconds else None

    refresh = payload.get("refresh_token")
    return {
        "shopify_access_token": _crypto.encrypt_token(payload["access_token"]),
        "shopify_refresh_token": _crypto.encrypt_token(refresh) if refresh else None,
        "shopify_token_expires_at": at(payload.get("expires_in")),
        "shopify_refresh_expires_at": at(payload.get("refresh_token_expires_in")),
    }


def _fresh(brand: dict) -> bool:
    raw = brand.get("shopify_token_expires_at")
    if not raw or not brand.get("shopify_refresh_token"):
        return True  # non-expiring token
    expires = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    return expires - _REFRESH_MARGIN > datetime.now(timezone.utc)


def _decrypted(brand: dict) -> str:
    raw = brand.get("shopify_access_token")
    return _crypto.decrypt_token(raw) if raw else ""


def access_token_for(brand: Optional[dict]) -> str:
    """A usable access token for this brand, or "" if the store must be reconnected."""
    if not brand:
        return ""
    if _fresh(brand):
        return _decrypted(brand)

    brand_id = brand["id"]
    with _locks_guard:
        lock = _locks.setdefault(brand_id, threading.Lock())
    with lock:
        current = (supabase_select("brands", {"id": f"eq.{brand_id}"}) or [brand])[0]
        if _fresh(current):
            return _decrypted(current)
        return _refresh(current)


def refresh_all() -> tuple:
    """Refresh every connected store now, e.g. before revoking an old client
    secret. Returns (refreshed, failed_brand_ids)."""
    refreshed, failed = 0, []
    for brand in supabase_select("brands", {"shopify_connected": "eq.true"}) or []:
        if not brand.get("shopify_refresh_token"):
            continue  # legacy token: the merchant has to reconnect
        if _refresh(brand):
            refreshed += 1
        else:
            failed.append(brand["id"])
    return refreshed, failed


def _refresh(brand: dict) -> str:
    brand_id = brand["id"]
    old_refresh = brand["shopify_refresh_token"]
    try:
        shop = normalize_shop_domain(brand.get("shopify_domain"))
        resp = requests.post(
            f"https://{shop}/admin/oauth/access_token",
            data={
                "client_id": os.getenv("SHOPIFY_CLIENT_ID"),
                "client_secret": os.getenv("SHOPIFY_CLIENT_SECRET"),
                "grant_type": "refresh_token",
                "refresh_token": _crypto.decrypt_token(old_refresh),
            },
            headers={"Accept": "application/json"},
            timeout=15,
            allow_redirects=False,
        )
        if resp.status_code == 200:
            fields = token_fields(resp.json())
            # Conditional on the old refresh token so a slower process
            # cannot overwrite a newer rotation.
            supabase_update("brands", {"id": f"eq.{brand_id}", "shopify_refresh_token": f"eq.{old_refresh}"}, fields)
            return resp.json()["access_token"]
        logger.warning(f"[ShopifyTokens] Refresh rejected; status_code={resp.status_code}")
        current = (supabase_select("brands", {"id": f"eq.{brand_id}"}) or [brand])[0]
        if current.get("shopify_refresh_token") != old_refresh:
            return _decrypted(current)  # another process rotated it first
        if resp.status_code in (400, 401, 403):
            supabase_update("brands", {"id": f"eq.{brand_id}"}, {"shopify_connected": False})
    except Exception as e:
        logger.error(f"[ShopifyTokens] Refresh failed; error_type={type(e).__name__}")
    return ""
