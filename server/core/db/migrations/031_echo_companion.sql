-- Migrasi 031: ECHO — Your Little Memory (PlayGo Virtual Companion Game)
-- Terintegrasi penuh dengan PlayGo users, Coins (leaderboard.points), dan Diamonds (diamond_wallets / diamond_transactions).

ALTER TABLE diamond_transactions
  DROP CONSTRAINT IF EXISTS diamond_transactions_tx_type_check;

ALTER TABLE diamond_transactions
  ADD CONSTRAINT diamond_transactions_tx_type_check
  CHECK (tx_type IN ('TOPUP', 'CONVERSION', 'SKIN_PURCHASE', 'REFUND', 'ADMIN_ADJUSTMENT', 'WEEKLY_REWARD', 'ECHO_PURCHASE', 'ECHO_REWARD'));

-- 1. Spesies Echo (Master Catalog)
CREATE TABLE IF NOT EXISTS echo_species (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  personality TEXT NOT NULL,
  element TEXT NOT NULL DEFAULT 'Light',
  rarity TEXT NOT NULL DEFAULT 'Common' CHECK (rarity IN ('Common', 'Uncommon', 'Rare', 'Epic', 'Legendary')),
  description TEXT NOT NULL DEFAULT '',
  lore TEXT NOT NULL DEFAULT '',
  discovery_location_id TEXT,
  discovery_hint TEXT NOT NULL DEFAULT '',
  discovery_condition JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_starter BOOLEAN NOT NULL DEFAULT FALSE,
  accent_color TEXT NOT NULL DEFAULT '#A78BFA',
  illustration_key TEXT NOT NULL DEFAULT 'lumi',
  custom_image_url TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Profil Pemain ECHO (Tanpa duplikasi saldo Coins/Diamonds)
CREATE TABLE IF NOT EXISTS echo_players (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  onboarded BOOLEAN NOT NULL DEFAULT FALSE,
  primary_companion_id TEXT,
  sound_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  animations_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_active_date TEXT,
  daily_streak INT NOT NULL DEFAULT 0 CHECK (daily_streak >= 0),
  total_explorations INT NOT NULL DEFAULT 0 CHECK (total_explorations >= 0),
  total_memories INT NOT NULL DEFAULT 0 CHECK (total_memories >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Echo milik Pemain (Companion Utama & Koleksi)
CREATE TABLE IF NOT EXISTS echo_player_companions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  species_id TEXT NOT NULL REFERENCES echo_species(id),
  name TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  level INT NOT NULL DEFAULT 1 CHECK (level >= 1),
  xp INT NOT NULL DEFAULT 0 CHECK (xp >= 0),
  affection INT NOT NULL DEFAULT 0 CHECK (affection >= 0),
  milestone_key TEXT NOT NULL DEFAULT 'stranger',
  energy INT NOT NULL DEFAULT 100 CHECK (energy BETWEEN 0 AND 100),
  max_energy INT NOT NULL DEFAULT 100 CHECK (max_energy >= 1),
  mood TEXT NOT NULL DEFAULT 'curious' CHECK (mood IN ('happy', 'curious', 'sleepy', 'excited', 'calm', 'surprised')),
  equipped_outfit_id TEXT,
  equipped_accessory_id TEXT,
  equipped_animation_id TEXT,
  discovery_source TEXT NOT NULL DEFAULT 'onboarding',
  last_energy_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_talk_at TIMESTAMPTZ,
  last_play_at TIMESTAMPTZ,
  last_walk_at TIMESTAMPTZ,
  last_observe_at TIMESTAMPTZ,
  last_gift_at TIMESTAMPTZ,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, species_id)
);

CREATE INDEX IF NOT EXISTS idx_echo_companions_user
  ON echo_player_companions (user_id, is_primary DESC, discovered_at ASC);

-- 4. Riwayat Pencapaian Milestone Hubungan
CREATE TABLE IF NOT EXISTS echo_companion_relationships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  companion_id TEXT NOT NULL REFERENCES echo_player_companions(id) ON DELETE CASCADE,
  milestone_key TEXT NOT NULL,
  milestone_label TEXT NOT NULL,
  affection_at_unlock INT NOT NULL DEFAULT 0,
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (companion_id, milestone_key)
);

