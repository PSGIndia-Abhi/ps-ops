-- Hot / Warm / Cold from the expected closing date (Leads app).
--
--   crm_leads.expected_closing_date  when the customer is expected to close, asked on the lead form.
--                                    The lead's Hot / Warm / Cold is worked out from it.
--   crm_temperature_settings         one row: the days, kept in Leads > Pricing Master > Hot / Warm / Cold.
--                                    hot_days   closing within this many days = Hot; a Hot lead turns
--                                               Warm this many days after the date was given
--                                    cold_days  closing within this many days = Warm, later = Cold (no
--                                               quotation); an open lead turns Cold after this many days
--
-- One new NULL column and one new table; no existing row is changed. Safe to re-run.
-- Run it BEFORE deploying the backend that uses it.

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'expected_closing_date');
SET @sql := IF(@has_col = 0, 'ALTER TABLE `crm_leads` ADD COLUMN `expected_closing_date` DATE NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS `crm_temperature_settings` (
  `id` TINYINT NOT NULL,
  `hot_days` INT NOT NULL DEFAULT 4,
  `cold_days` INT NOT NULL DEFAULT 10,
  `updated_by` BIGINT NULL,
  `updated_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO `crm_temperature_settings` (`id`, `hot_days`, `cold_days`) VALUES (1, 4, 10);
