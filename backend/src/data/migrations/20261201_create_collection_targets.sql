-- Collection Report (Accountant Panel > Reports): monthly collection targets.
--
-- One amount per Collection Executive, per month, per business (the header switch:
-- PEST "Pest Control" / DEEP "Deep Clean"), so "Target vs Collection" compares like with like.
-- target_month is always the 1st of the month (2026-11-01 = November 2026).
-- Collection is not stored here: it is read from payments (payments.created_by = the executive).

CREATE TABLE IF NOT EXISTS collection_targets (
  id CHAR(36) NOT NULL DEFAULT (uuid()),
  user_id BIGINT NOT NULL,
  target_month DATE NOT NULL,
  business ENUM('PEST','DEEP') NOT NULL DEFAULT 'PEST',
  amount DECIMAL(15,2) NOT NULL,
  created_by BIGINT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by BIGINT NULL,
  updated_at DATETIME NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_collection_target (user_id, target_month, business),
  INDEX idx_collection_targets_month (target_month),
  CONSTRAINT fk_collection_targets_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_collection_targets_created_by FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_collection_targets_updated_by FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
