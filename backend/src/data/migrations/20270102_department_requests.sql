-- Department requests: from Feedback Desk > Requests, any login sends a request to a department
-- (Admin > Departments, org_units): subject, message, priority and an optional file or photo.
-- The department's members (user_org_units) see it in their Requests page, reply and mark it Done;
-- the sender sees the status and the reply. New table only; no existing table changes. Safe to re-run.
-- Run in phpMyAdmin BEFORE deploying the backend that uses it (routes/department-requests.routes.js).
-- To undo: DROP TABLE department_requests;

CREATE TABLE IF NOT EXISTS `department_requests` (
  `id` CHAR(36) NOT NULL,
  `from_user_id` BIGINT NOT NULL COMMENT 'Who sent it',
  `org_unit_id` CHAR(36) NOT NULL COMMENT 'The department it is sent to',
  `subject` VARCHAR(160) NOT NULL,
  `message` TEXT NOT NULL,
  `priority` ENUM('NORMAL','URGENT') NOT NULL DEFAULT 'NORMAL',
  `attachment_object_key` VARCHAR(500) NULL COMMENT 'MinIO key; NULL when no file was added',
  `attachment_name` VARCHAR(255) NULL,
  `attachment_type` VARCHAR(120) NULL,
  `attachment_size_bytes` INT UNSIGNED NULL,
  `status` ENUM('OPEN','DONE','CANCELLED') NOT NULL DEFAULT 'OPEN',
  `reply` TEXT NULL COMMENT 'The department''s answer when it marked the request Done',
  `done_by` BIGINT NULL,
  `done_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_dr_from` (`from_user_id`, `created_at`),
  KEY `idx_dr_unit_status` (`org_unit_id`, `status`, `created_at`),
  CONSTRAINT `fk_dr_from` FOREIGN KEY (`from_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_dr_unit` FOREIGN KEY (`org_unit_id`) REFERENCES `org_units` (`id`),
  CONSTRAINT `fk_dr_done_by` FOREIGN KEY (`done_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Requests sent to a department from Feedback Desk > Requests';
