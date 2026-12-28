-- Pricing Master for commercial quotations (Leads app): the quotation price is worked out from a
-- sq ft Price Table instead of being typed.
--
--   crm_pricing_settings        one row, as JSON: the sq ft columns, GST, the price of one manpower
--                               a month, infestation levels (% on the price), site types and the
--                               termite slabs. Edited from Leads > Pricing Master.
--   crm_pricing_service_rates   per Quotation Master service: the price per visit for each sq ft
--                               column (slab_prices), its plan (plan_id: Weekly Once...) and whether
--                               it is termite (a one-time price per sq ft instead).
--   crm_industry_type_services  segment (industry type) -> the services picked by default on the
--                               lead form and the quotation.
--   crm_sales_discount_limits   the most each sales executive may give as a discount, in percent.
--                               No row = no discount without the sales manager.
--   crm_leads.site_type         the site type picked on the lead form (Floor / Building / With
--                               garden - codes from crm_pricing_settings). Not printed anywhere.
--   crm_leads.service_areas     the sq ft per requested service, typed on the lead form
--                               ({"<service id>": 5000, ...}); the quotation starts from it.
--   crm_leads.manpower          dedicated manpower asked for on the lead form (0 = none).
--   crm_leads.infestation       how bad the pest problem is (a code from infestation_levels).
--
-- New tables and new NULL columns only; no existing row is changed. Safe to re-run: it also takes
-- out the columns an earlier draft of this file added (Excel base figures, segment visits, distance).
-- Run it BEFORE deploying the backend that uses it.

