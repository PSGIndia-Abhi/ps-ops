-- Convert to Customer no longer creates a companies row (Leads app).
--
--   crm_lead_conversions.company_id  was NOT NULL: every conversion made a new company with the
--                                    lead's name, which gave duplicates when the customer already
--                                    existed (set up by billing, or added as a lead by mistake).
--                                    Now it may be NULL: a conversion only marks the lead converted.
--                                    It still points at the company for a lead made with
--                                    "Existing customer", and for every conversion made before this.
--
-- The column becomes NULL-able; its foreign key to companies stays. No row is changed and the
-- companies table is not touched. Safe to re-run.
-- Run it BEFORE deploying the backend that uses it (that backend saves conversions without a company).

SET @nullable := (SELECT IS_NULLABLE FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'crm_lead_conversions' AND COLUMN_NAME = 'company_id');
SET @sql := IF(@nullable = 'NO', 'ALTER TABLE `crm_lead_conversions` MODIFY `company_id` CHAR(36) NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