-- 5. Lokasi Eksplorasi
CREATE TABLE IF NOT EXISTS echo_locations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  theme_key TEXT NOT NULL DEFAULT 'forest',
  cost_coins INT NOT NULL DEFAULT 100 CHECK (cost_coins >= 0),
  duration_seconds INT NOT NULL DEFAULT 1800 CHECK (duration_seconds >= 5),
  min_level INT NOT NULL DEFAULT 1 CHECK (min_level >= 1),
  min_affection INT NOT NULL DEFAULT 0 CHECK (min_affection >= 0),
  reward_coins_min INT NOT NULL DEFAULT 40 CHECK (reward_coins_min >= 0),
  reward_coins_max INT NOT NULL DEFAULT 90 CHECK (reward_coins_max >= reward_coins_min),
  reward_xp INT NOT NULL DEFAULT 25 CHECK (reward_xp >= 0),
  reward_affection INT NOT NULL DEFAULT 10 CHECK (reward_affection >= 0),
  reward_pool JSONB NOT NULL DEFAULT '[]'::jsonb,
  memory_template_id TEXT,
  discoverable_species_id TEXT REFERENCES echo_species(id) ON DELETE SET NULL,
  discovery_chance NUMERIC(5,4) NOT NULL DEFAULT 0.3000,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  deleted_at TIMESTAMPTZ,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Catatan Eksplorasi Pemain (Timer berbasis waktu server)
CREATE TABLE IF NOT EXISTS echo_explorations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  companion_id TEXT NOT NULL REFERENCES echo_player_companions(id) ON DELETE CASCADE,
  location_id TEXT NOT NULL REFERENCES echo_locations(id),
  cost_coins INT NOT NULL DEFAULT 0 CHECK (cost_coins >= 0),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CLAIMED', 'CANCELLED')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ NOT NULL,
  claimed_at TIMESTAMPTZ,
  rewards_granted JSONB NOT NULL DEFAULT '{}'::jsonb,
  memory_id TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_echo_explorations_user_status
  ON echo_explorations (user_id, status, ends_at ASC);

-- 7. Template Memory Moments
CREATE TABLE IF NOT EXISTS echo_memory_templates (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('Adventure', 'Friendship', 'Discovery', 'Milestone', 'Seasonal')),
  rarity TEXT NOT NULL DEFAULT 'Common' CHECK (rarity IN ('Common', 'Uncommon', 'Rare', 'Epic', 'Legendary')),
  trigger_type TEXT NOT NULL DEFAULT 'manual',
  trigger_ref TEXT,
  related_location_id TEXT,
  art_key TEXT NOT NULL DEFAULT 'first_meeting',
  custom_image_url TEXT NOT NULL DEFAULT '',
  is_seasonal BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Memory Album Pemain
CREATE TABLE IF NOT EXISTS echo_memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  companion_id TEXT REFERENCES echo_player_companions(id) ON DELETE SET NULL,
  species_id TEXT REFERENCES echo_species(id) ON DELETE SET NULL,
  template_id TEXT REFERENCES echo_memory_templates(id) ON DELETE SET NULL,
  location_id TEXT REFERENCES echo_locations(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('Adventure', 'Friendship', 'Discovery', 'Milestone', 'Seasonal')),
  rarity TEXT NOT NULL DEFAULT 'Common' CHECK (rarity IN ('Common', 'Uncommon', 'Rare', 'Epic', 'Legendary')),
  art_key TEXT NOT NULL DEFAULT 'first_meeting',
  is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, template_id)
);

CREATE INDEX IF NOT EXISTS idx_echo_memories_user_created
  ON echo_memories (user_id, created_at DESC);

-- 9. Katalog Item & Material
CREATE TABLE IF NOT EXISTS echo_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'material' CHECK (category IN ('material', 'gift', 'consumable', 'crafted')),
  rarity TEXT NOT NULL DEFAULT 'Common' CHECK (rarity IN ('Common', 'Uncommon', 'Rare', 'Epic', 'Legendary')),
  icon_key TEXT NOT NULL DEFAULT 'forest_leaf',
  affection_bonus INT NOT NULL DEFAULT 8 CHECK (affection_bonus >= 0),
  xp_bonus INT NOT NULL DEFAULT 10 CHECK (xp_bonus >= 0),
  sell_coins INT NOT NULL DEFAULT 10 CHECK (sell_coins >= 0),
  is_giftable BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Inventaris Material & Item Pemain
CREATE TABLE IF NOT EXISTS echo_player_inventory (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES echo_items(id) ON DELETE CASCADE,
  quantity INT NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, item_id)
);

-- 11. Resep Crafting
CREATE TABLE IF NOT EXISTS echo_crafting_recipes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  result_type TEXT NOT NULL DEFAULT 'item' CHECK (result_type IN ('item', 'cosmetic')),
  result_id TEXT NOT NULL,
  result_quantity INT NOT NULL DEFAULT 1 CHECK (result_quantity >= 1),
  min_level INT NOT NULL DEFAULT 1 CHECK (min_level >= 1),
  ingredients JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Habitat Dasar
