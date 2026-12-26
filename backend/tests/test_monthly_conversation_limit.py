"""
Paid plans are limited by AI-assisted conversations per billing period,
reserved atomically in the database (migration 068). Here the database is
mocked; the SQL itself is exercised against real Postgres separately.
"""
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest

import src.services.plan_service as ps

NOW = datetime.now(timezone.utc)


def _paid(plan="holiday", **extra):
    return {"id": "t1", "email": "owner@example.com", "plan": plan, "billing_provider": "paddle",
            "paid_until": (NOW + timedelta(days=20)).isoformat(),
            "billing_period_start": (NOW - timedelta(days=10)).isoformat(),
            "billing_period_end": (NOW + timedelta(days=20)).isoformat(), **extra}


def _db(tenant, turns=None):
    def select(table, params=None):
        return [tenant] if table == "tenants" else (turns or [])
    return patch("src.services.plan_service.supabase_select", side_effect=select)


@pytest.mark.parametrize("plan,limit", [("holiday", 50), ("starter", 100), ("growth", 300)])
def test_reservation_uses_the_plan_limit_and_billing_period(plan, limit):
    tenant = _paid(plan)
    with _db(tenant), patch("src.services.plan_service.supabase_rpc",
                            return_value={"allowed": True, "reservation_id": "r1"}) as rpc:
        result = ps.reserve_ai_turn("t1", "ticket-1")
    args = rpc.call_args[0][1]
    assert (args["p_unit"], args["p_limit"], args["p_key"]) == ("conversation", limit, "ticket-1")
    assert ps._parse_dt(args["p_period_start"]) == ps._parse_dt(tenant["billing_period_start"])
    assert result["reservation_id"] == "r1"


def test_trial_reserves_one_of_25_replies():
    tenant = {"id": "t1", "email": "o@example.com", "plan": "trial",
              "trial_started_at": (NOW - timedelta(days=1)).isoformat(),
              "trial_ends_at": (NOW + timedelta(days=13)).isoformat()}
    with _db(tenant), patch("src.services.plan_service.supabase_rpc",
                            return_value={"allowed": True, "reservation_id": "r1"}) as rpc:
        ps.reserve_ai_turn("t1", "ticket-1")
    assert rpc.call_args[0][1]["p_unit"] == "reply"
    assert rpc.call_args[0][1]["p_limit"] == 25


def test_limit_reached_blocks_and_notifies_once():
    with _db(_paid()), \
         patch("src.services.plan_service.supabase_rpc", return_value={"allowed": False, "used": 50}), \
         patch("src.services.plan_service.supabase_insert", side_effect=[None, Exception("409 duplicate")]), \
         patch("src.services.plan_service.threading.Thread") as thread:
        first = ps.reserve_ai_turn("t1", "new-ticket")
        ps.reserve_ai_turn("t1", "another-ticket")
    assert first["allowed"] is False
    assert first["reason"] == "monthly_limit_reached"
    assert thread.call_count == 1


@pytest.mark.parametrize("used,threshold", [(39, None), (40, 80), (50, 100)])
def test_commit_notifies_at_80_and_100_percent(used, threshold):
    reservation = {"reservation_id": "r1", "unit": "conversation", "limit": 50,
                   "period_end": NOW.isoformat()}
    with _db(_paid()), \
         patch("src.services.plan_service.supabase_rpc", return_value={
             "committed": True, "used": used, "period_start": NOW.isoformat()}), \
         patch("src.services.plan_service.supabase_insert") as insert, \
         patch("src.services.plan_service.threading.Thread"):
        ps._commit_ai_turn("t1", reservation)
    if threshold is None:
        insert.assert_not_called()
    else:
        assert insert.call_args[0][1]["threshold"] == threshold


def test_database_outage_fails_open():
    with _db(_paid()), patch("src.services.plan_service.supabase_rpc", return_value=None):
        assert ps.reserve_ai_turn("t1", "k")["allowed"] is True


@pytest.mark.parametrize("plan", ["enterprise", "founding_free", "free"])
def test_plans_without_a_conversation_cap_need_no_reservation(plan):
    with _db(_paid(plan)), patch("src.services.plan_service.supabase_rpc") as rpc:
        assert ps.reserve_ai_turn("t1", "k")["allowed"] is True
    rpc.assert_not_called()


@pytest.mark.parametrize("result,counts", [
    ({"reply_body": "Hi", "ai_reply_generated": True}, True),
    ({"reply_body": "Passing to the team", "ai_reply_generated": True, "escalate": True}, False),
    ({"reply_body": "Refund ready for approval", "ai_reply_generated": True, "escalate": True,
      "action_taken": "refund"}, True),
    ({"reply_body": "", "ai_reply_generated": True}, False),
    ({"reply_body": "fallback", "ai_reply_generated": False}, False),
])
def test_only_successful_assistance_counts(result, counts):
    assert ps.luna_assisted(result) is counts


def test_usage_summary_counts_conversations_not_turns():
    turns = [{"group_id": "a"}, {"group_id": "a"}, {"group_id": "b"}]
    with _db(_paid(), turns):
        summary = ps.get_usage_summary("t1")
    assert summary["conversations_used"] == 2
    assert summary["conversations_remaining"] == 48
    assert summary["renews_at"]


def test_free_plan_still_uses_the_daily_ticket_counter():
    tenant = {"id": "t6", "email": "user@example.com", "plan": "free",
              "usage_date": NOW.date().isoformat(), "usage_tickets_today": 9}
    with _db(tenant):
        result = ps.check_limit("t6", "tickets")
    assert result["allowed"] is True and result["limit"] == 10 and result["used"] == 9