CREATE TABLE IF NOT EXISTS `crm_pricing_settings` (
  `id` TINYINT NOT NULL,
  `settings` JSON NOT NULL,
  `updated_by` BIGINT NULL,
  `updated_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO `crm_pricing_settings` (`id`, `settings`) VALUES (1, '{
  "gst_pct": 18,
  "manpower_month": 80000,
  "price_columns": [1000, 5000, 10000, 20000, 50000],
  "termite_slabs": [
    { "above": 0, "rate": 12 },
    { "above": 4000, "rate": 11 },
    { "above": 10000, "rate": 10 },
    { "above": 25000, "rate": 9 },
    { "above": 200000, "rate": 8 }
  ],
  "termite_min_bill": 12000,
  "infestation_levels": [
    { "code": "low", "name": "Low / Normal", "extra_pct": 0 },
    { "code": "medium", "name": "Medium", "extra_pct": 25 },
    { "code": "high", "name": "High", "extra_pct": 50 }
  ],
  "site_types": [
    { "code": "floor", "name": "Floor" },
    { "code": "building", "name": "Building" },
    { "code": "with_garden", "name": "With garden" }
  ]
}');

CREATE TABLE IF NOT EXISTS `crm_pricing_service_rates` (
  `service_id` CHAR(36) NOT NULL,
  `is_termite` TINYINT(1) NOT NULL DEFAULT 0,
  `slab_prices` JSON NULL,
  `plan_id` CHAR(36) NULL,
  `updated_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`service_id`),
  CONSTRAINT `fk_cpsr_service` FOREIGN KEY (`service_id`) REFERENCES `crm_quote_services` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- An earlier draft: slab_prices / plan_id added later, base_manpower / base_material no longer used.
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_pricing_service_rates' AND COLUMN_NAME = 'slab_prices');
SET @sql := IF(@has_col = 0, 'ALTER TABLE `crm_pricing_service_rates` ADD COLUMN `slab_prices` JSON NULL AFTER `is_termite`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_pricing_service_rates' AND COLUMN_NAME = 'plan_id');
SET @sql := IF(@has_col = 0, 'ALTER TABLE `crm_pricing_service_rates` ADD COLUMN `plan_id` CHAR(36) NULL AFTER `slab_prices`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_pricing_service_rates' AND COLUMN_NAME = 'base_manpower');
SET @sql := IF(@has_col = 1, 'ALTER TABLE `crm_pricing_service_rates` DROP COLUMN `base_manpower`, DROP COLUMN `base_material`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- The starting Price Table: the Rate Card's prices per visit for the columns up to 1,000 / 5,000 /
-- 10,000 / 20,000 / 50,000 / above sq ft, on Weekly Once, for the services whose name matches the
-- Quotation Master (current and older names); termite = Anti Termite. Existing rows are kept.
INSERT IGNORE INTO `crm_pricing_service_rates` (`service_id`, `is_termite`, `slab_prices`, `plan_id`)
SELECT q.id, r.termite, IF(r.termite = 1, NULL, CAST(r.prices AS JSON)),
       IF(r.termite = 1, NULL, (SELECT id FROM `crm_quote_plans` WHERE name = 'Weekly Once' AND billing = 'MONTHLY' AND is_active = 1 ORDER BY sort_order LIMIT 1))
FROM (
  SELECT 'Cockroach Management' COLLATE utf8mb4_0900_ai_ci AS name, '[2000, 2320, 2720, 3520, 5398, 7420]' AS prices, 0 AS termite
  UNION ALL SELECT 'Cockroach Control', '[2000, 2320, 2720, 3520, 5398, 7420]', 0
  UNION ALL SELECT 'Rodent Management', '[1100, 1256, 1451, 1841, 2750, 3736]', 0
  UNION ALL SELECT 'Rat Control', '[1100, 1256, 1451, 1841, 2750, 3736]', 0
  UNION ALL SELECT 'Mosquito Management', '[1700, 1960, 2285, 2935, 4450, 6093]', 0
  UNION ALL SELECT 'Mosquito Control', '[1700, 1960, 2285, 2935, 4450, 6093]', 0
  UNION ALL SELECT 'GPC ( General Pest Control )', '[1800, 2080, 2430, 3130, 4766, 6535]', 0
  UNION ALL SELECT 'GPC', '[1800, 2080, 2430, 3130, 4766, 6535]', 0
  UNION ALL SELECT 'Bedbugs Treatment', '[2200, 2560, 3010, 3910, 6030, 8305]', 0
  UNION ALL SELECT 'Anti Termite Treatment', NULL, 1
  UNION ALL SELECT 'Anti Termite Control', NULL, 1
) r
JOIN `crm_quote_services` q ON q.name = r.name;

CREATE TABLE IF NOT EXISTS `crm_industry_type_services` (
  `industry_type_id` CHAR(36) NOT NULL,
  `service_id` CHAR(36) NOT NULL,
  `sort_order` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`industry_type_id`, `service_id`),
  KEY `idx_cits_service` (`service_id`),
  CONSTRAINT `fk_cits_industry` FOREIGN KEY (`industry_type_id`) REFERENCES `crm_industry_types` (`id`),
  CONSTRAINT `fk_cits_service` FOREIGN KEY (`service_id`) REFERENCES `crm_quote_services` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- An earlier draft kept a default visits a month per segment service: no longer used.
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_industry_type_services' AND COLUMN_NAME = 'default_visits');
SET @sql := IF(@has_col = 1, 'ALTER TABLE `crm_industry_type_services` DROP COLUMN `default_visits`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS `crm_sales_discount_limits` (
  `user_id` BIGINT NOT NULL,
  `max_discount_pct` DECIMAL(5, 2) NOT NULL,
  `updated_by` BIGINT NULL,
  `updated_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_csdl_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The lead form's site type, sq ft per service, dedicated manpower and infestation level.
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'site_type');
SET @sql := IF(@has_col = 0, 'ALTER TABLE `crm_leads` ADD COLUMN `site_type` VARCHAR(30) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'service_areas');
SET @sql := IF(@has_col = 0, 'ALTER TABLE `crm_leads` ADD COLUMN `service_areas` JSON NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'manpower');
SET @sql := IF(@has_col = 0, 'ALTER TABLE `crm_leads` ADD COLUMN `manpower` INT NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'infestation');
SET @sql := IF(@has_col = 0, 'ALTER TABLE `crm_leads` ADD COLUMN `infestation` VARCHAR(30) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- An earlier draft kept the distance from the office on the lead: no longer asked.
SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_leads' AND COLUMN_NAME = 'distance_band');
SET @sql := IF(@has_col = 1, 'ALTER TABLE `crm_leads` DROP COLUMN `distance_band`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
