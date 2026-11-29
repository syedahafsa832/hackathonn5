"""Static regression checks for the 90-day email-content retention migration."""
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
MIGRATION = BACKEND / "migrations" / "067_email_content_retention.sql"


def test_retention_is_limited_to_completed_email_tickets():
    sql = MIGRATION.read_text(encoding="utf-8")
    assert "t.channel = 'email'" in sql
    assert "'resolved'" in sql
    assert "'auto_resolved'" in sql
    assert "'closed'" in sql
    assert "auto_resolved_review" in sql
    # Review-queue tickets must be excluded from the actual completion list.
    completion_block = sql.split("AND lower(COALESCE(t.status, '')) IN (", 1)[1].split(")", 1)[0]
    assert "auto_resolved_review" not in completion_block


def test_retention_never_purges_cases_with_unfinished_actions_or_sends():
    sql = MIGRATION.read_text(encoding="utf-8")
    assert "public.actions AS a" in sql
    assert "public.brand_actions AS ba" in sql
    assert "public.email_automation_pending AS ep" in sql
    assert "public.send_tasks AS st" in sql
    assert "NOT EXISTS" in sql


def test_retention_scrubs_related_email_content_and_keeps_minimal_audit():
    sql = MIGRATION.read_text(encoding="utf-8")
    for required in (
        "public.actions",
        "public.brand_actions",
        "public.action_logs",
        "public.financial_action_audit_log",
        "public.ai_reply_events",
        "public.chat_feedback",
        "public.email_automation_pending",
        "public.email_filter_log",
        "public.email_quarantine",
        "details = NULL",
        "error_message = NULL",
        "customer_identifier = NULL",
    ):
        assert required in sql


def test_retention_never_deletes_pending_human_review_quarantine_rows():
    sql = MIGRATION.read_text(encoding="utf-8")
    quarantine_block = sql.split("DELETE FROM public.email_quarantine AS q", 1)[1].split(
        "GET DIAGNOSTICS v_quarantine_rows_deleted", 1
    )[0]
    assert "WHERE lower(COALESCE(q.status, '')) <> 'pending'" in quarantine_block
    assert "AND (" in quarantine_block
    assert "q.expires_at < now()" in quarantine_block


def test_retention_runs_on_a_schedule_without_purging_during_migration():
    sql = MIGRATION.read_text(encoding="utf-8")
    assert "CREATE EXTENSION IF NOT EXISTS pg_cron" in sql
    assert "'tresolv-email-content-retention'" in sql
    assert "'0 3 * * *'" in sql
    # The function is called by the cron command only, not by the migration
    # itself. A deployment must not immediately delete any existing tickets.
    scheduled_calls = sql.count("SELECT public.purge_expired_email_support_content();")
    assert scheduled_calls == 1  # scheduled command only


def test_retention_migration_scrubs_historical_raw_exception_text():
    sql = MIGRATION.read_text(encoding="utf-8")
    assert "UPDATE public.ai_response_retries" in sql
    assert "SET last_error = CASE lower(COALESCE(status, ''))" in sql
    assert "'provider_retry_pending'" in sql
    assert "'provider_retry_processing'" in sql
    assert "'provider_retry_exhausted'" in sql
    assert "'provider_retry_cancelled'" in sql
    assert "WHERE last_error IS NOT NULL" in sql
    assert "UPDATE public.tickets" in sql
    assert "WHERE escalation_reason ILIKE 'System error:%'" in sql
    assert "An internal processing error occurred. Human review is required." in sql
