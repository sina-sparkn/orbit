-- 0006_clue_flow_partner_sharing.sql
-- Add Clue onboarding personalization fields, expanded daily_logs categories (energy, skin, PMS),
-- and read-only partner_shares table.

ALTER TABLE users ADD COLUMN goals TEXT;
ALTER TABLE users ADD COLUMN tracking_categories TEXT;
ALTER TABLE users ADD COLUMN typical_period_length INTEGER;
ALTER TABLE users ADD COLUMN period_frequency TEXT;

ALTER TABLE daily_logs ADD COLUMN energy_level TEXT;
ALTER TABLE daily_logs ADD COLUMN skin_condition TEXT;
ALTER TABLE daily_logs ADD COLUMN pms_symptoms TEXT;

CREATE TABLE IF NOT EXISTS partner_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  code TEXT NOT NULL UNIQUE,
  partner_tg_id INTEGER,
  is_active INTEGER DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_partner_shares_user_id ON partner_shares(user_id);
