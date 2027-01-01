-- Staff leave (website, every staff panel's "Leave" link): a login applies for leave and it goes to
-- their reporting manager in the user hierarchy (user_hierarchy, the primary line). The manager
-- approves, rejects, or forwards it to their own reporting manager; the top of the chain approves or
-- rejects. Technicians and supervisors keep their own leave (technician_leave_requests, in the app).
-- New tables only; no existing table changes. Safe to re-run.
-- Run in phpMyAdmin BEFORE deploying the backend that uses it (routes/staff-leaves.routes.js).
-- To undo: DROP TABLE staff_leave_history, staff_leave_requests;

CREATE TABLE IF NOT EXISTS `staff_leave_requests` (
  `id` CHAR(36) NOT NULL,
  `user_id` BIGINT NOT NULL COMMENT 'Who applied',
  `from_date` DATE NOT NULL,
  `to_date` DATE NOT NULL,
  `days` INT NOT NULL,
  `reason` TEXT NOT NULL,
  `status` ENUM('PENDING','APPROVED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `current_approver_id` BIGINT NOT NULL COMMENT 'Who it waits for (or who had it when it was decided)',
  `decided_by` BIGINT NULL,
  `decided_at` DATETIME NULL,
  `decision_note` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_sl_user` (`user_id`, `from_date`),
  KEY `idx_sl_approver` (`current_approver_id`, `status`),
  CONSTRAINT `fk_sl_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_sl_approver` FOREIGN KEY (`current_approver_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_sl_decided_by` FOREIGN KEY (`decided_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Staff leave that goes up the user hierarchy';

CREATE TABLE IF NOT EXISTS `staff_leave_history` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `leave_id` CHAR(36) NOT NULL,
  `action` ENUM('APPLIED','FORWARDED','APPROVED','REJECTED','CANCELLED') NOT NULL,
  `actor_id` BIGINT NOT NULL,
  `to_user_id` BIGINT NULL COMMENT 'Who it went to (APPLIED / FORWARDED)',
  `note` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_slh_leave` (`leave_id`, `created_at`),
  KEY `idx_slh_actor` (`actor_id`),
  CONSTRAINT `fk_slh_leave` FOREIGN KEY (`leave_id`) REFERENCES `staff_leave_requests` (`id`),
  CONSTRAINT `fk_slh_actor` FOREIGN KEY (`actor_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_slh_to_user` FOREIGN KEY (`to_user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Each step of a staff leave request';
