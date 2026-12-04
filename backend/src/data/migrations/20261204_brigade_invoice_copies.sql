-- Brigade report: which Brigade invoices' copies have come back (received) and which have not.
--
-- brigade_invoice_copies: one row per Brigade invoice whose copy was received.
--   invoice_id    billing_invoices.id (source BRIGADE)
--   received_at   when it was marked received
--   received_by   users.id of who marked it
-- No row = copy not received yet. Unticking removes the row.
--
-- A separate table, so the shared billing_invoices table (also used by Billing) is not changed.
-- Creates a table only; nothing else changes. Safe to re-run.

CREATE TABLE IF NOT EXISTS `brigade_invoice_copies` (
  `invoice_id` CHAR(36) NOT NULL,
  `received_at` DATETIME NOT NULL,
  `received_by` BIGINT NULL,
  PRIMARY KEY (`invoice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
