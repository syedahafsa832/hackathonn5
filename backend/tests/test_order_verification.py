"""Chat visitors prove they own an order's email with a one-time code."""
import asyncio
from unittest.mock import AsyncMock, patch

import pytest

from src.services import order_verification as ov
from src.services.return_actions_integration import return_actions

BRAND = {"id": "brand-1", "name": "Shop", "shopify_domain": "shop.myshopify.com"}


@pytest.fixture
def env(monkeypatch):
    rows, sent = [], []

    def matches(params, row):
        return all(str(row.get(k)) == v[3:] for k, v in params.items())

    def update(table, filters, data):
        hit = [r for r in rows if matches(filters, r)]
        for r in hit:
            r.update(data)
        return hit

    monkeypatch.setattr(ov, "supabase_select", lambda t, p=None: [r for r in rows if matches(p or {}, r)])
    monkeypatch.setattr(ov, "supabase_insert", lambda t, d: rows.append({"id": len(rows) + 1, **d}))
    monkeypatch.setattr(ov, "supabase_update", update)
    monkeypatch.setattr(ov, "_order_matches", lambda brand, order, email: email == "owner@x.com")
    monkeypatch.setattr("src.services.system_email_service.send_order_verification_code",
                        lambda to, code, store: sent.append((to, code)) or True)
    return rows, sent


def say(message, ticket_id="t1", **kw):
    return asyncio.run(ov.handle({"id": ticket_id, "messages": []}, BRAND, message, **kw))


def test_order_number_and_email_alone_reveal_nothing(env):
    rows, sent = env
    reply = say("where is order #1002? my email is owner@x.com")
    assert "6-digit code" in reply["reply"] and "email" not in reply
    assert sent[0][0] == "owner@x.com" and sent[0][1] not in str(rows), "only a hash is stored"


def test_wrong_email_gets_the_same_reply_and_no_code(env):
    _, sent = env
    right = say("order #1002 owner@x.com")["reply"]
    wrong = say("order #1002 other@x.com", ticket_id="t2")["reply"]
    assert right == wrong and [to for to, _ in sent] == ["owner@x.com"]


def test_correct_code_verifies_only_that_chat(env):
    _, sent = env
    say("order #1002 owner@x.com")
    assert say(sent[0][1]) == {"email": "owner@x.com", "order_number": "1002"}
    assert say("thanks") == {"email": "owner@x.com"}
    assert "email" not in say("thanks", ticket_id="t2")


def test_guessing_is_capped(env):
    _, sent = env
    say("order #1002 owner@x.com")
    code = sent[0][1]
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(ov.MAX_ATTEMPTS):
        assert "didn't work" in say(wrong)["reply"]
    assert "didn't work" in say(code)["reply"], "locked even with the right code"


def test_code_requests_are_rate_limited(env):
    _, sent = env
    for _ in range(6):
        reply = say("order #1002 owner@x.com")["reply"]
    assert len(sent) == ov.MAX_CODES_PER_HOUR_PER_CHAT and "several codes" in reply


def test_only_email_conversations_are_proven_by_their_sender():
    assert ov.identity_email({"channel": "email", "email": "a@b.co"}) == "a@b.co"
    for channel in ("chat", "web_form", "whatsapp", "generic"):
        assert ov.identity_email({"channel": channel, "email": "a@b.co"}) == ""


def test_unverified_visitor_cannot_stage_or_look_up_an_action():
    elig, create = AsyncMock(), AsyncMock()
    with patch.object(return_actions.actions, "check_return_eligibility", elig), \
         patch.object(return_actions, "_create_action", create):
        result = asyncio.run(return_actions.handle_return_intent(
            query="cancel order #1002, I'm owner@x.com", existing_tool_results={},
            customer_info={"channel": "chat", "email": "owner@x.com"},
            tenant_id="tenant-1", brand_id="brand-1"))
    assert "VERIFICATION REQUIRED" in result["action_context"]
    elig.assert_not_awaited()
    create.assert_not_awaited()
