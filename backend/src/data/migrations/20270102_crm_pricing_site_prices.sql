-- Pricing Master: a Price Table for each site type (Floor / Building / With garden ...).
--
--   crm_pricing_service_rates.site_prices  NEW, NULL-able JSON: { "<site type code>": [price per
--                                          visit per sq ft column, ..., above the last] } for every
--                                          site type AFTER the first one.
--   crm_pricing_service_rates.slab_prices  unchanged: now the FIRST site type's table (Floor), and
--                                          the price used where another site type has none typed.
--
-- No existing row is changed: the prices already typed become the first site type's table.
-- Safe to re-run. Run it BEFORE deploying the backend that uses it.

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_pricing_service_rates' AND COLUMN_NAME = 'site_prices');
SET @sql := IF(@has = 0,
  'ALTER TABLE `crm_pricing_service_rates` ADD COLUMN `site_prices` JSON NULL AFTER `slab_prices`',
  'SELECT ''site_prices already exists'' AS message');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
