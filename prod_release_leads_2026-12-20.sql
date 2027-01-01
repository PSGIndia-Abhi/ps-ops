-- =====================================================================
-- PRODUCTION SQL - Lead Management release of 2026-12-20
--
-- Back up the production database first. Then run the whole file (phpMyAdmin: SQL tab).
-- Every step is safe to re-run: tables are created only when missing, columns are added only
-- when missing, rows are inserted only when missing. Nothing is deleted.
--
-- Parts:
--   PART 1  Service cards (technician uploads, client portal)    (20261216)  - may already be run
--   PART 2  Contact designation master                           (20261219)  - may already be run
--   PART 3  Quotation master: price per service visit            (20261219)
--   PART 4  Quotation accepted online by the customer            (20261219b)
--   PART 5  "Residence" row in the Industry Types master         (20261220)
--   PART 6  Site visit photos                                    (20261220b)
--   PART 7  Final checks
--
-- Run this BEFORE deploying the new backend.
-- =====================================================================

USE ps_ops;


-- =====================================================================
-- PART 1 - Same as backend/src/data/migrations/20261216_service_cards.sql
-- Monthly service cards: technician uploads, admin approval, client portal Service photos.
-- New tables only. Safe to re-run.
-- =====================================================================

CREATE TABLE IF NOT EXISTS `service_cards` (
  `id`            CHAR(36)     NOT NULL,
  `technician_id` BIGINT       NOT NULL,
  `company_id`    VARCHAR(20)  NOT NULL,
  `site_id`       VARCHAR(20)  NOT NULL,
  `period_month`  DATE         NOT NULL,
  `status`        ENUM('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  `note`          VARCHAR(300) NULL,
  `reject_reason` VARCHAR(300) NULL,
  `uploaded_at`   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `reviewed_by`   BIGINT       NULL,
  `reviewed_at`   DATETIME     NULL,
  `created_at`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_sc_tech_site_month` (`technician_id`, `site_id`, `period_month`),
  KEY `idx_sc_status_month` (`status`, `period_month`),
  KEY `idx_sc_site_status` (`site_id`, `status`, `period_month`),
  KEY `idx_sc_company_month` (`company_id`, `period_month`),
  CONSTRAINT `fk_sc_technician`  FOREIGN KEY (`technician_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_sc_company`     FOREIGN KEY (`company_id`)    REFERENCES `companies` (`id`),
  CONSTRAINT `fk_sc_site`        FOREIGN KEY (`site_id`)       REFERENCES `sites` (`id`),
  CONSTRAINT `fk_sc_reviewed_by` FOREIGN KEY (`reviewed_by`)   REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `service_card_photos` (
  `id`          CHAR(36)         NOT NULL,
  `card_id`     CHAR(36)         NOT NULL,
  `object_key`  VARCHAR(500)     NOT NULL,
  `file_name`   VARCHAR(255)     NOT NULL,
  `file_type`   VARCHAR(120)     NOT NULL,
  `size_bytes`  INT UNSIGNED     NULL,
  `sort_order`  TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `is_active`   TINYINT(1)       NOT NULL DEFAULT 1,
  `uploaded_by` BIGINT           NULL,
  `created_at`  DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_scp_card` (`card_id`, `is_active`, `sort_order`),
  CONSTRAINT `fk_scp_card`        FOREIGN KEY (`card_id`)     REFERENCES `service_cards` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_scp_uploaded_by` FOREIGN KEY (`uploaded_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `service_card_history` (
  `id`         BIGINT       NOT NULL AUTO_INCREMENT,
  `card_id`    CHAR(36)     NOT NULL,
  `action`     ENUM('UPLOADED','REPLACED','APPROVED','REJECTED','WITHDRAWN','DELETED') NOT NULL,
  `reason`     VARCHAR(300) NULL,
  `actor_id`   BIGINT       NULL,
  `created_at` DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_sch_card` (`card_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO `permissions` (`name`)
SELECT 'UPLOAD_SERVICE_CARD' WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'UPLOAD_SERVICE_CARD');
INSERT INTO `permissions` (`name`)
SELECT 'VIEW_SERVICE_CARD' WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'VIEW_SERVICE_CARD');
INSERT INTO `permissions` (`name`)
SELECT 'APPROVE_SERVICE_CARD' WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'APPROVE_SERVICE_CARD');

-- Technicians can upload (role named 'technician'; check with: SELECT id, name FROM roles;).
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id FROM `roles` r, `permissions` p
 WHERE LOWER(r.name) = 'technician' AND p.name = 'UPLOAD_SERVICE_CARD';


-- =====================================================================
-- PART 2 - Same as backend/src/data/migrations/20261219_create_crm_contact_designations.sql
-- The Designation dropdown on the commercial lead form ("Contact Designations" in the web Leads app).
-- New table + seed only. Safe to re-run.
-- =====================================================================

