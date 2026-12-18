-- 0008_safety_profile_flags.sql
-- Encrypted safety profile flags for breastfeeding and PCOS diagnosis.

ALTER TABLE users ADD COLUMN is_breastfeeding TEXT;
ALTER TABLE users ADD COLUMN pcos_diagnosed TEXT;
