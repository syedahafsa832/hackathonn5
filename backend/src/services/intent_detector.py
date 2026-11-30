"""
AI Intent Detector
==================
Replaces all static keyword/regex action detection with a single Mistral LLM call.
Detects action type, order ID, and address text from any customer message phrasing.
Fail-open: keyword fallback fires if LLM is unavailable.
"""
import json
import logging
import os
import re
import time
from dataclasses import dataclass, field
from typing import Optional, Dict, Any

from openai import OpenAI

from src.services.mistral_limiter import call_with_limit

logger = logging.getLogger(__name__)

ADDRESS_PARSE_PROMPT = """Parse this address text into structured fields. Respond with valid JSON only.

Required JSON format:
{{"address1": "...", "address2": "...", "city": "...", "province": "...", "zip": "...", "country": "..."}}

Rules:
- address1: street number + street name (e.g. "123 Main St")
- address2: apartment/suite/unit if present, else ""
- city: city name
- province: state/province abbreviation (e.g. "NY", "CA") or full name
- zip: postal/zip code
- country: 2-letter ISO code (e.g. "US", "GB", "PK") — infer from context, default "US"
- Use "" for any field that cannot be determined

Address text:
{address_text}"""

INTENT_PROMPT = """Classify this customer support message. Respond with valid JSON only — no explanation.

action_type options:
- "restore_order" — customer accidentally cancelled their order and wants it back/restored/reactivated. Key phrases: "mistakenly canceled", "accidentally canceled", "please get it back", "restore my order", "undo my cancellation", "cancel was a mistake", "reactivate". IMPORTANT: classify as restore_order even if the message contains the word "cancel" — if the customer wants to UN-cancel, it is restore_order NOT cancel.
- "address_change" — customer wants to change or update their delivery/shipping address
- "reship" — package not received, lost, stolen, missing, marked delivered but not arrived
- "cancel" — customer wants to CANCEL an active order they no longer want, before it ships (NOT restore — they want it stopped; NOT a return, which is for an item already received)
- "return" — customer wants to send an item they already RECEIVED back for a refund, OR is asking whether THEIR OWN order/item is eligible to be returned / still within the return window (a return-eligibility question about a specific order is "return", not "refund" and not "none" — the customer wants to know about a return, not money back for some unrelated reason, and this is not a general policy question since it's about their own order). Key phrases: "return this", "send it back", "want to return", "return my order", "return item X", "how do I return", "changed my mind" (about a received item), "don't want this anymore" (about a received item), "am I eligible to return order #X", "is my order still within the return window", "can I still return #X". Does NOT include wanting a different size/color/product instead — that is "exchange".
- "exchange" — customer wants to swap a received item for a DIFFERENT size, color, or product (not just their money back). Key phrases: "exchange this", "wrong size", "doesn't fit", "need a bigger/smaller one", "can I swap this", "can I get another size/color", "I ordered the wrong size", "change this from M to L", "same item in another size". If the customer names or implies a specific replacement (a size, a color, a different product), it is "exchange", not "return".
- "refund" — customer wants money back for a reason OTHER than sending a physical item back (e.g. billed incorrectly, price adjustment, item damaged/wrong and no replacement wanted). If the customer talks about sending something back, or asks whether their order is eligible to be returned, use "return" instead — never "refund" just because a return would eventually result in money back. If the customer wants a different size/color/product, use "exchange" instead.
- "none" — general question, tracking inquiry, product question, or a POLICY question about how returns/exchanges/refunds/cancellations work IN GENERAL, with no specific order of the customer's own in question (e.g. "what is your return policy", "what is your cancellation policy", "how long do I have to return something", "do you offer exchanges") — asking ABOUT a policy in the abstract is never an action request, even if it uses the words return/exchange/refund/cancel. The moment the customer asks about THEIR OWN order (names an order number, says "my order", "this order", "the one I got"), it is no longer a general policy question — classify by what they're asking about that order (e.g. "is order #1009 still within the return window?" is "return", not "none"). A past-tense statement or question about a cancellation that already happened ("why was my order cancelled?", "my order was cancelled") or a hypothetical ("what happens if I cancel?") is also "none" — the customer is not asking to cancel anything right now. Only classify as return/exchange/refund/cancel when the customer is asking to DO something to, or asking a return-eligibility question about, their own order right now.

Required JSON format:
{{"action_type": "...", "order_id": "...", "raw_address": "...", "exchange_target": "...", "confidence": 0.0}}

Rules:
- order_id: order number digits only (e.g. "1006"), or null if not mentioned
- raw_address: new address text verbatim if action_type is address_change, else null
- exchange_target: ONLY when action_type is "exchange" — the replacement the customer described, verbatim or lightly normalized (e.g. "size L", "black", "the hoodie in blue", "a different product"). null otherwise or if not yet stated.
- confidence: 0.0–1.0 reflecting how certain you are

Examples:
- "I want to know your return policy" -> {{"action_type": "none", ...}}
- "How long do I have to return things?" -> {{"action_type": "none", ...}}
- "I want to return order #1234" -> {{"action_type": "return", "order_id": "1234", ...}}
- "Is order #1009 still within the return window?" -> {{"action_type": "return", "order_id": "1009", ...}}
- "I'd like to return order #1009. Can you check if I'm eligible?" -> {{"action_type": "return", "order_id": "1009", ...}} (the customer said "return", not "refund" - classify by their actual word)
- "Can I exchange this for a size L?" -> {{"action_type": "exchange", "exchange_target": "size L", ...}}
- "Can I exchange this?" (no size/color/product mentioned yet) -> {{"action_type": "exchange", "exchange_target": null, ...}}
- "I actually want the black one in L" (replying to an earlier exchange conversation) -> {{"action_type": "exchange", "exchange_target": "black, size L", ...}}
{pending_context}
Customer message:
{message}"""

