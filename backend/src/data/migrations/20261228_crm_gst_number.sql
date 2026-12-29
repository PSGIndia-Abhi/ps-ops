-- The customer's GST number on a commercial lead, and on the quotation they accepted.
--
-- It is typed on the lead form (optional). The online "Accept quotation" page starts with it, and
-- the customer can correct it or add it there.
--
--   crm_leads.gst_number                       the lead's GST number (15 characters) | NULL
--   crm_lead_quotations.accepted_gst_number    the one confirmed when accepting       | NULL
--
-- Adds columns only; nothing else changes. Safe to re-run.
-- The backend writes and reads these columns only if they exist, so the order of running this and
-- deploying does not break anything.

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'gst_number');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_leads` ADD COLUMN `gst_number` VARCHAR(15) NULL DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_lead_quotations' AND COLUMN_NAME = 'accepted_gst_number');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_lead_quotations` ADD COLUMN `accepted_gst_number` VARCHAR(15) NULL DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
