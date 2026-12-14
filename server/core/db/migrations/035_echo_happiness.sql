-- Migrasi 035: Sistem Kebahagiaan (Happiness) Pet ECHO

ALTER TABLE echo_player_companions
  ADD COLUMN IF NOT EXISTS happiness INT NOT NULL DEFAULT 75 CHECK (happiness BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS last_happiness_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
