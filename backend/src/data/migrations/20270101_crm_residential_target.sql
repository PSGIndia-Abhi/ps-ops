-- A separate monthly RESIDENTIAL target for each sales person (Leads app + web Targets page).
--
--   crm_sales_targets.residential_target_amount  NEW, NULL-able. What the person should collect from
--                                                residential (home-service) leads in the month.
--                                                Achieved = the amount of their residential leads
--                                                marked paid that month.
--   crm_sales_targets.target_amount              unchanged: the commercial target. 0 now also means
--                                                "no commercial target" (a row may hold only a
--                                                residential target).
--
-- No existing row is changed. Safe to re-run.
-- Run it BEFORE deploying the backend that uses it (that backend reads the new column).

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_sales_targets' AND COLUMN_NAME = 'residential_target_amount');
SET @sql := IF(@has = 0,
  'ALTER TABLE `crm_sales_targets` ADD COLUMN `residential_target_amount` DECIMAL(12,2) NULL AFTER `target_amount`',
  'SELECT ''residential_target_amount already exists'' AS message');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
