-- Existing-customer check on lead provider leads (so no commission is paid for a customer we
-- already have).
--
-- 1. companies.phone                  the customer's 10-digit phone number. Filled below for every
--                                     company made by converting a lead (from that lead's phone);
--                                     companies added by hand get it in Group Management > Edit.
-- 2. crm_leads.existing_customer_check  NULL     - no check needed (no matching company phone)
--                                       PENDING  - the phone matched a company; awaiting the telecaller
--                                       EXISTING - the telecaller confirmed: already our customer
--                                       NEW      - the telecaller confirmed: a new customer
--    crm_leads.existing_company_id      the company the phone matched (companies.id)
--    crm_leads.existing_checked_by      who confirmed it (users.id)
--    crm_leads.existing_checked_at      when
--
-- Adds columns only, and fills companies.phone where it is empty. Safe to re-run.
-- In phpMyAdmin: select the ps_ops database in the left panel first (DATABASE() must be ps_ops).

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'companies' AND COLUMN_NAME = 'phone');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `companies` ADD COLUMN `phone` VARCHAR(10) NULL DEFAULT NULL AFTER `gst_number`, ADD KEY `idx_companies_phone` (`phone`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'existing_customer_check');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_leads`
     ADD COLUMN `existing_customer_check` VARCHAR(10) NULL DEFAULT NULL,
     ADD COLUMN `existing_company_id` VARCHAR(20) NULL DEFAULT NULL,
     ADD COLUMN `existing_checked_by` BIGINT NULL DEFAULT NULL,
     ADD COLUMN `existing_checked_at` DATETIME NULL DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Converted customers: the company takes the phone of the lead it was converted from (last 10 digits).
UPDATE `companies` c
  JOIN `crm_lead_conversions` cv ON cv.company_id = c.id
  JOIN `crm_leads` l ON l.id = cv.lead_id
   SET c.phone = RIGHT(REGEXP_REPLACE(l.phone, '[^0-9]', ''), 10)
 WHERE (c.phone IS NULL OR c.phone = '')
   AND CHAR_LENGTH(REGEXP_REPLACE(l.phone, '[^0-9]', '')) >= 10;
