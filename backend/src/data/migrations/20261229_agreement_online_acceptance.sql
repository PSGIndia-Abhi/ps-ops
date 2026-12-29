-- The service agreement goes out by itself once the customer accepts a quotation online, and the
-- customer accepts the agreement online too (Accept Agreement / Need More Info in its email).
--
--   crm_lead_quotations.accepted_email   the email the customer confirmed on the Accept page
--                                        (the agreement is sent there)
--   crm_lead_agreements.quotation_id     the quotation it was made from (NULL = made by hand before this)
--   crm_lead_agreements.sent_to          the address(es) it was emailed to for online acceptance
--   crm_lead_agreements.accepted_*       who accepted it online, when, from where | NULL = not accepted
--   crm_lead_agreements.info_*           the customer's last "Need more info" on it | NULL = never asked
--
-- `status` is left as it is (CREATED), like quotations, so screens that filter on it are not affected.
-- Adds columns only. Safe to re-run. Run it BEFORE deploying the backend that reads these columns.

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_lead_quotations' AND COLUMN_NAME = 'accepted_email');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_lead_quotations` ADD COLUMN `accepted_email` VARCHAR(320) NULL DEFAULT NULL AFTER `accepted_ip`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_lead_agreements' AND COLUMN_NAME = 'accepted_at');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_lead_agreements`
     ADD COLUMN `quotation_id` CHAR(36) NULL DEFAULT NULL AFTER `lead_id`,
     ADD COLUMN `sent_to` VARCHAR(500) NULL DEFAULT NULL AFTER `signed_uploaded_at`,
     ADD COLUMN `accepted_at` DATETIME NULL DEFAULT NULL AFTER `sent_to`,
     ADD COLUMN `accepted_name` VARCHAR(120) NULL DEFAULT NULL AFTER `accepted_at`,
     ADD COLUMN `accepted_designation` VARCHAR(120) NULL DEFAULT NULL AFTER `accepted_name`,
     ADD COLUMN `accepted_ip` VARCHAR(45) NULL DEFAULT NULL AFTER `accepted_designation`,
     ADD COLUMN `info_requested_at` DATETIME NULL DEFAULT NULL AFTER `accepted_ip`,
     ADD COLUMN `info_request_name` VARCHAR(120) NULL DEFAULT NULL AFTER `info_requested_at`,
     ADD COLUMN `info_request_message` VARCHAR(1000) NULL DEFAULT NULL AFTER `info_request_name`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
