-- Migrasi 043: riwayat kunci chat per user (perbaikan keamanan tahap 1, docs/RENCANA-E2EE-CHAT.md).
--
-- Saat kunci mode server diganti kunci mode password, atau saat admin mereset password, versi lama tidak lagi
-- ada di user_chat_keys. Baris lama dipindah ke sini supaya:
--   - pesan dengan versi lama tetap bisa dibuka (public key versi itu dipakai lawan bicara, private key-nya
--     milik pemilik sendiri bila masih ada);
--   - kunci mode server lama tetap bisa diambil pemiliknya (wrapped_private_key dibungkus CHAT_SERVER_KEY).
-- Baris dengan mode 'password' yang dipindah (kunci hilang karena reset admin) hanya menyimpan public key.
-- Idempotent: IF NOT EXISTS dipakai supaya aman dijalankan ulang. Tidak ada perubahan pada baris kunci yang ada.

CREATE TABLE IF NOT EXISTS user_chat_key_history (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_version INTEGER NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('password', 'server', 'lost')),
  public_key TEXT NOT NULL,
  wrapped_private_key TEXT NOT NULL DEFAULT '',
  wrap_iv TEXT NOT NULL DEFAULT '',
  retired_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, key_version)
);
