-- Commercial leads: where the sales executive was when they added the lead.
--
-- The app reads the phone's location and looks up its written address. Often that is the lead's
-- own address, but sometimes the executive is not at the lead's place (adding it from the office,
-- after a call). The lead's address stays in `location` as before; this keeps the address the
-- phone was at, so both are on record.
--
--   exec_location   the executive's fetched address when the lead was added | NULL
--
-- Adds a column only; nothing else changes. Safe to re-run.
-- The backend writes and reads this column only if it exists, so the order of running this and
-- deploying does not break anything.

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'exec_location');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_leads` ADD COLUMN `exec_location` VARCHAR(255) NULL DEFAULT NULL AFTER `location`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
