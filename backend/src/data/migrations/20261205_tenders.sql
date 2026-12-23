-- Tender module (v1) for the staff mobile app.
--
-- Flow: a Tender Executive enters a tender and taps "Send to PA"; it goes to the Personal
-- Assistant automatically, who uploads the documents, marks it submitted and records the stage
-- and result. The Managing Director sees every tender (view only).
--
-- New tables only - no existing table is changed. Plus one new role and three permissions.
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS `tenders` (
  `id` CHAR(36) NOT NULL,
  `tender_no` VARCHAR(100) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `source` ENUM('GOVT','PRIVATE') NOT NULL DEFAULT 'GOVT',
  `company_id` CHAR(36) NULL,               -- an existing company, when picked from the list
  `organisation_name` VARCHAR(255) NOT NULL, -- always filled (the company's name, or typed)
  `description` TEXT NULL,
  `estimated_value` DECIMAL(15,2) NULL,
  `emd_amount` DECIMAL(15,2) NULL,
  `tender_fee` DECIMAL(15,2) NULL,
  `submission_deadline` DATETIME NOT NULL,
  `prebid_at` DATETIME NULL,
  `tech_opening_at` DATETIME NULL,
  `portal_link` VARCHAR(500) NULL,
  `stage` ENUM('DRAFT','WITH_PA','PREPARING','SUBMITTED','IN_REVIEW','WON','LOST','NOT_BIDDING','CANCELLED') NOT NULL DEFAULT 'DRAFT',
  `created_by` BIGINT NOT NULL,
  `sent_to_pa_at` DATETIME NULL,
  `submitted_at` DATETIME NULL,
  `submitted_by` BIGINT NULL,
  `bid_ack_no` VARCHAR(100) NULL,
  `result_value` DECIMAL(15,2) NULL,         -- Won: order value
  `result_rank` VARCHAR(20) NULL,            -- Won / Lost: L1, L2 ...
  `winner_name` VARCHAR(255) NULL,           -- Lost: who won
  `winner_price` DECIMAL(15,2) NULL,         -- Lost: their price
  `result_note` TEXT NULL,                   -- Lost / Not Bidding / Cancelled: reason
  `closed_at` DATETIME NULL,                 -- set when the stage becomes final
  `alert_3d_sent_at` DATETIME NULL,          -- deadline reminders already sent (jobs/tenderDeadline.cron.js)
  `alert_1d_sent_at` DATETIME NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tenders_stage` (`stage`),
  KEY `idx_tenders_deadline` (`submission_deadline`),
  KEY `idx_tenders_created_by` (`created_by`),
  CONSTRAINT `fk_tenders_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_tenders_submitted_by` FOREIGN KEY (`submitted_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The document checklist of a tender. A row with no object_key is a checklist item still missing;
-- uploading fills it. Files are in MinIO, like work task attachments.
CREATE TABLE IF NOT EXISTS `tender_documents` (
  `id` CHAR(36) NOT NULL,
  `tender_id` CHAR(36) NOT NULL,
  `category` ENUM('TECHNICAL','FINANCIAL','EMD','NOTICE','RECEIPT','AWARD','OTHER') NOT NULL DEFAULT 'OTHER',
  `label` VARCHAR(150) NOT NULL,
  `sort_order` INT NOT NULL DEFAULT 0,
  `object_key` VARCHAR(255) NULL,
  `file_name` VARCHAR(255) NULL,
  `file_type` VARCHAR(100) NULL,
  `file_size` INT NULL,
  `uploaded_by` BIGINT NULL,
  `uploaded_at` DATETIME NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tender_documents_tender` (`tender_id`),
  CONSTRAINT `fk_tender_documents_tender` FOREIGN KEY (`tender_id`) REFERENCES `tenders` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_tender_documents_user` FOREIGN KEY (`uploaded_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Everything that happened to a tender, newest last: created, edited, sent to PA, uploads,
-- submitted, stage changes.
CREATE TABLE IF NOT EXISTS `tender_history` (
  `id` CHAR(36) NOT NULL,
  `tender_id` CHAR(36) NOT NULL,
  `user_id` BIGINT NULL,
  `action` VARCHAR(40) NOT NULL,
  `from_stage` VARCHAR(20) NULL,
  `to_stage` VARCHAR(20) NULL,
  `note` TEXT NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tender_history_tender` (`tender_id`, `created_at`),
  CONSTRAINT `fk_tender_history_tender` FOREIGN KEY (`tender_id`) REFERENCES `tenders` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_tender_history_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The new role. roles.name has no unique key, so the insert is guarded.
INSERT INTO `roles` (`name`)
SELECT 'Tender Executive' WHERE NOT EXISTS (SELECT 1 FROM `roles` WHERE `name` = 'Tender Executive');

-- Permissions. permissions.name has no unique key, so each insert is guarded.
INSERT INTO `permissions` (`name`)
SELECT 'TENDER_CREATE' WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'TENDER_CREATE');
INSERT INTO `permissions` (`name`)
SELECT 'TENDER_MANAGE' WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'TENDER_MANAGE');
INSERT INTO `permissions` (`name`)
SELECT 'TENDER_VIEW_ALL' WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'TENDER_VIEW_ALL');

-- Tender Executive: enters tenders.  Personal Assistant: works every tender.
-- Managing Director: sees every tender, changes nothing.
INSERT IGNORE INTO `role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id FROM `roles` r, `permissions` p
 WHERE r.name = 'Tender Executive' AND p.name = 'TENDER_CREATE';

INSERT IGNORE INTO `role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id FROM `roles` r, `permissions` p
 WHERE r.name = 'Personal Assistant' AND p.name IN ('TENDER_MANAGE', 'TENDER_VIEW_ALL');

INSERT IGNORE INTO `role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id FROM `roles` r, `permissions` p
 WHERE r.name = 'Managing Director' AND p.name = 'TENDER_VIEW_ALL';
