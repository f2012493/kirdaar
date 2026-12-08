-- Kirdaar Studio 2026 Migration (SQLite 3.35+)
-- Mirrors 001_kirdaar_2026.sql for local development, edge SQLite/Turso, and automated tests.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS locks (
    id TEXT PRIMARY KEY,
    character_id TEXT NOT NULL,
    brand_name TEXT NOT NULL,
    brand_id TEXT NOT NULL,
    category TEXT NOT NULL,
    market TEXT NOT NULL,
    quarter TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('reserved', 'active', 'expired', 'released')),
    price_inr INTEGER NOT NULL DEFAULT 50000,
    payment_method TEXT NOT NULL DEFAULT 'invoice' CHECK (payment_method IN ('invoice', 'razorpay', 'demo')),
    payment_ref TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

-- Server-side uniqueness constraint preventing double-booking of real locks
CREATE UNIQUE INDEX IF NOT EXISTS ux_locks_active_slot
    ON locks (character_id, category, market, quarter)
    WHERE status IN ('reserved', 'active') AND is_demo = 0;

CREATE INDEX IF NOT EXISTS ix_locks_character_market
    ON locks (character_id, market, quarter, status);

CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    org_name TEXT NOT NULL,
    email TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL DEFAULT 'creatives:write,locks:read,holdouts:write',
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS creative_pairs (
    id TEXT PRIMARY KEY,
    character_id TEXT NOT NULL,
    brand TEXT NOT NULL,
    product_url TEXT NOT NULL,
    offer TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'en',
    format TEXT NOT NULL DEFAULT 'reel_9x16',
    fatigue_context_json TEXT NOT NULL DEFAULT '{}',
    character_reel_json TEXT NOT NULL,
    control_reel_json TEXT NOT NULL,
    tracking_json TEXT NOT NULL,
    compliance_json TEXT NOT NULL,
    api_key_id TEXT REFERENCES api_keys(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS holdout_tests (
    id TEXT PRIMARY KEY,
    pair_id TEXT REFERENCES creative_pairs(id) ON DELETE SET NULL,
    character_id TEXT NOT NULL,
    brand_name TEXT NOT NULL,
    category TEXT NOT NULL,
    market TEXT NOT NULL DEFAULT 'India',
    platform TEXT NOT NULL DEFAULT 'Meta',
    char_spend REAL NOT NULL,
    char_impressions INTEGER NOT NULL,
    char_hook_rate_3s REAL NOT NULL,
    char_ctr REAL NOT NULL,
    char_conversions INTEGER NOT NULL,
    char_cpa REAL,
    ctrl_spend REAL NOT NULL,
    ctrl_impressions INTEGER NOT NULL,
    ctrl_hook_rate_3s REAL NOT NULL,
    ctrl_ctr REAL NOT NULL,
    ctrl_conversions INTEGER NOT NULL,
    ctrl_cpa REAL,
    cpa_delta_pct REAL,
    hook_rate_lift_pct REAL,
    character_won INTEGER NOT NULL DEFAULT 0 CHECK (character_won IN (0, 1)),
    qualified INTEGER NOT NULL DEFAULT 0 CHECK (qualified IN (0, 1)),
    disqualification_reason TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
    verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
    character_video_url TEXT,
    control_video_url TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_holdouts_lookup
    ON holdout_tests (character_id, category, market, is_demo, qualified);

CREATE TABLE IF NOT EXISTS character_index_stats (
    character_id TEXT NOT NULL,
    category TEXT NOT NULL,
    market TEXT NOT NULL,
    is_demo INTEGER NOT NULL DEFAULT 0 CHECK (is_demo IN (0, 1)),
    tests_run INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    win_rate REAL NOT NULL DEFAULT 0,
    median_cpa_delta REAL NOT NULL DEFAULT 0,
    median_hook_rate_lift REAL NOT NULL DEFAULT 0,
    verified_spend REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (character_id, category, market, is_demo)
);