# Inserted into INTENT_PROMPT only when this ticket has a real, durable
# pending action (see return_actions_integration.py's
# find_pending_actions_for_ticket) - i.e. the EXISTENCE of something to
# potentially confirm is always a fact from the actions table, never a
# guess. What the customer's specific wording means GIVEN that fact
# ("yes", "absolutely", "that's fine", "cancel it", or something entirely
# unrelated) is then left to the same language understanding the model
# already uses to classify every fresh message - not a fixed phrase list.
_PENDING_CONTEXT_TEMPLATE = """
PENDING ACTION CONTEXT (real, durable state - not a guess): this conversation \
already has an unresolved "{action_type}" request for order #{order_number}, \
currently "{status}".
- If the customer's message agrees with, confirms, or continues THIS pending \
request — in any wording ("yes", "go ahead", "absolutely", "that's fine", \
"cancel it", "please proceed", etc.) — and does not name a different order \
number, classify action_type="{action_type}" and order_id="{order_number}".
- If the customer's message explicitly names a DIFFERENT order number, \
classify based on that new order instead — never keep the old one.
- If the customer's message is unrelated to this pending request (a new \
question, a different topic), classify normally based on the message alone \
— do not force an unrelated message to match the pending action.
"""

# Short fragment fallback — intentionally broad so any phrasing is caught
# restore_order must come BEFORE cancel — "mistakenly canceled" matches both
_RESTORE_FRAGS = [
    'get it back', 'restore', 'reactivate', 'un-cancel', 'undo cancel',
    'cancel my cancellation', 'mistakenly canceled', 'mistakenly cancelled',
    'accidentally canceled', 'accidentally cancelled',
    'please bring it back', 'get my order back', 'undo', 'reverse the cancel',
    "i didn't mean to cancel", "cancel was a mistake", "didn't mean to cancel",
    'bring it back', 'please activate', 'get it active',
]
_CANCEL_FRAGS = ['cancel', 'no longer want', 'changed my mind', "don't want", 'dont want', 'stop my order', 'stop the order']
# Exchange must be checked BEFORE return/refund — "wrong size" or "swap"
# phrasing also often contains words that would otherwise match the broader
# return/refund fragment lists (e.g. "send back the wrong size for a L").
_EXCHANGE_FRAGS = [
    'exchange', 'wrong size', "doesn't fit", 'doesnt fit', 'too small', 'too big', 'too large',
    'different size', 'other size', 'another size', 'another color', 'another colour',
    'need a bigger', 'need a smaller', 'swap this', 'swap it', 'can i swap',
    'in a different size', 'in another size', 'change this from', 'instead of this size',
]
_RETURN_FRAGS = ['return', 'send it back', 'send this back', 'sent it back', 'ship it back', 'no longer want it']
_REFUND_FRAGS = ['refund', 'money back', 'damaged', 'wrong item', 'get my money']
_ADDRESS_FRAGS = ['address', 'new address', 'delivery address', 'shipping address']
_RESHIP_FRAGS = ['not received', 'never received', 'not arrived', 'never arrived', 'missing', 'lost', 'stolen',
                 'not delivered', 'says delivered', "didn't receive", 'didnt receive', 'havent received',
                 "haven't received", 'never got', 'never came']
