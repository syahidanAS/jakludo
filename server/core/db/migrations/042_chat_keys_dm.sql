-- Migrasi 042: enkripsi end-to-end chat pribadi (tahap 1 dari docs/RENCANA-E2EE-CHAT.md).
--
-- user_chat_keys menyimpan pasangan kunci ECDH P-256 per user. Public key terbuka. Private key dibungkus:
--   mode 'password' : dibungkus klien dengan kunci turunan PBKDF2 dari password login (kdf_salt, kdf_iterations).
--   mode 'server'   : dibungkus server dengan CHAT_SERVER_KEY (untuk user tanpa password, mis. login Google).
--   mode 'lost'     : kunci lama tidak bisa dibuka lagi (password direset admin). Klien membuat kunci baru.
-- key_version naik saat kunci dinyatakan hilang, supaya pesan lama bisa dikenali sebagai "kunci lama".
--
-- direct_messages.enc: 0 = plaintext (pesan lama, pesan sistem), 1 = terenkripsi (text berisi ciphertext base64).
-- Kolom lain hanya terisi untuk enc = 1. Tidak ada perubahan pada baris lama.
-- Idempotent: IF NOT EXISTS dipakai supaya aman dijalankan ulang.

CREATE TABLE IF NOT EXISTS user_chat_keys (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  key_version INTEGER NOT NULL DEFAULT 1,
  mode TEXT NOT NULL CHECK (mode IN ('password', 'server', 'lost')),
  public_key TEXT NOT NULL DEFAULT '',
  wrapped_private_key TEXT NOT NULL DEFAULT '',
  wrap_iv TEXT NOT NULL DEFAULT '',
  kdf_salt TEXT,
  kdf_iterations INTEGER,
  updated_at BIGINT NOT NULL
);

ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS enc SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS enc_iv TEXT;
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS sender_key_version INTEGER;
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS recipient_key_version INTEGER;
