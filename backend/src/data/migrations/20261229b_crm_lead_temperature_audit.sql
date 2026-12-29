-- Hot / Warm / Cold audit: one row for every temperature change of a lead, by a person or by itself.
--
--   change_type  CLOSING_DATE_SET           a closing date was given or changed
--                MANUAL_REACTIVATION        a Cold lead was opened again with a nearer closing date
--                MANUAL_TEMPERATURE_CHANGE  Hot / Warm / Cold picked or cleared by hand
--                AUTO_HOT_TO_WARM           not converted within the master's hot_days
--                AUTO_WARM_TO_COLD          not converted within the master's cold_days
--   changed_by   users.id; NULL = the system
--   changed_on   India time. For AUTO_ rows, the day the change was due.
--   cycle_start  AUTO_ rows only: crm_leads.temperature_set_at the days were counted from. With the
--                unique key, the same automatic change can never be written twice.
--
-- One new table; no existing table or row is changed. Safe to re-run.
-- Run 20261118_lead_temperature.sql and 20261229_crm_lead_closing_date.sql first.

CREATE TABLE IF NOT EXISTS `crm_lead_temperature_audit` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `lead_id` CHAR(36) NOT NULL,
  `previous_temperature` VARCHAR(10) NULL,
  `new_temperature` VARCHAR(10) NULL,
  `previous_closing_date` DATE NULL,
  `new_closing_date` DATE NULL,
  `change_type` VARCHAR(30) NOT NULL,
  `change_reason` VARCHAR(500) NULL,
  `changed_by` BIGINT NULL,
  `changed_on` DATETIME NOT NULL,
  `cycle_start` DATETIME NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_clta_auto` (`lead_id`, `change_type`, `cycle_start`),
  KEY `idx_clta_lead` (`lead_id`, `changed_on`),
  CONSTRAINT `fk_clta_lead` FOREIGN KEY (`lead_id`) REFERENCES `crm_leads` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