# Policy questions must never fall through to an action fragment match just
# because they share a word (e.g. "what is your return policy" contains
# "return"). Checked first in the fallback — if present, always "none".
_POLICY_QUESTION_FRAGS = [
    'return policy', 'exchange policy', 'refund policy', 'how long do i have',
    'what is your policy', "what's your policy", 'how does return', 'how does exchange',
    'how do returns work', 'how do exchanges work',
    # Cancellation-specific: 'cancel' is a single broad fragment below (so
    # "cancel #1012" reliably matches every real phrasing), which means a
    # policy question, a past-tense status statement, or a hypothetical
    # about cancelling would otherwise ALSO match it and get misrouted into
    # the mutation workflow just because they share that word. These are
    # checked first, same as the policy phrases above — if present, always
    # "none", never a cancel action.
    'cancellation policy', 'cancel policy', 'cancelation policy',
    'why was my order cancel', 'why is my order cancel', 'why did you cancel',
    'why was it cancel', 'my order was cancel', 'my order got cancel',
    'order has been cancel', 'order got cancel', 'what happens if i cancel',
    'what if i cancel',
]


@dataclass
class IntentResult:
    action_type: str          # "address_change" | "reship" | "cancel" | "return" | "exchange" | "refund" | "restore_order" | "none"
    order_id: Optional[str]   # order number digits only, or None
    raw_address: Optional[str]
    confidence: float
    source: str = field(default="llm")  # "llm" | "fallback"
    # Only meaningful when action_type == "exchange" — the replacement the
    # customer described (a size, color, or different product), verbatim or
    # lightly normalized. None when action_type != "exchange", or when it is
    # but the customer hasn't said what they want instead yet.
    exchange_target: Optional[str] = field(default=None)
    # Real usage from this LLM call (same shape as ai_provider_manager's
    # usage dict: prompt_tokens/completion_tokens/total_tokens - None, never
    # 0, if the response had no usage block - plus latency_ms). None when
    # source="fallback" (no LLM call was made) or the call raised before a
    # response existed. Not persisted to ai_conversations today - that table
    # logs one row per customer-facing message, and this is a separate,
    # internal classification call - logged instead via the existing
    # "[Intent] LLM -> ..." line so operators can grep it without a schema
    # change.
    usage: Optional[dict] = field(default=None)

    @property
    def has_action(self) -> bool:
        return self.action_type != "none"


NO_ACTION = IntentResult(action_type="none", order_id=None, raw_address=None, confidence=1.0, source="llm")


def _extract_order_id(text: str) -> Optional[str]:
    m = re.search(r'(?:order\s*#?\s*|#)(\d{3,8})', text, re.IGNORECASE)
    if m:
        return m.group(1)
    m = re.search(r'\b(\d{4,6})\b', text)
    return m.group(1) if m else None


