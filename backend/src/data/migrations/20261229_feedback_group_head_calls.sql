-- Customer Feedback: group head calls.
--
-- A call schedule can be for a customer group (Admin > Groups) instead of a customer: it makes one
-- call for the group's head (not one per outlet). Such a schedule / call / ticket has group_id set
-- and no customer or outlet (company_id and site_id NULL). The head's number is asked for with
-- Request number, like any call without a number.
--
-- Only adds columns and lets two columns be empty: existing rows keep their values. Safe to re-run
-- (also when part of it already ran).

-- feedback_schedules: group_id; company_id may be empty (a group's schedule)
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedback_schedules' AND COLUMN_NAME = 'group_id');
SET @sql := IF(@c = 0, 'ALTER TABLE `feedback_schedules` ADD COLUMN `group_id` CHAR(36) NULL DEFAULT NULL AFTER `site_id`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
ALTER TABLE `feedback_schedules` MODIFY `company_id` VARCHAR(20) NULL DEFAULT NULL;
SET @c := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedback_schedules' AND INDEX_NAME = 'idx_fs_group');
SET @sql := IF(@c = 0, 'ALTER TABLE `feedback_schedules` ADD KEY `idx_fs_group` (`group_id`, `is_active`)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @c := (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedback_schedules' AND CONSTRAINT_NAME = 'fk_fs_group');
SET @sql := IF(@c = 0, 'ALTER TABLE `feedback_schedules` ADD CONSTRAINT `fk_fs_group` FOREIGN KEY (`group_id`) REFERENCES `group_name` (`id`) ON DELETE CASCADE', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- feedback_requests (calls): group_id; company_id and site_id may be empty (a group head call);
-- one head call per group and due date
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedback_requests' AND COLUMN_NAME = 'group_id');
SET @sql := IF(@c = 0, 'ALTER TABLE `feedback_requests` ADD COLUMN `group_id` CHAR(36) NULL DEFAULT NULL AFTER `schedule_id`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
ALTER TABLE `feedback_requests` MODIFY `company_id` VARCHAR(20) NULL DEFAULT NULL, MODIFY `site_id` VARCHAR(20) NULL DEFAULT NULL;
SET @c := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedback_requests' AND INDEX_NAME = 'uniq_freq_group_due');
SET @sql := IF(@c = 0, 'ALTER TABLE `feedback_requests` ADD UNIQUE KEY `uniq_freq_group_due` (`group_id`, `due_date`)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @c := (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedback_requests' AND CONSTRAINT_NAME = 'fk_freq_group');
SET @sql := IF(@c = 0, 'ALTER TABLE `feedback_requests` ADD CONSTRAINT `fk_freq_group` FOREIGN KEY (`group_id`) REFERENCES `group_name` (`id`)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- feedback_number_requests (Request number): group_id; company_id and site_id may be empty
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedback_number_requests' AND COLUMN_NAME = 'group_id');
SET @sql := IF(@c = 0, 'ALTER TABLE `feedback_number_requests` ADD COLUMN `group_id` CHAR(36) NULL DEFAULT NULL AFTER `site_id`, ADD KEY `idx_fnr_group` (`group_id`, `status`)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
ALTER TABLE `feedback_number_requests` MODIFY `company_id` VARCHAR(20) NULL DEFAULT NULL, MODIFY `site_id` VARCHAR(20) NULL DEFAULT NULL;

-- feedback_tickets: group_id; company_id and site_id may be empty (a ticket from a head call)
SET @c := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feedback_tickets' AND COLUMN_NAME = 'group_id');
SET @sql := IF(@c = 0, 'ALTER TABLE `feedback_tickets` ADD COLUMN `group_id` CHAR(36) NULL DEFAULT NULL AFTER `site_id`, ADD KEY `idx_ft_group` (`group_id`, `created_at`)', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
ALTER TABLE `feedback_tickets` MODIFY `company_id` VARCHAR(20) NULL DEFAULT NULL, MODIFY `site_id` VARCHAR(20) NULL DEFAULT NULL;

-- feedback_group_contacts: a group head's numbers (got with Request number, or typed on its call).
-- They are contacts with no site (contacts.company_id NULL), linked to the group here.
CREATE TABLE IF NOT EXISTS `feedback_group_contacts` (
  `group_id`   CHAR(36) NOT NULL,
  `contact_id` CHAR(36) NOT NULL,
  `created_at` DATETIME NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`group_id`, `contact_id`),
  KEY `idx_fgc_contact` (`contact_id`),
  CONSTRAINT `fk_fgc_group` FOREIGN KEY (`group_id`) REFERENCES `group_name` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_fgc_contact` FOREIGN KEY (`contact_id`) REFERENCES `contacts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
