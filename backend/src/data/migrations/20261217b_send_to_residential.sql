-- Send to Residential: a verified lead in the telecaller queue that turns out to be a home
-- (residential) customer is handed to a Sales Executive as a residential lead.
--
-- 1. crm_leads.residential_lead_id   on the original (commercial-pipeline) lead: the residential
--                                    (lead_type 'consumer') lead it was sent on as. NULL otherwise.
-- 2. crm_lead_loss_reasons "Moved to Residential" - the closing reason the original lead gets.
--    Switched off (is_active = 0) so it is never offered in the Close Lead dropdown; reports still
--    show it by name, apart from real losses.
-- 3. The telecaller role gets CRM_VIEW_SERVICE_PRICE, to pick house type / service / plan from the
--    residential price list on the hand-over form.
--
-- Adds a column and rows only. Safe to re-run.
-- In phpMyAdmin: select the ps_ops database in the left panel first (DATABASE() must be ps_ops).

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'residential_lead_id');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `crm_leads` ADD COLUMN `residential_lead_id` CHAR(36) NULL DEFAULT NULL',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

INSERT INTO `crm_lead_loss_reasons` (`id`, `name`, `is_active`)
SELECT UUID(), 'Moved to Residential', 0
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `crm_lead_loss_reasons` WHERE `name` = 'Moved to Residential');

INSERT IGNORE INTO `role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id
  FROM `roles` r
  JOIN `permissions` p ON p.name = 'CRM_VIEW_SERVICE_PRICE'
 WHERE r.name = 'telecaller';
