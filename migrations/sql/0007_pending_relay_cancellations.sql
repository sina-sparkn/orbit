-- 0007_pending_relay_cancellations.sql
-- Durable retry queue for external Cloudflare Worker schedule cancellations after local account erasure.
-- Contains zero health data (only tg_id, retry timing, and error code).

CREATE TABLE IF NOT EXISTS pending_relay_cancellations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  tg_id INTEGER NOT NULL,
  attempts INTEGER DEFAULT 0,
  next_retry_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pending_relay_cancellations_user_id
  ON pending_relay_cancellations (user_id);

CREATE INDEX IF NOT EXISTS idx_pending_relay_cancellations_next_retry
  ON pending_relay_cancellations (next_retry_at);
