-- 0009_bbt_disturbance_lh.sql
-- Encrypted daily BBT (°C), temperature disturbance factor, and LH test result.

ALTER TABLE daily_logs ADD COLUMN bbt_temp TEXT;
ALTER TABLE daily_logs ADD COLUMN temp_disturbance TEXT;
ALTER TABLE daily_logs ADD COLUMN lh_result TEXT;
