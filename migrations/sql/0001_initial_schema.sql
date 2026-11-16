-- 0001_initial_schema.sql
-- Baseline schema: core users, periods, and daily_logs tables.

CREATE TABLE users (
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
  created_at TEXT NOT NULL
);

CREATE TABLE periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT,
  start_date_token TEXT
);

CREATE TABLE daily_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  log_date TEXT NOT NULL,
  flow TEXT,
  symptoms TEXT,
  mood TEXT,
  note TEXT,
  log_date_token TEXT
);
