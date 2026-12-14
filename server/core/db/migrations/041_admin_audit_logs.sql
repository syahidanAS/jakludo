-- Migrasi 041: audit log aksi admin disimpan di database (sebelumnya hanya 200 entri terakhir di memori).
-- Tabel hanya menerima INSERT dari recordAdminAudit (modules/admin/middleware.js). Tidak ada foreign key ke users
-- supaya jejak tetap ada walau akun admin dihapus. Tidak ada pembersihan otomatis di migrasi ini.
-- Idempotent: CREATE TABLE / INDEX IF NOT EXISTS aman dijalankan ulang.

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id TEXT PRIMARY KEY,
  admin_user_id TEXT NULL,
  admin_username TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  meta JSONB NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at
  ON admin_audit_logs (created_at DESC);
