-- Migrasi 033: Sistem Lapar (Hunger), Haus (Thirst), Ekspresi Sedih, dan Pemberian Makan/Minum pada ECHO Companion

ALTER TABLE echo_player_companions
  ADD COLUMN IF NOT EXISTS hunger INT NOT NULL DEFAULT 70 CHECK (hunger BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS thirst INT NOT NULL DEFAULT 75 CHECK (thirst BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS last_hunger_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS last_thirst_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS last_feed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_drink_at TIMESTAMPTZ;

ALTER TABLE echo_player_companions
  DROP CONSTRAINT IF EXISTS echo_player_companions_mood_check;

ALTER TABLE echo_player_companions
  ADD CONSTRAINT echo_player_companions_mood_check
  CHECK (mood IN ('happy', 'curious', 'sleepy', 'excited', 'calm', 'surprised', 'sad'));

ALTER TABLE echo_interactions
  DROP CONSTRAINT IF EXISTS echo_interactions_action_type_check;

ALTER TABLE echo_interactions
  ADD CONSTRAINT echo_interactions_action_type_check
  CHECK (action_type IN ('talk', 'play', 'gift', 'walk', 'observe', 'feed', 'drink'));
