-- Stage 8: Derived integer prediction error diffs (max last 6 integers; zero extra raw dates)
ALTER TABLE users ADD COLUMN pred_error_diffs TEXT;
