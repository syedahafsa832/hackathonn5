"""
Provider-outage retry worker
==============================
Periodically claims due rows from ai_response_retries (see
migrations/058_ai_response_retries.sql and provider_retry_service.py) and
resumes AI processing for each one via message_processor's
retry_pending_response(). Same lightweight polling-loop shape as
retention_worker.py — no new dependency (no Celery/Redis/APScheduler);
state lives in the DB, not in this process, so a retry survives a restart
or redeploy.
"""
import asyncio
import logging

from src.services import provider_retry_service

logger = logging.getLogger(__name__)

POLL_INTERVAL_SECONDS = 60


class ProviderRetryWorker:
    def __init__(self, processor, check_interval_seconds: int = POLL_INTERVAL_SECONDS):
        self.processor = processor
        self.check_interval = check_interval_seconds
        self.running = False

    async def start(self):
        logger.info("Starting Provider Retry Worker...")
        self.running = True
        while self.running:
            try:
                await self.run_cycle()
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"[ProviderRetryWorker] Retry cycle failed; error_type={type(e).__name__}")
            try:
                await asyncio.sleep(self.check_interval)
            except asyncio.CancelledError:
                break

    async def stop(self):
        self.running = False

    async def run_cycle(self):
        # A row a previous worker instance claimed but never finished (killed
        # mid-flight by a deploy/crash/restart) is otherwise invisible to
        # claim_due_retries forever, since that only ever looks at
        # status='pending'. Reclaiming first means the very next cycle after
        # an orphan appears can pick it back up.
        provider_retry_service.reclaim_stale_processing()
        # Watchdog: a ticket whose pipeline died before ever raising a
        # classifiable provider error (a crash, SIGKILL/OOM, or a deploy
        # that interrupted it) never got a retry row queued at all - this
        # is the ticket-level counterpart to the reclaim above, which only
        # covers a retry row that already existed.
        provider_retry_service.find_and_recover_stale_tickets()
        due = provider_retry_service.claim_due_retries()
        if not due:
            return
        logger.info(f"[ProviderRetryWorker] Processing {len(due)} due retry job(s)")
        for row in due:
            try:
                result = await self.processor.retry_pending_response(row)
                outcome = result.get("outcome")
                if outcome == "retryable_failure":
                    provider_retry_service.reschedule_or_exhaust(row, result.get("error", ""))
                else:
                    logger.info(f"[ProviderRetryWorker] Retry job completed; outcome={outcome}; ticket identifier omitted.")
            except Exception as e:
                logger.error(f"[ProviderRetryWorker] Retry attempt failed; error_type={type(e).__name__}; ticket identifier omitted.")
                provider_retry_service.reschedule_or_exhaust(row, type(e).__name__)
