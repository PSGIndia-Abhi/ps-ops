-- =====================================================================================
-- DEMO DATA ONLY - corrects who did what in the feedback demo rows (ids 'demo-%').
--
-- Feedback calls are made, and tickets raised, by the FEEDBACK COLLECTOR (Sanvi, user 254).
-- Service Coordinators and Operations Managers are the next level: they own and resolve tickets.
--   * every demo call / attempt / answer / ticket raised -> Sanvi (254)
--   * ticket owners: Revisit, Supervisor visit, Site audit -> Sneha (226, Service Coordinator)
--                    Escalated to operations -> Rajan (214, Operations Manager)
--   * "Resolved on call" closed by Sanvi; the supervisor visit closed by Sneha
-- Safe to run again. Touches only rows whose id starts with 'demo-'.
-- =====================================================================================

START TRANSACTION;

UPDATE feedback_requests
   SET collector_user_id = 254
 WHERE id LIKE 'demo-fr-%' AND collector_user_id = 226;

UPDATE feedback_requests
   SET done_by = 254
 WHERE id LIKE 'demo-fr-%' AND done_by = 226;

UPDATE feedback_call_attempts
   SET called_by_user_id = 254
 WHERE request_id LIKE 'demo-fr-%' AND called_by_user_id = 226;

UPDATE feedback_submissions
   SET collected_by_user_id = 254
 WHERE id LIKE 'demo-fs-%' AND collected_by_user_id = 226;

UPDATE feedback_tickets SET raised_by = 254 WHERE id LIKE 'demo-ft-%';

UPDATE feedback_tickets SET action_owner_user_id = 226, action_due_at = '2026-11-10 18:00:00' WHERE id = 'demo-ft-1';  -- Revisit
UPDATE feedback_tickets SET action_owner_user_id = NULL, closed_by = 254                       WHERE id = 'demo-ft-2';  -- Resolved on call
UPDATE feedback_tickets SET action_owner_user_id = 214, action_due_at = '2026-11-24 18:00:00' WHERE id = 'demo-ft-3';  -- Escalated to operations
UPDATE feedback_tickets SET action_owner_user_id = 226, closed_by = 226,
                            action_done_by = 226, action_done_at = '2026-11-29 11:30:00'       WHERE id = 'demo-ft-4';  -- Supervisor visit
UPDATE feedback_tickets SET action_owner_user_id = 226, action_due_at = '2026-11-30 18:00:00' WHERE id = 'demo-ft-5';  -- Site audit

COMMIT;
