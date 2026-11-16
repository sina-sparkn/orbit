-- 0002_add_periods_is_approximate.sql
-- Add is_approximate column to periods table for low-confidence approximate entries.

ALTER TABLE periods ADD COLUMN is_approximate INTEGER DEFAULT 0;
