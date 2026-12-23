-- Complaint revisits: the Feedback Desk asks Admin to book a revisit for a client complaint.
-- The request goes into client_service_requests (Admin > Service Requests) with the complaint it
-- belongs to. When Admin books it, the complaint gets an automatic message and becomes RESOLVED.
--
--   client_service_requests.complaint_id  VARCHAR(36) NULL   job_tickets.id; NULL = normal client request
--
-- Existing rows are not changed. Safe to re-run.

SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'client_service_requests' AND COLUMN_NAME = 'complaint_id');
SET @sql := IF(@has_col = 0,
  'ALTER TABLE `client_service_requests` ADD COLUMN `complaint_id` VARCHAR(36) NULL AFTER `booking_id`, ADD KEY `idx_csr_complaint` (`complaint_id`)',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
