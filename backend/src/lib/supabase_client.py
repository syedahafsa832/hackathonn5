"""
Supabase REST API Client — uses requests directly to avoid supabase-py dependency issues.
"""
import os
import logging
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
from typing import Optional, List, Any, Dict
from dotenv import load_dotenv

# Load .env.local for local development, fallback to .env
load_dotenv()
load_dotenv(".local", override=False)  # override=False keeps .env values
logger = logging.getLogger(__name__)

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "") or os.environ.get("SUPABASE_ANON_KEY", "")

if SUPABASE_URL and SUPABASE_KEY:
    logger.info(f"✓ Supabase REST client configured for {SUPABASE_URL}")
else:
    logger.warning("SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set. Supabase is DISABLED.")

# Shared session with retry + connection pooling.
# Retries on SSL errors (connect=3) and transient HTTP failures (502/503/504).
# backoff_factor=0.5 → waits 0s, 0.5s, 1s between attempts.
_retry = Retry(
    total=3,
    connect=3,
    read=3,
    backoff_factor=0.5,
    status_forcelist=[502, 503, 504],
    allowed_methods=["GET", "POST", "PATCH", "DELETE"],
    raise_on_status=False,
)
# pool_maxsize was 10 - far below what this app's actual concurrency needs.
# email_poller.py deliberately processes every fetched email "independently
# (concurrently)" (see its own docstring), and a single poll cycle can carry
# 19+ messages for one brand alone, each making several sequential calls
# through this one shared, module-level session (dedup checks, filter/
# guardian evaluation, ticket create/update, ticket_events inserts...) -
# on top of multiple brands polling concurrently, the FastAPI server's own
# concurrent request handling, and the background workers (retention,
# provider-retry) that also share this session. Confirmed live via
# "Connection pool is full, discarding connection" warnings during a normal
# poll cycle - urllib3 falls back to opening a fresh, unpooled connection
# per excess request rather than reusing one, which is slow at best and,
# under sustained load, a real source of connection failures that several
# call sites in this codebase catch with a bare `except Exception: pass`
# and silently continue past.
_adapter = HTTPAdapter(max_retries=_retry, pool_connections=4, pool_maxsize=50)
_session = requests.Session()
_session.mount("https://", _adapter)
_session.mount("http://", _adapter)


def _headers():
    return {
        "apikey": SUPABASE_KEY,
        "Authorization": f"Bearer {SUPABASE_KEY}",
        "Content-Type": "application/json",
        "Prefer": "return=representation"
    }

def _rest_url(table: str) -> str:
    return f"{SUPABASE_URL}/rest/v1/{table}"

# --- Public API ---

def supabase_select(table: str, params: dict = None) -> list:
    """SELECT from a Supabase table. params are query params like {'status': 'eq.open', 'order': 'created_at.desc'}"""
    try:
        resp = _session.get(_rest_url(table), headers=_headers(), params=params or {})
        status_code = resp.status_code
        if status_code >= 400:
            logger.error(f"Supabase SELECT failed; table={table}; status_code={status_code}; query/body omitted.")
            resp.raise_for_status()
        return resp.json()
    except Exception as e:
        logger.error(f"Supabase SELECT failed; error_type={type(e).__name__}")
        return []

def supabase_insert(table: str, data: dict) -> dict:
    """INSERT a row into a Supabase table. Returns the created row."""
    try:
        resp = _session.post(_rest_url(table), headers=_headers(), json=data)
        if resp.status_code >= 400:
            # 409 Conflict (duplicate key) is a handled race condition — log at WARNING
            level = logger.warning if resp.status_code == 409 else logger.error
            level(f"Supabase INSERT failed; table={table}; status_code={resp.status_code}; response body omitted.")
        resp.raise_for_status()
        result = resp.json()
        return result[0] if isinstance(result, list) else result
    except Exception as e:
        if "409" not in str(e):
            logger.error(f"Supabase INSERT failed; error_type={type(e).__name__}")
        raise e

def supabase_update(table: str, match: dict, data: dict) -> dict:
    """UPDATE rows matching the filter. match is like {'id': 'eq.some-uuid'}"""
    try:
        resp = _session.patch(_rest_url(table), headers=_headers(), params=match, json=data)
        if resp.status_code >= 400:
            level = logger.warning if resp.status_code == 409 else logger.error
            level(f"Supabase UPDATE failed; table={table}; status_code={resp.status_code}; filters/body omitted.")
        resp.raise_for_status()
        result = resp.json()
        if isinstance(result, list):
            return result[0] if len(result) > 0 else {}
        return result
    except Exception as e:
        if "409" not in str(e):
            logger.error(f"Supabase UPDATE failed; error_type={type(e).__name__}")
        raise e

def supabase_rpc(function: str, data: dict) -> Any:
    """Call a Supabase RPC function."""
    try:
        resp = _session.post(f"{SUPABASE_URL}/rest/v1/rpc/{function}", headers=_headers(), json=data)
        resp.raise_for_status()
        return resp.json()
    except Exception as e:
        logger.error(f"Supabase RPC failed; function={function}; error_type={type(e).__name__}")
        return None


def supabase_delete(table: str, match: dict) -> bool:
    """DELETE rows matching the filter. match is like {'id': 'eq.some-uuid'}"""
    try:
        resp = _session.delete(_rest_url(table), headers=_headers(), params=match)
        resp.raise_for_status()
        return True
    except Exception as e:
        logger.error(f"Supabase DELETE failed; table={table}; error_type={type(e).__name__}")
        return False

# --- Settings Helpers ---

def supabase_get_setting(key: str) -> Optional[dict]:
    """Fetch a setting from the settings table."""
    try:
        results = supabase_select("settings", {"key": f"eq.{key}"})
        return results[0]["value"] if results else None
    except Exception as e:
        logger.error(f"Supabase setting read failed; key={key}; error_type={type(e).__name__}")
        return None

def supabase_set_setting(key: str, value: dict):
    """Save a setting to the settings table using UPSERT."""
    try:
        data = {"key": key, "value": value, "updated_at": "now()"}
        # Supabase UPSERT via POST with Prefer: resolution=merge-duplicates or simply PATCH if exists
        # Simplest is to check if exists, then insert or update
        existing = supabase_get_setting(key)
        if existing is not None:
            supabase_update("settings", {"key": f"eq.{key}"}, {"value": value})
        else:
            supabase_insert("settings", data)
        logger.info(f"✓ Setting {key} saved to Supabase.")
    except Exception as e:
        logger.error(f"Supabase setting write failed; key={key}; error_type={type(e).__name__}")

# Keep backward compat
supabase = None
