"""
Email guarantees on the forwarding path.

These replace the tests of the removed Gmail inbox poller (commits 6bfc4d1,
c8318b8, 52755f5: merchants now forward mail and Gmail is send-only). Each
guarantee the old tests protected is checked here against the code that now
receives mail.
"""
import asyncio
from email.message import EmailMessage
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from src.services import email_forwarding_service as fwd

TOKEN = "a" * 40
BRAND = {
    "id": "brand-1", "name": "Test Brand", "inbound_email_token": TOKEN,
    "support_email": "brand@example.com", "email_ingestion_mode": "forwarding",
    "email_ai_processing_consent_at": "2026-12-01T00:00:00Z",
    "email_ai_processing_consent_version": "2026-11-28-v1",
}
TO = f"support+{TOKEN}@inbound.tresolv.online"


def _raw(body="Where is my order #1001?", sender="Jane <jane@example.com>", message_id="<m1@example.com>",
         subject="Order question", references=None, html=None, attachment=False):
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = sender, "brand@example.com", subject
    msg["Message-ID"] = message_id
    if references:
        msg["References"] = references
        msg["In-Reply-To"] = references.split()[-1]
    if body is None:
        msg.set_content(html, subtype="html")
    else:
        msg.set_content(body)
        if html:
            msg.add_alternative(html, subtype="html")
    if attachment:
        msg.add_attachment(b"secret attachment text", maintype="application", subtype="octet-stream", filename="a.bin")
    return msg.as_bytes()


class Inbox:
    """Delivers mail with the database, classifier and processor stubbed.
    The deterministic email filter is the real one."""

    def __init__(self):
        self.seen_ids = set()
        self.processed = []
        self.brands = [BRAND]
        self.discarded = set()
        self.process = AsyncMock(side_effect=self._process)

    async def _process(self, _topic, payload):
        self.processed.append(payload)
        self.seen_ids.add(payload["gmail_message_id"])
        return {"status": "processed", "ticket_id": "t1"}

    def _select(self, table, params=None):
        if table == "brands":
            return [BRAND] if "inbound_email_token" in params else self.brands
        if table == "email_quarantine":
            return [{"id": "q1"}] if params["gmail_message_id"][3:] in self.discarded else []
        if table == "tickets":
            wanted = params["processed_gmail_message_ids"][4:-1]
            return [{"id": "t1"}] if wanted in self.seen_ids else []
        return []

    async def deliver(self, raw):
        guardian = MagicMock(decision="allowed", auto_reply_enabled=False, reason="ok")
        with patch.object(fwd, "supabase_select", side_effect=self._select), \
             patch.object(fwd.message_processor, "process_message", self.process), \
             patch("src.services.email_filter_service.email_filter_service.log_decision"), \
             patch("src.services.email_guardian_service.email_guardian_service.evaluate", AsyncMock(return_value=guardian)), \
             patch("src.services.email_guardian_service.email_guardian_service.log_guardian_decision"):
            return await fwd.process_forwarded_email(raw, TO)


# ── Body parsing ──────────────────────────────────────────────────────────

def test_plain_text_is_preferred_over_html():
    parsed = fwd.parse_forwarded_email(_raw("plain words", html="<p>html words</p>"))
    assert parsed["body"] == "plain words"


def test_html_only_mail_is_converted_to_text():
    parsed = fwd.parse_forwarded_email(_raw(None, html="<p>Where is <b>my</b> parcel?</p>"))
    assert "parcel" in parsed["body"] and "<" not in parsed["body"]


def test_attachments_never_become_the_message_body():
    parsed = fwd.parse_forwarded_email(_raw("see attached", attachment=True))
    assert parsed["body"] == "see attached"


def test_long_bodies_are_not_truncated():
    body = "word " * 4000
    assert fwd.parse_forwarded_email(_raw(body))["body"].split() == body.split()


def test_mail_without_readable_text_is_rejected_not_invented():
    with pytest.raises(ValueError):
        fwd.parse_forwarded_email(_raw(""))


# ── Loop prevention: genuine customer mail gets through ───────────────────

