-- 0011_period_gap_status.sql
-- Track missed-cycle suspicion resolution on periods following a ~1.8x-2.2x cycle gap.
-- Allowed values: NULL | 'pending' | 'missed_confirmed' | 'none_missed' | 'unknown'.

ALTER TABLE periods ADD COLUMN gap_status TEXT;