# Extracted size/color words — used only to fill exchange_target in the
# keyword fallback (the LLM path extracts this via the prompt itself).
_SIZE_WORDS = ['xs', 'extra small', 'small', 'medium', 'large', 'extra large', 'xl', 'xxl', 'x-large',
               'x-small', 's', 'm', 'l']
_COLOR_WORDS = ['black', 'white', 'red', 'blue', 'green', 'yellow', 'pink', 'purple', 'orange',
                'grey', 'gray', 'brown', 'navy', 'beige', 'maroon', 'teal']


def _extract_exchange_target_fallback(message: str) -> Optional[str]:
    m = message.lower()
    found = [w for w in _SIZE_WORDS + _COLOR_WORDS if re.search(r'\b' + re.escape(w) + r'\b', m)]
    return ", ".join(found) if found else None


# LLM-unavailable-only degrade path (see _keyword_fallback's own note below) —
# not the primary mechanism for resolving a pending-action confirmation.
# When a real LLM call can run, PENDING ACTION CONTEXT in the prompt above
# lets the model judge arbitrary real-world phrasing via genuine language
# understanding; this fixed, necessarily-incomplete list only exists for
# the narrow window where no provider is reachable at all.
_BARE_AGREEMENT_FALLBACK_RE = re.compile(
    r"^(?:yes|yeah|yep|yup|sure|ok|okay|confirmed|absolutely)?[\s,\.!]*"
    r"(?:please)?[\s,\.!]*"
    r"(?:go\s*ahead|go\s*for\s*it|proceed|do\s*it|do\s*that|confirmed|"
    r"sounds\s*good|that\s*works|that.?s\s*fine)?[\s,\.!]*$"
)


def _looks_like_bare_agreement_fallback(message: str) -> bool:
    stripped = re.sub(r"[^\w\s']", " ", (message or "").lower())
    stripped = re.sub(r"\s+", " ", stripped).strip()
    if not stripped:
        return False
    m = _BARE_AGREEMENT_FALLBACK_RE.match(stripped)
    # The regex's every component is optional, so it also matches an empty
    # string - require it to have actually consumed the (non-empty) input.
    return bool(m) and m.group(0) == stripped


def _keyword_fallback(message: str, pending_action_context: Optional[Dict[str, Any]] = None) -> IntentResult:
    """Broad fragment matching — short tokens match across any phrasing."""
    m = message.lower()
    order_id = _extract_order_id(message)

    # Policy questions ("what is your return policy") must never be
    # misread as an action just because they share a word with one —
    # checked before any action fragment.
    if any(f in m for f in _POLICY_QUESTION_FRAGS):
        return IntentResult("none", order_id, None, 0.85, "fallback")

    if any(f in m for f in _ADDRESS_FRAGS):
        addr_match = re.search(
            r'(?:to|at|address[:\s]+|change to|update to)\s+(.{10,120})',
            message, re.IGNORECASE
        )
        raw_addr = addr_match.group(1).strip() if addr_match else None
        return IntentResult("address_change", order_id, raw_addr, 0.7, "fallback")
    if any(f in m for f in _RESHIP_FRAGS):
        return IntentResult("reship", order_id, None, 0.7, "fallback")
    # Check restore BEFORE cancel — "mistakenly canceled" must map to restore_order
    if any(f in m for f in _RESTORE_FRAGS):
        return IntentResult("restore_order", order_id, None, 0.8, "fallback")
    # Exchange BEFORE cancel/return/refund — "wrong size" etc. must not be
    # absorbed by the broader cancel/return fragment lists.
    if any(f in m for f in _EXCHANGE_FRAGS):
        target = _extract_exchange_target_fallback(message)
        return IntentResult("exchange", order_id, None, 0.7, "fallback", exchange_target=target)
    if any(f in m for f in _CANCEL_FRAGS):
        return IntentResult("cancel", order_id, None, 0.7, "fallback")
    if any(f in m for f in _RETURN_FRAGS):
        return IntentResult("return", order_id, None, 0.7, "fallback")
    if any(f in m for f in _REFUND_FRAGS):
        return IntentResult("refund", order_id, None, 0.7, "fallback")

    # Last resort, LLM unavailable only: a real, durable pending action
    # exists for this ticket (an actual actions-table row, not a guess)
    # AND this message names no order number of its own AND is nothing
    # more than a short, unambiguous agreement. See the fallback regex's
    # own comment - the LLM path is what actually understands arbitrary
    # phrasing; this only covers the narrow provider-outage window.
    if pending_action_context and not order_id and _looks_like_bare_agreement_fallback(message):
        pending_order = pending_action_context.get("order_number") or pending_action_context.get("order_id")
        pending_type = pending_action_context.get("action_type")
        if pending_order and pending_type:
            return IntentResult(str(pending_type), str(pending_order), None, 0.6, "fallback_pending_confirmation")

    return IntentResult("none", order_id, None, 0.9, "fallback")


