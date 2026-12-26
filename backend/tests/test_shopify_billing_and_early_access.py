import os, sys
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("SUPABASE_URL", "http://localhost")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "test")

from src.api.routes import early_access  # noqa: E402
from src.services import billing_service, plan_service, preview_service, shopify_billing  # noqa: E402


def test_pricing():
    p = plan_service.PLAN_LIMITS
    assert (p["holiday"]["price_monthly"], p["holiday"]["conversations_per_month"]) == (9, 50)
    assert (p["starter"]["price_monthly"], p["starter"]["conversations_per_month"]) == (19, 100)
    assert (p["growth"]["price_monthly"], p["growth"]["conversations_per_month"]) == (39, 300)
    assert p["enterprise"]["price_monthly"] is None
    assert p["trial"]["ai_replies_total"] == 25


def test_live_paddle_is_off_without_a_written_exception(monkeypatch):
    monkeypatch.setattr(billing_service, "is_configured", lambda: True)
    monkeypatch.setattr(billing_service, "environment", lambda: "live")
    monkeypatch.delenv("PADDLE_SHOPIFY_EXCEPTION", raising=False)
    assert billing_service.may_checkout("a@b.co") is False


def _sync(sub, tenant):
    with patch.object(shopify_billing, "supabase_select", side_effect=[[{"id": "b"}], [tenant]]), \
         patch.object(shopify_billing, "supabase_update") as update, \
         patch.object(shopify_billing, "active_subscription", return_value=sub):
        return shopify_billing.sync("t1"), update


def test_subscription_activates_the_plan():
    result, update = _sync({"plan": "holiday", "currentPeriodEnd": "2027-01-25T00:00:00Z"}, {})
    assert result["plan"] == "holiday"
    assert update.call_args[0][2]["billing_provider"] == "shopify"


def test_cancellation_ends_shopify_access_only():
    _, update = _sync(None, {"billing_provider": "shopify"})
    assert update.call_args[0][2]["plan"] == "free"
    _, update = _sync(None, {"billing_provider": None})
    update.assert_not_called()


def test_test_charges_need_explicit_opt_in(monkeypatch):
    monkeypatch.delenv("SHOPIFY_BILLING_ALLOW_TEST", raising=False)
    body = {"data": {"currentAppInstallation": {"activeSubscriptions": [
        {"name": "Holiday", "status": "ACTIVE", "test": True}]}}}
    with patch.object(shopify_billing, "access_token_for", return_value="t"), \
         patch.object(shopify_billing.ShopifyClient, "_request_sync", return_value=body):
        brand = {"shopify_domain": "a.myshopify.com"}
        assert shopify_billing.active_subscription(brand) is None
        monkeypatch.setenv("SHOPIFY_BILLING_ALLOW_TEST", "true")
        assert shopify_billing.active_subscription(brand)["plan"] == "holiday"


def _apply(payload, quota=True):
    app = FastAPI()
    app.include_router(early_access.router, prefix="/api/v2")
    with patch.object(preview_service, "_take", return_value=quota), \
         patch.object(early_access, "supabase_select", return_value=[]), \
         patch.object(early_access, "supabase_insert") as insert:
        resp = TestClient(app).post("/api/v2/preview/early-access", json=payload)
    return resp, insert


APPLICATION = {"name": "Sam", "email": "Sam@Example.com", "store_url": "shop.example"}


def test_application_is_saved():
    resp, insert = _apply(APPLICATION)
    assert resp.status_code == 200
    assert insert.call_args[0][1]["email"] == "sam@example.com"


def test_honeypot_and_rate_limit():
    resp, insert = _apply({**APPLICATION, "website": "spam"})
    assert resp.status_code == 200
    insert.assert_not_called()
    resp, insert = _apply(APPLICATION, quota=False)
    assert resp.status_code == 429
    insert.assert_not_called()
