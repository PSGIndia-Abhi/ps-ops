-- Supervisor app (staff app) and technician leave. New tables and permission rows only; no existing
-- table or column changes. Safe to re-run. Run in phpMyAdmin BEFORE deploying the backend that uses it.
--
--   supervisor_shifts / supervisor_shift_points   attendance: Start / End shift, GPS every 15 minutes
--   supervisor_site_visits                        a visit inside a shift: technician -> one of their
--                                                 completed services -> punch in -> Audit or Visit
--   supervisor_complaints / _history              complaints raised on a Visit, worked by the operations
--                                                 team (Service Coordinator, Operations Manager)
--   technician_feedback                           supervisor's rating (1-10) and comment on a technician
--   technician_leave_requests / _history          leave: technician applies (text and/or voice); supervisor
--                                                 -> Service Coordinator -> Operations Manager approve,
--                                                 reject or forward
--
-- To undo: DROP the tables in reverse order (history / points / child tables first) and delete the two
-- permission rows.

CREATE TABLE IF NOT EXISTS `supervisor_shifts` (
  `id` CHAR(36) NOT NULL,
  `supervisor_id` BIGINT NOT NULL,
  `status` ENUM('ACTIVE','ENDED','AUTO_ENDED') NOT NULL DEFAULT 'ACTIVE',
  `started_at` DATETIME NOT NULL,
  `start_lat` DECIMAL(10,7) NOT NULL,
  `start_lng` DECIMAL(10,7) NOT NULL,
  `start_accuracy_m` DECIMAL(8,2) NULL,
  `ended_at` DATETIME NULL,
  `end_lat` DECIMAL(10,7) NULL,
  `end_lng` DECIMAL(10,7) NULL,
  `active_supervisor_id` BIGINT GENERATED ALWAYS AS (IF(`status` = 'ACTIVE', `supervisor_id`, NULL)) STORED,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ssh_active` (`active_supervisor_id`),
  KEY `idx_ssh_supervisor` (`supervisor_id`, `started_at`),
  KEY `idx_ssh_status` (`status`, `started_at`),
  CONSTRAINT `fk_ssh_supervisor` FOREIGN KEY (`supervisor_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Supervisor attendance: Start / End shift';

CREATE TABLE IF NOT EXISTS `supervisor_shift_points` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `shift_id` CHAR(36) NOT NULL,
  `supervisor_id` BIGINT NOT NULL,
  `point_type` ENUM('START','TRACK','END') NOT NULL,
  `client_point_id` VARCHAR(64) NOT NULL,
  `captured_at` DATETIME NOT NULL,
  `latitude` DECIMAL(10,7) NOT NULL,
  `longitude` DECIMAL(10,7) NOT NULL,
  `accuracy_m` DECIMAL(8,2) NULL,
  `battery_percent` TINYINT UNSIGNED NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sshp_point` (`shift_id`, `client_point_id`),
  KEY `idx_sshp_route` (`shift_id`, `captured_at`),
  KEY `idx_sshp_day` (`supervisor_id`, `captured_at`),
  CONSTRAINT `fk_sshp_shift` FOREIGN KEY (`shift_id`) REFERENCES `supervisor_shifts` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_sshp_supervisor` FOREIGN KEY (`supervisor_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='GPS points of a supervisor shift (every 15 minutes)';

CREATE TABLE IF NOT EXISTS `supervisor_site_visits` (
  `id` CHAR(36) NOT NULL,
  `shift_id` CHAR(36) NOT NULL,
  `supervisor_id` BIGINT NOT NULL,
  `technician_id` BIGINT NOT NULL,
  `job_visit_id` CHAR(36) NOT NULL COMMENT 'The technician service the visit is about',
  `job_id` CHAR(36) NOT NULL,
  `site_id` VARCHAR(20) NOT NULL,
  `status` ENUM('OPEN','CLOSED','AUTO_CLOSED') NOT NULL DEFAULT 'OPEN',
  `purpose` ENUM('AUDIT','VISIT') NULL COMMENT 'Chosen after punch in',
  `audit_id` CHAR(36) NULL COMMENT 'Purpose AUDIT: the audit started on the audit page',
  `visit_reason` TEXT NULL COMMENT 'Purpose VISIT: required',
  `punch_in_at` DATETIME NOT NULL,
  `punch_in_lat` DECIMAL(10,7) NOT NULL,
  `punch_in_lng` DECIMAL(10,7) NOT NULL,
  `punch_in_accuracy_m` DECIMAL(8,2) NULL,
  `distance_m` INT UNSIGNED NULL COMMENT 'Metres from the site; NULL when the site has no location',
  `away_from_site` TINYINT(1) NOT NULL DEFAULT 0,
  `punch_out_at` DATETIME NULL,
  `punch_out_lat` DECIMAL(10,7) NULL,
  `punch_out_lng` DECIMAL(10,7) NULL,
  `open_supervisor_id` BIGINT GENERATED ALWAYS AS (IF(`status` = 'OPEN', `supervisor_id`, NULL)) STORED,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ssv_open` (`open_supervisor_id`),
  KEY `idx_ssv_shift` (`shift_id`),
  KEY `idx_ssv_supervisor` (`supervisor_id`, `punch_in_at`),
  KEY `idx_ssv_technician` (`technician_id`, `punch_in_at`),
  KEY `idx_ssv_site` (`site_id`, `punch_in_at`),
  KEY `idx_ssv_job_visit` (`job_visit_id`),
  KEY `idx_ssv_audit` (`audit_id`),
  CONSTRAINT `fk_ssv_shift` FOREIGN KEY (`shift_id`) REFERENCES `supervisor_shifts` (`id`),
  CONSTRAINT `fk_ssv_supervisor` FOREIGN KEY (`supervisor_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_ssv_technician` FOREIGN KEY (`technician_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_ssv_job_visit` FOREIGN KEY (`job_visit_id`) REFERENCES `job_visits` (`id`),
  CONSTRAINT `fk_ssv_job` FOREIGN KEY (`job_id`) REFERENCES `jobs` (`id`),
  CONSTRAINT `fk_ssv_site` FOREIGN KEY (`site_id`) REFERENCES `sites` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Supervisor site visit: a technician service checked by Audit or Visit';

CREATE TABLE IF NOT EXISTS `supervisor_complaints` (
  `id` CHAR(36) NOT NULL,
  `complaint_number` VARCHAR(20) NOT NULL COMMENT 'SC-YYYY-00001',
  `site_visit_id` CHAR(36) NOT NULL,
  `raised_by` BIGINT NOT NULL COMMENT 'The supervisor',
  `technician_id` BIGINT NOT NULL,
  `job_visit_id` CHAR(36) NOT NULL,
  `job_id` CHAR(36) NOT NULL,
  `site_id` VARCHAR(20) NOT NULL,
  `branch_id` CHAR(36) NULL COMMENT 'The site''s branch: the operations team of this branch sees it',
  `description` TEXT NOT NULL,
  `status` ENUM('OPEN','IN_PROGRESS','RESOLVED','CLOSED') NOT NULL DEFAULT 'OPEN',
  `action_taken` TEXT NULL COMMENT 'The latest action note of the operations team',
  `handled_by` BIGINT NULL,
  `handled_at` DATETIME NULL,
  `resolved_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_spc_number` (`complaint_number`),
  KEY `idx_spc_status` (`status`, `created_at`),
  KEY `idx_spc_branch` (`branch_id`, `status`),
  KEY `idx_spc_visit` (`site_visit_id`),
  KEY `idx_spc_raised_by` (`raised_by`, `created_at`),
  CONSTRAINT `fk_spc_visit` FOREIGN KEY (`site_visit_id`) REFERENCES `supervisor_site_visits` (`id`),
  CONSTRAINT `fk_spc_raised_by` FOREIGN KEY (`raised_by`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_spc_technician` FOREIGN KEY (`technician_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_spc_handled_by` FOREIGN KEY (`handled_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Complaints raised by supervisors on a site visit; worked by the operations team';

CREATE TABLE IF NOT EXISTS `supervisor_complaint_history` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `complaint_id` CHAR(36) NOT NULL,
  `action` ENUM('RAISED','IN_PROGRESS','RESOLVED','CLOSED','REOPENED','NOTE') NOT NULL,
  `note` TEXT NULL,
  `actor_id` BIGINT NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_spch_complaint` (`complaint_id`, `created_at`),
  CONSTRAINT `fk_spch_complaint` FOREIGN KEY (`complaint_id`) REFERENCES `supervisor_complaints` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_spch_actor` FOREIGN KEY (`actor_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Every action on a supervisor complaint';

CREATE TABLE IF NOT EXISTS `technician_feedback` (
  `id` CHAR(36) NOT NULL,
  `supervisor_id` BIGINT NOT NULL,
  `technician_id` BIGINT NOT NULL,
  `rating` TINYINT UNSIGNED NOT NULL COMMENT '1 to 10',
  `comment` TEXT NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tf_technician` (`technician_id`, `created_at`),
  KEY `idx_tf_supervisor` (`supervisor_id`, `created_at`),
  CONSTRAINT `fk_tf_supervisor` FOREIGN KEY (`supervisor_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_tf_technician` FOREIGN KEY (`technician_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_tf_rating` CHECK (`rating` BETWEEN 1 AND 10)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Supervisor feedback on a team technician: rating out of 10 and a comment';

CREATE TABLE IF NOT EXISTS `technician_leave_requests` (
  `id` CHAR(36) NOT NULL,
  `technician_id` BIGINT NOT NULL,
  `branch_id` CHAR(36) NULL COMMENT 'The technician''s branch when applied: its approvers act',
  `supervisor_id` BIGINT NULL COMMENT 'The supervisor mapped when applied (first approver)',
  `from_date` DATE NOT NULL,
  `to_date` DATE NOT NULL,
  `days` SMALLINT UNSIGNED NOT NULL,
  `reason` TEXT NULL,
  `voice_object_key` VARCHAR(500) NULL,
  `voice_file_type` VARCHAR(120) NULL,
  `voice_size_bytes` INT UNSIGNED NULL,
  `voice_duration_seconds` SMALLINT UNSIGNED NULL,
  `status` ENUM('PENDING','APPROVED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `current_level` ENUM('SUPERVISOR','SERVICE_COORDINATOR','OPERATIONS_MANAGER') NOT NULL,
  `decided_by` BIGINT NULL,
  `decided_at` DATETIME NULL,
  `decision_note` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tlr_technician` (`technician_id`, `from_date`),
  KEY `idx_tlr_queue` (`status`, `current_level`, `branch_id`),
  KEY `idx_tlr_supervisor` (`supervisor_id`, `status`),
  CONSTRAINT `fk_tlr_technician` FOREIGN KEY (`technician_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_tlr_supervisor` FOREIGN KEY (`supervisor_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_tlr_decided_by` FOREIGN KEY (`decided_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Technician leave: supervisor -> Service Coordinator -> Operations Manager';

CREATE TABLE IF NOT EXISTS `technician_leave_history` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `leave_id` CHAR(36) NOT NULL,
  `action` ENUM('APPLIED','FORWARDED','APPROVED','REJECTED','CANCELLED') NOT NULL,
  `level` ENUM('SUPERVISOR','SERVICE_COORDINATOR','OPERATIONS_MANAGER') NULL COMMENT 'The level that acted',
  `to_level` ENUM('SUPERVISOR','SERVICE_COORDINATOR','OPERATIONS_MANAGER') NULL COMMENT 'FORWARDED / APPLIED: where it went',
  `note` TEXT NULL,
  `actor_id` BIGINT NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_tlh_leave` (`leave_id`, `created_at`),
  CONSTRAINT `fk_tlh_leave` FOREIGN KEY (`leave_id`) REFERENCES `technician_leave_requests` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_tlh_actor` FOREIGN KEY (`actor_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Every step of a technician leave request';

-- Permissions: the supervisor makes site visits; admin sees the report (admin also passes every check).
-- Shifts, complaints, feedback and leave are checked by role (supervisor, technician, Service
-- Coordinator, Operations Manager) in their routes.
INSERT INTO `permissions` (`name`)
SELECT 'SUPERVISOR_SITE_VISIT' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'SUPERVISOR_SITE_VISIT');
INSERT INTO `permissions` (`name`)
SELECT 'VIEW_SUPERVISOR_SITE_VISIT' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM `permissions` WHERE `name` = 'VIEW_SUPERVISOR_SITE_VISIT');

INSERT INTO `role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id FROM `roles` r JOIN `permissions` p ON p.name = 'SUPERVISOR_SITE_VISIT'
 WHERE r.name = 'supervisor'
   AND NOT EXISTS (SELECT 1 FROM `role_permissions` rp WHERE rp.role_id = r.id AND rp.permission_id = p.id);
INSERT INTO `role_permissions` (`role_id`, `permission_id`)
SELECT r.id, p.id FROM `roles` r JOIN `permissions` p ON p.name = 'VIEW_SUPERVISOR_SITE_VISIT'
 WHERE r.name = 'admin'
   AND NOT EXISTS (SELECT 1 FROM `role_permissions` rp WHERE rp.role_id = r.id AND rp.permission_id = p.id);
