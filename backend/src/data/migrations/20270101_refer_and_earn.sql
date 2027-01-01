-- Refer & Earn: any staff login refers a person for a job (employee referral, photo optional) or a
-- business that may need our services (business referral). New tables and one permission row only;
-- no existing table or column changes. Safe to re-run. Run in phpMyAdmin BEFORE deploying the
-- backend that uses it (routes/referrals.routes.js).
--
--   employee_referrals   a person referred for work: name, phone, job, experience, area, photo
--   business_referrals   a business referred as a customer: name, contact person, phone, address, need
--
-- MANAGE_REFERRALS (admin): see every referral and set its status. Rewards come later.
-- To undo: DROP TABLE business_referrals, employee_referrals; delete the permission row.

CREATE TABLE IF NOT EXISTS `employee_referrals` (
  `id` CHAR(36) NOT NULL,
  `referred_by` BIGINT NOT NULL COMMENT 'The staff user who referred',
  `full_name` VARCHAR(120) NOT NULL,
  `phone` VARCHAR(20) NOT NULL,
  `email` VARCHAR(160) NULL,
  `job_role` VARCHAR(40) NOT NULL COMMENT 'technician, supervisor, accounts, admin, sales, other',
  `job_role_other` VARCHAR(80) NULL COMMENT 'The work, typed in, when job_role = other',
  `experience_years` DECIMAL(4,1) NULL,
  `city` VARCHAR(120) NOT NULL,
  `relation` VARCHAR(30) NULL COMMENT 'friend, relative, colleague, other',
  `notes` TEXT NULL,
  `photo_object_key` VARCHAR(500) NULL COMMENT 'MinIO key; NULL when no photo was added',
  `photo_file_type` VARCHAR(60) NULL,
  `photo_size_bytes` INT UNSIGNED NULL,
  `status` ENUM('NEW','CONTACTED','JOINED','NOT_SUITABLE') NOT NULL DEFAULT 'NEW',
  `status_note` TEXT NULL,
  `handled_by` BIGINT NULL,
  `handled_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_er_referred_by` (`referred_by`, `created_at`),
  KEY `idx_er_status` (`status`, `created_at`),
  KEY `idx_er_phone` (`phone`),
  CONSTRAINT `fk_er_referred_by` FOREIGN KEY (`referred_by`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_er_handled_by` FOREIGN KEY (`handled_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Refer & Earn: people referred for a job by staff';

CREATE TABLE IF NOT EXISTS `business_referrals` (
  `id` CHAR(36) NOT NULL,
  `referred_by` BIGINT NOT NULL COMMENT 'The staff user who referred',
  `business_name` VARCHAR(160) NOT NULL,
  `business_type` VARCHAR(40) NULL COMMENT 'crm_industry_types.code (the Leads industry type master)',
  `contact_person` VARCHAR(120) NOT NULL,
  `phone` VARCHAR(20) NOT NULL,
  `email` VARCHAR(160) NULL,
  `address` TEXT NOT NULL,
  `city` VARCHAR(120) NOT NULL,
  `pincode` VARCHAR(10) NULL,
  `service_needed` VARCHAR(300) NULL,
  `notes` TEXT NULL,
  `status` ENUM('NEW','CONTACTED','WON','LOST') NOT NULL DEFAULT 'NEW',
  `status_note` TEXT NULL,
  `handled_by` BIGINT NULL,
  `handled_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_br_referred_by` (`referred_by`, `created_at`),
  KEY `idx_br_status` (`status`, `created_at`),
  KEY `idx_br_phone` (`phone`),
  CONSTRAINT `fk_br_referred_by` FOREIGN KEY (`referred_by`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_br_handled_by` FOREIGN KEY (`handled_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Refer & Earn: businesses referred as customers by staff';

INSERT INTO `permissions` (`name`)
SELECT 'MANAGE_REFERRALS' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'MANAGE_REFERRALS');

INSERT INTO `role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id FROM `roles` r JOIN `permissions` p ON p.name = 'MANAGE_REFERRALS'
 WHERE r.name = 'admin'
   AND NOT EXISTS (SELECT 1 FROM `role_permissions` rp WHERE rp.role_id = r.id AND rp.permission_id = p.id);
