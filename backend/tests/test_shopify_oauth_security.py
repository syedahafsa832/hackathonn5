import base64, hashlib, hmac, os, sys
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("SUPABASE_URL", "http://localhost")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "test")

from src.lib.shop_domain import normalize_shop_domain  # noqa: E402
from src.services import shopify_oauth, shopify_tokens  # noqa: E402
from src.api.routes import shopify_auth  # noqa: E402
from src.api.routes.webhooks import shopify as webhooks  # noqa: E402

SECRET = "app-secret"


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setenv("SECRET_KEY", "k")
    monkeypatch.setenv("SHOPIFY_CLIENT_ID", "cid")
    monkeypatch.setenv("SHOPIFY_CLIENT_SECRET", SECRET)


@pytest.mark.parametrize("bad", [
    "evil.com", "evil.com/x", "evil.com#", "evil.com?a=1", "a@evil.com",
    "shop.myshopify.com.evil.com", "evil.com/shop.myshopify.com", "a.b.myshopify.com",
    "shop.myshopify.com:443", "shop\n.myshopify.com", "-x", "",
])
def test_rejects_hostile_shop_domains(bad):
    with pytest.raises(ValueError):
        normalize_shop_domain(bad)


def test_accepts_real_forms():
    for value in ("mybrand", "MyBrand.myshopify.com", "https://mybrand.myshopify.com/"):
        assert normalize_shop_domain(value) == "mybrand.myshopify.com"


def _signed(params, secret=SECRET):
    message = "&".join(f"{k}={v}" for k, v in sorted(params.items()))
    return {**params, "hmac": hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()}


def _call(params, consume=True):
    app = FastAPI()
    app.include_router(shopify_auth.router)
    http = MagicMock()
    with patch.object(shopify_oauth, "consume_state", return_value=consume), \
         patch("httpx.AsyncClient", http):
        resp = TestClient(app).get("/shopify/oauth/callback", params=params, follow_redirects=False)
    return resp, http


def _params(shop="mybrand.myshopify.com"):
    return {"code": "c", "shop": shop, "state": shopify_oauth.sign_state("b1", "mybrand.myshopify.com")}


@pytest.mark.parametrize("params,consume", [
    (lambda: _params(), True),                                   # unsigned
    (lambda: _signed(_params(), "wrong"), True),                 # forged
    (lambda: _signed(_params("evil.com")), True),                # other host
    (lambda: _signed(_params()), False),                         # replayed state
])
def test_secret_is_never_sent_for_a_bad_callback(params, consume):
    resp, http = _call(params(), consume)
    assert "shopify_error=invalid_state" in resp.headers["location"]
    http.assert_not_called()


def test_state_without_secret_key_is_refused(monkeypatch):
    monkeypatch.delenv("SECRET_KEY")
    monkeypatch.delenv("JWT_SECRET", raising=False)
    with pytest.raises(ValueError):
        shopify_oauth.sign_state("b", "mybrand.myshopify.com")


def _brand(minutes):
    return {
        "id": "b1", "shopify_domain": "mybrand.myshopify.com",
        "shopify_access_token": shopify_tokens._crypto.encrypt_token("old"),
        "shopify_refresh_token": shopify_tokens._crypto.encrypt_token("r1"),
        "shopify_token_expires_at": (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat(),
    }


def test_fresh_token_is_not_refreshed():
    with patch("requests.post") as post:
        assert shopify_tokens.access_token_for(_brand(30)) == "old"
    post.assert_not_called()


def test_expired_token_is_refreshed_and_rotation_saved():
    brand = _brand(-1)
    ok = MagicMock(status_code=200)
    ok.json.return_value = {"access_token": "new", "refresh_token": "r2", "expires_in": 3600}
    with patch.object(shopify_tokens, "supabase_select", return_value=[brand]), \
         patch.object(shopify_tokens, "supabase_update") as update, \
         patch("requests.post", return_value=ok) as post:
        assert shopify_tokens.access_token_for(brand) == "new"
    assert post.call_args[0][0] == "https://mybrand.myshopify.com/admin/oauth/access_token"
    assert shopify_tokens._crypto.decrypt_token(update.call_args[0][2]["shopify_refresh_token"]) == "r2"


def test_revoked_refresh_token_marks_store_disconnected():
    brand = _brand(-1)
    with patch.object(shopify_tokens, "supabase_select", return_value=[brand]), \
         patch.object(shopify_tokens, "supabase_update") as update, \
         patch("requests.post", return_value=MagicMock(status_code=401)):
        assert shopify_tokens.access_token_for(brand) == ""
    assert update.call_args[0][2] == {"shopify_connected": False}


def _webhook(topic, secret=SECRET, shop="mybrand.myshopify.com"):
    app = FastAPI()
    app.include_router(webhooks.router, prefix="/api/webhooks")
    body = b'{"shop_domain":"mybrand.myshopify.com"}'
    sig = base64.b64encode(hmac.new(secret.encode(), body, hashlib.sha256).digest()).decode()
    with patch.object(webhooks, "supabase_update") as update, \
         patch.object(webhooks, "supabase_insert") as insert, \
         patch.object(webhooks, "supabase_select", return_value=[]):
        resp = TestClient(app).post("/api/webhooks/shopify/compliance", content=body, headers={
            "X-Shopify-Hmac-Sha256": sig, "X-Shopify-Topic": topic,
            "X-Shopify-Shop-Domain": shop, "X-Shopify-Webhook-Id": "w1"})
    return resp, update, insert


def test_uninstall_erases_tokens():
    resp, update, insert = _webhook("app/uninstalled")
    assert resp.status_code == 200
    assert update.call_args[0][2]["shopify_access_token"] is None
    insert.assert_not_called()


@pytest.mark.parametrize("topic", ["customers/data_request", "customers/redact", "shop/redact"])
def test_privacy_requests_are_recorded(topic):
    resp, _, insert = _webhook(topic)
    assert resp.status_code == 200
    assert insert.call_args[0][1]["topic"] == topic


def test_forged_compliance_webhook_is_rejected():
    resp, update, insert = _webhook("shop/redact", secret="wrong")
    assert resp.status_code == 401
    update.assert_not_called()
    insert.assert_not_called()


def test_previous_secret_is_accepted_only_during_rotation(monkeypatch):
    body = b"{}"
    old = base64.b64encode(hmac.new(b"old-secret", body, hashlib.sha256).digest()).decode()
    assert not webhooks._verify_app_webhook(body, old)
    monkeypatch.setenv("SHOPIFY_CLIENT_SECRET_PREVIOUS", "old-secret")
    assert webhooks._verify_app_webhook(body, old)
    params = [("shop", "mybrand.myshopify.com")]
    sig = hmac.new(b"old-secret", b"shop=mybrand.myshopify.com", hashlib.sha256).hexdigest()
    assert shopify_oauth.verify_callback_hmac(params + [("hmac", sig)], SECRET)


def test_refresh_all_skips_legacy_tokens_and_reports_failures():
    rows = [{"id": "a", "shopify_refresh_token": "r"}, {"id": "b", "shopify_refresh_token": "r"}, {"id": "c"}]
    with patch.object(shopify_tokens, "supabase_select", return_value=rows), \
         patch.object(shopify_tokens, "_refresh", side_effect=["token", ""]) as refresh:
        assert shopify_tokens.refresh_all() == (1, ["b"])
    assert refresh.call_count == 2

