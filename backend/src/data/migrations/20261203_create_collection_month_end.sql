-- Collection Report: month-end snapshot of outstanding and overdue.
--
-- One row per month and business (PEST "Pest Control" / DEEP "Brigade / Deep Clean"), saved by the
-- month-end job (src/jobs/collectionMonthEnd.cron.js) just after midnight on the 1st, for the month that
-- just ended. Once saved, a row is never changed: it is what the report showed for that month.
--   source = SAVED    saved by the job for the month that had just ended
--   source = REBUILT  a month before the job existed, filled once by recalculating from payment dates
-- month is always the 1st of the month (2026-01-01 = January 2026); figures are as on its last day.
-- All customers of the business (not limited to a branch).

CREATE TABLE IF NOT EXISTS collection_month_end (
  id CHAR(36) NOT NULL DEFAULT (uuid()),
  month DATE NOT NULL,
  business ENUM('PEST','DEEP') NOT NULL,
  as_on DATE NOT NULL,
  outstanding DECIMAL(15,2) NOT NULL DEFAULT 0,
  overdue DECIMAL(15,2) NOT NULL DEFAULT 0,
  open_invoices INT NOT NULL DEFAULT 0,
  overdue_invoices INT NOT NULL DEFAULT 0,
  customers_with_dues INT NOT NULL DEFAULT 0,
  buckets JSON NOT NULL,
  source ENUM('SAVED','REBUILT') NOT NULL DEFAULT 'SAVED',
  saved_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_collection_month_end (month, business)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
