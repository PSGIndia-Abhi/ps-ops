-- The customer can accept a quotation online: the Accept button in the quotation PDF and email opens
-- a public page (/quotation/accept/<id>?s=<signature> - the link is signed, nothing is stored for it).
-- Accepting records who accepted and when here; `status` is left as it is (SENT), so reports and
-- screens that filter on it are not affected. responded_at (an existing, unused column) is set too.
--
-- Run once. NULL = not accepted.
ALTER TABLE `crm_lead_quotations`
  ADD COLUMN `accepted_at` DATETIME NULL AFTER `responded_at`,
  ADD COLUMN `accepted_name` VARCHAR(120) NULL AFTER `accepted_at`,
  ADD COLUMN `accepted_designation` VARCHAR(120) NULL AFTER `accepted_name`,
  ADD COLUMN `accepted_ip` VARCHAR(45) NULL AFTER `accepted_designation`;
