"""The merchant is emailed once at 80% and once at 100% of a plan's allowance."""
from datetime import datetime, timezone
from unittest.mock import patch

from src.services import plan_service as plans

START = datetime(2026, 12, 1, tzinfo=timezone.utc)


def _run(usage):
    sent, seen = [], set()

    def insert(table, row):
        key = (row["tenant_id"], row["period_start"], row["threshold"])
        if key in seen:
            raise Exception("duplicate key")
        seen.add(key)

    class Now:
        def __init__(self, target, args, daemon):
            self.target, self.args = target, args

        def start(self):
            sent.append(self.args)

    with patch.object(plans, "supabase_insert", insert), patch.object(plans.threading, "Thread", Now):
        for used in usage:
            plans._notify_usage({"id": "t", "email": "m@x.com"}, "conversation", used, 50, START, None)
    return [args[1] for args in sent]


def test_each_threshold_is_sent_once():
    assert _run([40, 41, 49, 50, 50]) == [80, 100]


def test_plan_prices_and_allowances():
    limits = plans.PLAN_LIMITS
    assert [(limits[p]["price_monthly"], limits[p]["conversations_per_month"])
            for p in ("holiday", "starter", "growth")] == [(9, 50), (19, 100), (39, 300)]
    assert limits["enterprise"]["price_monthly"] is None
    assert limits["trial"]["ai_replies_total"] == 25
