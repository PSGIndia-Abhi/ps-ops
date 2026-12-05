-- =====================================================================================
-- Removes the DEMO data added by reports-demo-seed.sql (LOCAL / TEST database only).
-- Deletes only rows whose ids start with "DEMO" / "demo" (and their child rows).
-- =====================================================================================

START TRANSACTION;

DELETE FROM feedback_ticket_parts   WHERE ticket_id LIKE 'demo-ft-%';
DELETE FROM feedback_history        WHERE ticket_id LIKE 'demo-ft-%';
DELETE FROM feedback_tickets        WHERE id LIKE 'demo-ft-%';
DELETE FROM feedback_responses      WHERE submission_id LIKE 'demo-fs-%';
DELETE FROM feedback_submissions    WHERE id LIKE 'demo-fs-%';
DELETE FROM feedback_call_attempts  WHERE request_id LIKE 'demo-fr-%';
DELETE FROM feedback_history        WHERE request_id LIKE 'demo-fr-%';
DELETE FROM feedback_requests       WHERE id LIKE 'demo-fr-%';

DELETE FROM visit_technicians       WHERE id LIKE 'demo-vt-%';
DELETE FROM job_visits              WHERE id LIKE 'demo-v-%';
DELETE FROM jobs                    WHERE id LIKE 'demo-job-%';

DELETE FROM billing_sos             WHERE id LIKE 'demo-sos-%';
DELETE FROM billing_service_months  WHERE company_id LIKE 'DEMO-C%';
DELETE FROM billing_service_plan_lines WHERE id LIKE 'demo-pl-%';
DELETE FROM billing_service_plans   WHERE id LIKE 'demo-p%';
DELETE FROM billing_contract_lines  WHERE id LIKE 'demo-kl-%';
DELETE FROM billing_contracts       WHERE id LIKE 'demo-k%';

DELETE FROM crm_lead_conversions    WHERE id LIKE 'demo-conv-%';
DELETE FROM crm_leads               WHERE id LIKE 'demo-lead-%';

DELETE FROM contacts                WHERE id LIKE 'demo-ct-%';
DELETE FROM sites                   WHERE id LIKE 'DEMO-S%';
DELETE FROM companies               WHERE id LIKE 'DEMO-C%';

COMMIT;
