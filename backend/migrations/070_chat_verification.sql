-- One-time codes that prove a chat visitor owns the email on an order.
-- Only a keyed hash of the code is stored.
CREATE TABLE IF NOT EXISTS chat_verifications (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id      TEXT NOT NULL,
    brand_id       TEXT NOT NULL,
    email          TEXT NOT NULL,
    order_number   TEXT NOT NULL,
    code_hash      TEXT NOT NULL,
    attempts       INTEGER NOT NULL DEFAULT 0,
    expires_at     TIMESTAMPTZ NOT NULL,
    verified_until TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS chat_verifications_ticket ON chat_verifications (ticket_id);
CREATE INDEX IF NOT EXISTS chat_verifications_email ON chat_verifications (brand_id, email);

ALTER TABLE chat_verifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON chat_verifications FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON chat_verifications TO service_role;
