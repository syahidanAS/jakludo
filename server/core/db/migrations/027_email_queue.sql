-- Migrasi 027: Antrean email transaksional (outbox pattern) untuk notifikasi pertemanan, dkk.
-- Worker di server/email/queue.js mengirim job berstatus 'pending' dengan retry + exponential backoff.
-- Job 'failed' bisa dikirim ulang manual oleh admin lewat Admin CMS (/admin/email-queue).
CREATE TABLE IF NOT EXISTS email_queue (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  to_email TEXT NOT NULL,
  to_user_id TEXT,
  to_name TEXT,
  subject TEXT NOT NULL,
  html TEXT NOT NULL,
  text_body TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  last_error TEXT,
  next_attempt_at BIGINT,
  locked_at BIGINT,
  sent_at BIGINT,
  provider TEXT,
  provider_message_id TEXT,
  dedupe_key TEXT,
  history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS email_queue_status_next_idx ON email_queue (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS email_queue_created_idx ON email_queue (created_at DESC);
CREATE INDEX IF NOT EXISTS email_queue_dedupe_idx ON email_queue (dedupe_key, created_at DESC);
CREATE INDEX IF NOT EXISTS email_queue_to_user_idx ON email_queue (to_user_id);
