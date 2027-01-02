"""Static regression checks for versioned email AI-processing consent."""
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
MIGRATION = BACKEND / "migrations" / "066_email_ai_processing_consent.sql"


def test_consent_migration_adds_version_and_timestamp_without_backfilling_consent():
    sql = MIGRATION.read_text(encoding="utf-8")
    assert "email_ai_processing_consent_at timestamptz" in sql
    assert "email_ai_processing_consent_version text" in sql
    # Existing merchants are paused; the migration must not invent consent.
    assert "UPDATE public.brands" in sql
    assert "email_ai_processing_consent_version IS DISTINCT FROM '2026-11-28-v1'" in sql
    assert "SET inbound_email_enabled = false" in sql
    assert "gmail_token = NULL" in sql
    assert "gmail_connected = false" in sql
    assert "gmail_email = NULL" in sql
    assert "SET email_ai_processing_consent_at" not in sql


def test_consent_is_checked_by_inbound_processor_before_ticket_and_ai_path():
    source = (BACKEND / "src/services/email_forwarding_service.py").read_text(encoding="utf-8")
    consent_guard = source.index("email_ai_processing_consent_required")
    ticket_lookup = source.index('"tickets"', source.index("async def process_forwarded_email"))
    assert consent_guard < ticket_lookup
    assert "not brand.get(\"email_ai_processing_consent_at\")" in source


def test_activation_requires_current_consent_and_consent_endpoint_records_it():
    source = (BACKEND / "src/api/routes/brand_gmail.py").read_text(encoding="utf-8")
    assert 'EMAIL_AI_PROCESSING_CONSENT_VERSION = "2026-11-28-v1"' in source
    assert 'email-forwarding/consent' in source
    assert 'email_ai_processing_consent_at' in source
    assert 'email_ai_processing_consent_version' in source
    assert 'Review and accept the email AI-processing consent' in source



def test_consent_endpoint_requires_affirmative_versioned_payload():
    route = (BACKEND / "src/api/routes/brand_gmail.py").read_text(encoding="utf-8")
    ui = (BACKEND.parent / "dashboard/src/components/EmailForwardingSetup.jsx").read_text(encoding="utf-8")
    assert "payload: EmailAIProcessingConsentRequest" in route
    assert "accepted: StrictBool" in route
    assert "if payload.accepted is not True" in route
    assert "payload.policy_version != EMAIL_AI_PROCESSING_CONSENT_VERSION" in route
    # One place records consent, and only after the merchant ticks the box.
    assert ui.count("/consent`") == 1
    assert ui.count("accepted: true") == 1
    assert ui.count("policy_version: EMAIL_AI_PROCESSING_CONSENT_VERSION") == 1
    assert "const EMAIL_AI_PROCESSING_CONSENT_VERSION = '2026-11-28-v1'" in ui
    assert "const [agreed, setAgreed] = useState(false)" in ui
    assert "onClick={onAgree} loading={busy} disabled={!agreed}" in ui
    # Consent comes before the steps that connect sending and turn on forwarding.
    assert ui.index("onAgree={saveConsent}") < ui.index("onConnect={connectGmail}") < ui.index("onActivate={activate}")
