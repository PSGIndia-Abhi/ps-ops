-- A customer we already had before the Lead app (in `companies`, with no lead in the app): the
-- sales manager, MD or PA adds them from "Existing > Customer" on the new-lead form, and the lead is
-- saved already converted to that same company (no new companies row), so quotations and
-- agreements can be made on it.
--
-- Such a lead is not a new sale: it must not count in targets, the Converted count, achievement or
-- the dashboards' conversions. This flag marks its conversion so every report can leave it out.
--
--   is_existing_customer   1 = added as an existing customer (not counted) | 0 = a real conversion
--
-- Adds one column. Safe to re-run. Run it BEFORE deploying the backend that uses it: the report
-- and dashboard queries read this column.

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_lead_conversions' AND COLUMN_NAME = 'is_existing_customer');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_lead_conversions` ADD COLUMN `is_existing_customer` TINYINT(1) NOT NULL DEFAULT 0',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
