-- Migrasi 030: Verifikasi email wajib untuk pendaftaran akun manual (password)
-- Menggunakan DEFAULT TRUE untuk email_verified agar pengguna lama tetap dapat masuk tanpa hambatan.

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_token_hash TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_expires_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verification_sent_at TEXT;

CREATE INDEX IF NOT EXISTS users_email_verification_token_idx
  ON users (email_verification_token_hash)
  WHERE email_verification_token_hash IS NOT NULL;
