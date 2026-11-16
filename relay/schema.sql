-- relay/schema.sql — D1 Database schema for Orbit Proactive Notification Relay.
-- Contains zero health data: only chat_id, tz, lang, discreet setting, and notification triggers.

CREATE TABLE IF NOT EXISTS subscribers (
  chat_id INTEGER PRIMARY KEY,
  tz TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'en',
  discreet INTEGER NOT NULL DEFAULT 1,
  unacked_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  fire_at_utc TEXT NOT NULL,
  repeat_daily INTEGER NOT NULL DEFAULT 0,
  lease_until TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_due ON notifications (lease_until, fire_at_utc, attempts);
CREATE INDEX IF NOT EXISTS idx_notifications_chat ON notifications (chat_id);
