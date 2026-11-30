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

def test_filter_log_cleanup_is_batched_and_runs_independently():
    sql = MIGRATION.read_text(encoding="utf-8")
    batch_function = sql.split(
        "CREATE OR REPLACE FUNCTION public.purge_expired_email_filter_log_batch()",
        1,
    )[1].split("CREATE OR REPLACE FUNCTION public.purge_expired_email_support_content()", 1)[0]
    assert "LIMIT 5000" in batch_function
    assert "ORDER BY l.created_at, l.id" in batch_function
    assert "FOR UPDATE OF l SKIP LOCKED" in batch_function
    assert "GET DIAGNOSTICS v_rows_deleted = ROW_COUNT" in batch_function
    assert "GRANT EXECUTE ON FUNCTION public.purge_expired_email_filter_log_batch() TO postgres" in batch_function
    assert "'tresolv-email-filter-log-retention'" in sql
    assert "'*/15 * * * *'" in sql
    assert "'SELECT public.purge_expired_email_filter_log_batch();'" in sql


def test_action_audit_metadata_is_preserved_but_customer_payloads_are_scrubbed():
    sql = MIGRATION.read_text(encoding="utf-8")
    # The user approved preserving minimal operational/financial action history.
    # Customer and order content fields must be nulled, while action type/status
    # and event timestamps are intentionally left intact.
    for scrubbed in (
        "customer_email = ''",
        "customer_name = NULL",
        "order_id = NULL",
        "original_message = NULL",
        "ai_reasoning = NULL",
        "execution_result = NULL",
        "error_message = NULL",
        "result = NULL",
        "error_detail = NULL",
        "user_email = NULL",
        "ip_address = NULL",
    ):
        assert scrubbed in sql
    actions_update = sql.split("UPDATE public.actions", 1)[1].split(
        "WHERE ticket_id = ANY(v_ticket_ids)", 1
    )[0]
    financial_audit_update = sql.split("UPDATE public.financial_action_audit_log", 1)[1].split(
        "WHERE ticket_id = ANY(v_ticket_ids)", 1
    )[0]
    for retained in ("action_type =", "status =", "created_at =", "executed_at ="):
        assert retained not in actions_update
        assert retained not in financial_audit_update

def test_filter_log_cleanup_function_uses_complete_dollar_quoting():
    sql = MIGRATION.read_text(encoding="utf-8")
    function_block = sql.split(
        "CREATE OR REPLACE FUNCTION public.purge_expired_email_filter_log_batch()",
        1,
    )[1].split(
        "-- This maintenance function is callable only by the cron owner.",
        1,
    )[0]
    assert "\nAS $$\n" in function_block
    assert "\n$$;\n" in function_block
    assert "\nAS $\n" not in function_block

def test_retention_does_not_override_supabase_managed_cron_table_privileges():
    sql = MIGRATION.read_text(encoding="utf-8")
    assert "GRANT USAGE ON SCHEMA cron TO postgres;" in sql
    assert "GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;" not in sql
