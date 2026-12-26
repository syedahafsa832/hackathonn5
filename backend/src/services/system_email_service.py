"""
System Email Service
=====================
Sends tResolv's own system/auth emails (password reset, and — since the
Supabase Send Email Hook is global across every auth email type — signup
confirmation, magic link, email change, and invite too) via Resend's
HTTP API.

Deliberately separate from brand_gmail_service.py, which sends
customer-facing support replies through each MERCHANT's own connected
Gmail account. That's the wrong shape for these emails: a password reset
must come from tResolv itself and must work even for a tenant with no
brand or Gmail connection yet, not from a merchant's personal inbox.

Originally sent over raw SMTP, but Render's free tier blocks all
outbound traffic to SMTP ports (25/465/587) as of September 2025 —
confirmed via Render's own changelog, not an assumption — which made
every send fail with a connection-level TimeoutError regardless of host,
port, or credentials. Resend's API is plain HTTPS (port 443), which
Render's free tier does not block, so no paid-plan upgrade is required.

The Resend API key is read from an environment variable only, never
exposed to the frontend, and never included in any exception message
that gets logged.
"""
import os
import html
import logging
from typing import Optional
import requests

logger = logging.getLogger(__name__)

RESEND_API_KEY = os.getenv("RESEND_API_KEY", "")

# onboarding@resend.dev works without verifying a domain in Resend, but only
# for sending to the Resend account's own email - it's a shared test sender,
# never something a real customer-facing password reset should appear to
# come from. Same production-detection convention as admin_alert_service.py
# (defaults to "production" when unset, so an unconfigured deploy fails
# safe rather than assuming it's just someone's local dev box). Only a
# confirmed non-production environment gets the test-sender fallback; in
# production, a missing SYSTEM_EMAIL_FROM_EMAIL leaves this None, which
# _is_configured() below treats as "not configured" - a loud, logged
# failure to send, never a silent switch to the Resend sandbox address.
_ENVIRONMENT = os.getenv("ENVIRONMENT") or os.getenv("ENV") or "production"
_DEV_ONLY_FALLBACK_FROM_EMAIL = "onboarding@resend.dev" if _ENVIRONMENT != "production" else None
SYSTEM_EMAIL_FROM_EMAIL = os.getenv("SYSTEM_EMAIL_FROM_EMAIL") or _DEV_ONLY_FALLBACK_FROM_EMAIL
SYSTEM_EMAIL_FROM_NAME = os.getenv("SYSTEM_EMAIL_FROM_NAME", "tResolv")

_RESEND_API_URL = "https://api.resend.com/emails"
_BRAND_COLOR = "#0EA5B7"


def _is_configured() -> bool:
    return bool(RESEND_API_KEY and SYSTEM_EMAIL_FROM_EMAIL)


def _send(to_email: str, subject: str, html_body: str, text_body: str) -> bool:
    """Send one email via Resend's HTTP API. Returns True/False — never
    raises past this boundary. On failure, logs only the HTTP status code
    and the exception's class name, never the response body or the
    exception message, since Resend's error responses can describe the
    request in enough detail to be worth keeping out of a shared log
    stream even though they don't contain the API key itself."""
    if not _is_configured():
        logger.error("[SystemEmail] Resend is not configured (missing RESEND_API_KEY) — email not sent")
        return False

    try:
        resp = requests.post(
            _RESEND_API_URL,
            headers={
                "Authorization": f"Bearer {RESEND_API_KEY}",
                "Content-Type": "application/json",
            },
            json={
                "from": f"{SYSTEM_EMAIL_FROM_NAME} <{SYSTEM_EMAIL_FROM_EMAIL}>",
                "to": [to_email],
                "subject": subject,
                "html": html_body,
                "text": text_body,
            },
            timeout=15,
        )
        if resp.status_code >= 400:
            status_code = resp.status_code
            logger.error(f"[SystemEmail] Delivery failed; status_code={status_code}; recipient and subject omitted.")
            return False
        logger.info("[SystemEmail] Transactional email sent; recipient and subject omitted from logs.")
        return True
    except Exception as e:
        logger.error(f"[SystemEmail] Transactional email delivery failed; error_type={type(e).__name__}; recipient and subject omitted.")
        return False


