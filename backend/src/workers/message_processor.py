import asyncio
import json
import logging
import os
import re
import time
from typing import Dict, Any, Optional, List
from datetime import datetime, timezone
import uuid

from src.services.supabase_service import supabase_service
from src.agent.customer_success_agent import customer_success_agent
from src.lib.supabase_client import supabase_select, supabase_update, supabase_insert
# _log_conversation lives on brand_message_processor.py's singleton (BrandMessageProcessor
# is stateless aside from a `running` flag - the method reads no self state), reused here
# rather than duplicated. This module (message_processor.py, wired to the real EmailPoller
# in main.py) is the actual live email path - brand_message_processor.py itself has no
# other caller in production, so ai_conversations was never being written for real email
# traffic despite the write logic existing there.
from src.workers.brand_message_processor import brand_message_processor

# SaaS Multi-Tenant Action Detection (optional - fails gracefully if not set up)
try:
    from src.services.actions_service import actions_service
    ACTIONS_SERVICE_AVAILABLE = True
except ImportError:
    ACTIONS_SERVICE_AVAILABLE = False

logger = logging.getLogger(__name__)


def _normalize_reply_text(text: Optional[str]) -> str:
    """lowercase, trim, collapse whitespace - cheap and deterministic, no
    fuzzy matching/embeddings. Used only to compare a candidate AI reply
    against the ticket's own recently-SENT AI replies to catch the AI
    generating the exact same answer again (a real loop signal, distinct
    from a legitimately long but progressing conversation)."""
    return re.sub(r'\s+', ' ', (text or '').strip().lower())


def _is_repeat_ai_reply(reply_body: str, messages: list) -> bool:
    """True when reply_body normalizes identically to one of the last 2
    AI replies that were actually SENT (direction='outbound', not a draft
    or internal note) on this ticket. A short-but-different reply like
    "Thanks!" never matches unless the exact same text was already sent -
    no length heuristic, no partial/fuzzy match."""
    new_norm = _normalize_reply_text(reply_body)
    if not new_norm:
        return False
    sent_ai_replies = [
        m for m in (messages or [])
        if m.get("direction") == "outbound" and m.get("from") == "AI Agent"
    ]
    return any(_normalize_reply_text(m.get("body")) == new_norm for m in sent_ai_replies[-2:])


async def _log_ticket_event(ticket_id: Optional[str], brand_id: Optional[str], stage: str, label: str, status: str = "done", detail: Optional[str] = None) -> None:
    """Persists one real processing milestone so the dashboard can show what
    Luna actually did, as it actually happens - never a fabricated/animated
    step. stage/label are always one of the fixed strings already hardcoded
    at each real dispatch point (customer_success_agent.py's/
    return_actions_integration.py's own `_emit` calls, or the coarse
    milestones logged directly below), never raw LLM output. Best-effort:
    a failure here must never break the actual reply pipeline.

    Fires on every stage transition during a ticket's processing (often
    6-10+ times per ticket) - offloaded via asyncio.to_thread so this
    synchronous Supabase insert never blocks the single event loop this
    app's HTTP server also runs on (see supabase_client.py's own docstring:
    it wraps `requests` directly, no async client). Without this, opening
    an unrelated ticket's detail page while another ticket is mid-pipeline
    would stall behind every one of these inserts."""
    if not ticket_id:
        return
    try:
        await asyncio.to_thread(supabase_insert, "ticket_events", {
            "ticket_id": ticket_id,
            "brand_id": brand_id,
            "stage": stage,
            "label": label,
            "status": status,
            "detail": detail,
        })
    except Exception as e:
        logger.debug(f"[PROCESSOR] ticket_events insert failed (non-blocking); error_type={type(e).__name__}")


