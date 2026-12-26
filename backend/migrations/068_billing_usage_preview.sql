-- Holiday launch: Paddle billing state, atomic conversation usage, AI cost log
-- and the public "Interview Luna" preview. Additive only: no existing column is
-- dropped or rewritten, so existing accounts and data are unaffected.
-- Idempotent (safe to re-run).

BEGIN;

-- ── Paddle subscription state (one subscription per tenant) ──────────────
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_provider TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS paddle_customer_id TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS paddle_subscription_id TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS paddle_subscription_status TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS paid_until TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_period_start TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_period_end TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_cancel_at TIMESTAMPTZ;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_hold TEXT;            -- 'refunded' | 'chargeback'
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_hold_txn TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_hold_plan TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS billing_hold_until TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_tenants_paddle_subscription
    ON tenants (paddle_subscription_id) WHERE paddle_subscription_id IS NOT NULL;

-- Checkouts we created server-side. A payment is only ever attributed to a
-- tenant through this table (or a subscription already linked from it), never
-- through anything the browser sends.
CREATE TABLE IF NOT EXISTS billing_checkouts (
    transaction_id TEXT PRIMARY KEY,
    tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    plan           TEXT NOT NULL,
    environment    TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS paddle_events (
    event_id     TEXT PRIMARY KEY,
    event_type   TEXT NOT NULL,
    occurred_at  TIMESTAMPTZ,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── Usage: one row per AI turn ───────────────────────────────────────────
-- Turns sharing a group_id are ONE billable conversation (up to 6 turns
-- within 7 days of the first).
CREATE TABLE IF NOT EXISTS ai_usage_turns (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    conversation_key TEXT NOT NULL,
    group_id         UUID NOT NULL,
    unit             TEXT NOT NULL CHECK (unit IN ('conversation', 'reply')),
    period_start     TIMESTAMPTZ NOT NULL,
    status           TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'success', 'released')),
    expires_at       TIMESTAMPTZ NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_turns_period ON ai_usage_turns (tenant_id, period_start, status);
CREATE INDEX IF NOT EXISTS idx_ai_usage_turns_conv ON ai_usage_turns (tenant_id, conversation_key);

CREATE TABLE IF NOT EXISTS usage_notifications (
    tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    period_start TIMESTAMPTZ NOT NULL,
    threshold    INTEGER NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, period_start, threshold)
);

-- The tenants row lock serialises concurrent requests from one merchant, so
-- two simultaneous messages can never both take the last slot.
CREATE OR REPLACE FUNCTION reserve_ai_turn(
    p_tenant UUID, p_key TEXT, p_unit TEXT, p_limit INTEGER, p_period_start TIMESTAMPTZ
) RETURNS JSONB LANGUAGE plpgsql SET search_path = public AS $fn$
DECLARE
    v_total INTEGER;
    v_used  INTEGER;
    v_group UUID;
    v_period TIMESTAMPTZ := p_period_start;
    v_id    UUID;
BEGIN
    SELECT COALESCE(ai_replies_used_total, 0) INTO v_total FROM tenants WHERE id = p_tenant FOR UPDATE;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('allowed', true, 'reservation_id', NULL);
    END IF;

    IF p_unit = 'reply' THEN
        SELECT v_total + count(*) INTO v_used FROM ai_usage_turns
         WHERE tenant_id = p_tenant AND unit = 'reply' AND status = 'reserved' AND expires_at > clock_timestamp();
    ELSE
        -- An open conversation (first turn under 7 days old, under 6 turns)
        -- continues for free, even when the merchant is at the limit.
        SELECT group_id, min(period_start) INTO v_group, v_period FROM ai_usage_turns
         WHERE tenant_id = p_tenant AND conversation_key = p_key AND unit = 'conversation'
           AND (status = 'success' OR (status = 'reserved' AND expires_at > clock_timestamp()))
         GROUP BY group_id
        HAVING min(created_at) > clock_timestamp() - interval '7 days' AND count(*) < 6
         ORDER BY min(created_at) DESC
         LIMIT 1;

        SELECT count(DISTINCT group_id) INTO v_used FROM ai_usage_turns
         WHERE tenant_id = p_tenant AND unit = 'conversation' AND period_start = p_period_start
           AND (status = 'success' OR (status = 'reserved' AND expires_at > clock_timestamp()));
    END IF;

    IF v_group IS NULL THEN
        IF v_used >= p_limit THEN
            RETURN jsonb_build_object('allowed', false, 'used', v_used, 'limit', p_limit);
        END IF;
        v_group := gen_random_uuid();
        v_period := p_period_start;
    END IF;

    INSERT INTO ai_usage_turns (tenant_id, conversation_key, group_id, unit, period_start, expires_at, created_at)
    VALUES (p_tenant, p_key, v_group, p_unit, v_period, clock_timestamp() + interval '10 minutes', clock_timestamp())
    RETURNING id INTO v_id;

    RETURN jsonb_build_object('allowed', true, 'reservation_id', v_id, 'used', v_used, 'limit', p_limit);