CREATE TABLE IF NOT EXISTS echo_habitats (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  theme_key TEXT NOT NULL DEFAULT 'cozy_garden',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- 13. Katalog Toko Kosmetik & Pengalaman ECHO
CREATE TABLE IF NOT EXISTS echo_shop_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('outfits', 'accessories', 'habitat_decorations', 'memory_themes', 'special_animations', 'premium_experiences')),
  sub_slot TEXT NOT NULL DEFAULT 'decoration',
  currency TEXT NOT NULL CHECK (currency IN ('coins', 'diamonds')),
  price INT NOT NULL CHECK (price >= 1),
  rarity TEXT NOT NULL DEFAULT 'Common' CHECK (rarity IN ('Common', 'Uncommon', 'Rare', 'Epic', 'Legendary')),
  preview_key TEXT NOT NULL DEFAULT 'sparkle',
  custom_image_url TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. Item Kosmetik yang Dimiliki Pemain
CREATE TABLE IF NOT EXISTS echo_player_unlocks (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shop_item_id TEXT NOT NULL REFERENCES echo_shop_items(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'shop',
  unlocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, shop_item_id)
);

-- 15. Kustomisasi Habitat & Album Memori Pemain
CREATE TABLE IF NOT EXISTS echo_player_customizations (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  habitat_id TEXT NOT NULL DEFAULT 'cozy_garden',
  background_item_id TEXT,
  furniture_item_id TEXT,
  plant_item_id TEXT,
  decoration_item_id TEXT,
  lighting_item_id TEXT,
  weather_item_id TEXT,
  memory_theme_id TEXT,
  memory_frame_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. Log Pembelian ECHO (Idempoten + Audit)
CREATE TABLE IF NOT EXISTS echo_purchases (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shop_item_id TEXT NOT NULL REFERENCES echo_shop_items(id),
  currency TEXT NOT NULL CHECK (currency IN ('coins', 'diamonds')),
  amount INT NOT NULL CHECK (amount >= 1),
  wallet_tx_id TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_echo_purchases_user_created
  ON echo_purchases (user_id, created_at DESC);

-- 17. Log Interaksi Harian
CREATE TABLE IF NOT EXISTS echo_interactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  companion_id TEXT NOT NULL REFERENCES echo_player_companions(id) ON DELETE CASCADE,
  action_type TEXT NOT NULL CHECK (action_type IN ('talk', 'play', 'gift', 'walk', 'observe')),
  xp_gained INT NOT NULL DEFAULT 0,
  affection_gained INT NOT NULL DEFAULT 0,
  coins_spent INT NOT NULL DEFAULT 0,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_echo_interactions_user_created
  ON echo_interactions (user_id, created_at DESC);

-- 18. Jadwal Hadiah Harian & Mingguan ECHO
CREATE TABLE IF NOT EXISTS echo_daily_rewards (
  id TEXT PRIMARY KEY,
  reward_scope TEXT NOT NULL CHECK (reward_scope IN ('daily', 'weekly')),
  day_index INT NOT NULL CHECK (day_index >= 1),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  reward_type TEXT NOT NULL CHECK (reward_type IN ('coins', 'diamonds', 'item', 'cosmetic')),
  reward_ref TEXT,
  quantity INT NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0
);

-- 19. Klaim Hadiah Harian & Mingguan (Idempoten per periode)
CREATE TABLE IF NOT EXISTS echo_reward_claims (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reward_id TEXT NOT NULL REFERENCES echo_daily_rewards(id),
  reward_scope TEXT NOT NULL CHECK (reward_scope IN ('daily', 'weekly')),
  period_key TEXT NOT NULL,
  rewards_granted JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT UNIQUE,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, reward_scope, period_key, reward_id)
);

-- 20. Konfigurasi Global Game ECHO (Dikelola Admin CMS)
CREATE TABLE IF NOT EXISTS echo_game_settings (
  id INT PRIMARY KEY CHECK (id = 1),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  xp_multiplier NUMERIC(4,2) NOT NULL DEFAULT 1.00,
  affection_multiplier NUMERIC(4,2) NOT NULL DEFAULT 1.00,
  max_active_explorations INT NOT NULL DEFAULT 1 CHECK (max_active_explorations BETWEEN 1 AND 5),
  talk_cooldown_seconds INT NOT NULL DEFAULT 20 CHECK (talk_cooldown_seconds >= 0),
  play_cooldown_seconds INT NOT NULL DEFAULT 60 CHECK (play_cooldown_seconds >= 0),
  walk_cooldown_seconds INT NOT NULL DEFAULT 120 CHECK (walk_cooldown_seconds >= 0),
  observe_cooldown_seconds INT NOT NULL DEFAULT 15 CHECK (observe_cooldown_seconds >= 0),
  gift_coins_cost INT NOT NULL DEFAULT 100 CHECK (gift_coins_cost >= 10),
  seasonal_event_active BOOLEAN NOT NULL DEFAULT TRUE,
  seasonal_event_name TEXT NOT NULL DEFAULT 'Winter Lantern Memories',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);

INSERT INTO echo_game_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
