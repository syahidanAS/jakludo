-- Migrasi 028: PlayGo Weekly Rewards (CMS Admin Config, Campaigns, Versions, Player Progress & Claim Ledger)
-- Juga memperluas user_ludo_skins (expires_at, grant_source) dan diamond_transactions (WEEKLY_REWARD)
-- agar tidak membuat tabel wallet atau inventory skin terpisah.

ALTER TABLE user_ludo_skins
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS grant_source TEXT NOT NULL DEFAULT 'purchase';

CREATE INDEX IF NOT EXISTS idx_user_ludo_skins_expires
  ON user_ludo_skins (user_id, expires_at)
  WHERE expires_at IS NOT NULL;

ALTER TABLE diamond_transactions
  DROP CONSTRAINT IF EXISTS diamond_transactions_tx_type_check;

ALTER TABLE diamond_transactions
  ADD CONSTRAINT diamond_transactions_tx_type_check
  CHECK (tx_type IN ('TOPUP', 'CONVERSION', 'SKIN_PURCHASE', 'REFUND', 'ADMIN_ADJUSTMENT', 'WEEKLY_REWARD'));

CREATE TABLE IF NOT EXISTS weekly_reward_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  daily_roulette_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  weekly_streak_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  mystery_box_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  enabled_categories JSONB NOT NULL DEFAULT '{"coins":true,"diamonds":true,"ludo_skin":true,"temp_ludo_skin":true,"mystery_box":true,"shop_item":true}'::jsonb,
  default_timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  weekly_coins_budget_min_pct NUMERIC(6,2) NOT NULL DEFAULT 10.00,
  weekly_coins_budget_max_pct NUMERIC(6,2) NOT NULL DEFAULT 15.00,
  prevent_overlapping_claims BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS weekly_reward_campaigns (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  banner_url TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  start_at TIMESTAMPTZ,
  end_at TIMESTAMPTZ,
  daily_reset_time TEXT NOT NULL DEFAULT '00:00',
  weekly_start_day INTEGER NOT NULL DEFAULT 1 CHECK (weekly_start_day BETWEEN 0 AND 6),
  weekly_end_day INTEGER NOT NULL DEFAULT 0 CHECK (weekly_end_day BETWEEN 0 AND 6),
  recurring_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  recurring_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  allow_overlap_claims BOOLEAN NOT NULL DEFAULT FALSE,
  manual_status TEXT NOT NULL DEFAULT 'draft' CHECK (manual_status IN ('draft', 'scheduled', 'active', 'paused', 'ended')),
  published_version INTEGER NOT NULL DEFAULT 0 CHECK (published_version >= 0),
  draft_config JSONB NOT NULL,
  published_config JSONB,
  created_by TEXT,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_weekly_reward_campaigns_status
  ON weekly_reward_campaigns (manual_status, start_at, end_at);

CREATE TABLE IF NOT EXISTS weekly_reward_config_versions (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES weekly_reward_campaigns(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  config_snapshot JSONB NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  published_by TEXT,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, version)
);

CREATE INDEX IF NOT EXISTS idx_weekly_reward_versions_campaign
  ON weekly_reward_config_versions (campaign_id, version DESC);

CREATE TABLE IF NOT EXISTS weekly_reward_player_progress (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  week_key TEXT NOT NULL,
  streak_days JSONB NOT NULL DEFAULT '[]'::jsonb,
  claimed_dates JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_spin_date TEXT,
  last_streak_date TEXT,
  streak_completed BOOLEAN NOT NULL DEFAULT FALSE,
  bonus_claimed BOOLEAN NOT NULL DEFAULT FALSE,
  mystery_box_entitlements JSONB NOT NULL DEFAULT '{}'::jsonb,
  mystery_box_opened_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, campaign_id, week_key)
);

CREATE INDEX IF NOT EXISTS idx_weekly_reward_progress_user_week
  ON weekly_reward_player_progress (user_id, week_key);

CREATE TABLE IF NOT EXISTS weekly_reward_claims (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  campaign_id TEXT NOT NULL,
  campaign_name TEXT NOT NULL DEFAULT '',
  config_version INTEGER NOT NULL CHECK (config_version >= 1),
  week_key TEXT NOT NULL,
  date_key TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('daily_roulette', 'weekly_streak', 'streak_bonus', 'mystery_box', 'duplicate_compensation')),
  slot_id TEXT,
  reward_name TEXT NOT NULL,
  reward_type TEXT NOT NULL,
  reward_quantity INTEGER NOT NULL DEFAULT 0 CHECK (reward_quantity >= 0),
  reward_reference TEXT,
  probability_at_selection NUMERIC(8,4),
  transaction_ref TEXT,
  idempotency_key TEXT UNIQUE,
  is_duplicate_compensation BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_weekly_reward_claims_user_created
  ON weekly_reward_claims (user_id, claimed_at DESC);

CREATE INDEX IF NOT EXISTS idx_weekly_reward_claims_campaign_created
  ON weekly_reward_claims (campaign_id, claimed_at DESC);

CREATE INDEX IF NOT EXISTS idx_weekly_reward_claims_date_source
  ON weekly_reward_claims (date_key, source);
