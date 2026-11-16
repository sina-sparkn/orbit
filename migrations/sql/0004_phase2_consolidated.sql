-- 0004_phase2_consolidated.sql
-- Add Phase 2 columns for modes, period editing/source, log polish (pain, cervical fluid, sex activity) and processed_updates table.

ALTER TABLE users ADD COLUMN mode TEXT DEFAULT 'tracking';
ALTER TABLE users ADD COLUMN contraception_type TEXT;
ALTER TABLE users ADD COLUMN pregnancy_due_date TEXT;
ALTER TABLE users ADD COLUMN postpartum_date TEXT;
ALTER TABLE users ADD COLUMN luteal_phase_length INTEGER DEFAULT 14;

ALTER TABLE periods ADD COLUMN source TEXT DEFAULT 'manual';
ALTER TABLE periods ADD COLUMN note TEXT;
ALTER TABLE periods ADD COLUMN updated_at TEXT;

ALTER TABLE daily_logs ADD COLUMN pain_level INTEGER;
ALTER TABLE daily_logs ADD COLUMN cervical_mucus TEXT;
ALTER TABLE daily_logs ADD COLUMN sex_activity TEXT;

CREATE TABLE processed_updates (
  update_id INTEGER PRIMARY KEY,
  user_id INTEGER,
  processed_at TEXT NOT NULL
);
