-- Quotation settings, kept by the sales manager in Quotation Master.
--
-- crm_quote_settings: one row per setting.
--   max_discount   the most a Sales Executive may give as a special discount on a quotation, in
--                  rupees (not a percentage). Empty / no row = no limit. The sales manager, MD,
--                  PA and admin are not limited by it. Checked by the server on preview and save.
--
-- Creates a table only; nothing else changes. Safe to re-run.

CREATE TABLE IF NOT EXISTS `crm_quote_settings` (
  `setting_key` VARCHAR(60) NOT NULL,
  `setting_value` VARCHAR(255) NULL,
  `updated_by` BIGINT NULL,
  `updated_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`setting_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
