-- Kirdaar Studio 2026 Migration (PostgreSQL / Supabase / Neon)
-- Adds server-side Category Exclusivity Locks, Creative Pairs, Holdout Tests,
-- Character Index Aggregations, and Agent API Keys.

BEGIN;

CREATE TABLE IF NOT EXISTS locks (
    id TEXT PRIMARY KEY,
    character_id TEXT NOT NULL,
    brand_name TEXT NOT NULL,
    brand_id TEXT NOT NULL,
    category TEXT NOT NULL,
    market TEXT NOT NULL,
    quarter TEXT NOT NULL, -- e.g. 'Q1 2027'
    status TEXT NOT NULL CHECK (status IN ('reserved', 'active', 'expired', 'released')),
    price_inr INTEGER NOT NULL DEFAULT 50000,
    payment_method TEXT NOT NULL DEFAULT 'invoice' CHECK (payment_method IN ('invoice', 'razorpay', 'demo')),
    payment_ref TEXT,
    is_demo BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);

-- Prevents double-booking the same (character, category, market, quarter) for real locks.
-- Demo rows (is_demo = TRUE) are strictly isolated from production exclusivity enforcement.
CREATE UNIQUE INDEX IF NOT EXISTS ux_locks_active_slot
    ON locks (character_id, category, market, quarter)
    WHERE status IN ('reserved', 'active') AND is_demo = FALSE;

CREATE INDEX IF NOT EXISTS ix_locks_character_market
    ON locks (character_id, market, quarter, status);

CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    org_name TEXT NOT NULL,
    email TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL DEFAULT 'creatives:write,locks:read,holdouts:write',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_used_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS creative_pairs (
    id TEXT PRIMARY KEY,
    character_id TEXT NOT NULL,
    brand TEXT NOT NULL,
    product_url TEXT NOT NULL,
    offer TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'en',
    format TEXT NOT NULL DEFAULT 'reel_9x16',
    fatigue_context JSONB NOT NULL DEFAULT '{}'::jsonb,
    character_reel JSONB NOT NULL,
    control_reel JSONB NOT NULL,
    tracking JSONB NOT NULL,
    compliance JSONB NOT NULL,
    api_key_id TEXT REFERENCES api_keys(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS holdout_tests (
    id TEXT PRIMARY KEY,
    pair_id TEXT REFERENCES creative_pairs(id) ON DELETE SET NULL,
    character_id TEXT NOT NULL,
    brand_name TEXT NOT NULL,
    category TEXT NOT NULL,
    market TEXT NOT NULL DEFAULT 'India',
    platform TEXT NOT NULL DEFAULT 'Meta',
    char_spend NUMERIC(12, 2) NOT NULL,
    char_impressions INTEGER NOT NULL,
    char_hook_rate_3s NUMERIC(6, 4) NOT NULL,
    char_ctr NUMERIC(6, 4) NOT NULL,
    char_conversions INTEGER NOT NULL,
    char_cpa NUMERIC(12, 2),
    ctrl_spend NUMERIC(12, 2) NOT NULL,
    ctrl_impressions INTEGER NOT NULL,
    ctrl_hook_rate_3s NUMERIC(6, 4) NOT NULL,
    ctrl_ctr NUMERIC(6, 4) NOT NULL,
    ctrl_conversions INTEGER NOT NULL,
    ctrl_cpa NUMERIC(12, 2),
    cpa_delta_pct NUMERIC(8, 2),
    hook_rate_lift_pct NUMERIC(8, 2),
    character_won BOOLEAN NOT NULL DEFAULT FALSE,
    qualified BOOLEAN NOT NULL DEFAULT FALSE,
    disqualification_reason TEXT,
    is_demo BOOLEAN NOT NULL DEFAULT FALSE,
    verified BOOLEAN NOT NULL DEFAULT FALSE,
    character_video_url TEXT,
    control_video_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_holdouts_lookup
    ON holdout_tests (character_id, category, market, is_demo, qualified);

CREATE TABLE IF NOT EXISTS character_index_stats (
    character_id TEXT NOT NULL,
    category TEXT NOT NULL,
    market TEXT NOT NULL,
    is_demo BOOLEAN NOT NULL DEFAULT FALSE,
    tests_run INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    win_rate NUMERIC(6, 4) NOT NULL DEFAULT 0,
    median_cpa_delta NUMERIC(8, 2) NOT NULL DEFAULT 0,
    median_hook_rate_lift NUMERIC(8, 2) NOT NULL DEFAULT 0,
    verified_spend NUMERIC(14, 2) NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (character_id, category, market, is_demo)
);

COMMIT;
