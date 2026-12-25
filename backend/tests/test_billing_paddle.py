"""Paddle subscription lifecycle against an in-memory database and Paddle API."""
import hashlib
import hmac
import json
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from src.services import billing_service as bs, plan_service

NOW = datetime.now(timezone.utc)
ISO = lambda days: (NOW + timedelta(days=days)).isoformat()
SECRET = "test-webhook-secret"


class World:
    """Fake tables plus the state Paddle would report."""

    def __init__(self):
        self.tables = {
            "tenants": [{"id": "t1", "email": "m@example.com", "plan": "trial"},
                        {"id": "t2", "email": "other@example.com", "plan": "trial"}],
            "billing_checkouts": [], "paddle_events": [],
        }
        self.sub = {"id": "sub_1", "customer_id": "ctm_1", "status": "active", "scheduled_change": None,
                    "current_billing_period": {"starts_at": ISO(-1), "ends_at": ISO(29)},
                    "items": [{"price": {"id": "pri_holiday"}}]}
        self.transactions = [{"id": "txn_1"}]
        self.adjustments = []
        self.calls = []

    def match(self, table, params):
        rows = self.tables[table]
        for key, cond in params.items():
            if cond.startswith("eq."):
                rows = [r for r in rows if str(r.get(key)) == cond[3:]]
            elif cond.startswith("in."):
                rows = [r for r in rows if str(r.get(key)) in cond[4:-1].split(",")]
        return rows

    def select(self, table, params):
        return [dict(r) for r in self.match(table, params)]

    def insert(self, table, row):
        key = "event_id" if table == "paddle_events" else "transaction_id"
        if any(r[key] == row[key] for r in self.tables[table]):
            raise Exception("409 Conflict")
        self.tables[table].append(dict(row))

    def update(self, table, match, data):
        for row in self.match(table, match):
            row.update(data)

    def paddle(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs.get("json")))
        if method == "POST" and path == "/transactions":
            return {"id": "txn_1", "checkout": {"url": "https://app.example/pay?_ptxn=txn_1"}}
        if path.startswith("/transactions"):
            return self.transactions
        if path.startswith("/adjustments"):
            return self.adjustments
        if path.endswith("/portal-sessions"):
            return {"urls": {"general": {"overview": "https://portal.example"}}}
        if path.endswith("/cancel"):
            self.sub["status"] = "canceled"
        return self.sub

    @property
    def tenant(self):
        return self.tables["tenants"][0]


@pytest.fixture
def world(monkeypatch):
    w = World()
    for name, value in {
        "PADDLE_ENV": "sandbox", "PADDLE_SANDBOX_API_KEY": "pdl_sdbx_apikey_x",
        "PADDLE_SANDBOX_CLIENT_TOKEN": "test_x", "PADDLE_SANDBOX_WEBHOOK_SECRET": SECRET,
        "PADDLE_SANDBOX_PRICE_HOLIDAY": "pri_holiday", "PADDLE_SANDBOX_PRICE_STARTER": "pri_starter",
        "PADDLE_SANDBOX_TESTERS": "m@example.com", "HOLIDAY_OFFER_ENABLED": "true",
        "HOLIDAY_OFFER_ENDS_AT": "", "PADDLE_SANDBOX_OPEN": "",
    }.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(bs, "_select", w.select)
    monkeypatch.setattr(bs, "_paddle", w.paddle)
    monkeypatch.setattr(bs, "_alert_admin", lambda *a: None)
    monkeypatch.setattr(bs.db, "supabase_insert", w.insert)
    monkeypatch.setattr(bs.db, "supabase_update", w.update)
    return w


def event(event_type, data, event_id=None):
    return {"event_id": event_id or f"evt_{uuid.uuid4().hex}", "event_type": event_type,
            "occurred_at": NOW.isoformat(), "data": data}


def subscribe(world):
    bs.create_checkout("t1", "m@example.com", "holiday")
    bs.handle_event(event("transaction.completed", {"id": "txn_1", "subscription_id": "sub_1"}))


