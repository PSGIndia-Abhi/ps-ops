-- Lead App changes (MOM items 1 and 2).
--
-- 1. crm_leads.pincode          the customer's 6-digit pincode. Asked on the web Add Lead / Edit Lead
--                               forms; optional on the server so the Android app (which does not send
--                               it yet) keeps saving leads. Existing leads stay NULL.
-- 2. crm_lead_sources.team      which team a lead source belongs to:
--                                 'FIELD'  - Field Sales (sales executives)
--                                 'INSIDE' - Inside Sales (telecallers)
--                                 NULL     - both (every source until it is given a team)
--                               The Add Lead form shows a sales executive only the Field Sales sources;
--                               the sales manager, MD, PA and admin see all of them.
-- 3. The sources from the meeting, each with its team. A source that already exists with the same name
--    (names compare without case) only gets its team and is switched on; nothing is deleted. Sources
--    not in this list keep team NULL - switch them off in Lead Sources if they are no longer used.
--
-- Adds columns and rows only. Safe to re-run.

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'pincode');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_leads` ADD COLUMN `pincode` VARCHAR(6) NULL DEFAULT NULL AFTER `location`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_lead_sources' AND COLUMN_NAME = 'team');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_lead_sources` ADD COLUMN `team` VARCHAR(10) NULL DEFAULT NULL AFTER `name`',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

INSERT INTO `crm_lead_sources` (`id`, `name`, `team`, `is_active`) VALUES
  (UUID(), 'Referral', 'FIELD', 1),
  (UUID(), 'Cold Call', 'FIELD', 1),
  (UUID(), 'Telecall', 'FIELD', 1),
  (UUID(), 'Existing Customer Renewal Call', 'FIELD', 1),
  (UUID(), 'Existing Client Referral', 'INSIDE', 1),
  (UUID(), 'Social Media', 'INSIDE', 1),
  (UUID(), 'Reference', 'INSIDE', 1),
  (UUID(), 'Website', 'INSIDE', 1)
ON DUPLICATE KEY UPDATE `team` = VALUES(`team`), `is_active` = 1;
