-- 0013_missing_user_id_indexes.sql
-- Add missing user_id indexes declared in tgcloud/schema.js (lines 62, 85).

CREATE INDEX IF NOT EXISTS idx_periods_user_id ON periods(user_id);
CREATE INDEX IF NOT EXISTS idx_daily_logs_user_id ON daily_logs(user_id);
