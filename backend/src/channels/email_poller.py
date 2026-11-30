#!/usr/bin/env python3
"""
Email Polling Service
=====================
Polls every connected brand's Gmail inbox (per-brand OAuth).
Falls back to the global Gmail handler if no brands have Gmail connected.
"""
import asyncio
import json
import logging
import os
import re
from typing import Dict, Any, List
from datetime import datetime, timezone, timedelta
from src.lib.supabase_client import supabase_select, supabase_update
from src.services.email_filter_service import email_filter_service
from src.services.email_guardian_service import email_guardian_service

logger = logging.getLogger(__name__)

AUTOMATED_KEYWORDS = [
    'no-reply', 'noreply', 'notifications', 'mailer-daemon',
    'accounts.google.com', 'linkedin.com', 'railway.app',
    'skool.com', 'apify.com', 'qdrant.io', 'openai.ai', 'openai.com',
    'facebookmail.com', 'twitter.com', 'github.com', 'florafauna.ai', 'neon.tech',
    'newsletter', 'marketing', 'digest', 'updates', 'community', 'pinterest',
    # Social / notification platforms
    'instagram.com', 'mail.instagram.com', 'facebook.com', 'tiktok.com',
    'youtube.com', 'snapchat.com', 'discord.com', 'slack.com',
    # Billing / SaaS auto-emails
    'stripe.com', 'paypal.com', 'shopify.com', 'mailchimp.com', 'sendgrid.net',
    # Cloud / infrastructure notifications
    'google.com', 'googleapis.com', 'aws.amazon.com', 'azure.com', 'microsoft.com',
    # Sales automation / outreach tools (AI-to-AI loop sources)
    'apollo.io', 'outreach.io', 'salesloft.com', 'lemlist.com', 'reply.io',
    'klenty.com', 'woodpecker.co', 'yesware.com', 'mailshake.com', 'gmass.co',
    'hubspot.com', 'salesforce.com', 'mixmax.com', 'boomerangapp.com',
]
AUTOMATED_PREFIXES = [
    'hello@', 'info@', 'news@', 'newsletter@', 'community@', 'marketing@', 'digest@',
    'donotreply@', 'do-not-reply@', 'noreply@', 'no-reply@', 'notifications@',
    'support@apollo', 'outreach@', 'sales@', 'team@apollo', 'hello@apollo',
]
MARKETING_INDICATORS = [
    'unsubscribe', 'manage preferences', 'view in browser',
    'privacy policy', 'opt out', 'sent this email to',
    'subscription', 'click here to',
]
AUTO_REPLY_PHRASES = [
    'this is an automated', 'this is an automatic', 'auto-reply', 'automatic reply',
    'out of the office', 'i am out of office', 'i am currently out', 'i will be out',
    'do not reply to this email', 'please do not reply', 'this email was sent automatically',
    "you're receiving this because", "you received this email because",
    'this message was sent by an automated system',
]


def _is_automated(sender_email: str, body: str, headers: dict = None) -> bool:
    s = sender_email.lower()
    b = body.lower()
    if any(kw in s for kw in AUTOMATED_KEYWORDS):
        return True
    if any(s.startswith(p) for p in AUTOMATED_PREFIXES):
        return True
    if any(ind in b for ind in MARKETING_INDICATORS):
        return True
    if any(phrase in b for phrase in AUTO_REPLY_PHRASES):
        return True
    if "customer success ai agent" in b:
        return True
    # Check RFC auto-reply headers if provided
    if headers:
        h = {k.lower(): v.lower() for k, v in headers.items()}
        auto_submitted = h.get("auto-submitted", "")
        if auto_submitted and auto_submitted != "no":
            return True
        if h.get("x-autoreply") or h.get("x-autorespond"):
            return True
        precedence = h.get("precedence", "")
        if precedence in ("bulk", "list", "auto-reply", "junk"):
            return True
        if h.get("list-unsubscribe") or h.get("list-id"):
            return True
    return False