class UnifiedMessageProcessor:
    """Process incoming messages from all channels through the FTE agent directly using Supabase."""

    def __init__(self):
        self.running = False

    async def start(self):
        logger.info("Starting Unified Message Processor (Supabase Mode)...")
        self.running = True
        # Keep-alive loop — actual processing happens when process_message() is called
        while self.running:
            try:
                await asyncio.sleep(60)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"[PROCESSOR] Unexpected keep-alive error; error_type={type(e).__name__}")
                await asyncio.sleep(5)

    async def stop(self):
        logger.info("Stopping Unified Message Processor...")
        self.running = False

    async def process_message(self, topic: str, message: Dict[str, Any]):
        """
        Process incoming message with AI operational modes and human takeover logic.
        UNIFIED PIPELINE: Works for BOTH email and webform channels.
        """
        t_start = time.monotonic()
        # Initialized here (not just inside the try block) so the except
        # block below can always reference them, even if the crash happens
        # before STAGE 1.5/1.8 ever assigns a real ticket id.
        early_ticket_id = None
        store_id = None
        try:
            # ========== STAGE 1: EXTRACT & VALIDATE ==========
            channel = message.get('channel', 'web_form')
            content = message.get('content', '')
            customer_email = message.get('customer_email', '').strip().lower()
            customer_name = message.get('customer_name', message.get('name', 'Unknown'))
            subject = message.get('subject', 'New Support Request')
            store_id = message.get('store_id', '00000000-0000-0000-0000-000000000000')
            gmail_thread_id = message.get('gmail_thread_id')
            gmail_message_id = message.get('gmail_message_id')
            email_category = message.get('email_category', 'unknown')
            sender_type = message.get('sender_type', 'unknown')
            auto_reply_enabled = message.get('auto_reply_enabled', True)
            email_message_id = message.get("email_message_id")
            email_in_reply_to = message.get("email_in_reply_to")
            email_references = message.get("email_references") or []
            email_ingestion_mode = message.get("email_ingestion_mode", "gmail_polling")
            # Preferred hierarchy: Gmail's own received timestamp (when the
            # caller could read it - see brand_gmail_service.py), then any
            # other trusted timestamp the caller already attached to this
            # inbound message, then current time only as a last resort. Used
            # for last_customer_message_at and this message's own
            # messages[].received_at - never for anything AI-related.
            received_at = message.get('received_at') or datetime.now(timezone.utc).isoformat()

            incoming_message_record = {
                "from": customer_email,
                "body": content,
                "received_at": received_at,
                "direction": "inbound",
            }
            if email_message_id:
                incoming_message_record["email_message_id"] = email_message_id
            if email_in_reply_to:
                incoming_message_record["email_in_reply_to"] = email_in_reply_to
            if email_references:
                incoming_message_record["email_references"] = email_references

            logger.info(f"[PROCESSOR] ========== NEW MESSAGE ==========")
            logger.info(f"[PROCESSOR] Channel: {channel}")
            logger.info("[PROCESSOR] Support message received; sender omitted from logs.")
            logger.info("[PROCESSOR] Support message subject omitted from logs.")
            logger.info("[PROCESSOR] Support message content omitted from logs.")

            if not customer_email:
                logger.warning("[PROCESSOR] Message missing customer email, cannot process.")
                return {"ticket_id": None, "status": "error", "error": "Missing email"}

            # Filter automated emails
            if self._is_automated(customer_email, content):
                logger.info("[PROCESSOR] Skipping automated email; sender omitted from logs.")
                return {"ticket_id": None, "status": "skipped", "reason": "automated"}

            # ========== STAGE 1.5: EMAIL THREAD DEDUP ==========
            # If this email belongs to an existing Gmail thread, reuse that
            # ticket (append the message) instead of creating a new one.
            # Previously this returned early with no AI response at all for
            # every same-thread customer reply — a real conversation-memory
            # gap (and a support gap on its own): the customer's follow-up
            # was silently appended and never answered. Now it continues
            # into the same pipeline as a new ticket, just with an existing
            # early_ticket_id/early_ticket instead of a freshly created one.
            early_ticket_id = None
            early_ticket = None
            is_thread_continuation = False
            if gmail_thread_id and channel == "email":
                try:
                    # Scoped to this brand's own store_id — a gmail_thread_id is only
                    # unique within one Gmail account, but this table holds every
                    # brand's tickets, so an unscoped lookup could otherwise append
                    # this message onto a different brand's ticket if a thread id
                    # were ever reused/collided across mailboxes.
                    thread_filters = {"gmail_thread_id": f"eq.{gmail_thread_id}"}
                    if store_id:
                        thread_filters["store_id"] = f"eq.{store_id}"
                    existing = await asyncio.to_thread(supabase_select, "tickets", thread_filters)
                    if existing:
                        existing_ticket = existing[0]
                        early_ticket_id = existing_ticket.get("id")
                        is_thread_continuation = True
                        current_msgs = existing_ticket.get("messages") or []
                        current_msgs.append(incoming_message_record.copy())
                        # Record this reply's own gmail_message_id alongside
                        # the ticket's — the ticket's top-level
                        # gmail_message_id column only ever reflects the
                        # very first (ticket-creating) message, so without
                        # this the poller's dedup check could never see a
                        # thread-continuation reply as processed, and would
                        # keep reprocessing it (and re-sending a reply) on
                        # every poll for the rest of the day (see migration
                        # 060 / email_poller.py's dedup check).
                        processed_ids = list(existing_ticket.get("processed_gmail_message_ids") or [])
                        if gmail_message_id and gmail_message_id not in processed_ids:
                            processed_ids.append(gmail_message_id)
                        updates = {
                            "messages": current_msgs,
                            "processed_gmail_message_ids": processed_ids,
                            "updated_at": datetime.now(timezone.utc).isoformat(),
                            # Genuine inbound customer message - the only kind
                            # of write allowed to move this field forward.
                            "last_customer_message_at": received_at,
                        }
                        if existing_ticket.get("status") in ("closed", "resolved"):
                            updates["status"] = "open"
                        await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{early_ticket_id}"}, updates)
                        early_ticket = {**existing_ticket, **updates}
                        logger.info("[PROCESSOR] Thread match found; message appended to existing support ticket.")
                except Exception as thread_err:
                    logger.warning(f"[PROCESSOR] Thread check failed (treating as new ticket); error_type={type(thread_err).__name__}")

            # ========== STAGE 1.6: ORDER DETECTION ==========
            detected_order_id = None
            order_match = re.search(r'#?(\d{4,6})', content)
            if order_match:
                detected_order_id = order_match.group(1)
                logger.info("[PROCESSOR] Order reference detected; identifier omitted from logs.")

            # ========== STAGE 1.7: SENTIMENT + AUTO-TAG ==========
            customer_sentiment = self._detect_email_sentiment(content, subject)
            ticket_tags = self._auto_tag_ticket(content, subject)
            logger.info(f"[PROCESSOR] Sentiment: {customer_sentiment}, Tags: {ticket_tags}")

            # ========== STAGE 1.8: CREATE TICKET IMMEDIATELY (visible in dashboard now) ==========
            # Skipped entirely for a thread continuation — early_ticket(_id)
            # already points at the existing, just-updated ticket.
            if not is_thread_continuation:
                try:
                    early_ticket = await supabase_service.create_ticket({
                        "store_id": store_id,
                        "customer_email": customer_email,
                        "customer_name": customer_name,
                        "subject": subject,
                        "message": content,
                        "messages": [incoming_message_record.copy()],
                        "channel": channel,
                        "status": "processing",
                        "gmail_thread_id": gmail_thread_id,
                        "gmail_message_id": gmail_message_id,
                        # Genuine inbound customer message - the only kind of
                        # write allowed to set/move this field. Never touched
                        # by STAGE 9's AI-results update below.
                        "last_customer_message_at": received_at,
                        "detected_order_id": detected_order_id,
                        "customer_sentiment": customer_sentiment,
                        "tags": ticket_tags,
                        "email_category": email_category,
                        "sender_type": sender_type,
                    })
                    early_ticket_id = early_ticket.get("id") if early_ticket else None
                    logger.info("[PROCESSOR] Ticket created immediately (status=processing); ticket identifier omitted.")
                except Exception as early_err:
                    logger.warning(f"[PROCESSOR] Early ticket creation failed (non-blocking); error_type={type(early_err).__name__}")
            logger.info(f"[TIMING] Ticket intake: {time.monotonic() - t_start:.2f}s")
            await _log_ticket_event(early_ticket_id, store_id, "message_received", "New customer message received")
            if detected_order_id:
                await _log_ticket_event(early_ticket_id, store_id, "order_detected", f"Order #{detected_order_id} mentioned")

            # ========== STAGE 2: SYSTEM SETTINGS ==========
            settings = await supabase_service.get_system_settings(store_id)
            ai_mode = settings.get('ai_mode', 'active')
            confidence_threshold = settings.get('confidence_threshold', 0.65)
            logger.info(f"[PROCESSOR] AI Mode: {ai_mode}, Confidence Threshold: {confidence_threshold}")

            # ========== STAGE 2.5: TENANT LOOKUP (Multi-Tenant SaaS) ==========
            # Try to find tenant by support email or from message metadata
            tenant_id = message.get("tenant_id")
            if not tenant_id:
                try:
                    # 1. Best source: the brand's own tenant_id (email-triggered tickets always have store_id)
                    if not tenant_id and store_id and store_id != "00000000-0000-0000-0000-000000000000":
                        try:
                            brand_rows = await asyncio.to_thread(supabase_select, "brands", {"id": f"eq.{store_id}"})
                            if brand_rows and brand_rows[0].get("tenant_id"):
                                tenant_id = brand_rows[0]["tenant_id"]
                                logger.info("[PROCESSOR] Tenant resolved via brand association.")
                        except Exception:
                            pass

                    # 2. Try to match by the "to" address in the message
                    if not tenant_id:
                        to_email = message.get("to_email", "").lower().strip()
                        if to_email:
                            tenants = await asyncio.to_thread(supabase_select, "tenants", {"support_email": f"eq.{to_email}"})
                            if tenants:
                                tenant_id = tenants[0].get("id")
                                logger.info("[PROCESSOR] Tenant resolved via recipient mapping.")

                    # 3. Try SUPPORT_EMAIL_ADDRESS env var
                    if not tenant_id:
                        support_email = os.getenv("SUPPORT_EMAIL_ADDRESS", "").lower()
                        if support_email:
                            tenants = await asyncio.to_thread(supabase_select, "tenants", {"support_email": f"eq.{support_email}"})
                            if tenants:
                                tenant_id = tenants[0].get("id")
                                logger.info("[PROCESSOR] Tenant resolved via configured support address.")

                    # 4. Last resort: first active tenant — ONLY for the single-tenant
                    # dev/staging placeholder store_id. A real brand (store_id is an
                    # actual brands.id) with no tenant_id must fail closed instead:
                    # picking "the first active tenant" here would misattribute this
                    # brand's plan/quota tracking, and — via Stage 9.5's action
                    # detection below, which is gated on tenant_id — could otherwise
                    # let a real customer's action be created under an unrelated
                    # tenant's Shopify credentials. Leaving tenant_id unset simply
                    # skips the tenant-scoped entitlement/quota/action-creation
                    # steps for this message rather than guessing.
                    if not tenant_id and store_id == "00000000-0000-0000-0000-000000000000":
                        tenants = await asyncio.to_thread(supabase_select, "tenants", {"is_active": "eq.true"})
                        if tenants:
                            tenant_id = tenants[0].get("id")
                    elif not tenant_id and store_id:
                        logger.warning("[PROCESSOR] No tenant resolved for brand; proceeding without tenant-scoped entitlement/quota/action-creation rather than guessing.")

                except Exception as tenant_error:
                    logger.warning(f"[PROCESSOR] Tenant lookup failed; error_type={type(tenant_error).__name__}")

            # ========== STAGE 2.55: AI ENTITLEMENT (trial/subscription gate) ==========
            # Runs as early as possible once the tenant is known — before the
            # daily/AI-quota checks below, before customer resolution, before
            # any RAG/LLM/Shopify-tool work. An expired trial with no active
            # paid plan (or a lapsed paid plan) must never reach any of that:
            # check_limit(tenant_id, "ai_replies") below is a *quota* gate and
            # would otherwise silently let an expired trial through on the
            # "free" plan's own leftover daily allowance (the actual bug this
            # closes) — see plan_service.check_ai_entitlement's docstring.
            # The ticket itself (already created in STAGE 1.8) is left intact
            # and untouched here — only escalated to a human, never deleted —
            # so existing conversations/data are unaffected.
            from src.services import plan_service
            entitlement = plan_service.check_ai_entitlement(tenant_id)
            if not entitlement["allowed"]:
                logger.info(
                    "[PROCESSOR] AI entitlement denied; tenant identifier omitted "
                    f"(plan={entitlement['plan']} reason={entitlement['reason']}) — routing to human, no AI call made"
                )
                if early_ticket_id:
                    escalation_reason = (
                        "Your free trial has ended. Upgrade to a paid plan to resume AI-powered replies."
                        if entitlement["reason"] == "trial_expired"
                        else "No active AI plan on this account. Upgrade to enable AI-powered replies."
                    )
                    await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{early_ticket_id}"}, {
                        "status": "requires_human",
                        "escalation_reason": escalation_reason,
                    })
                    await _log_ticket_event(early_ticket_id, store_id, "requires_human", escalation_reason)
                return {
                    "ticket_id": early_ticket_id,
                    "status": "trial_expired",
                    "entitlement": entitlement,
                }

            # ========== STAGE 2.6: PLAN / TRIAL / DAILY LIMIT ==========
            plan_service.record_email_processed(tenant_id)
            limit_check = plan_service.can_process_ticket(tenant_id)
            if not limit_check["allowed"]:
                logger.info(
                    "[PROCESSOR] Daily ticket limit reached; tenant identifier omitted "
                    f"(plan={limit_check['plan']} used={limit_check['used']}/{limit_check['limit']}) — queuing without AI reply"
                )
                if early_ticket_id:
                    await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{early_ticket_id}"}, {
                        "status": "requires_human",
                        "escalation_reason": "Daily ticket limit reached. Upgrade to Pro for unlimited AI support.",
                    })
                    await _log_ticket_event(early_ticket_id, store_id, "requires_human", "Daily ticket limit reached")
                    return {
                        "ticket_id": early_ticket_id,
                        "status": "daily_limit_reached",
                        "limit_info": limit_check,
                    }
            elif not is_thread_continuation:
                # A thread continuation reuses an already-counted ticket -
                # counting it again here would inflate daily/plan ticket
                # totals for what's really the same conversation.
                plan_service.record_ticket_created(tenant_id)

            # ========== STAGE 3: RESOLVE CUSTOMER ==========
            customer = await supabase_service.get_or_create_customer(
                email=customer_email,
                store_id=store_id,
                name=customer_name
            )
            logger.info("[PROCESSOR] Customer record resolved; customer identifier omitted from logs.")

            # ========== STAGE 4: MANUAL MODE CHECK ==========
            if ai_mode == "manual":
                logger.info(f"[PROCESSOR] AI Mode is MANUAL. Updating ticket to requires_human.")
                if early_ticket_id:
                    await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{early_ticket_id}"},
                                    {"status": "requires_human"})
                    await _log_ticket_event(early_ticket_id, store_id, "requires_human", "Routed to your team (AI is in manual mode)")
                    return {"ticket_id": early_ticket_id, "status": "requires_human"}
                ticket = await supabase_service.create_ticket({
                    "store_id": store_id,
                    "customer_name": customer_name,
                    "customer_email": customer_email,
                    "subject": subject,
                    "message": content,
                    "messages": [incoming_message_record.copy()],
                    "status": "requires_human",
                    "channel": channel,
                    "email_category": email_category,
                    "sender_type": sender_type,
                })
                return {"ticket_id": ticket.get("id"), "status": "requires_human"}

            # ========== STAGE 4.5: AI-REPLY QUOTA (trial-abuse protection) ==========
            # Checked before the LLM call, not after — the point is to not spend
            # the API call at all once a tenant is over its AI-reply cap. For
            # trial tenants this is now a lifetime total (25 across the whole
            # trial), not a daily allowance — see plan_service.PLAN_LIMITS.
            ai_limit_check = plan_service.check_limit(tenant_id, "ai_replies")
            if not ai_limit_check["allowed"]:
                logger.info(
                    "[PROCESSOR] AI-reply limit reached; tenant identifier omitted "
                    f"(plan={ai_limit_check['plan']} used={ai_limit_check['used']}/{ai_limit_check['limit']}) — routing to human"
                )
                if early_ticket_id:
                    is_trial_quota = ai_limit_check.get("reason") == "trial_limit_reached"
                    escalation_reason = (
                        "You've used all 25 AI replies included in your free trial. Upgrade to continue automating support."
                        if is_trial_quota
                        else "AI reply limit reached for your plan. Upgrade to continue automating support with unlimited replies."
                    )
                    await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{early_ticket_id}"}, {
                        "status": "requires_human",
                        "escalation_reason": escalation_reason,
                    })
                    await _log_ticket_event(early_ticket_id, store_id, "requires_human", escalation_reason)
                    return {
                        "ticket_id": early_ticket_id,
                        "status": "ai_reply_limit_reached",
                        "limit_info": ai_limit_check,
                    }

            # Atomic claim on plan capacity, so simultaneous messages can never
            # exceed the limit. The message is already saved on the ticket.
            reservation = plan_service.reserve_ai_turn(tenant_id, early_ticket_id)
            if not reservation["allowed"]:
                escalation_reason = (
                    "You've used all 25 AI replies included in your free trial. Upgrade to continue automating support."
                    if reservation.get("reason") == "trial_limit_reached"
                    else "You've used all the AI-assisted conversations in your plan for this billing period. This case is waiting for your team."
                )
                if early_ticket_id:
                    await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{early_ticket_id}"}, {
                        "status": "requires_human",
                        "escalation_reason": escalation_reason,
                    })
                    await _log_ticket_event(early_ticket_id, store_id, "requires_human", escalation_reason)
                return {"ticket_id": early_ticket_id, "status": "ai_reply_limit_reached", "limit_info": reservation}

            # ========== STAGE 5: AI ANALYSIS ==========
            # customer_info["history"] - _construct_v3_prompt() defaults this to
            # the literal string "New customer" whenever it's absent, which is
            # what it always was here: get_or_create_customer() returns a
            # customers-table row (id/email/name/phone) with no message
            # content at all. Now includes both the current ticket's own
            # messages AND up to _HISTORY_MAX_PRIOR_TICKETS earlier tickets
            # from this same customer email within this same store/brand
            # (never across brands - see _build_customer_history).
            _history = await self._build_customer_history(
                customer_email, store_id, early_ticket_id, (early_ticket or {}).get("messages"),
            )
            if _history:
                customer["history"] = _history

            t_ai_start = time.monotonic()
            logger.info("[PROCESSOR] Generating AI response; tenant identifier omitted.")

            # Reuses the agent's existing on_progress emission points (order
            # lookup, eligibility check, policy verified, ...) - previously
            # only ever wired to the live chat widget's streaming response,
            # never persisted or connected to the email pipeline. Each real
            # dispatch-point call becomes one ticket_events row here.
            async def _on_progress(stage: str, label: str) -> None:
                await _log_ticket_event(early_ticket_id, store_id, stage, label)

            ai_result = await customer_success_agent.generate_channel_appropriate_response(
                query=content, customer_info=customer, channel=channel, tenant_id=tenant_id, store_id=store_id,
                ticket_id=early_ticket_id, on_progress=_on_progress,
            )
            logger.info(f"[TIMING] AI generation (RAG+LLM): {time.monotonic() - t_ai_start:.2f}s")

            # Every configured AI provider failed for this request (see
            # customer_success_agent._get_provider_failure_response). This is
            # temporary provider unavailability, not a customer escalation —
            # persist the work as a bounded, resumable retry instead of
            # permanently marking the ticket "escalated" (see
            # provider_retry_service.py / provider_retry_worker.py for the
            # recovery mechanism). Only applies once the ticket already
            # exists (STAGE 1.8) — on the rare path where it doesn't yet,
            # falls through to the normal escalation below rather than
            # silently dropping the message with nothing to retry against.
            if ai_result.get("provider_outage") and early_ticket_id:
                plan_service.release_ai_turn(reservation)
                from src.services import provider_retry_service
                attempts = ai_result.get("provider_attempts") or []
                await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{early_ticket_id}"}, {
                    "status": "ai_retry_pending",
                    "escalation_reason": ai_result.get("escalation_reason"),
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                })
                queued = provider_retry_service.enqueue_retry(
                    early_ticket_id, store_id, attempts, ai_result.get("escalation_reason") or "",
                )
                await _log_ticket_event(
                    early_ticket_id, store_id, "provider_outage",
                    "AI provider temporarily unavailable — retry scheduled" if queued
                    else "AI provider temporarily unavailable — retry already scheduled",
                )
                logger.info("[PROCESSOR] Provider outage; support ticket queued for automatic retry.")
                return {"ticket_id": early_ticket_id, "status": "ai_retry_pending"}
            # ai_reply_generated is only set on the real model-generated path —
            # every fallback path (provider outage, empty response, JSON parse
            # error) returns the same canned "having trouble" reply_body
            # without it, so reply_body alone can't detect a real generation.
            # A failed AI call must never consume trial/plan quota.
            if ai_result.get("reply_body") and ai_result.get("ai_reply_generated"):
                if reservation.get("unit") == "conversation" and not plan_service.luna_assisted(ai_result):
                    plan_service.release_ai_turn(reservation)
                    reservation = None
                plan_service.record_ai_reply_event(
                    tenant_id,
                    brand_id=store_id,
                    # message_processor.py's channel values are 'email' (Gmail
                    # poller + quarantine release) or 'web_form' — 'email' is
                    # renamed to 'gmail' to match the vocabulary used
                    # everywhere else (ai_reply_events, the dashboard's
                    # per-channel breakdown, v2_chat_widget.py's 'chat_widget').
                    channel="gmail" if channel == "email" else channel,
                    ticket_id=early_ticket_id,
                    customer_identifier=customer_email,
                    model_used=ai_result.get("model_used"),
                    reservation=reservation,
                )
            else:
                plan_service.release_ai_turn(reservation)

            confidence = ai_result.get("confidence_score", 0) / 100.0
            intent = ai_result.get("intent", "unknown")
            risk_level = ai_result.get("risk_level", "medium")
            reply_body = ai_result.get("reply_body", "")

            # ai_conversations persistence — real per-message token/latency usage.
            # early_ticket_id may be None on the very first message of a brand-new
            # ticket (created later in STAGE 6/9 below); in that case there's no
            # ticket_id yet to attach this row to, so it's skipped rather than
            # logged with a dangling reference — the same information (model/
            # usage) is still available via logs for that one message.
            if early_ticket_id:
                await brand_message_processor._log_conversation(
                    brand_id=store_id,
                    ticket_id=early_ticket_id,
                    user_message=content,
                    ai_response=reply_body,
                    model=ai_result.get("model_used") or "unknown",
                    usage=ai_result.get("ai_usage"),
                )

            logger.info(f"[PROCESSOR] AI Result - Intent: {intent}, Confidence: {confidence:.0%}, Risk: {risk_level}")
            logger.info(f"[PROCESSOR] Reply generated={bool(reply_body)}; reply content omitted from logs.")
            if reply_body:
                await _log_ticket_event(early_ticket_id, store_id, "draft_ready", "Draft ready")

            # ========== STAGE 6: PREPARE TICKET ==========
            ticket_payload = {
                "store_id": store_id,
                "customer_name": customer_name,
                "customer_email": customer_email,
                "subject": subject,
                "message": content,
                "messages": [{
                    "from": customer_email,
                    "body": content,
                    "received_at": datetime.now(timezone.utc).isoformat(),
                    "direction": "inbound",
                }],
                "channel": channel,
                "intent": intent,
                "sentiment": ai_result.get("sentiment"),
                "risk_level": risk_level,
                "confidence_score": ai_result.get("confidence_score"),
                "escalate": ai_result.get("escalate", False),
                "escalation_reason": ai_result.get("escalation_reason"),
                "detected_order_id": detected_order_id,
                "gmail_thread_id": gmail_thread_id,
                "gmail_message_id": gmail_message_id,
                "email_category": email_category,
                "sender_type": sender_type,
                "customer_sentiment": customer_sentiment,
                "tags": ticket_tags,
            }

            # ========== STAGE 7: HUMAN OVERRIDE CHECK (THREAD-SPECIFIC ONLY) ==========
            is_overridden = False
            # IMPORTANT: Only check override for EMAIL channel replies in same thread
            # Webform submissions are ALWAYS new conversations, never blocked by override
            if channel == "email":
                is_overridden = await self._check_thread_override(customer_email, subject, store_id)

            if is_overridden:
                logger.info("[PROCESSOR] Human override active for support conversation; subject and identifiers omitted.")

            # ========== STAGE 8: DECISION LOGIC ==========
            routing = self._decide_ticket_routing(
                ai_mode=ai_mode,
                is_overridden=is_overridden,
                confidence=confidence,
                confidence_threshold=confidence_threshold,
                ai_flagged_escalate=ticket_payload["escalate"],
                risk_level=risk_level,
                reply_body=reply_body,
                has_new_pending_action=not ai_result.get("duplicate_action_notice", False),
                identity_mismatch=ai_result.get("identity_mismatch", False),
                intent=intent,
            )
            should_auto_reply = routing["should_auto_reply"]
            # loop_risk (2+ auto-replies already sent on this thread, see
            # STAGE 1.5's early_ticket) only ever suppresses the AI's own
            # automatic SEND - the customer's message is already saved
            # above regardless, auto_reply_count/max_auto_replies are
            # untouched, and escalation status below still applies
            # normally (a genuine human-request/escalation is a status
            # change and/or draft, not an auto-sent reply).
            if early_ticket and early_ticket.get("loop_risk") and should_auto_reply:
                logger.info("[PROCESSOR] loop_risk=true; suppressing AI auto-reply send (message already saved).")
                should_auto_reply = False
            # Repeated-reply guard: the AI generating the exact same answer
            # again (normalized) is a real loop signal on its own, distinct
            # from the turn-count ceiling below - catches a stuck AI well
            # before 5 turns, without waiting for the count to trip. Cheap
            # deterministic string comparison only, no embeddings/LLM call.
            if early_ticket and should_auto_reply and _is_repeat_ai_reply(reply_body, early_ticket.get("messages")):
                logger.info("[PROCESSOR] Repeated AI reply detected; suppressing send and marking loop_risk.")
                should_auto_reply = False
                ticket_payload["loop_risk"] = True
            if routing["status"] is not None:
                ticket_payload["status"] = routing["status"]
                # Deterministic "genuinely resolved" signal for the CSAT
                # trigger (see email_poller.py) - reuses tickets.resolved_at,
                # which previously only POST /{id}/close ever set. Strictly
                # "auto_resolved" only (high confidence, no escalation, no
                # review needed) - "auto_resolved_review" explicitly still
                # needs a human look and isn't a real resolution signal.
                if routing["status"] == "auto_resolved":
                    ticket_payload["resolved_at"] = datetime.now(timezone.utc).isoformat()
            if routing.get("ai_reply") is not None:
                ticket_payload["ai_reply"] = routing["ai_reply"]
            if routing.get("ai_draft") is not None:
                ticket_payload["ai_draft"] = routing["ai_draft"]
            logger.info("[PROCESSOR] Routing decision recorded; identifiers and details omitted from logs.")

            # ========== STAGE 9: UPDATE TICKET with AI results (was created at Stage 1.8) ==========
            logger.info(f"[PROCESSOR] Finalising ticket with status: {ticket_payload.get('status')}")
            if early_ticket_id:
                # "messages" is deliberately excluded here too: ticket_payload
                # rebuilds it (STAGE 6) as a fresh single-item array containing
                # only the current inbound message. For a thread continuation,
                # STAGE 1.5 already appended this message onto the ticket's
                # real accumulated history - overwriting it here would wipe
                # that history back down to one message on every single reply,
                # breaking both current-ticket history and any thread
                # continuation the moment it's ever read back.
                update_fields = {k: v for k, v in ticket_payload.items()
                                 if k not in ("store_id", "customer_email", "customer_name",
                                              "subject", "message", "channel", "gmail_thread_id",
                                              "email_category", "sender_type", "customer_sentiment",
                                              "tags", "messages")}
                if not update_fields.get("detected_order_id"):
                    # detected_order_id is (re-)computed at STAGE 1.6 from ONLY
                    # this message's own content - a later reply that mentions
                    # no order number (e.g. "here's my email: x@y.com") must
                    # never blank out an order number a prior message in this
                    # same thread already established. Same
                    # preserve-by-omission principle as "messages" above.
                    update_fields.pop("detected_order_id", None)
                update_fields["updated_at"] = datetime.now(timezone.utc).isoformat()
                await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{early_ticket_id}"}, update_fields)
                ticket_id = early_ticket_id
                logger.info(f"[PROCESSOR] Ticket updated; status={ticket_payload.get('status')}")
            else:
                ticket = await supabase_service.create_ticket(ticket_payload)
                ticket_id = ticket.get('id') if ticket else None
                logger.info("[PROCESSOR] Ticket created through fallback path.")

            # ========== STAGE 9.5: ACTION DETECTION — RETIRED ==========
            # This used to run its own independent detect_and_create() call
            # (plus an inline regex/intent_detector fallback) on every
            # message, entirely separate from and unaware of the action
            # customer_success_agent.generate_channel_appropriate_response()
            # already staged two stages earlier via
            # return_actions_integration.handle_return_intent() — which runs
            # unconditionally, "identically for chat and Gmail" (see its own
            # comment), and is documented there as "the only source of truth
            # for whether an action actually exists".
            #
            # Root cause of the reported "cancel + refund both created for
            # one request" bug: for a FULFILLED order, handle_return_intent
            # correctly stages a REFUND (a fulfilled order can only be
            # refunded, never cancelled) — but this stage's own action_map
            # had no such fulfillment-aware downgrade, so it independently
            # mapped the same customer message's "cancel" intent straight to
            # a cancel_order action. The two paths use different action_types
            # for the same request, so neither path's own dedup check (which
            # only looks for an existing row of its OWN action_type) ever saw
            # the other's row — both created a real, competing pending
            # approval for the exact same order and message.
            #
            # Since the primary path already covers 100% of this stage's
            # cases (same detector, called on every message before this
            # point is ever reached), it's retired rather than reconciled —
            # two independent action-creation pipelines for one request is
            # the bug, not a missing dedup rule between them.
            pass

            # ========== STAGE 10: SEND EMAIL RESPONSE ==========
            email_actually_sent = False
            if should_auto_reply and reply_body and auto_reply_enabled:
                logger.info("[PROCESSOR] Sending email reply; recipient and ticket identifiers omitted from logs.")
                t_send_start = time.monotonic()
                email_actually_sent = await self._send_email_with_logging(
                    customer_email, subject, ai_result, ticket_id, store_id=store_id
                )
                logger.info(f"[TIMING] Email send: {time.monotonic() - t_send_start:.2f}s")
                if email_actually_sent:
                    await _log_ticket_event(ticket_id, store_id, "sent", "Email sent")
                else:
                    try:
                        await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{ticket_id}"}, {
                            "status": "requires_human",
                            "escalation_reason": "Email delivery failed; the generated reply remains a draft for human review.",
                            "updated_at": datetime.now(timezone.utc).isoformat(),
                        })
                    except Exception as status_err:
                        logger.warning(f"[PROCESSOR] Could not route unsent draft to human review; error_type={type(status_err).__name__}")
                    await _log_ticket_event(ticket_id, store_id, "needs_review",
                        "Email reply was not sent; draft requires human review", status="failed")
            else:
                logger.info(f"[PROCESSOR] Email NOT sent - should_auto_reply={should_auto_reply}, has_reply={bool(reply_body)}, auto_reply_enabled={auto_reply_enabled}")
                _final_status = ticket_payload.get("status")
                if _final_status in ("escalated", "requires_human"):
                    await _log_ticket_event(ticket_id, store_id, "escalated", ticket_payload.get("escalation_reason") or "Escalated for human review")
                elif _final_status == "human_managing":
                    await _log_ticket_event(ticket_id, store_id, "human_managing", "A team member is already handling this conversation")
                elif _final_status in ("ai_suggested", "auto_resolved_review"):
                    await _log_ticket_event(ticket_id, store_id, "needs_review", "Draft ready for your team to review")

            # Always append AI reply to messages so conversation replay is complete,
            # whether or not the email was actually sent.
            # direction="outbound" = sent; direction="draft" = generated but not emailed.
            if reply_body and ticket_id:
                try:
                    ticket_rows = await asyncio.to_thread(supabase_select, "tickets", {"id": f"eq.{ticket_id}"})
                    settings_rows = await asyncio.to_thread(supabase_select, "system_settings", {"store_id": f"eq.{store_id}"})
                    if not settings_rows:
                        settings_rows = await asyncio.to_thread(supabase_select, "system_settings", {"store_id": "eq.00000000-0000-0000-0000-000000000000"})
                    max_replies = 5
                    if settings_rows and settings_rows[0].get("max_auto_replies") is not None:
                        max_replies = settings_rows[0]["max_auto_replies"]
                    current_count = 0
                    existing_messages = []
                    if ticket_rows:
                        current_count = ticket_rows[0].get("auto_reply_count") or 0
                        existing_messages = list(ticket_rows[0].get("messages") or [])
                    now_iso = datetime.now(timezone.utc).isoformat()
                    msg_direction = "outbound" if email_actually_sent else "draft"
                    existing_messages.append({
                        "from": "AI Agent",
                        "body": reply_body,
                        "sent_at": now_iso,
                        "direction": msg_direction,
                        "role": "assistant",
                        # Deterministic marker customer_success_agent.py reads on the
                        # customer's NEXT message to recognize a bare "here's my email"
                        # reply as an identity-verification follow-up (not just any
                        # message that happens to mention an email) - see its
                        # ownership_mismatch handling.
                        **({"needs_email_verification": True} if ai_result.get("needs_identity_verification") else {}),
                    })
                    update = {"messages": existing_messages, "updated_at": now_iso}
                    if email_actually_sent:
                        new_count = current_count + 1
                        update["auto_reply_count"] = new_count
                        update["loop_risk"] = new_count >= max_replies
                        logger.info(f"[PROCESSOR] auto_reply_count={new_count}, loop_risk={new_count >= max_replies}")
                    await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{ticket_id}"}, update)
                except Exception as loop_err:
                    logger.warning(f"[PROCESSOR] messages append failed (non-blocking); error_type={type(loop_err).__name__}")

            # ========== STAGE 11: RETURN RESULT ==========
            result = {
                "ticket_id": ticket_id,
                "status": ticket_payload.get("status"),
                "email_sent": email_actually_sent
            }
            logger.info("[PROCESSOR] Message processing completed; result payload omitted from logs.")
            logger.info(f"[TIMING] Total pipeline: {time.monotonic() - t_start:.2f}s")
            return result

        except Exception as e:
            logger.error(f"[PROCESSOR] Message processing failed; error_type={type(e).__name__}")
            logger.info(f"[TIMING] Total pipeline (errored): {time.monotonic() - t_start:.2f}s")
            # The ticket (if one was already created at STAGE 1.8) was left at
            # status="processing" with nothing else to update it — every other
            # exit path (STAGE 9's routing update, the provider-outage branch,
            # manual-mode) moves status off "processing" before returning, but
            # an unhandled exception anywhere in between skipped straight here
            # without doing that. Left uncorrected, the ticket stays stuck
            # "processing" forever: no further ticket_events, dashboard polling
            # has nothing new to show, and (as of the composer "Luna is
            # writing..." indicator) the merchant sees an indefinite loader for
            # a request that has already silently died. Escalate it for real
            # instead of leaving it invisible.
            if early_ticket_id:
                try:
                    await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{early_ticket_id}"}, {
                        "status": "escalated",
                        "escalation_reason": f"System error while generating a response: {str(e)[:300]}",
                    })
                    await _log_ticket_event(early_ticket_id, store_id, "escalated", "Escalated after an unexpected processing error", status="failed")
                except Exception as update_err:
                    logger.error(f"[PROCESSOR] Could not mark interrupted ticket escalated; error_type={type(update_err).__name__}; identifier omitted.")
            return {"ticket_id": early_ticket_id, "status": "error", "error": str(e)}

    async def retry_pending_response(self, retry_row: Dict[str, Any]) -> Dict[str, Any]:
        """Resume AI processing for a ticket that hit a provider outage (see
        provider_retry_service.py, called from provider_retry_worker.py once
        a job's next_retry_at is due). Re-fetches the ticket and its current
        latest customer message fresh — never reuses anything from the
        original failed attempt — and re-runs the same routing/decision/send
        path STAGE 5-10 of process_message() above uses, skipping only
        ticket creation (the ticket already exists) and channel filtering
        (already passed the first time; the failure was provider-side, not
        about this customer's message).

        Returns {"outcome": "sent" | "cancelled" | "retryable_failure" |
        "no_action", ...}. "retryable_failure" means the provider is still
        unavailable — provider_retry_worker.py reschedules or exhausts the
        row for that case; every other outcome already marks retry_row
        succeeded/cancelled here."""
        from src.services import provider_retry_service, plan_service

        ticket_id = retry_row["ticket_id"]
        ticket_rows = await asyncio.to_thread(supabase_select, "tickets", {"id": f"eq.{ticket_id}"})
        if not ticket_rows:
            provider_retry_service.mark_cancelled(retry_row["id"], "ticket_no_longer_exists")
            return {"outcome": "cancelled", "reason": "ticket_no_longer_exists"}
        ticket = ticket_rows[0]

        # ── Stop conditions, revalidated fresh before any AI work at all ──
        if provider_retry_service.already_responded(ticket):
            provider_retry_service.mark_cancelled(retry_row["id"], "already_responded")
            return {"outcome": "cancelled", "reason": "already_responded"}
        if await supabase_service.check_conversation_override(ticket_id):
            provider_retry_service.mark_cancelled(retry_row["id"], "human_takeover")
            return {"outcome": "cancelled", "reason": "human_takeover"}

        store_id = ticket.get("brand_id") or ticket.get("store_id")
        customer_email = ticket.get("customer_email")
        customer_name = ticket.get("customer_name")
        subject = ticket.get("subject") or "Support Request"
        channel = ticket.get("channel") or "email"

        # Re-derive the message to answer from the ticket's CURRENT state —
        # its latest inbound message, whatever the customer most recently
        # sent, even if that's newer than the message that originally hit
        # the outage (multi-turn safety: e.g. customer sent "hello?" after
        # the failed attempt but before this retry runs).
        messages = ticket.get("messages") or []
        inbound = [m for m in messages if m.get("direction") == "inbound"]
        content = inbound[-1]["body"] if inbound else ticket.get("message", "")

        settings = await supabase_service.get_system_settings(store_id)
        ai_mode = settings.get("ai_mode", "active")
        confidence_threshold = settings.get("confidence_threshold", 0.65)
        auto_reply_enabled = settings.get("auto_reply_enabled", True)

        if ai_mode == "manual":
            await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{ticket_id}"}, {"status": "requires_human"})
            await _log_ticket_event(ticket_id, store_id, "requires_human", "Routed to your team (AI is in manual mode)")
            provider_retry_service.mark_cancelled(retry_row["id"], "ai_mode_manual")
            return {"outcome": "cancelled", "reason": "ai_mode_manual"}

        tenant_id = None
        if store_id:
            brand_rows = await asyncio.to_thread(supabase_select, "brands", {"id": f"eq.{store_id}"})
            if brand_rows:
                tenant_id = brand_rows[0].get("tenant_id")

        if tenant_id:
            ai_limit_check = plan_service.check_limit(tenant_id, "ai_replies")
            if not ai_limit_check["allowed"]:
                await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{ticket_id}"}, {"status": "requires_human"})
                await _log_ticket_event(ticket_id, store_id, "requires_human", "AI reply limit reached for your plan")
                provider_retry_service.mark_cancelled(retry_row["id"], "ai_reply_limit_reached")
                return {"outcome": "cancelled", "reason": "ai_reply_limit_reached"}

        reservation = plan_service.reserve_ai_turn(tenant_id, ticket_id)
        if not reservation["allowed"]:
            await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{ticket_id}"}, {"status": "requires_human"})
            await _log_ticket_event(ticket_id, store_id, "requires_human", "AI usage limit reached for your plan")
            provider_retry_service.mark_cancelled(retry_row["id"], "ai_reply_limit_reached")
            return {"outcome": "cancelled", "reason": "ai_reply_limit_reached"}

        customer = await supabase_service.get_or_create_customer(email=customer_email, store_id=store_id, name=customer_name)
        history = await self._build_customer_history(customer_email, store_id, ticket_id, messages)
        if history:
            customer["history"] = history

        async def _on_progress(stage: str, label: str) -> None:
            await _log_ticket_event(ticket_id, store_id, stage, label)

        attempt_n = (retry_row.get("retry_count") or 0) + 1
        await _log_ticket_event(ticket_id, store_id, "provider_retry", f"Retrying AI response (attempt {attempt_n})")

        ai_result = await customer_success_agent.generate_channel_appropriate_response(
            query=content, customer_info=customer, channel=channel, tenant_id=tenant_id,
            store_id=store_id, ticket_id=ticket_id, on_progress=_on_progress,
        )

        if ai_result.get("provider_outage"):
            plan_service.release_ai_turn(reservation)
            # Still no provider available — provider_retry_worker.py reschedules/exhausts this row.
            return {"outcome": "retryable_failure", "error": ai_result.get("escalation_reason", "")}

        if ai_result.get("reply_body") and ai_result.get("ai_reply_generated") and tenant_id:
            if reservation.get("unit") == "conversation" and not plan_service.luna_assisted(ai_result):
                plan_service.release_ai_turn(reservation)
                reservation = None
            plan_service.record_ai_reply_event(
                tenant_id, brand_id=store_id,
                channel="gmail" if channel == "email" else channel,
                ticket_id=ticket_id, customer_identifier=customer_email,
                model_used=ai_result.get("model_used"),
                reservation=reservation,
            )
        else:
            plan_service.release_ai_turn(reservation)

        confidence = ai_result.get("confidence_score", 0) / 100.0
        intent = ai_result.get("intent", "unknown")
        risk_level = ai_result.get("risk_level", "medium")
        reply_body = ai_result.get("reply_body", "")

        await brand_message_processor._log_conversation(
            brand_id=store_id, ticket_id=ticket_id, user_message=content, ai_response=reply_body,
            model=ai_result.get("model_used") or "unknown", usage=ai_result.get("ai_usage"),
        )

        is_overridden = await self._check_thread_override(customer_email, subject, store_id) if channel == "email" else False

        routing = self._decide_ticket_routing(
            ai_mode=ai_mode, is_overridden=is_overridden, confidence=confidence,
            confidence_threshold=confidence_threshold, ai_flagged_escalate=ai_result.get("escalate", False),
            risk_level=risk_level, reply_body=reply_body,
            has_new_pending_action=not ai_result.get("duplicate_action_notice", False),
            identity_mismatch=ai_result.get("identity_mismatch", False),
            intent=intent,
        )
        should_auto_reply = routing["should_auto_reply"]

        update_fields = {
            "intent": intent, "sentiment": ai_result.get("sentiment"), "risk_level": risk_level,
            "confidence_score": ai_result.get("confidence_score"), "escalate": ai_result.get("escalate", False),
            "escalation_reason": ai_result.get("escalation_reason"),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        if routing["status"] is not None:
            update_fields["status"] = routing["status"]
            if routing["status"] == "auto_resolved":
                update_fields["resolved_at"] = datetime.now(timezone.utc).isoformat()
        if routing.get("ai_reply") is not None:
            update_fields["ai_reply"] = routing["ai_reply"]
        if routing.get("ai_draft") is not None:
            update_fields["ai_draft"] = routing["ai_draft"]
        await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{ticket_id}"}, update_fields)

        # One more idempotency check right before sending — a human could
        # have replied in the seconds it took to regenerate above.
        fresh_rows = await asyncio.to_thread(supabase_select, "tickets", {"id": f"eq.{ticket_id}"})
        fresh = fresh_rows[0] if fresh_rows else {}
        if provider_retry_service.already_responded(fresh):
            provider_retry_service.mark_succeeded(retry_row["id"])
            return {"outcome": "cancelled", "reason": "already_responded_during_retry"}

        if fresh.get("loop_risk") and should_auto_reply:
            logger.info("[ProviderRetry] loop_risk=true; suppressing AI auto-reply send.")
            should_auto_reply = False

        repeat_detected = should_auto_reply and _is_repeat_ai_reply(reply_body, fresh.get("messages"))
        if repeat_detected:
            logger.info("[ProviderRetry] Repeated AI reply detected; suppressing send and marking loop_risk.")
            should_auto_reply = False

        email_actually_sent = False
        if should_auto_reply and reply_body and auto_reply_enabled and channel == "email":
            email_actually_sent = await self._send_email_with_logging(customer_email, subject, ai_result, ticket_id, store_id=store_id)
            if email_actually_sent:
                await _log_ticket_event(ticket_id, store_id, "sent", "Email sent")
        elif routing["status"] in ("escalated", "requires_human"):
            await _log_ticket_event(ticket_id, store_id, "escalated", update_fields.get("escalation_reason") or "Escalated for human review")
        elif routing["status"] in ("ai_suggested", "auto_resolved_review"):
            await _log_ticket_event(ticket_id, store_id, "needs_review", "Draft ready for your team to review")

        if reply_body:
            try:
                current_msgs = list(fresh.get("messages") or [])
                current_count = fresh.get("auto_reply_count") or 0
                now_iso = datetime.now(timezone.utc).isoformat()
                msg_direction = "outbound" if email_actually_sent else "draft"
                current_msgs.append({
                    "from": "AI Agent", "body": reply_body, "sent_at": now_iso,
                    "direction": msg_direction, "role": "assistant",
                    **({"needs_email_verification": True} if ai_result.get("needs_identity_verification") else {}),
                })
                msg_update = {"messages": current_msgs, "updated_at": now_iso}
                if repeat_detected:
                    msg_update["loop_risk"] = True
                elif email_actually_sent:
                    settings_rows = (await asyncio.to_thread(supabase_select, "system_settings", {"store_id": f"eq.{store_id}"})
                                      or await asyncio.to_thread(supabase_select, "system_settings", {"store_id": "eq.00000000-0000-0000-0000-000000000000"}))
                    max_replies = settings_rows[0].get("max_auto_replies", 5) if settings_rows else 5
                    new_count = current_count + 1
                    msg_update["auto_reply_count"] = new_count
                    msg_update["loop_risk"] = new_count >= max_replies
                await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{ticket_id}"}, msg_update)
            except Exception as e:
                logger.warning(f"[ProviderRetry] messages append failed (non-blocking); error_type={type(e).__name__}")

        provider_retry_service.mark_succeeded(retry_row["id"])
        return {"outcome": "sent" if email_actually_sent else "no_action", "status": routing["status"]}

    # Ordinary informational/support questions ("what does your brand sell?",
    # "tell me about your brand", "what products do you have?") - never a
    # refund/return/exchange/cancellation/address-change or other action
    # topic, which keep escalating on risk_level exactly as before.
    _SAFE_INFORMATIONAL_INTENTS = {
        "product_inquiry", "general_inquiry", "shipping_inquiry",
        "sizing_inquiry", "order_status_inquiry",
    }

    def _decide_ticket_routing(
        self, ai_mode: str, is_overridden: bool, confidence: float,
        confidence_threshold: float, ai_flagged_escalate: bool,
        risk_level: str, reply_body: str, has_new_pending_action: bool = True,
        identity_mismatch: bool = False, intent: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Pure decision logic for STAGE 8 (unsupported/ambiguous/failed/sensitive
        requests must escalate, not auto-reply as if resolved). Extracted from
        process_message() so the escalation rules can be unit tested directly
        without mocking Supabase/plan_service/the AI agent. Behavior is
        unchanged from the inline version this replaced.

        has_new_pending_action defaults True (preserves prior behavior for
        every existing caller/test) and is only ever passed False by a
        caller that already knows, from a real backend record, that this
        turn's reply merely relayed the status of an action staged on a
        DIFFERENT ticket/earlier turn - never a guess. A refund/cancel
        request's risk_level is "medium" by topic alone regardless of
        whether a NEW action was actually staged for THIS ticket, so
        without this the branch below would still force "escalated" here
        purely off topic, even once the caller has already cleared
        ai_flagged_escalate for exactly this reason (see
        customer_success_agent.py's
        _enforce_no_escalation_for_duplicate_action_notice) - producing a
        ticket that shows "Escalated: Needs Your Attention" over a reply
        that already fully and truthfully answered the customer.

        identity_mismatch defaults False (no behavior change for any other
        caller/ticket) and is only ever passed True alongside a real
        return_actions_integration.py identity_mismatch finding (a live
        Shopify email comparison, never a guess) - see
        customer_success_agent.py's _enforce_no_escalation_for_identity_mismatch.
        Deliberately NOT folded into has_new_pending_action's
        `risk_level != "high"` carve-out: that carve-out exists specifically
        to never weaken a genuine high-risk signal, while this is the one
        case where the backend already knows with certainty that nothing
        was staged and nothing is pending, so "escalated" would be a fake
        escalation regardless of what risk_level the model assigned."""
        if not has_new_pending_action and not ai_flagged_escalate and risk_level != "high":
            risk_level = "low"

        # A brand/product/support question can land on risk_level="medium"
        # purely from the model's own caution around brand/product claims
        # (see the COMPANY/BRAND IDENTITY QUESTIONS prompt rule) even when
        # it's confident and never asked to escalate - that medium rating
        # otherwise unconditionally forces "escalated" below regardless of
        # confidence, abandoning the customer over a routine question
        # (confirmed live: "what does your brand sell?", confidence=80%,
        # escalate=false, risk_level="medium" -> escalated anyway). Only
        # ever relaxes "medium" (never "high") for this fixed, non-action
        # intent whitelist and only when nothing else already flagged a
        # real concern - a refund/return/exchange/cancellation/address-
        # change (or any intent not on this list, including "unknown")
        # keeps escalating on risk_level exactly as before.
        if (risk_level == "medium" and not ai_flagged_escalate and not identity_mismatch
                and intent in self._SAFE_INFORMATIONAL_INTENTS):
            risk_level = "low"

        if ai_mode in ("paused", "supervised"):
            return {
                "should_auto_reply": False, "status": "ai_suggested",
                "ai_draft": reply_body,
                "log_message": f"AI Mode {ai_mode} - storing draft only",
            }

        if ai_mode in ("active", "autopilot"):
            if is_overridden:
                return {
                    "should_auto_reply": False, "status": "human_managing",
                    "ai_draft": reply_body,
                    "log_message": "Human takeover active - suppressing reply",
                }

            if identity_mismatch:
                if reply_body:
                    return {
                        "should_auto_reply": True, "status": "auto_resolved",
                        "ai_reply": reply_body,
                        "log_message": "Identity mismatch - resolved in this reply, nothing pending",
                    }
                return {
                    "should_auto_reply": False, "status": "escalated",
                    "ai_draft": reply_body,
                    "log_message": "Identity mismatch but reply generation failed - escalating for safety",
                }

            if confidence >= confidence_threshold and not ai_flagged_escalate and risk_level == "low":
                return {
                    "should_auto_reply": True, "status": "auto_resolved",
                    "ai_reply": reply_body,
                    "log_message": f"AUTO-REPLY APPROVED - Confidence: {confidence:.0%}",
                }

            if confidence >= 0.5 and risk_level == "low" and not ai_flagged_escalate:
                return {
                    "should_auto_reply": True, "status": "auto_resolved_review",
                    "ai_reply": reply_body,
                    "log_message": f"AUTO-REPLY (needs review) - Confidence: {confidence:.0%}",
                }

            # MEDIUM/HIGH RISK or AI-flagged escalation -> human queue for the ACTION,
            # but the acknowledgment reply ("we'll review your request") is safe to send now.
            if reply_body and confidence >= 0.5:
                return {
                    "should_auto_reply": True, "status": "escalated",
                    "ai_reply": reply_body,
                    "log_message": f"Sending acknowledgment (escalated) - Confidence: {confidence:.0%}, Risk: {risk_level}",
                }
            return {
                "should_auto_reply": False, "status": "escalated",
                "ai_draft": reply_body,
                "log_message": f"Escalating (no send) - Confidence: {confidence:.0%}, Risk: {risk_level}",
            }

        # Unknown/unsupported ai_mode value - no branch above matched, so nothing
        # in ticket_payload gets set here; process_message's own default ("status"
        # from ticket_payload dict init) is preserved rather than guessing.
        return {"should_auto_reply": False, "status": None, "log_message": f"Unrecognized ai_mode={ai_mode!r} - no routing rule matched"}

    # Bounds for _build_customer_history — deliberately small and fixed
    # (not configurable per-tenant) so history stays a compact hint, never a
    # transcript dump. Tune here, not per-call, if these ever need changing.
    _HISTORY_MAX_PRIOR_TICKETS = 3
    _HISTORY_MAX_MESSAGES_PER_TICKET = 4
    _HISTORY_MAX_CHARS_PER_MESSAGE = 150
    _HISTORY_MAX_TOTAL_CHARS = 1500

    def _format_history_messages(self, messages: list, limit: int) -> List[str]:
        # Internal notes (direction="internal_note", added by the CS "Add
        # internal note" feature) are team-only and must never reach the
        # customer or the AI's own context - excluded before the [-limit:]
        # slice so they don't even count against the window, and never fall
        # into the "else -> Support" bucket below.
        visible = [m for m in (messages or []) if m.get("direction") != "internal_note"]
        return [
            f"{'Customer' if m.get('direction') == 'inbound' else 'Support'}: {(m.get('body') or '')[:self._HISTORY_MAX_CHARS_PER_MESSAGE]}"
            for m in visible[-limit:]
        ]

    async def _build_customer_history(
        self, customer_email: str, store_id: str, current_ticket_id: Optional[str], current_ticket_messages: list,
    ) -> Optional[str]:
        """Compact, bounded conversation history for the prompt: the current
        ticket's own messages, plus up to _HISTORY_MAX_PRIOR_TICKETS earlier
        tickets from the SAME customer email AND SAME store/brand - tenant
        isolation is structural here (store_id is a hard filter in the
        query itself, not a post-filter), never cross-brand even when the
        same email exists under a different brand. Returns None when there
        is genuinely nothing to report (fresh customer, first message),
        so the prompt's existing "New customer" default stays honest
        rather than claiming false familiarity - never says "I remember"
        just because a customer row exists with no real message content.
        Uses the existing tickets/supabase_select architecture; no new
        memory store."""
        sections = []

        current_lines = self._format_history_messages(current_ticket_messages, 6)
        if current_lines:
            sections.append("Current conversation:\n" + "\n".join(current_lines))

        if customer_email and store_id:
            try:
                prior = await asyncio.to_thread(supabase_select, "tickets", {
                    "customer_email": f"eq.{customer_email}",
                    "store_id": f"eq.{store_id}",
                    "order": "updated_at.desc",
                    "limit": str(self._HISTORY_MAX_PRIOR_TICKETS + 1),  # +1: current ticket may be in this page
                })
                prior = [t for t in (prior or []) if t.get("id") != current_ticket_id][:self._HISTORY_MAX_PRIOR_TICKETS]
                for t in prior:
                    lines = self._format_history_messages(t.get("messages"), self._HISTORY_MAX_MESSAGES_PER_TICKET)
                    if not lines:
                        continue
                    subject = t.get("subject") or "prior conversation"
                    sections.append(f"Previous conversation ({subject}):\n" + "\n".join(lines))
            except Exception as e:
                logger.warning(f"[PROCESSOR] Prior-ticket history lookup failed (non-blocking); error_type={type(e).__name__}")

        if not sections:
            return None

        history = "\n\n".join(sections)
        if len(history) > self._HISTORY_MAX_TOTAL_CHARS:
            history = history[:self._HISTORY_MAX_TOTAL_CHARS] + "..."
        return history

    async def _check_thread_override(self, customer_email: str, subject: str, store_id: Optional[str] = None) -> bool:
        """Check if there's an active human override for this specific email thread.

        Scoped to store_id: two different brands can easily share a customer
        email + a generic subject line ("Order issue", "Refund request"), and
        without this check a human takeover on Brand A's ticket would
        incorrectly suppress Brand B's unrelated AI auto-reply."""
        try:
            overrides = await asyncio.to_thread(supabase_select, "conversation_overrides", {"active": "eq.true"})
            if not overrides:
                return False

            for ov in overrides:
                convo_id = ov.get("conversation_id")
                if not convo_id:
                    continue

                ov_ticket = await supabase_service.get_ticket_by_id(convo_id)
                if not ov_ticket:
                    continue

                ov_store_id = ov_ticket.get("store_id") or ov_ticket.get("brand_id")
                if store_id and ov_store_id != store_id:
                    continue

                # Must match BOTH email AND subject to be considered same thread
                if ov_ticket.get("customer_email") == customer_email:
                    ov_subject = (ov_ticket.get("subject") or "").lower().strip()
                    current_subject = subject.lower().strip()

                    # Exact match or "Re:" thread match
                    if (ov_subject == current_subject or
                        ov_subject.replace("re:", "").strip() == current_subject.replace("re:", "").strip()):
                        return True
            return False
        except Exception as e:
            # Fail CLOSED, not open: if we can't confirm a human hasn't
            # taken over this thread, don't risk an AI auto-reply landing on
            # a human-owned conversation. Same invariant the chat widget's
            # equivalent check already enforces (v2_chat_widget.py's
            # check_conversation_override call) - costs one turn of no
            # auto-reply during a transient DB error rather than gambling.
            logger.warning(f"[PROCESSOR] Override check failed; error_type={type(e).__name__}; failing closed")
            return True

    def _parse_confidence(self, text: str) -> int:
        """Extract CONFIDENCE: XX from AI response text. Returns 0-100 int."""
        m = re.search(r'CONFIDENCE:\s*(\d+)', text, re.IGNORECASE)
        if m:
            return max(0, min(100, int(m.group(1))))
        return 0

    def _parse_staged_actions(self, text: str) -> list:
        """Extract [STAGE_ACTION: type=X, ...] tags from AI response text."""
        pattern = r'\[STAGE_ACTION:\s*([^\]]+)\]'
        actions = []
        for match in re.finditer(pattern, text):
            raw = match.group(1)
            parts = dict(p.strip().split('=', 1) for p in raw.split(',') if '=' in p)
            if parts.get('type'):
                actions.append(parts)
        return actions

    def _detect_email_sentiment(self, content: str, subject: str = "") -> str:
        """Keyword-based sentiment: angry/frustrated/positive/neutral. No LLM needed."""
        text = (content + " " + subject).lower()
        angry = ["scam", "terrible", "worst", "fraud", "lawsuit", "never again", "furious",
                 "disgusting", "outrageous", "!!!", "demand", "unacceptable ridiculous"]
        frustrated = ["still waiting", "never received", "ridiculous", "not okay",
                      "very disappointed", "not happy", "where is my", "still no", "week ago",
                      "3 days", "no response", "no one"]
        positive = ["thank", "love it", "amazing", "great service", "wonderful", "perfect",
                    "appreciate", "happy with", "fantastic"]
        if any(s in text for s in angry):
            return "angry"
        if any(s in text for s in frustrated):
            return "frustrated"
        if any(s in text for s in positive):
            return "positive"
        return "neutral"

    def _auto_tag_ticket(self, content: str, subject: str = "") -> list:
        """Keyword-based auto-categorization. Returns up to 3 tags."""
        text = (content + " " + subject).lower()
        tag_rules = {
            "refund": ["refund", "money back", "charge back", "return my money"],
            "cancel": ["cancel", "cancellation", "don't want", "stop the order"],
            "shipping": ["shipping", "delivery", "tracking", "shipment", "not arrived",
                         "where is my", "still waiting", "delayed", "lost package"],
            "exchange": ["exchange", "swap", "different size", "wrong item", "wrong color"],
            "damaged": ["damaged", "broken", "defective", "arrived broken", "not working"],
            "complaint": ["terrible", "worst", "unacceptable", "disappointed", "bad experience"],
            "question": ["how do i", "can you", "is it possible", "do you", "what is", "how long"],
            "compliment": ["thank you", "love it", "amazing", "great", "wonderful"],
        }
        tags = [tag for tag, keywords in tag_rules.items() if any(kw in text for kw in keywords)]
        return tags[:3]

    def _is_automated(self, email: str, content: str) -> bool:
        """Filter automated/marketing/outreach emails to prevent AI-to-AI loops."""
        sender = email.lower()
        body = content.lower()
        auto_sender_kw = [
            'no-reply', 'noreply', 'notifications', 'mailer-daemon',
            'newsletter', 'marketing', 'unsubscribe', 'apollo.io',
            'outreach.io', 'salesloft.com', 'lemlist.com', 'donotreply',
            'do-not-reply', 'automated@', 'auto@',
        ]
        auto_body_phrases = [
            'this is an automated', 'this is an automatic', 'auto-reply',
            'automatic reply', 'out of the office', 'do not reply to this',
            'please do not reply', 'this email was sent automatically',
            'unsubscribe', 'you are receiving this',
        ]
        if any(kw in sender for kw in auto_sender_kw):
            return True
        if any(phrase in body for phrase in auto_body_phrases):
            return True
        return False

    async def _send_email_with_logging(self, email: str, subject: str, ai_result: Dict[str, Any], ticket_id: str, store_id: str = None) -> bool:
        """Send email reply; True only when Gmail confirms the send."""
        try:
            logger.info(f"[EMAIL] ========== SENDING EMAIL ==========")
            logger.info("[EMAIL] Sending reply; recipient, ticket, and store identifiers omitted from logs.")

            reply_body = ai_result.get("reply_body", "")
            reply_subject = ai_result.get("reply_subject", f"Re: {subject}")

            if not reply_body:
                logger.error(f"[EMAIL] FAILED - No reply body to send")
                return False

            result = None
            default_store = "00000000-0000-0000-0000-000000000000"

            # Use brand Gmail if the ticket belongs to a real brand
            if store_id and store_id != default_store:
                try:
                    from src.services.brand_gmail_service import brand_gmail_service
                    from src.lib.supabase_client import supabase_select
                    brands = await asyncio.to_thread(supabase_select, "brands", {"id": f"eq.{store_id}"})
                    if brands:
                        brand = brands[0]
                        # Gmail-polled messages have a real Gmail thread ID.
                        # Forwarded messages only have RFC Message-ID headers, so
                        # never pass their synthetic tResolv thread key to Gmail API.
                        _thread_id = None
                        in_reply_to = None
                        references = None
                        _ticket_messages = []
                        if ticket_id:
                            _t_rows = await asyncio.to_thread(supabase_select, "tickets", {"id": f"eq.{ticket_id}"})
                            _ticket = _t_rows[0] if _t_rows else {}
                            _ticket_messages = _ticket.get("messages") or []
                            if isinstance(_ticket_messages, str):
                                try:
                                    _ticket_messages = json.loads(_ticket_messages)
                                except (ValueError, TypeError):
                                    _ticket_messages = []
                            if brand.get("email_ingestion_mode") == "forwarding":
                                _latest_inbound = next(
                                    (item for item in reversed(_ticket_messages)
                                     if isinstance(item, dict) and item.get("direction") == "inbound"),
                                    {},
                                )
                                in_reply_to = _latest_inbound.get("email_message_id")
                                references = list(_latest_inbound.get("email_references") or [])
                                if in_reply_to and in_reply_to not in references:
                                    references.append(in_reply_to)
                            else:
                                _thread_id = _ticket.get("gmail_thread_id")
                        logger.info(
                            "[EMAIL] Sending via brand Gmail; store and account identifiers omitted; "
                            "account address and thread identifiers omitted from logs."
                        )
                        forwarding_mode = brand.get("email_ingestion_mode") == "forwarding"
                        has_send_access = (
                            brand.get("gmail_send_connected") if forwarding_mode
                            else brand.get("gmail_connected")
                        )
                        if not has_send_access:
                            logger.warning(
                                "[EMAIL] Gmail send capability is not connected; "
                                "reply remains a draft."
                            )
                            result = {"status": "failed"}
                        else:
                            result = await brand_gmail_service.send_email(
                                brand,
                                email,
                                reply_subject,
                                reply_body,
                                thread_id=_thread_id,
                                in_reply_to=in_reply_to,
                                references=references,
                            )
                            if result.get("success"):
                                result = {"status": "sent", "id": result.get("id")}
                            else:
                                logger.warning("[EMAIL] Brand Gmail send failed; provider error detail omitted from logs.")
                                result = {"status": "failed"}
                except Exception as brand_err:
                    logger.warning(f"[EMAIL] Brand Gmail send failed; error_type={type(brand_err).__name__}; no global fallback; keep reply as draft")
                    result = None

            # No brand Gmail connected — skip sending
            if result is None or result.get("status") != "sent":
                logger.warning("[EMAIL] No successful brand Gmail send; reply NOT sent; store identifier omitted.")
                return False

            if result.get('status') == 'sent':
                logger.info("[EMAIL] Email send confirmed; recipient and message identifiers omitted from logs.")
                try:
                    await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{ticket_id}"}, {
                        "email_sent": True,
                        "email_sent_at": datetime.now(timezone.utc).isoformat()
                    })
                except Exception as update_err:
                    logger.warning(f"[EMAIL] Could not update ticket email_sent flag; error_type={type(update_err).__name__}")
                # Set first_response_at if this is the first reply
                try:
                    t_rows = await asyncio.to_thread(supabase_select, "tickets", {"id": f"eq.{ticket_id}"})
                    if t_rows and not t_rows[0].get("first_response_at"):
                        await asyncio.to_thread(supabase_update, "tickets", {"id": f"eq.{ticket_id}"}, {
                            "first_response_at": datetime.now(timezone.utc).isoformat()
                        })
                except Exception:
                    pass
                return True
            else:
                logger.error("[EMAIL] FAILED - provider error detail omitted from logs.")
                return False

        except ImportError as e:
            logger.error(f"[EMAIL] Gmail sender module unavailable; error_type={type(e).__name__}")
            return False
        except Exception as e:
            logger.error(f"[EMAIL] FAILED - error_type={type(e).__name__}")
            return False

    async def send_email_response(self, email: str, subject: str, ai_result: Dict[str, Any]):
        """Legacy method - redirects to new logging version."""
        await self._send_email_with_logging(email, subject, ai_result, "legacy")


# Global instance
message_processor = UnifiedMessageProcessor()


