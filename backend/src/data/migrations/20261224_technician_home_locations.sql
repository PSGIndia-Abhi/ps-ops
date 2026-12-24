-- Technician home location: the start point of each shift.
-- The technician app sends it to POST /api/shifts/start; the technician sets it from the app
-- (GET/PUT /api/shifts/home-location), admin from the web (GET/PUT /api/shifts/home-location/:technicianId).
-- New table only; no existing table is changed. Safe to re-run.

CREATE TABLE IF NOT EXISTS `technician_home_locations` (
  `technician_id` BIGINT        NOT NULL,
  `latitude`      DECIMAL(10,7) NOT NULL,
  `longitude`     DECIMAL(10,7) NOT NULL,
  `address`       VARCHAR(500)  NULL,
  `updated_by`    BIGINT        NULL,
  `updated_at`    TIMESTAMP     NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`technician_id`),
  CONSTRAINT `fk_thl_technician` FOREIGN KEY (`technician_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_thl_updated_by` FOREIGN KEY (`updated_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Technician saved home location, used as the shift start point';