def _shell(preheader: str, heading: str, body_html: str, action_label: str, action_url: str, footnote: str) -> str:
    return f"""<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <span style="display:none;font-size:1px;color:#F1F5F9;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">{preheader}</span>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F1F5F9;padding:40px 16px;">
    <tr><td align="center">
      <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;max-width:480px;width:100%;">
        <tr><td style="padding:32px 32px 0 32px;">
          <div style="font-size:20px;font-weight:700;color:#0F172A;">
            <span style="color:{_BRAND_COLOR};">t</span>Resolv
          </div>
        </td></tr>
        <tr><td style="padding:24px 32px 8px 32px;">
          <h1 style="margin:0;font-size:20px;color:#0F172A;">{heading}</h1>
        </td></tr>
        <tr><td style="padding:8px 32px 24px 32px;font-size:14px;line-height:1.6;color:#475569;">
          {body_html}
        </td></tr>
        <tr><td style="padding:0 32px 32px 32px;">
          <a href="{action_url}" style="display:inline-block;background:{_BRAND_COLOR};color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 24px;border-radius:6px;">{action_label}</a>
        </td></tr>
        <tr><td style="padding:0 32px 24px 32px;font-size:12px;color:#94A3B8;word-break:break-all;">
          Or copy and paste this link into your browser:<br />
          <a href="{action_url}" style="color:{_BRAND_COLOR};">{action_url}</a>
        </td></tr>
        <tr><td style="padding:16px 32px 32px 32px;border-top:1px solid #E2E8F0;font-size:12px;color:#94A3B8;">
          {footnote}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>"""


def send_password_reset_email(to_email: str, reset_url: str) -> bool:
    """The fully-branded password reset email."""
    subject = "Reset your tResolv password"
    body_html = "You requested a password reset for your tResolv account. Click the button below to choose a new password."
    html = _shell(
        preheader="Reset your tResolv password",
        heading="Reset your password",
        body_html=body_html,
        action_label="Reset password",
        action_url=reset_url,
        footnote="This link will expire soon for your security. If you didn't request this, you can safely ignore this email — your password won't be changed.",
    )
    text = (
        "Reset your tResolv password\n\n"
        "You requested a password reset for your tResolv account.\n"
        "Open this link to choose a new password:\n\n"
        f"{reset_url}\n\n"
        "This link will expire soon for your security. If you didn't request this, "
        "you can safely ignore this email — your password won't be changed."
    )
    return _send(to_email, subject, html, text)


def send_admin_notification(to_email: str, subject: str, text_body: str) -> bool:
    """Plain internal admin notification (critical-error alerts, manual
    upgrade-request pings) - no branded shell/CTA button like the tenant-
    facing templates above, just the given text rendered simply. Reuses the
    same Resend-backed _send() every other system email goes through, so
    there is only ever one delivery path."""
    html_body = (
        "<div style=\"font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,monospace,sans-serif;"
        "font-size:13px;color:#0F172A;white-space:pre-wrap;line-height:1.5;\">"
        f"{html.escape(text_body)}"
        "</div>"
    )
    return _send(to_email, subject, html_body, text_body)


def send_order_verification_code(to_email: str, code: str, store_name: str) -> bool:
    """One-time code proving a chat visitor owns the email on an order."""
    text = (f"Your verification code for {store_name} is {code}\n\n"
            "Type it into the chat window to see your order. It expires in 10 minutes.\n"
            "If you didn't ask for this, you can ignore this email.")
    html_body = f"<p style=\"font-family:sans-serif;white-space:pre-wrap\">{html.escape(text)}</p>"
    return _send(to_email, f"{code} is your verification code", html_body, text)


def send_generic_auth_email(to_email: str, subject: str, action_label: str, action_url: str) -> bool:
    """
    Fallback for non-recovery Supabase auth email types (signup confirmation,
    magic link, email change, invite) so enabling the Send Email Hook — which
    is global across every auth email type, not scopable to recovery only —
    doesn't silently break those flows. Simpler template, same sender.
    """
    body_html = f"tResolv account notification: {subject.lower()}. Click the button below to continue."
    html = _shell(
        preheader=subject,
        heading=subject,
        body_html=body_html,
        action_label=action_label,
        action_url=action_url,
        footnote="If you didn't expect this email, you can safely ignore it.",
    )
    text = f"{subject}\n\n{action_label}: {action_url}\n\nIf you didn't expect this email, you can safely ignore it."
    return _send(to_email, subject, html, text)


def send_usage_notice(to_email: str, threshold: int, used: int, limit: int, unit: str, renews: Optional[str] = None) -> bool:
    """80% / 100% plan usage notice. No upsell is applied automatically."""
    noun = "AI-assisted conversations" if unit == "conversation" else "free trial AI replies"
    subject = (f"Luna has reached your {noun} limit" if threshold >= 100
               else f"You've used {threshold}% of your {noun}")
    lines = [f"You've used {min(used, limit)} of {limit} {noun}."]
    if threshold >= 100:
        lines.append("Incoming messages are still saved, and new cases now go to your team.")
    if renews:
        lines.append(f"Your allowance renews on {renews}.")
    lines.append("We never charge for extra usage or change your plan automatically.")
    text = "\n\n".join(lines)
    html = "".join(f"<p>{line}</p>" for line in lines)
    return _send(to_email, subject, html, text)
