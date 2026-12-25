-- Early-access applications; Shopify one-time OAuth state, expiring tokens, privacy request log.
-- Apply BEFORE deploying the code that uses it. Additive and re-runnable.
BEGIN;

ALTER TABLE brands ADD COLUMN IF NOT EXISTS shopify_refresh_token TEXT;          -- encrypted
ALTER TABLE brands ADD COLUMN IF NOT EXISTS shopify_token_expires_at TIMESTAMPTZ;
ALTER TABLE brands ADD COLUMN IF NOT EXISTS shopify_refresh_expires_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS shopify_oauth_states (
    nonce      TEXT PRIMARY KEY,
    brand_id   TEXT NOT NULL,
    shop       TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS shopify_privacy_requests (
    webhook_id   TEXT PRIMARY KEY,
    topic        TEXT NOT NULL,
    shop         TEXT NOT NULL,
    payload      JSONB NOT NULL,
    received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS early_access_applications (
    email           TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    store_url       TEXT NOT NULL,
    monthly_tickets TEXT,
    note            TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE early_access_applications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON early_access_applications FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON early_access_applications TO service_role;

ALTER TABLE shopify_oauth_states     ENABLE ROW LEVEL SECURITY;
ALTER TABLE shopify_privacy_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON shopify_oauth_states, shopify_privacy_requests FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON shopify_oauth_states, shopify_privacy_requests TO service_role;

COMMIT;