def has_access(world):
    return (world.tenant["plan"] == "holiday"
            and plan_service.get_paid_plan_expiry(world.tenant) > datetime.now(timezone.utc))


def test_checkout_alone_grants_nothing(world):
    result = bs.create_checkout("t1", "m@example.com", "holiday")
    assert result["transaction_id"] == "txn_1"
    assert world.tenant["plan"] == "trial"


def test_completed_payment_activates_the_plan_for_the_billing_period(world):
    subscribe(world)
    assert has_access(world)
    assert world.tenant["paddle_subscription_id"] == "sub_1"
    assert world.tables["tenants"][1]["plan"] == "trial"  # other merchant untouched


def test_payment_we_did_not_create_is_ignored(world):
    outcome = bs.handle_event(event("subscription.created", {"id": "sub_1", "transaction_id": "txn_forged",
                                                             "custom_data": {"tenant_id": "t2"}}))
    assert outcome == "unknown_subscription"
    assert {t["plan"] for t in world.tables["tenants"]} == {"trial"}


def test_duplicate_event_is_processed_once(world):
    bs.create_checkout("t1", "m@example.com", "holiday")
    ev = event("transaction.completed", {"id": "txn_1", "subscription_id": "sub_1"}, "evt_same")
    assert bs.handle_event(ev) == "synced"
    assert bs.handle_event(ev) == "duplicate"


def test_failed_processing_is_not_marked_done(world, monkeypatch):
    bs.create_checkout("t1", "m@example.com", "holiday")
    monkeypatch.setattr(bs, "_paddle", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("down")))
    with pytest.raises(RuntimeError):
        bs.handle_event(event("subscription.created", {"id": "sub_1", "transaction_id": "txn_1"}, "evt_x"))
    assert world.tables["paddle_events"] == []


def test_updated_before_created_still_links_the_account(world):
    bs.create_checkout("t1", "m@example.com", "holiday")
    assert bs.handle_event(event("subscription.updated", {"id": "sub_1"})) == "synced"
    assert has_access(world)


def test_late_old_event_cannot_revive_a_canceled_subscription(world):
    subscribe(world)
    world.sub.update(status="canceled", current_billing_period=None)
    bs.handle_event(event("subscription.canceled", {"id": "sub_1"}))
    bs.handle_event(event("subscription.activated", {"id": "sub_1", "status": "active"}))
    assert world.tenant["plan"] == "free"


def test_renewal_moves_the_period_forward(world):
    subscribe(world)
    world.sub["current_billing_period"] = {"starts_at": ISO(29), "ends_at": ISO(59)}
    bs.handle_event(event("transaction.completed", {"id": "txn_2", "subscription_id": "sub_1"}))
    assert plan_service._parse_dt(world.tenant["billing_period_start"]) > NOW + timedelta(days=28)


def test_cancel_at_period_end_keeps_access_until_then(world):
    subscribe(world)
    world.sub["scheduled_change"] = {"action": "cancel", "effective_at": ISO(29)}
    bs.handle_event(event("subscription.updated", {"id": "sub_1"}))
    assert has_access(world)
    assert plan_service.get_paid_plan_expiry(world.tenant) <= NOW + timedelta(days=29, seconds=1)


@pytest.mark.parametrize("started,allowed", [(-2, True), (-8, False)])
def test_failed_payment_gets_seven_days(world, started, allowed):
    subscribe(world)
    world.sub.update(status="past_due", current_billing_period={"starts_at": ISO(started), "ends_at": ISO(started + 30)})
    bs.handle_event(event("subscription.past_due", {"id": "sub_1"}))
    assert has_access(world) is allowed


def test_expired_access_is_downgraded_even_if_a_webhook_is_missed(world, monkeypatch):
    subscribe(world)
    world.tenant["paid_until"] = ISO(-1)
    monkeypatch.setattr(plan_service, "supabase_update", world.update)
    assert plan_service._resolve_plan(world.tenant) == "free"