CREATE TABLE IF NOT EXISTS `crm_contact_designations` (
  `id` CHAR(36) NOT NULL,
  `name` VARCHAR(60) NOT NULL,
  `sort_order` INT NOT NULL DEFAULT 0,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_crm_contact_designations_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO `crm_contact_designations` (`id`, `name`, `sort_order`) VALUES
  (UUID(), 'Manager',          10),
  (UUID(), 'Owner',            20),
  (UUID(), 'Facility Manager', 30),
  (UUID(), 'Facility Head',    40),
  (UUID(), 'Security',         50),
  (UUID(), 'Purchase Manager', 60),
  (UUID(), 'Admin',            70),
  (UUID(), 'HR',               80),
  (UUID(), 'Security Manager', 90);


-- =====================================================================
-- PART 3 - Same as backend/src/data/migrations/20261219_quote_service_price.sql
-- Quotation master: one price per service visit (quotation price = frequency x this price).
-- New optional column; NULL = not set yet. Safe to re-run.
-- =====================================================================

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'crm_quote_services' AND COLUMN_NAME = 'service_price');
SET @sql := IF(@has = 0,
  'ALTER TABLE crm_quote_services ADD COLUMN service_price DECIMAL(12, 2) NULL AFTER description',
  'SELECT ''crm_quote_services.service_price already exists'' AS info');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;


-- =====================================================================
-- PART 4 - Same as backend/src/data/migrations/20261219b_quotation_acceptance.sql
-- The customer accepts a quotation online (Accept button in the quotation PDF / email).
-- New optional columns; NULL = not accepted. Safe to re-run.
-- =====================================================================

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'crm_lead_quotations' AND COLUMN_NAME = 'accepted_at');
SET @sql := IF(@has = 0,
  'ALTER TABLE crm_lead_quotations ADD COLUMN accepted_at DATETIME NULL AFTER responded_at',
  'SELECT ''crm_lead_quotations.accepted_at already exists'' AS info');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'crm_lead_quotations' AND COLUMN_NAME = 'accepted_name');
SET @sql := IF(@has = 0,
  'ALTER TABLE crm_lead_quotations ADD COLUMN accepted_name VARCHAR(120) NULL AFTER accepted_at',
  'SELECT ''crm_lead_quotations.accepted_name already exists'' AS info');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'crm_lead_quotations' AND COLUMN_NAME = 'accepted_designation');
SET @sql := IF(@has = 0,
  'ALTER TABLE crm_lead_quotations ADD COLUMN accepted_designation VARCHAR(120) NULL AFTER accepted_name',
  'SELECT ''crm_lead_quotations.accepted_designation already exists'' AS info');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'crm_lead_quotations' AND COLUMN_NAME = 'accepted_ip');
SET @sql := IF(@has = 0,
  'ALTER TABLE crm_lead_quotations ADD COLUMN accepted_ip VARCHAR(45) NULL AFTER accepted_designation',
  'SELECT ''crm_lead_quotations.accepted_ip already exists'' AS info');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;


-- =====================================================================
-- PART 5 - Same as backend/src/data/migrations/20261220_industry_type_residence.sql
-- "Residence" in the Industry Types master: the Segment choice that opens the residential form.
-- Fixed row (can be moved / switched off, not renamed). Insert only. Safe to re-run.
-- =====================================================================

INSERT IGNORE INTO `crm_industry_types` (`id`, `code`, `name`, `agreement_word`, `sort_order`) VALUES
  (UUID(), 'residential', 'Residence', 'Residence', 990);


-- =====================================================================
-- PART 6 - Same as backend/src/data/migrations/20261220b_crm_lead_meeting_photos.sql
-- Site visit photos: at least one is needed to end a started site visit, up to 5 per visit.
-- New table only. Safe to re-run.
-- =====================================================================

CREATE TABLE IF NOT EXISTS `crm_lead_meeting_photos` (
  `id` CHAR(36) NOT NULL,
  `meeting_id` CHAR(36) NOT NULL,
  `lead_id` CHAR(36) NOT NULL,
  `object_key` VARCHAR(255) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `file_type` VARCHAR(100) NOT NULL,
  `file_size` INT NOT NULL,
  `client_ref` VARCHAR(40) NULL,
  `uploaded_by` BIGINT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_crm_lead_meeting_photos_meeting` (`meeting_id`),
  UNIQUE KEY `uq_crm_lead_meeting_photos_ref` (`meeting_id`, `client_ref`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Photos taken on a commercial lead site visit';


-- =====================================================================
-- PART 7 - Final checks (every row should say OK)
-- =====================================================================
SELECT t.object, IF(t.found > 0, 'OK', 'MISSING - tell the developer') AS result FROM (
  SELECT 'table service_cards' AS object, (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'service_cards') AS found
  UNION ALL SELECT 'table service_card_photos', (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'service_card_photos')
  UNION ALL SELECT 'table service_card_history', (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'service_card_history')
  UNION ALL SELECT 'table crm_contact_designations', (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'crm_contact_designations')
  UNION ALL SELECT 'column crm_quote_services.service_price', (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'crm_quote_services' AND COLUMN_NAME = 'service_price')
  UNION ALL SELECT 'column crm_lead_quotations.accepted_at', (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'crm_lead_quotations' AND COLUMN_NAME = 'accepted_at')
  UNION ALL SELECT 'column crm_lead_quotations.accepted_ip', (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'crm_lead_quotations' AND COLUMN_NAME = 'accepted_ip')
  UNION ALL SELECT 'industry type Residence', (SELECT COUNT(*) FROM ps_ops.crm_industry_types WHERE code = 'residential')
  UNION ALL SELECT 'table crm_lead_meeting_photos', (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = 'ps_ops' AND TABLE_NAME = 'crm_lead_meeting_photos')
) t;
