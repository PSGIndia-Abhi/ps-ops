-- Per-photo client visibility on the job timeline (admin / supervisor tick photos and press
-- "Show to client" or "Hide from client"; PATCH /api/jobs/:jobId/attachments/visibility).
--   NULL = follow the timeline entry, exactly as before this column existed
--   1    = shown to the client
--   0    = hidden from the client
-- Existing rows stay NULL, so nothing a client sees today changes. No backfill needed.
-- Run once; the backend works without it (photo ticks are refused until it is run).

ALTER TABLE `job_attachments`
  ADD COLUMN `visible_to_client` TINYINT(1) NULL DEFAULT NULL
  COMMENT 'NULL follow entry, 1 shown to client, 0 hidden from client';
