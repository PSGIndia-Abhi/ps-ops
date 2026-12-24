-- A new lead for a customer we already have (a revised quotation or agreement): the sales manager,
-- MD or PA picks the customer from `companies` in "Existing? > Customer" on the new-lead form, and
-- the lead is linked to it here. Converting a linked lead uses that company instead of creating a
-- second one, so the companies table gets no duplicate.
--
--   customer_company_id   companies.id the lead belongs to | NULL = a new customer (as before)
--
-- Adds a column and an index only. Safe to re-run. The backend writes and reads this column only
-- if it exists, so the order of running this and deploying does not break anything.

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'customer_company_id');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_leads` ADD COLUMN `customer_company_id` VARCHAR(20) NULL DEFAULT NULL, ADD INDEX `idx_crm_leads_customer_company` (`customer_company_id`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
