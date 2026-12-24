-- The customer can ask for more information on a quotation online: the NEED MORE INFO button in the
-- quotation PDF opens a public page (/quotation/more-info/<id>?s=<signature> - the link is signed,
-- nothing is stored for it). Sending the form records who asked, when and their message here; the
-- lead's history gets QUOTATION_INFO_REQUESTED and the sales team is notified. `status` is not
-- changed. Asking again replaces the earlier request.
--
--   info_requested_at     when the customer last asked | NULL = never asked
--   info_request_name     the name they typed
--   info_request_message  what they want to know (may be empty)
--
-- Adds columns only. Safe to re-run. Run it BEFORE deploying the backend that reads these columns.

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_lead_quotations' AND COLUMN_NAME = 'info_requested_at');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_lead_quotations`
     ADD COLUMN `info_requested_at` DATETIME NULL DEFAULT NULL AFTER `accepted_ip`,
     ADD COLUMN `info_request_name` VARCHAR(120) NULL DEFAULT NULL AFTER `info_requested_at`,
     ADD COLUMN `info_request_message` VARCHAR(1000) NULL DEFAULT NULL AFTER `info_request_name`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
