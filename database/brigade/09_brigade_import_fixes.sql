-- Brigade: "Import fixes" - rows of the client's Excel tracker (and invoice report) that the import
-- did NOT bring in because something about them is wrong (Brigade panel -> Import fixes).
--
-- The import brings in only clean ("Ready") rows. Every other row is kept here exactly as it was in
-- the Excel (its column headings + cell values), with the reasons, so it can be corrected in an
-- Excel-like grid and imported later. A whole PO is held together: when one row of a PO is wrong,
-- all its rows and its invoices wait here.
--
--   kind ROW      one row of a property sheet (sheet = the property sheet's name)
--   kind INVOICE  one row of the invoice report (Sale Report)
--
-- Imported invoice records themselves are saved in billing_invoices (source BRIGADE, no receivable,
-- content.imported = true) and linked to their PO through billing_invoice_pos, like generated ones.
--
-- Additive only: one new table. Safe to re-run. Run after 07_brigade_imports.sql.

CREATE TABLE IF NOT EXISTS brigade_import_held (
  id                 CHAR(36)      NOT NULL,
  import_id          CHAR(36)      NOT NULL,          -- the import run that held it (brigade_imports.id)
  kind               ENUM('ROW','INVOICE') NOT NULL,
  sheet              VARCHAR(100)  NOT NULL,          -- property sheet name, or the invoice report's sheet
  company_id         VARCHAR(20)   NULL,              -- the property the sheet is mapped to (ROW)
  site_id            VARCHAR(20)   NULL,
  contact_id         CHAR(36)      NULL,
  excel_row          INT           NOT NULL,          -- row in the Excel it came from
  flat_number        VARCHAR(20)   NULL,
  po_number          VARCHAR(100)  NULL,
  invoice_number     VARCHAR(30)   NULL,              -- INVOICE rows
  headers            JSON          NOT NULL,          -- the sheet's column headings, in order
  cells              JSON          NOT NULL,          -- this row's values, one per heading
  problems           JSON          NOT NULL,          -- [{ column, message }] - column NULL = the whole row / PO
  status             ENUM('OPEN','IMPORTED','DISMISSED') NOT NULL DEFAULT 'OPEN',
  fixed_import_id    CHAR(36)      NULL,              -- the later run that imported it after the fix
  updated_by_user_id BIGINT        NULL,
  created_at         TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMP     NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_bih_import (import_id),
  KEY idx_bih_status (status, kind),
  KEY idx_bih_po (po_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Brigade import: rows held for fixing (Import fixes page)';

-- Rollback: DROP TABLE brigade_import_held;
