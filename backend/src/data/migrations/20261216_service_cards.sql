-- Monthly service cards: technician uploads, admin approval, client portal Service photos.
--
-- Every month each technician uploads a photo of the signed service card for every outlet
-- (site) they served that month. An admin approves or rejects it; only approved cards are
-- shown to the client, on the client portal's Service photos page.
--
--   service_cards         one row per technician x outlet x month (the card and its status)
--   service_card_photos   uploaded images (1-4 active per card; replaced ones kept, is_active = 0)
--   service_card_history  upload, replace, approve, reject, withdraw and delete log
--
-- Images live in MinIO under service-cards/<YYYY-MM>/<site id>/<uuid>.<ext>; the database keeps
-- only the object key. Used by routes/service-cards.routes.js and
-- routes/service-cards.client.routes.js.
--
-- Needs: users, companies, sites, permissions, role_permissions, roles.
-- New tables only - no existing table is changed. Safe to re-run.

CREATE TABLE IF NOT EXISTS `service_cards` (
  `id`            CHAR(36)     NOT NULL,
  `technician_id` BIGINT       NOT NULL,
  `company_id`    VARCHAR(20)  NOT NULL,
  `site_id`       VARCHAR(20)  NOT NULL,
  `period_month`  DATE         NOT NULL,
  `status`        ENUM('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  `note`          VARCHAR(300) NULL,
  `reject_reason` 
  --itfddg
  VARCHAR(300) NULL,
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

-- No foreign key on card_id, so a deleted card's history stays.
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

-- Permissions. permissions.name has no unique key, so each insert is guarded.
-- Admin always has them (requirePermission bypass); other roles only when granted.
INSERT INTO `permissions` (`name`)
SELECT 'UPLOAD_SERVICE_CARD' WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'UPLOAD_SERVICE_CARD');
INSERT INTO `permissions` (`name`)
SELECT 'VIEW_SERVICE_CARD' WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'VIEW_SERVICE_CARD');
INSERT INTO `permissions` (`name`)
SELECT 'APPROVE_SERVICE_CARD' WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'APPROVE_SERVICE_CARD');

-- Technicians can upload. Confirm the exact role name in `roles` before running:
--   SELECT id, name FROM roles;
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id FROM `roles` r, `permissions` p
 WHERE LOWER(r.name) = 'technician' AND p.name = 'UPLOAD_SERVICE_CARD';
 