-- Migrasi 044: enkripsi end-to-end chat grup, teks (tahap 2 dari docs/RENCANA-E2EE-CHAT.md).
--
-- groups.chat_key_version: versi kunci grup terbaru (0 = belum ada). Versi 1 dibuat pengirim pertama yang
--   kuncinya sudah siap (expectedVersion mencegah dua pembuat).
-- groups.chat_key_rotation_pending: diset saat anggota keluar atau dikeluarkan. Pengirim berikutnya membuat versi
--   baru untuk anggota yang tersisa sebelum mengirim.
-- group_chat_keys: kunci grup (AES-GCM) dibungkus untuk tiap anggota. member_key_version = versi kunci user
--   saat dibungkus; distributor_key_version = versi kunci pembagi. Bila anggota berganti kunci, entrinya basi dan
--   dibagikan ulang oleh anggota yang masih memegang kunci versi itu.
-- group_messages.enc: 0 = plaintext (pesan lama, pesan sistem, match, undangan room), 1 = terenkripsi (text berisi ciphertext).
-- Idempotent: IF NOT EXISTS / ADD COLUMN IF NOT EXISTS dipakai supaya aman dijalankan ulang.

ALTER TABLE groups ADD COLUMN IF NOT EXISTS chat_key_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE groups ADD COLUMN IF NOT EXISTS chat_key_rotation_pending BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS group_chat_keys (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  member_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  member_key_version INTEGER NOT NULL,
  distributor_id TEXT NOT NULL,
  distributor_key_version INTEGER NOT NULL,
  wrapped_key TEXT NOT NULL,
  wrap_iv TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (group_id, version, member_id)
);

ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS enc SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS enc_iv TEXT;
ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS group_key_version INTEGER;
