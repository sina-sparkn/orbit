-- 0003_add_users_is_approx_tz.sql
-- Add is_approx_tz column to users table when timezone is inferred via hour fallback.

ALTER TABLE users ADD COLUMN is_approx_tz INTEGER DEFAULT 0;