@pytest.mark.asyncio
@pytest.mark.parametrize("body", [
    "Thanks",
    "Did Luna mean the blue one?",
    "Still wrong.\n\n> Hi Jane,\n> I found order #1009.\n> - Luna\n> Test Brand",
    "Hey Jane,\n\nI found order #1009.\n\n- Luna\nTest Brand",
])
async def test_customer_mail_is_not_mistaken_for_our_own(body):
    inbox = Inbox()
    result = await inbox.deliver(_raw(body, subject="Re: Order #1009"))
    assert result["status"] == "processed"
    assert len(inbox.processed) == 1


@pytest.mark.asyncio
async def test_the_brands_own_address_is_skipped():
    inbox = Inbox()
    result = await inbox.deliver(_raw(sender="Test Brand <brand@example.com>"))
    assert result["status"] == "filtered"
    inbox.process.assert_not_awaited()


@pytest.mark.asyncio
async def test_a_runaway_reply_chain_is_skipped():
    inbox = Inbox()
    result = await inbox.deliver(_raw(subject="Re: Re: Re: inquiry"))
    assert result["status"] == "filtered"
    inbox.process.assert_not_awaited()


# ── Duplicates, retries and threading ─────────────────────────────────────

@pytest.mark.asyncio
async def test_a_redelivered_message_is_processed_once():
    inbox = Inbox()
    await inbox.deliver(_raw())
    assert (await inbox.deliver(_raw()))["status"] == "duplicate"
    assert inbox.process.await_count == 1


@pytest.mark.asyncio
async def test_simultaneous_deliveries_are_processed_once():
    inbox = Inbox()

    async def slow(topic, payload):
        await asyncio.sleep(0.2)
        return await inbox._process(topic, payload)

    inbox.process.side_effect = slow
    await asyncio.gather(inbox.deliver(_raw()), inbox.deliver(_raw()))
    assert inbox.process.await_count == 1


@pytest.mark.asyncio
async def test_a_failed_message_is_retried_on_redelivery():
    inbox = Inbox()
    inbox.process.side_effect = [{"status": "error", "error": "provider down"}, {"status": "processed"}]
    with pytest.raises(RuntimeError):
        await inbox.deliver(_raw())
    assert (await inbox.deliver(_raw()))["status"] == "processed"


@pytest.mark.asyncio
async def test_a_reply_joins_the_original_thread():
    inbox = Inbox()
    await inbox.deliver(_raw())
    await inbox.deliver(_raw("Any update?", message_id="<m2@example.com>",
                             subject="Re: Order question", references="<m1@example.com>"))
    first, second = inbox.processed
    assert first["gmail_thread_id"] == second["gmail_thread_id"]
    assert first["gmail_message_id"] != second["gmail_message_id"]


@pytest.mark.asyncio
async def test_a_slow_thread_does_not_hold_up_another():
    inbox = Inbox()
    release = asyncio.Event()

    async def maybe_slow(topic, payload):
        if "slow" in payload["content"]:
            await release.wait()
        return await inbox._process(topic, payload)

    inbox.process.side_effect = maybe_slow
    slow = asyncio.create_task(inbox.deliver(_raw("slow one")))
    fast = await asyncio.wait_for(inbox.deliver(_raw("fast one", message_id="<other@example.com>")), 5)
    assert fast["status"] == "processed" and not slow.done()
    release.set()
    assert (await slow)["status"] == "processed"


@pytest.mark.asyncio
async def test_mail_from_another_connected_brand_is_skipped():
    other = {"support_email": "help@other-store.com", "gmail_send_email": "owner@other-store.com"}
    inbox = Inbox()
    inbox.brands = [BRAND, other]
    result = await inbox.deliver(_raw(sender="Other <owner@other-store.com>"))
    assert result["reason"] == "brand_owned_sender"
    inbox.process.assert_not_awaited()


def test_received_time_comes_from_the_mail_date_header():
    raw = _raw().replace(b"Subject:", b"Date: Wed, 09 Dec 2026 10:00:00 +0200\nSubject:", 1)
    assert fwd.parse_forwarded_email(raw)["received_at"] == "2026-12-09T08:00:00+00:00"


@pytest.mark.asyncio
async def test_a_discarded_message_never_comes_back():
    inbox = Inbox()
    message_id, _ = fwd.forwarding_message_ids("brand-1", fwd.parse_forwarded_email(_raw()), _raw())
    inbox.discarded.add(message_id)
    assert (await inbox.deliver(_raw()))["status"] == "discarded"
    inbox.process.assert_not_awaited()
