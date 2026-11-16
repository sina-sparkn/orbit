-- 0005_phase3_relay.sql
-- Add Phase 3 columns for Cloudflare Worker push relay: push_on, discreet, relay_dirty, quiet hours, push consent.

ALTER TABLE users ADD COLUMN push_on INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN discreet INTEGER DEFAULT 1;
ALTER TABLE users ADD COLUMN relay_dirty INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN quiet_start TEXT DEFAULT '22:00';
ALTER TABLE users ADD COLUMN quiet_end TEXT DEFAULT '08:00';
ALTER TABLE users ADD COLUMN push_consent_at TEXT;
ALTER TABLE users ADD COLUMN push_consent_version TEXT;