class IntentDetector:
    """Singleton LLM-based intent detector for customer action requests."""

    def __init__(self):
        self._client: Optional[OpenAI] = None

    def _get_client(self) -> Optional[OpenAI]:
        if self._client is None:
            api_key = os.getenv("MISTRAL_API_KEY") or os.getenv("OPENAI_API_KEY")
            if not api_key:
                return None
            self._client = OpenAI(
                api_key=api_key,
                base_url=os.getenv("MISTRAL_API_BASE_URL", "https://api.mistral.ai/v1"),
                # max_retries=0: same rationale as ai_provider_manager.py's
                # chat/embedding clients - this detector has no key rotation
                # of its own (single MISTRAL_API_KEY/OPENAI_API_KEY), so an
                # SDK-internal retry on a rate-limited/slow key just doubles
                # this call's wait (up to 2x8s) for the same key, on every
                # single customer query (detect() runs unconditionally in
                # process_customer_query) - directly observed live as
                # "Retrying request to /chat/completions" pushing a request
                # past the frontend's 35s timeout even after the chat/
                # embedding clients were already fixed to max_retries=0.
                # _keyword_fallback() below already covers the failure path.
                max_retries=0,
                timeout=8.0,
            )
        return self._client

    async def detect(self, message: str, pending_action_context: Optional[Dict[str, Any]] = None) -> IntentResult:
        """Detect action intent. Falls back to keyword matching if LLM unavailable.

        pending_action_context, when provided, describes a real, durable
        pending action already staged for this ticket (see
        return_actions_integration.py's find_pending_actions_for_ticket) -
        e.g. {"action_type": "cancel", "order_number": "1009", "status":
        "pending"}. Its EXISTENCE is always a fact (a real actions-table
        row, resolved by the caller before this is ever invoked) - what
        the customer's own wording means given that fact ("yes", "go
        ahead", "absolutely", "cancel it", or something unrelated) is left
        to the same language understanding this call already uses to
        classify a fresh message, not a fixed phrase list."""
        client = self._get_client()
        if not client:
            logger.warning("[Intent] No LLM client — using keyword fallback")
            return _keyword_fallback(message, pending_action_context)

        pending_block = ""
        if pending_action_context and pending_action_context.get("action_type"):
            pending_block = _PENDING_CONTEXT_TEMPLATE.format(
                action_type=pending_action_context.get("action_type"),
                order_number=pending_action_context.get("order_number") or pending_action_context.get("order_id"),
                status=pending_action_context.get("status", "pending"),
            )
        prompt = INTENT_PROMPT.format(message=message[:1500], pending_context=pending_block)
        model = os.getenv("MISTRAL_MODEL", "mistral-large-latest")
        call_start = time.monotonic()

        try:
            try:
                response = await call_with_limit(lambda: client.chat.completions.create(
                    model=model,
                    messages=[{"role": "user", "content": prompt}],
                    temperature=0.0,
                    max_tokens=160,
                    response_format={"type": "json_object"},
                ))
            except Exception:
                response = await call_with_limit(lambda: client.chat.completions.create(
                    model=model,
                    messages=[{"role": "user", "content": prompt}],
                    temperature=0.0,
                    max_tokens=160,
                ))

            raw_usage = getattr(response, "usage", None)
            usage = {
                "prompt_tokens": getattr(raw_usage, "prompt_tokens", None) if raw_usage else None,
                "completion_tokens": getattr(raw_usage, "completion_tokens", None) if raw_usage else None,
                "total_tokens": getattr(raw_usage, "total_tokens", None) if raw_usage else None,
                "latency_ms": round((time.monotonic() - call_start) * 1000),
                "model": model,
            }

            raw = (response.choices[0].message.content or "").strip()
            data = json.loads(raw)

            action_type = str(data.get("action_type", "none")).lower()
            if action_type not in {"address_change", "reship", "cancel", "return", "exchange", "refund", "restore_order", "none"}:
                action_type = "none"

            raw_order = data.get("order_id")
            order_id = str(raw_order).strip() if raw_order and str(raw_order).strip().isdigit() else None
            if not order_id:
                order_id = _extract_order_id(message)

            confidence = max(0.0, min(1.0, float(data.get("confidence", 0.8))))
            raw_address = data.get("raw_address") or None
            exchange_target = data.get("exchange_target") or None
            if exchange_target is not None:
                exchange_target = str(exchange_target).strip()[:200] or None

            logger.info(
                f"[Intent] LLM classification action_type={action_type} "
                f"confidence={confidence:.2f} tokens={usage['total_tokens']} "
                f"latency_ms={usage['latency_ms']}; customer/order fields omitted."
            )
            return IntentResult(
                action_type, order_id, raw_address, confidence, "llm",
                exchange_target=exchange_target, usage=usage,
            )

        except Exception as e:
            if getattr(e, 'status_code', None) == 429 or "429" in str(e):
                logger.warning("[Intent] Rate limited — keyword fallback")
            else:
                logger.warning(f"[Intent] LLM failed; error_type={type(e).__name__} — keyword fallback")
            return _keyword_fallback(message)

    async def parse_address(self, raw_address: str) -> Optional[Dict[str, str]]:
        """Parse a raw address string into structured Shopify address fields.
        Returns None if LLM unavailable or parsing fails."""
        client = self._get_client()
        if not client:
            return None

        prompt = ADDRESS_PARSE_PROMPT.format(address_text=raw_address[:500])
        model = os.getenv("MISTRAL_MODEL", "mistral-large-latest")

        try:
            try:
                response = await call_with_limit(lambda: client.chat.completions.create(
                    model=model,
                    messages=[{"role": "user", "content": prompt}],
                    temperature=0.0,
                    max_tokens=150,
                    response_format={"type": "json_object"},
                ))
            except Exception:
                response = await call_with_limit(lambda: client.chat.completions.create(
                    model=model,
                    messages=[{"role": "user", "content": prompt}],
                    temperature=0.0,
                    max_tokens=150,
                ))

            raw = (response.choices[0].message.content or "").strip()
            data = json.loads(raw)

            # Require at least address1 + city to consider it parsed
            if not data.get("address1") or not data.get("city"):
                logger.warning("[Intent] Address parse incomplete; supplied address content omitted from logs.")
                return None

            structured = {
                "address1": str(data.get("address1", "")).strip(),
                "address2": str(data.get("address2", "")).strip(),
                "city": str(data.get("city", "")).strip(),
                "province": str(data.get("province", "")).strip(),
                "zip": str(data.get("zip", "")).strip(),
                "country": str(data.get("country", "US")).strip() or "US",
            }
            logger.info("[Intent] Address parsed successfully; address fields omitted from logs.")
            return structured

        except Exception as e:
            logger.warning(f"[Intent] Address parse failed; error_type={type(e).__name__}")
            return None


# Module-level singleton
intent_detector = IntentDetector()
