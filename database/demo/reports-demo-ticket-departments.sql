-- =====================================================================================
-- DEMO DATA ONLY - sends the demo feedback tickets to departments (ticket parts).
-- One part per department a ticket was sent to, each with its own status:
--   DEMO-T001 Revisit            -> Operations (pending)
--   DEMO-T002 Resolved on call   -> Accounts (done: billing query answered)
--   DEMO-T003 Escalated          -> Operations (pending) + Accounts (pending)  (two departments)
--   DEMO-T004 Supervisor visit   -> Operations (done)
--   DEMO-T005 Site audit         -> Sales Team (pending)
-- Department kinds must exist in Masters (feedback_departments): OPERATIONS, ACCOUNTS, SALES_TEAM.
-- Safe to run again (INSERT IGNORE). Removed by reports-demo-cleanup.sql.
-- =====================================================================================

START TRANSACTION;

INSERT IGNORE INTO feedback_ticket_parts
  (id, ticket_id, kind, issue_summary, priority, status, done_by, done_at, done_note, created_at) VALUES
  ('demo-tp-1', 'demo-ft-1', 'OPERATIONS', 'Re-treat the kitchen; check the technician''s timing', 'HIGH', 'PENDING', NULL, NULL, NULL, '2026-11-06 16:00:00'),
  ('demo-tp-2', 'demo-ft-2', 'ACCOUNTS', 'Customer asked why the November invoice is higher', 'MEDIUM', 'DONE', 226, '2026-11-11 10:00:00', 'Explained the extra fogging visit on the invoice', '2026-11-10 12:15:00'),
  ('demo-tp-3', 'demo-ft-3', 'OPERATIONS', 'Missed fogging visit - reschedule this week', 'VERY_HIGH', 'PENDING', NULL, NULL, NULL, '2026-11-22 09:35:00'),
  ('demo-tp-4', 'demo-ft-3', 'ACCOUNTS', 'Do not bill the missed fogging visit', 'HIGH', 'PENDING', NULL, NULL, NULL, '2026-11-22 09:36:00'),
  ('demo-tp-5', 'demo-ft-4', 'OPERATIONS', 'Supervisor to visit and speak to the owner', 'LOW', 'DONE', 226, '2026-11-29 11:30:00', 'Supervisor visited; owner satisfied', '2026-11-28 10:40:00'),
  ('demo-tp-6', 'demo-ft-5', 'SALES_TEAM', 'Customer unhappy - sales to review the contract scope', 'MEDIUM', 'PENDING', NULL, NULL, NULL, '2026-11-27 17:10:00');

COMMIT;
