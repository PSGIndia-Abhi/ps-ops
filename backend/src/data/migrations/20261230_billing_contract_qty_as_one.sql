-- Contract billing: "Quantity as 1" on the contract.
--
-- Services & prices (contract page and New contract): Quantity as 1 ✓ / ✗. With ✓ each line of the
-- contract's invoices prints its amount as the Bill Value with quantity 1 (450 x 4 -> 1,800 x 1);
-- with ✗ rate x quantity as before. Amounts and totals are the same either way. The draft invoice
-- starts with the contract's choice (it can still be changed there before issuing).
--
--   billing_contracts.qty_as_one   TINYINT(1) NOT NULL DEFAULT 1   (1 = ✓, the default)
--
-- New column only; invoices already issued keep what they printed. Run once. Safe to re-run.
-- In phpMyAdmin, select the ps_ops database in the left panel first (or keep the USE line).

USE ps_ops;

SET @has := (SELECT COUNT(*) FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billing_contracts' AND COLUMN_NAME = 'qty_as_one');
SET @sql := IF(@has = 0,
  'ALTER TABLE billing_contracts ADD COLUMN qty_as_one TINYINT(1) NOT NULL DEFAULT 1 AFTER separate_bills',
  'SELECT ''billing_contracts.qty_as_one already exists'' AS info');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Rollback (only if needed):
--   ALTER TABLE billing_contracts DROP COLUMN qty_as_one;