def adjust(world, action, kind="full", status="approved", txn="txn_1"):
    world.adjustments.append({"action": action, "type": kind, "status": status})
    return bs.handle_event(event("adjustment.created", {"subscription_id": "sub_1", "transaction_id": txn}))


@pytest.mark.parametrize("action,kind,status,held", [
    ("refund", "full", "approved", True),
    ("refund", "partial", "approved", False),
    ("refund", "full", "pending_approval", False),
    ("chargeback", "full", "approved", True),
])
def test_refunds_and_chargebacks(world, action, kind, status, held):
    subscribe(world)
    adjust(world, action, kind, status)
    assert has_access(world) is not held
    assert any(path.endswith("/cancel") for _, path, _ in world.calls) is held


def test_refunding_an_older_month_keeps_access(world):
    subscribe(world)
    world.transactions = [{"id": "txn_9"}]
    adjust(world, "refund", txn="txn_1")
    assert has_access(world)


def test_reversed_chargeback_restores_the_paid_period(world):
    subscribe(world)
    adjust(world, "chargeback")
    adjust(world, "chargeback_reverse")
    assert has_access(world)
    bs.handle_event(event("subscription.canceled", {"id": "sub_1"}))
    assert has_access(world)


def test_new_purchase_after_a_refund_restores_access(world):
    subscribe(world)
    adjust(world, "refund")
    world.sub = {**world.sub, "id": "sub_2", "status": "active"}
    world.tables["billing_checkouts"].append(
        {"transaction_id": "txn_5", "tenant_id": "t1", "plan": "holiday", "environment": "sandbox"})
    bs.handle_event(event("transaction.completed", {"id": "txn_5", "subscription_id": "sub_2"}))
    assert has_access(world)


def test_second_subscription_is_refused(world):
    subscribe(world)
    with pytest.raises(bs.BillingError):
        bs.create_checkout("t1", "m@example.com", "starter")


def test_sandbox_checkout_is_limited_to_testers(world):
    with pytest.raises(bs.BillingError):
        bs.create_checkout("t2", "other@example.com", "holiday")


@pytest.mark.parametrize("enabled,ends,open_", [("true", "", True), ("true", "2000-01-01T00:00:00Z", False),
                                                ("true", "not-a-date", False), ("false", "", False)])
def test_holiday_enrollment_window(world, monkeypatch, enabled, ends, open_):
    monkeypatch.setenv("HOLIDAY_OFFER_ENABLED", enabled)
    monkeypatch.setenv("HOLIDAY_OFFER_ENDS_AT", ends)
    assert bs.holiday_offer_open() is open_


def test_offer_is_never_announced_from_sandbox(world):
    assert bs.public_offer()["available"] is False


def test_live_needs_its_own_keys_and_explicit_switch(world, monkeypatch):
    monkeypatch.setenv("PADDLE_ENV", "live")
    monkeypatch.setenv("PADDLE_SHOPIFY_EXCEPTION", "true")
    assert bs.is_configured() is False
    monkeypatch.setenv("PADDLE_LIVE_ENABLED", "true")
    assert bs.is_configured() is False  # sandbox values are not reused


def sign(body: bytes, ts=None, secret=SECRET):
    ts = str(int(ts or time.time()))
    return f"ts={ts};h1={hmac.new(secret.encode(), f'{ts}:'.encode() + body, hashlib.sha256).hexdigest()}"


def test_webhook_signature(world):
    from src.api.routes.billing import router
    app = FastAPI()
    app.include_router(router, prefix="/api/v2")
    client = TestClient(app)
    body = json.dumps(event("product.updated", {})).encode()
    post = lambda sig: client.post("/api/v2/billing/webhooks/paddle", content=body,
                                   headers={"Paddle-Signature": sig}).status_code
    assert post(sign(body)) == 200
    assert post(sign(body, secret="wrong")) == 401
    assert post(sign(body, ts=time.time() - 3600)) == 401
    assert post(sign(body + b" ")) == 401
    assert post("") == 401
