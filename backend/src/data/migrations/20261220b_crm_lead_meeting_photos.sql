-- Photos taken on a site visit (crm_lead_meetings): the app requires at least one before a started
-- site visit can be ended (POST /api/crm/meetings/:id/complete checks it), up to 5 per visit.
-- Files are kept in object storage (MinIO / S3) like the lead photos; this table holds their keys.
-- New table only; safe to re-run.

CREATE TABLE IF NOT EXISTS `crm_lead_meeting_photos` (
  `id` CHAR(36) NOT NULL,
  `meeting_id` CHAR(36) NOT NULL,
  `lead_id` CHAR(36) NOT NULL,
  `object_key` VARCHAR(255) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `file_type` VARCHAR(100) NOT NULL,
  `file_size` INT NOT NULL,
  `client_ref` VARCHAR(40) NULL,
  `uploaded_by` BIGINT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_crm_lead_meeting_photos_meeting` (`meeting_id`),
  UNIQUE KEY `uq_crm_lead_meeting_photos_ref` (`meeting_id`, `client_ref`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Photos taken on a commercial lead site visit';
