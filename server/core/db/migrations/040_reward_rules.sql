-- Migrasi 040: aturan hadiah Coins per game (modules/rewards) di database, bisa diatur admin (B9).
-- Tabel hanya memuat game yang sudah diubah admin. Migrasi ini tidak mengisi data: game tanpa baris memakai
-- config kode (modules/rewards/config.js) sebagai nilai awal sekaligus cadangan. Hapus baris = kembali ke config.
-- Idempotent: CREATE TABLE IF NOT EXISTS aman dijalankan ulang.
CREATE TABLE IF NOT EXISTS reward_rules (
  game TEXT PRIMARY KEY CHECK (game IN ('ludo', 'quiz', 'chess', 'snakes')),
  rules JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);