class EmailPoller:
    def __init__(self, poll_interval: int = None, processor=None):
        self.poll_interval = poll_interval or int(os.getenv("EMAIL_POLL_INTERVAL", "15"))
        self.running = False
        self.processor = processor
        self._csat_loop_counter = 0
        self._csat_every_n = max(1, 1800 // self.poll_interval)  # ~30 min

    async def start(self):
        import logging as _logging
        if not _logging.root.handlers:
            _logging.basicConfig(
                level=_logging.INFO,
                format="%(asctime)s %(levelname)s:%(name)s:%(message)s",
            )
        logger.info(f"Starting Email Poller with {self.poll_interval}s interval...")
        self.running = True
        await self._polling_loop()

    async def stop(self):
        self.running = False

    async def _polling_loop(self):
        while self.running:
            brand_count = 0
            try:
                brand_count = await self._poll_all_inboxes()
            except Exception as e:
                logger.error(f"Email polling error; error_type={type(e).__name__}")
                await asyncio.sleep(5)

            self._csat_loop_counter += 1
            if self._csat_loop_counter >= self._csat_every_n:
                self._csat_loop_counter = 0
                try:
                    await self._send_csat_surveys()
                except Exception as e:
                    logger.error(f"[CSAT] Survey send failed; error_type={type(e).__name__}")

            # Few brands (e.g. live testing) → poll faster since there's headroom
            sleep_interval = 10 if 0 < brand_count <= 2 else self.poll_interval
            await asyncio.sleep(sleep_interval)

    # ── Main dispatch ──────────────────────────────────────────────────────

    async def _poll_all_inboxes(self) -> int:
        """Retired: inbound support email arrives only through merchant forwarding.

        The background loop remains alive solely to run periodic CSAT surveys.
        It must never query connected Gmail brands or call Gmail inbox APIs.
        """
        return 0

    # ── CSAT surveys ──────────────────────────────────────────────────────

    @staticmethod
    def _build_csat_email(ticket_id: str, brand_name: str) -> tuple:
        """(plain_text, html) for the tap-a-star CSAT email. Pure/testable —
        no I/O, no ticket/brand lookups here. Each star links straight to
        GET /widget/feedback/rate?ticket_id=...&stars=N&token=... (see
        v2_chat_widget.py) — tapping one records that rating immediately,
        no reply-parsing needed (the old YES/NO version never actually
        recorded a customer's reply anywhere)."""
        from src.api.routes.v2_chat_widget import star_rating_email_url

        star_links = "\n".join(
            f"{'⭐' * n}  —  {star_rating_email_url(ticket_id, n)}" for n in range(1, 6)
        )
        plain = (
            f"Hey!\n\n"
            f"How did we do?\n\n"
            f"Tap a star to rate your experience:\n\n"
            f"{star_links}\n\n"
            f"Takes two seconds and really helps us out. Thank you!\n\n"
            f"Luna\n{brand_name}"
        )

        star_rows_html = "".join(
            f'<tr><td style="padding:4px 0;"><a href="{star_rating_email_url(ticket_id, n)}" '
            f'style="display:block;text-decoration:none;font-size:22px;letter-spacing:4px;'
            f'padding:10px 16px;border-radius:10px;background:#FFFBF5;">{"⭐" * n}</a></td></tr>'
            for n in range(1, 6)
        )
        html = f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:420px;width:100%;background:#ffffff;border-radius:16px;">
<tr><td style="padding:40px 32px;text-align:center;">
<div style="font-size:15px;color:#374151;margin-bottom:4px;">Hey! 👋</div>
<h1 style="font-size:20px;font-weight:700;color:#1F2937;margin:0 0 4px;">How did we do?</h1>
<p style="font-size:13px;color:#9CA3AF;margin:0 0 20px;">Tap a star to rate your experience.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">{star_rows_html}</table>
<p style="font-size:12.5px;color:#9CA3AF;margin:20px 0 0;">Takes two seconds and really helps us out. Thank you!</p>
</td></tr>
</table>
</td></tr>
</table>
</body></html>"""
        return plain, html

    # Post-resolution buffer: long enough that the customer has actually seen
    # the resolution before being asked to rate it, short enough that the
    # poller (running every _CSAT_POLL_INTERVAL) reliably catches every
    # ticket at least once. Same spirit as the old 30-60min window, now keyed
    # off the real resolved_at signal instead of a status-string heuristic.
    _CSAT_MIN_AGE = timedelta(minutes=30)
    _CSAT_MAX_AGE = timedelta(minutes=90)
    _CSAT_CUSTOMER_COOLDOWN = timedelta(days=30)

    @staticmethod
    def _is_ticket_csat_eligible(ticket: Dict[str, Any], now: datetime) -> bool:
        """Pure eligibility check - deterministic, no AI call, no I/O.
        Genuinely resolved (resolved_at set, see message_processor.py /
        v2_tickets.py::close_ticket), inside the post-resolution window,
        not already sent, and not an abandoned/one-sided exchange (needs at
        least a customer message and a reply for feedback to make sense)."""
        if ticket.get("csat_sent"):
            return False
        resolved_at_raw = ticket.get("resolved_at")
        if not resolved_at_raw:
            return False
        try:
            resolved_at = datetime.fromisoformat(resolved_at_raw.replace("Z", "+00:00"))
        except (ValueError, AttributeError):
            return False
        age = now - resolved_at
        if age < EmailPoller._CSAT_MIN_AGE or age > EmailPoller._CSAT_MAX_AGE:
            return False

        messages = ticket.get("messages") or []
        if isinstance(messages, str):
            try:
                messages = json.loads(messages)
            except (ValueError, TypeError):
                messages = []
        if len(messages) < 2:
            return False  # abandoned / one-sided - nothing to rate

        return bool(ticket.get("customer_email") and ticket.get("gmail_thread_id") and
                    (ticket.get("store_id") or ticket.get("brand_id")))

    @staticmethod
    async def _customer_in_csat_cooldown(customer_email: str, brand_id: str, now: datetime) -> bool:
        """Has this customer (scoped to this brand - a different merchant's
        survey to the same address is a separate relationship) already
        received a CSAT survey within the last 30 days, for any ticket?"""
        cutoff = (now - EmailPoller._CSAT_CUSTOMER_COOLDOWN).isoformat()
        recent = await asyncio.to_thread(supabase_select, "tickets", {
            "customer_email": f"eq.{customer_email}",
            "store_id": f"eq.{brand_id}",
            "csat_sent_at": f"gte.{cutoff}",
            "limit": "1",
        })
        return bool(recent)

    @staticmethod
    async def _claim_csat_send(ticket_id: str, now: datetime) -> bool:
        """Atomically claim this ticket for sending - conditioned on
        csat_sent still being false, exactly like actions_service.py's
        approve_action() claims a pending action before touching Shopify.
        Closes the race between two overlapping poller runs (or a slow
        first run still finishing when the next poll fires) double-sending
        the same survey."""
        claimed = await asyncio.to_thread(
            supabase_update, "tickets",
            {"id": f"eq.{ticket_id}", "csat_sent": "is.false"},
            {"csat_sent": True, "csat_sent_at": now.isoformat()},
        )
        return bool(claimed)

    async def _send_csat_surveys(self):
        """Send a one-question satisfaction survey once a ticket is
        genuinely resolved - never repeatedly, never for an abandoned
        conversation, at most one per customer per 30 days. Deterministic
        eligibility only - no AI/model call anywhere in this path."""
        try:
            from src.services.brand_gmail_service import brand_gmail_service
            now = datetime.now(timezone.utc)
            window_start = (now - self._CSAT_MAX_AGE).isoformat()

            candidates = await asyncio.to_thread(supabase_select, "tickets", {
                "channel": "eq.email",
                "csat_sent": "is.false",
                "resolved_at": f"gte.{window_start}",
            })
            if not candidates:
                return

            for ticket in candidates:
                if not self._is_ticket_csat_eligible(ticket, now):
                    continue

                brand_id = ticket.get("store_id") or ticket.get("brand_id")
                customer_email = ticket.get("customer_email")
                thread_id = ticket.get("gmail_thread_id")
                subject = ticket.get("subject") or "Your inquiry"

                if await self._customer_in_csat_cooldown(customer_email, brand_id, now):
                    continue

                brands = await asyncio.to_thread(
                    supabase_select, "brands", {"id": f"eq.{brand_id}"}
                )
                if not brands:
                    continue
                brand = brands[0]
                forwarding_mode = brand.get("email_ingestion_mode") == "forwarding"
                if forwarding_mode and not brand.get("gmail_send_connected"):
                    logger.info(f"[CSAT] Skipping forwarding-mode ticket {ticket['id']} until send-only Gmail is connected")
                    continue
                if not forwarding_mode and not brand.get("gmail_connected"):
                    logger.info(f"[CSAT] Skipping ticket {ticket['id']} because full-access Gmail is disconnected")
                    continue

                # Forwarded mail has no Gmail-internal thread ID. Reconstruct
                # RFC reply headers from the latest stored inbound message.
                csat_in_reply_to = None
                csat_references = None
                if forwarding_mode:
                    ticket_messages = ticket.get("messages") or []
                    if isinstance(ticket_messages, str):
                        try:
                            ticket_messages = json.loads(ticket_messages)
                        except (ValueError, TypeError):
                            ticket_messages = []
                    latest_inbound = next(
                        (item for item in reversed(ticket_messages)
                         if isinstance(item, dict) and item.get("direction") == "inbound"),
                        {},
                    )
                    csat_in_reply_to = latest_inbound.get("email_message_id")
                    csat_references = list(latest_inbound.get("email_references") or [])
                    if csat_in_reply_to and csat_in_reply_to not in csat_references:
                        csat_references.append(csat_in_reply_to)
                    thread_id = None

                # Claim before sending, not after - a send that fails after a
                # successful claim just doesn't get retried this cycle (safe
                # failure mode: at most one survey per ticket, never zero
                # protection against a genuine double-send).
                if not await self._claim_csat_send(ticket["id"], now):
                    continue

                brand_name = brand.get("name", "us")
                plain_body, html_body = self._build_csat_email(ticket["id"], brand_name)

                try:
                    send_result = await brand_gmail_service.send_html_reply_in_thread(
                        brand=brand,
                        to_email=customer_email,
                        subject=f"Re: {subject}",
                        html_body=html_body,
                        plain_text_body=plain_body,
                        thread_id=thread_id,
                        in_reply_to=csat_in_reply_to,
                        references=csat_references,
                    )
                    if send_result.get("success"):
                        logger.info(f"[CSAT] Sent survey for ticket {ticket['id']}; recipient omitted from logs.")
                    else:
                        logger.warning(f"[CSAT] Survey send failed for ticket {ticket['id']}; provider error detail omitted")
                except Exception as e:
                    logger.warning(f"[CSAT] Could not send survey for ticket {ticket['id']}; error_type={type(e).__name__}")
        except Exception as e:
            logger.error(f"[CSAT] _send_csat_surveys failed; error_type={type(e).__name__}")

    # ── Legacy global inbox fallback ───────────────────────────────────────

    async def _poll_global_inbox(self):
        """Retired: tResolv no longer reads any Gmail inbox."""
        logger.info("[Poller] Global Gmail inbox polling is retired; use merchant forwarding.")
        return





