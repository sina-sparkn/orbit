-- 0010_personal_luteal_nullable.sql
-- Make users.luteal_phase_length nullable with NO default (previously DEFAULT 14)
-- and reset untouched default values (14) to NULL so personal inferred luteal phase can apply.
-- Uses SQLite table rebuild because SQLite does not support ALTER COLUMN DROP DEFAULT.

BEGIN;

CREATE TABLE users_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tg_id INTEGER UNIQUE NOT NULL,
  tz TEXT DEFAULT 'UTC',
  lang TEXT DEFAULT 'en',
  consent_at TEXT,
  consent_version TEXT,
  reminders_on INTEGER DEFAULT 1,
  remind_time TEXT DEFAULT '09:00',
  remind_days_before INTEGER DEFAULT 2,
  fertile_msgs_on INTEGER DEFAULT 0,
  is_teen INTEGER DEFAULT 0,
  is_pregnant INTEGER DEFAULT 0,
  predictions_paused INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  onboarding_step TEXT DEFAULT 'welcome',
  typical_cycle_length INTEGER,
  is_approximate_period INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  is_approx_tz INTEGER DEFAULT 0,
  mode TEXT DEFAULT 'tracking',
  contraception_type TEXT,
  pregnancy_due_date TEXT,
  postpartum_date TEXT,
  luteal_phase_length INTEGER,
  push_on INTEGER DEFAULT 0,
  discreet INTEGER DEFAULT 1,
  relay_dirty INTEGER DEFAULT 0,
  quiet_start TEXT DEFAULT '22:00',
  quiet_end TEXT DEFAULT '08:00',
  push_consent_at TEXT,
  push_consent_version TEXT,
  goals TEXT,
  tracking_categories TEXT,
  typical_period_length INTEGER,
  period_frequency TEXT,
  is_breastfeeding TEXT,
  pcos_diagnosed TEXT
);

INSERT INTO users_new (
  id, tg_id, tz, lang, consent_at, consent_version,
  reminders_on, remind_time, remind_days_before, fertile_msgs_on,
  is_teen, is_pregnant, predictions_paused, is_active, onboarding_step,
  typical_cycle_length, is_approximate_period, created_at, is_approx_tz,
  mode, contraception_type, pregnancy_due_date, postpartum_date,
  luteal_phase_length,
  push_on, discreet, relay_dirty, quiet_start, quiet_end,
  push_consent_at, push_consent_version,
  goals, tracking_categories, typical_period_length, period_frequency,
  is_breastfeeding, pcos_diagnosed
)
SELECT
  id, tg_id, tz, lang, consent_at, consent_version,
  reminders_on, remind_time, remind_days_before, fertile_msgs_on,
  is_teen, is_pregnant, predictions_paused, is_active, onboarding_step,
  typical_cycle_length, is_approximate_period, created_at, is_approx_tz,
  mode, contraception_type, pregnancy_due_date, postpartum_date,
  CASE WHEN luteal_phase_length = 14 THEN NULL ELSE luteal_phase_length END,
  push_on, discreet, relay_dirty, quiet_start, quiet_end,
  push_consent_at, push_consent_version,
  goals, tracking_categories, typical_period_length, period_frequency,
  is_breastfeeding, pcos_diagnosed
FROM users;

DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE INDEX IF NOT EXISTS idx_users_tg_id ON users(tg_id);

COMMIT;
