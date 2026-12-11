-- Migrasi 036: Rating (bintang 1-5) & Saran/Kritik Pemain PlayGo
-- Mendukung tampilan realtime di Admin CMS dan status 1x popup pasca-game per akun.

CREATE TABLE IF NOT EXISTS player_feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NULL,
  player_name TEXT NOT NULL DEFAULT 'Tamu PlayGo',
  player_email TEXT NOT NULL DEFAULT '',
  is_guest BOOLEAN NOT NULL DEFAULT FALSE,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  game_type TEXT NOT NULL DEFAULT 'general',
  source TEXT NOT NULL DEFAULT 'home_button',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'resolved')),
  admin_note TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_player_feedback_created_at
  ON player_feedback (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_player_feedback_user_id
  ON player_feedback (user_id);

CREATE INDEX IF NOT EXISTS idx_player_feedback_status_created
  ON player_feedback (status, created_at DESC);
