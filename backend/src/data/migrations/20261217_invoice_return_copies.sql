-- Invoice return copies (phase 1): photo of the customer's signed / stamped invoice copy,
-- attached by the Collection Executive before collecting. New tables only. Safe to re-run.
--
-- invoice_return_copies         one row per upload (who, when, received-on date, note, active or removed)
-- invoice_return_copy_files     one row per photo (1-3 per upload), stored in MinIO under return-copies/
-- invoice_return_copy_invoices  one row per invoice covered (1-20 per upload). active_invoice_id equals
--                               invoice_id while the copy is active and is NULL once removed; its unique
--                               key allows only one active return copy per invoice.
-- invoice_return_copy_history   one row per upload or removal
--
-- No permission rows: the feature uses CREATE_PAYMENT, VIEW_INVOICE and UPDATE_INVOICE.
-- API: backend/src/routes/return-copies.routes.js

CREATE TABLE IF NOT EXISTS `invoice_return_copies` (
  `id`              CHAR(36)     NOT NULL,
  `customer_id`     CHAR(36)     NOT NULL,
  `received_on`     DATE         NOT NULL,
  `note`            VARCHAR(300) NULL,
  `status`          ENUM('ACTIVE','REMOVED') NOT NULL DEFAULT 'ACTIVE',
  `removed_reason`  VARCHAR(300) NULL,
  `removed_by`      BIGINT       NULL,
  `removed_at`      DATETIME     NULL,
  `uploaded_by`     BIGINT       NOT NULL,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_irc_customer` (`customer_id`, `status`, `created_at`),
  CONSTRAINT `fk_irc_customer`    FOREIGN KEY (`customer_id`) REFERENCES `companies` (`id`),
  CONSTRAINT `fk_irc_uploaded_by` FOREIGN KEY (`uploaded_by`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_irc_removed_by`  FOREIGN KEY (`removed_by`)  REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `invoice_return_copy_files` (
  `id`              CHAR(36)          NOT NULL,
  `return_copy_id`  CHAR(36)          NOT NULL,
  `object_key`      VARCHAR(500)      NOT NULL,
  `file_name`       VARCHAR(255)      NOT NULL,
  `file_type`       VARCHAR(120)      NOT NULL,
  `size_bytes`      INT UNSIGNED      NULL,
  `sort_order`      TINYINT UNSIGNED  NOT NULL DEFAULT 1,
  `created_at`      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_ircf_copy` (`return_copy_id`, `sort_order`),
  CONSTRAINT `fk_ircf_copy` FOREIGN KEY (`return_copy_id`) REFERENCES `invoice_return_copies` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `invoice_return_copy_invoices` (
  `return_copy_id`     CHAR(36) NOT NULL,
  `invoice_id`         CHAR(36) NOT NULL,
  `active_invoice_id`  CHAR(36) NULL,
  PRIMARY KEY (`return_copy_id`, `invoice_id`),
  UNIQUE KEY `uniq_ircl_active_invoice` (`active_invoice_id`),
  KEY `idx_ircl_invoice` (`invoice_id`),
  CONSTRAINT `fk_ircl_copy`    FOREIGN KEY (`return_copy_id`) REFERENCES `invoice_return_copies` (`id`),
  CONSTRAINT `fk_ircl_invoice` FOREIGN KEY (`invoice_id`)     REFERENCES `invoices` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `invoice_return_copy_history` (
  `id`              BIGINT       NOT NULL AUTO_INCREMENT,
  `return_copy_id`  CHAR(36)     NOT NULL,
  `action`          ENUM('UPLOADED','REMOVED') NOT NULL,
  `reason`          VARCHAR(300) NULL,
  `actor_id`        BIGINT       NULL,
  `created_at`      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_irch_copy` (`return_copy_id`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