END $fn$;

-- Turns a reservation into counted usage. Safe to call twice.
CREATE OR REPLACE FUNCTION commit_ai_turn(p_id UUID) RETURNS JSONB
LANGUAGE plpgsql SET search_path = public AS $fn$
DECLARE
    v_turn ai_usage_turns%ROWTYPE;
    v_used INTEGER;
BEGIN
    UPDATE ai_usage_turns SET status = 'success' WHERE id = p_id AND status = 'reserved' RETURNING * INTO v_turn;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('committed', false);
    END IF;
    IF v_turn.unit = 'reply' THEN
        UPDATE tenants SET ai_replies_used_total = COALESCE(ai_replies_used_total, 0) + 1
         WHERE id = v_turn.tenant_id RETURNING ai_replies_used_total INTO v_used;
    ELSE
        SELECT count(DISTINCT group_id) INTO v_used FROM ai_usage_turns
         WHERE tenant_id = v_turn.tenant_id AND unit = 'conversation'
           AND period_start = v_turn.period_start AND status = 'success';
    END IF;
    RETURN jsonb_build_object('committed', true, 'used', v_used, 'period_start', v_turn.period_start);
END $fn$;

-- ── AI cost log ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ai_usage_costs (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID,
    purpose           TEXT NOT NULL DEFAULT 'support',
    provider          TEXT,
    model             TEXT,
    prompt_tokens     INTEGER,
    completion_tokens INTEGER,
    estimated_cost_usd NUMERIC(12, 6),   -- NULL when the model's price is unknown
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_costs_tenant ON ai_usage_costs (tenant_id, created_at);

-- ── Public interview preview (no link to any tenant or merchant data) ────
CREATE TABLE IF NOT EXISTS preview_sessions (
    token_hash     TEXT PRIMARY KEY,
    store_domain   TEXT NOT NULL,
    pages          JSONB NOT NULL DEFAULT '[]'::jsonb,
    questions_used INTEGER NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at     TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS preview_counters (
    bucket TEXT PRIMARY KEY,
    value  NUMERIC(12, 6) NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Adds p_amount to a counter only if the result stays within p_max.
CREATE OR REPLACE FUNCTION take_preview_quota(p_bucket TEXT, p_amount NUMERIC, p_max NUMERIC)
RETURNS BOOLEAN LANGUAGE plpgsql SET search_path = public AS $fn$
BEGIN
    INSERT INTO preview_counters (bucket, value) VALUES (p_bucket, 0) ON CONFLICT (bucket) DO NOTHING;
    UPDATE preview_counters SET value = value + p_amount, updated_at = now()
     WHERE bucket = p_bucket AND value + p_amount <= p_max;
    RETURN FOUND;
END $fn$;

-- Claims one of the session's questions; returns the new count or NULL.
CREATE OR REPLACE FUNCTION take_preview_question(p_token_hash TEXT, p_max INTEGER)
RETURNS INTEGER LANGUAGE sql SET search_path = public AS $fn$
    UPDATE preview_sessions SET questions_used = questions_used + 1
     WHERE token_hash = p_token_hash AND questions_used < p_max AND expires_at > now()
    RETURNING questions_used;
$fn$;

-- ── Lockdown: backend (service_role) only ────────────────────────────────
ALTER TABLE billing_checkouts   ENABLE ROW LEVEL SECURITY;
ALTER TABLE paddle_events       ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage_turns      ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage_costs      ENABLE ROW LEVEL SECURITY;
ALTER TABLE preview_sessions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE preview_counters    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing_checkouts, paddle_events, ai_usage_turns, usage_notifications,
              ai_usage_costs, preview_sessions, preview_counters FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON billing_checkouts, paddle_events, ai_usage_turns,
              usage_notifications, ai_usage_costs, preview_sessions, preview_counters TO service_role;

REVOKE ALL ON FUNCTION reserve_ai_turn(UUID, TEXT, TEXT, INTEGER, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION commit_ai_turn(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION take_preview_quota(TEXT, NUMERIC, NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION take_preview_question(TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_ai_turn(UUID, TEXT, TEXT, INTEGER, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION commit_ai_turn(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION take_preview_quota(TEXT, NUMERIC, NUMERIC) TO service_role;
GRANT EXECUTE ON FUNCTION take_preview_question(TEXT, INTEGER) TO service_role;

COMMIT;
