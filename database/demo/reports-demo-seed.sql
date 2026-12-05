-- =====================================================================================
-- DEMO DATA ONLY - for a LOCAL / TEST database. NEVER run on production.
--
-- Sample data for Reports > Service Coordinator and Reports > Feedback Module, covering every
-- case the two reports show (November 2026 mostly, a few December 2026 items):
--   * 4 customers / 5 outlets, all named "DEMO ..." (ids DEMO-C*, DEMO-S*)
--   * billing contracts started / ended / paused (service start & stop lists, reasons, sales person)
--   * service plans, visits (done / missed / scheduled / not scheduled), typed SOS numbers,
--     SOS submitted / draft / not started
--   * feedback calls in every status and result, call attempts, answers, tickets in every
--     priority, open and closed
-- Every row's id starts with "DEMO" / "demo", so reports-demo-cleanup.sql removes exactly these.
-- Uses existing rows: the first branch, the first supervisor, users 1 (admin), 131/145/146 (technicians),
-- 226/231 (Sneha), 254 (Sanvi), 205/212 (sales), feedback questions 1-3.
-- Run reports-demo-cleanup.sql first if you want to load it again.
-- =====================================================================================

START TRANSACTION;

SET @branch     := (SELECT id FROM branches ORDER BY name LIMIT 1);
-- A supervisor for the demo jobs (an in-progress job needs one).
SET @supervisor := (SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'supervisor' ORDER BY u.id LIMIT 1);

-- ---------- Customers and outlets ----------
INSERT INTO companies (id, name, display_name) VALUES
  ('DEMO-C1', 'DEMO Spice Garden Restaurant', 'DEMO Spice Garden Restaurant'),
  ('DEMO-C2', 'DEMO Lakeview Apartments',     'DEMO Lakeview Apartments'),
  ('DEMO-C3', 'DEMO Metro Hospital',          'DEMO Metro Hospital'),
  ('DEMO-C4', 'DEMO Sunrise Bakery',          'DEMO Sunrise Bakery');

INSERT INTO sites (id, company_id, branch_id, name, address, city, state, is_active) VALUES
  ('DEMO-S1', 'DEMO-C1', @branch, 'Koramangala', '5th Block, Koramangala', 'Bengaluru', 'Karnataka', 1),
  ('DEMO-S2', 'DEMO-C1', @branch, 'Indiranagar', '100 Feet Road',          'Bengaluru', 'Karnataka', 1),
  ('DEMO-S3', 'DEMO-C2', @branch, 'Tower A',     'Whitefield Main Road',   'Bengaluru', 'Karnataka', 1),
  ('DEMO-S4', 'DEMO-C3', @branch, 'Main block',  'Jayanagar 4th Block',    'Bengaluru', 'Karnataka', 1),
  ('DEMO-S5', 'DEMO-C4', @branch, 'VV Mohalla',  'Kalidasa Road',          'Mysuru',    'Karnataka', 1);

-- A contact at each outlet (a job's "requested by" must be a contact of that outlet).
INSERT INTO contacts (id, company_id, name, phone, is_verified, is_active, branch_id) VALUES
  ('demo-ct-s1', 'DEMO-S1', 'DEMO Manager (Koramangala)', '9000000101', 1, 1, @branch),
  ('demo-ct-s2', 'DEMO-S2', 'DEMO Manager (Indiranagar)', '9000000102', 1, 1, @branch),
  ('demo-ct-s3', 'DEMO-S3', 'DEMO Secretary (Tower A)',   '9000000103', 1, 1, @branch),
  ('demo-ct-s4', 'DEMO-S4', 'DEMO Admin (Main block)',    '9000000104', 1, 1, @branch),
  ('demo-ct-s5', 'DEMO-S5', 'DEMO Owner (VV Mohalla)',    '9000000105', 1, 1, @branch);

-- ---------- Sales person (lead converted into the customer); DEMO-C4 has none ----------
INSERT INTO crm_leads (id, customer_name, phone, house_type, service_name, plan_type, amount, payment_method, assigned_sales_employee_id) VALUES
  ('demo-lead-c1', 'DEMO Spice Garden Restaurant', '9000000001', 'Commercial', 'General Pest Control', 'AMC', 30000, 'UPI', 205),
  ('demo-lead-c2', 'DEMO Lakeview Apartments',     '9000000002', 'Apartment',  'General Pest Control', 'AMC', 54000, 'UPI', 212),
  ('demo-lead-c3', 'DEMO Metro Hospital',          '9000000003', 'Commercial', 'General Pest Control', 'AMC', 72000, 'NEFT', 205);
INSERT INTO crm_lead_conversions (id, lead_id, company_id, converted_by, converted_at, notes, contract_type) VALUES
  ('demo-conv-c1', 'demo-lead-c1', 'DEMO-C1', 1, '2026-10-28 11:00:00', 'DEMO', 'AMC'),
  ('demo-conv-c2', 'demo-lead-c2', 'DEMO-C2', 1, '2026-11-25 11:00:00', 'DEMO', 'AMC'),
  ('demo-conv-c3', 'demo-lead-c3', 'DEMO-C3', 1, '2026-04-20 11:00:00', 'DEMO', 'AMC');

-- ---------- Billing contracts: service start / stop lists ----------
INSERT INTO billing_contracts
  (id, contract_code, company_id, billing_type, frequency_months, start_date, end_date, next_period_start, description_template, status, status_reason, created_by, created_at, updated_at) VALUES
  -- started in November (active)
  ('demo-k1', 'DEMO-AMC-01', 'DEMO-C1', 'AMC',     1,    '2026-11-05', NULL,         '2026-12-05', 'Pest control services for {period}', 'ACTIVE', NULL, 1, '2026-11-05 10:00:00', '2026-11-05 10:00:00'),
  ('demo-k4', 'DEMO-AMC-04', 'DEMO-C4', 'AMC',     1,    '2026-11-18', NULL,         '2026-12-18', 'Pest control services for {period}', 'ACTIVE', NULL, 1, '2026-11-18 10:00:00', '2026-11-18 10:00:00'),
  -- started in December (active)
  ('demo-k2', 'DEMO-AMC-02', 'DEMO-C2', 'AMC',     3,    '2026-12-01', NULL,         '2027-03-01', 'Pest control services for {period}', 'ACTIVE', NULL, 1, '2026-12-01 09:30:00', '2026-12-01 09:30:00'),
  -- ended in November, with a reason
  ('demo-k3', 'DEMO-AMC-03', 'DEMO-C3', 'AMC',     1,    '2026-05-01', '2026-11-20', '2026-12-01', 'Pest control services for {period}', 'ENDED',  'Customer moved to another vendor (lower price)', 1, '2026-05-01 10:00:00', '2026-11-20 17:00:00'),
  -- paused in November (no end date: counted by when it was changed)
  ('demo-k5', 'DEMO-TRM-05', 'DEMO-C1', 'TERMITE', 12,   '2026-08-01', NULL,         '2027-08-01', 'Termite treatment for {period}',    'PAUSED', 'Payment pending - services on hold', 1, '2026-08-01 10:00:00', '2026-11-25 12:00:00'),
  -- ending in December
  ('demo-k6', 'DEMO-AMC-06', 'DEMO-C2', 'AMC',     1,    '2026-03-01', '2026-12-15', '2026-12-01', 'Pest control services for {period}', 'ENDED',  'Site closed for renovation', 1, '2026-03-01 10:00:00', '2026-12-01 10:00:00');

INSERT INTO billing_contract_lines (id, contract_id, site_id, item_name, plan_sub_service, pricing_basis, unit, rate, effective_from) VALUES
  ('demo-kl-11', 'demo-k1', 'DEMO-S1', 'General Pest Control (GPC)', 'General Pest Control (GPC)', 'FIXED',       'nos', 2500, '2026-11-05'),
  ('demo-kl-12', 'demo-k1', 'DEMO-S1', 'Rodent Control (RC)',        'Rodent Control (RC)',        'PER_SERVICE', 'nos',  800, '2026-11-05'),
  ('demo-kl-13', 'demo-k1', 'DEMO-S2', 'Cockroach Control (CC)',     'Cockroach Control (CC)',     'PER_SERVICE', 'nos',  650, '2026-11-05'),
  ('demo-kl-21', 'demo-k2', 'DEMO-S3', 'General Pest Control (GPC)', 'General Pest Control (GPC)', 'FIXED',       'nos', 4500, '2026-12-01'),
  ('demo-kl-22', 'demo-k2', 'DEMO-S3', 'Mosquito Fogging',           'Mosquito Fogging',           'PER_SERVICE', 'nos', 1500, '2026-12-01'),
  ('demo-kl-31', 'demo-k3', 'DEMO-S4', 'General Pest Control (GPC)', 'General Pest Control (GPC)', 'FIXED',       'nos', 6000, '2026-05-01'),
  ('demo-kl-41', 'demo-k4', 'DEMO-S5', 'General Pest Control (GPC)', 'General Pest Control (GPC)', 'FIXED',       'nos', 1800, '2026-11-18'),
  ('demo-kl-51', 'demo-k5', 'DEMO-S1', 'Termite Treatment (TT)',     'Termite Treatment (TT)',     'PER_UNIT',    'sq.ft',  12, '2026-08-01'),
  ('demo-kl-61', 'demo-k6', 'DEMO-S3', 'Rodent Control (RC)',        'Rodent Control (RC)',        'FIXED',       'nos', 2200, '2026-03-01');

-- ---------- Service plans (visits per month) ----------
INSERT INTO billing_service_plans (id, company_id, version, effective_from, status, created_by) VALUES
  ('demo-p1', 'DEMO-C1', 1, '2026-11-01', 'ACTIVE', 1),
  ('demo-p2', 'DEMO-C2', 1, '2026-11-01', 'ACTIVE', 1),
  ('demo-p3', 'DEMO-C3', 1, '2026-11-01', 'ACTIVE', 1),
  ('demo-p4', 'DEMO-C4', 1, '2026-11-01', 'ACTIVE', 1);
INSERT INTO billing_service_plan_lines (id, plan_id, site_id, service_type, sub_service, visits_per_month, sort_order) VALUES
  ('demo-pl-11', 'demo-p1', 'DEMO-S1', 'Pest Control', 'General Pest Control (GPC)', 4, 1),
  ('demo-pl-12', 'demo-p1', 'DEMO-S1', 'Pest Control', 'Rodent Control (RC)',        2, 2),
  ('demo-pl-13', 'demo-p1', 'DEMO-S2', 'Pest Control', 'Cockroach Control (CC)',     2, 3),
  ('demo-pl-21', 'demo-p2', 'DEMO-S3', 'Pest Control', 'General Pest Control (GPC)', 2, 1),
  ('demo-pl-22', 'demo-p2', 'DEMO-S3', 'Pest Control', 'Mosquito Fogging',           4, 2),
  ('demo-pl-31', 'demo-p3', 'DEMO-S4', 'Pest Control', 'General Pest Control (GPC)', 6, 1),
  ('demo-pl-41', 'demo-p4', 'DEMO-S5', 'Pest Control', 'General Pest Control (GPC)', 1, 1);

-- Services done per month, as typed by the coordinator (November; December not typed yet).
INSERT INTO billing_service_months (company_id, month, sub_service, assigned, completed, updated_by) VALUES
  ('DEMO-C1', '2026-11-01', 'General Pest Control (GPC)', 4, 3, 226),
  ('DEMO-C1', '2026-11-01', 'Rodent Control (RC)',        2, 2, 226),
  ('DEMO-C1', '2026-11-01', 'Cockroach Control (CC)',     2, 1, 226),
  ('DEMO-C2', '2026-11-01', 'General Pest Control (GPC)', 2, 2, 231),
  ('DEMO-C2', '2026-11-01', 'Mosquito Fogging',           4, 3, 231),
  ('DEMO-C3', '2026-11-01', 'General Pest Control (GPC)', 6, 3, 226),
  ('DEMO-C4', '2026-11-01', 'General Pest Control (GPC)', 1, NULL, NULL);

-- SOS: C1 submitted, C2 draft, C3 / C4 not started (November); C1 draft (December).
INSERT INTO billing_sos (id, company_id, month, status, submitted_by, submitted_at, created_by, updated_by) VALUES
  ('demo-sos-1', 'DEMO-C1', '2026-11-01', 'SUBMITTED', 226, '2026-11-30 18:10:00', 226, 226),
  ('demo-sos-2', 'DEMO-C2', '2026-11-01', 'DRAFT',     NULL, NULL,                 231, 231),
  ('demo-sos-3', 'DEMO-C1', '2026-12-01', 'DRAFT',     NULL, NULL,                 226, 226);

-- ---------- Jobs, visits and technicians ----------
INSERT INTO jobs (id, code, company_id, branch_id, service_type, sub_service, status, start_date, supervisor_id, team, requested_by_contact_id, created_by_user_id, created_at, updated_at) VALUES
  ('demo-job-1', 'DEMO-J01', 'DEMO-S1', @branch, 'Pest Control', 'General Pest Control (GPC)', 'IN_PROGRESS', '2026-11-03 10:00:00', @supervisor, JSON_ARRAY(131, 145), 'demo-ct-s1', '1', '2026-11-01 09:00:00', '2026-11-01 09:00:00'),
  ('demo-job-2', 'DEMO-J02', 'DEMO-S1', @branch, 'Pest Control', 'Rodent Control (RC)',        'IN_PROGRESS', '2026-11-06 10:00:00', @supervisor, JSON_ARRAY(146),      'demo-ct-s1', '1', '2026-11-01 09:00:00', '2026-11-01 09:00:00'),
  ('demo-job-3', 'DEMO-J03', 'DEMO-S2', @branch, 'Pest Control', 'Cockroach Control (CC)',     'IN_PROGRESS', '2026-11-12 10:00:00', @supervisor, JSON_ARRAY(145),      'demo-ct-s2', '1', '2026-11-01 09:00:00', '2026-11-01 09:00:00'),
  ('demo-job-4', 'DEMO-J04', 'DEMO-S3', @branch, 'Pest Control', 'General Pest Control (GPC)', 'IN_PROGRESS', '2026-11-09 10:00:00', @supervisor, JSON_ARRAY(131),      'demo-ct-s3', '1', '2026-11-01 09:00:00', '2026-11-01 09:00:00'),
  ('demo-job-5', 'DEMO-J05', 'DEMO-S3', @branch, 'Pest Control', 'Mosquito Fogging',           'IN_PROGRESS', '2026-11-04 10:00:00', @supervisor, JSON_ARRAY(145),      'demo-ct-s3', '1', '2026-11-01 09:00:00', '2026-11-01 09:00:00'),
  ('demo-job-6', 'DEMO-J06', 'DEMO-S4', @branch, 'Pest Control', 'General Pest Control (GPC)', 'IN_PROGRESS', '2026-11-02 10:00:00', @supervisor, JSON_ARRAY(131, 146), 'demo-ct-s4', '1', '2026-11-01 09:00:00', '2026-11-01 09:00:00'),
  ('demo-job-7', 'DEMO-J07', 'DEMO-S5', @branch, 'Pest Control', 'General Pest Control (GPC)', 'IN_PROGRESS', '2026-12-10 10:00:00', @supervisor, JSON_ARRAY(146),      'demo-ct-s5', '1', '2026-11-18 09:00:00', '2026-11-18 09:00:00');

INSERT INTO job_visits (id, job_id, visit_number, status, scheduled_date, completed_at) VALUES
  -- S1 GPC: 3 done, 1 missed in November; today + 2 more in December
  ('demo-v-101', 'demo-job-1', 1, 'COMPLETED', '2026-11-03 10:00:00', '2026-11-03 12:00:00'),
  ('demo-v-102', 'demo-job-1', 2, 'COMPLETED', '2026-11-10 10:00:00', '2026-11-10 12:00:00'),
  ('demo-v-103', 'demo-job-1', 3, 'COMPLETED', '2026-11-17 10:00:00', '2026-11-17 12:00:00'),
  ('demo-v-104', 'demo-job-1', 4, 'MISSED',    '2026-11-24 10:00:00', NULL),
  ('demo-v-105', 'demo-job-1', 5, 'SCHEDULED', '2026-12-01 10:00:00', NULL),
  ('demo-v-106', 'demo-job-1', 6, 'SCHEDULED', '2026-12-08 10:00:00', NULL),
  ('demo-v-107', 'demo-job-1', 7, 'SCHEDULED', '2026-12-15 10:00:00', NULL),
  -- S1 RC: both done; one in December
  ('demo-v-201', 'demo-job-2', 1, 'COMPLETED', '2026-11-06 10:00:00', '2026-11-06 11:30:00'),
  ('demo-v-202', 'demo-job-2', 2, 'COMPLETED', '2026-11-20 10:00:00', '2026-11-20 11:30:00'),
  ('demo-v-203', 'demo-job-2', 3, 'SCHEDULED', '2026-12-18 10:00:00', NULL),
  -- S2 CC: 1 of 2 done (1 never scheduled); nothing booked for December
  ('demo-v-301', 'demo-job-3', 1, 'COMPLETED', '2026-11-12 15:00:00', '2026-11-12 16:00:00'),
  -- S3 GPC: both done; one in December
  ('demo-v-401', 'demo-job-4', 1, 'COMPLETED', '2026-11-09 10:00:00', '2026-11-09 12:00:00'),
  ('demo-v-402', 'demo-job-4', 2, 'COMPLETED', '2026-11-23 10:00:00', '2026-11-23 12:00:00'),
  ('demo-v-403', 'demo-job-4', 3, 'SCHEDULED', '2026-12-07 10:00:00', NULL),
  -- S3 fogging: 3 done, 1 left unvisited (past = missed)
  ('demo-v-501', 'demo-job-5', 1, 'COMPLETED', '2026-11-04 18:00:00', '2026-11-04 19:00:00'),
  ('demo-v-502', 'demo-job-5', 2, 'COMPLETED', '2026-11-11 18:00:00', '2026-11-11 19:00:00'),
  ('demo-v-503', 'demo-job-5', 3, 'SCHEDULED', '2026-11-18 18:00:00', NULL),
  ('demo-v-504', 'demo-job-5', 4, 'COMPLETED', '2026-11-25 18:00:00', '2026-11-25 19:00:00'),
  -- S4 GPC: 3 done, 1 missed (6 planned: 2 never scheduled)
  ('demo-v-601', 'demo-job-6', 1, 'COMPLETED', '2026-11-02 09:00:00', '2026-11-02 11:00:00'),
  ('demo-v-602', 'demo-job-6', 2, 'COMPLETED', '2026-11-07 09:00:00', '2026-11-07 11:00:00'),
  ('demo-v-603', 'demo-job-6', 3, 'COMPLETED', '2026-11-13 09:00:00', '2026-11-13 11:00:00'),
  ('demo-v-604', 'demo-job-6', 4, 'MISSED',    '2026-11-19 09:00:00', NULL),
  -- S5 GPC: nothing in November (not scheduled); one in December
  ('demo-v-701', 'demo-job-7', 1, 'SCHEDULED', '2026-12-10 11:00:00', NULL);

INSERT INTO visit_technicians (id, visit_id, technician_id) VALUES
  ('demo-vt-101a', 'demo-v-101', 131), ('demo-vt-101b', 'demo-v-101', 145),
  ('demo-vt-102',  'demo-v-102', 131), ('demo-vt-103', 'demo-v-103', 131), ('demo-vt-104', 'demo-v-104', 131),
  ('demo-vt-105',  'demo-v-105', 131), ('demo-vt-106', 'demo-v-106', 145), ('demo-vt-107', 'demo-v-107', 131),
  ('demo-vt-201',  'demo-v-201', 146), ('demo-vt-202', 'demo-v-202', 146), ('demo-vt-203', 'demo-v-203', 146),
  ('demo-vt-301',  'demo-v-301', 145),
  ('demo-vt-401',  'demo-v-401', 131), ('demo-vt-402', 'demo-v-402', 131), ('demo-vt-403', 'demo-v-403', 131),
  ('demo-vt-501',  'demo-v-501', 145), ('demo-vt-502', 'demo-v-502', 145), ('demo-vt-503', 'demo-v-503', 145), ('demo-vt-504', 'demo-v-504', 145),
  ('demo-vt-601',  'demo-v-601', 131), ('demo-vt-602', 'demo-v-602', 131), ('demo-vt-603', 'demo-v-603', 146), ('demo-vt-604', 'demo-v-604', 131),
  ('demo-vt-701',  'demo-v-701', 146);

-- ---------- Feedback calls: every status and result ----------
INSERT INTO feedback_requests
  (id, period_month, due_date, period_start, period_end, company_id, site_id, collector_user_id, status, result, done_by, done_at, created_by, created_at) VALUES
  -- November
  ('demo-fr-01', '2026-11-01', '2026-11-05', '2026-11-01', '2026-11-05', 'DEMO-C1', 'DEMO-S1', 254,  'DONE',          'GOOD',        254, '2026-11-05 11:20:00', 1, '2026-11-05 08:00:00'),
  ('demo-fr-02', '2026-11-01', '2026-11-06', '2026-11-01', '2026-11-06', 'DEMO-C1', 'DEMO-S2', 254,  'DONE',          'ISSUE',       254, '2026-11-06 15:40:00', 1, '2026-11-06 08:00:00'),
  ('demo-fr-03', '2026-11-01', '2026-11-10', '2026-11-01', '2026-11-10', 'DEMO-C2', 'DEMO-S3', 226,  'DONE',          'ISSUE',       226, '2026-11-10 12:05:00', 1, '2026-11-10 08:00:00'),
  ('demo-fr-04', '2026-11-01', '2026-11-12', '2026-11-01', '2026-11-12', 'DEMO-C3', 'DEMO-S4', 226,  'NOT_ANSWERED',  NULL,          NULL, NULL,                 1, '2026-11-12 08:00:00'),
  ('demo-fr-05', '2026-11-01', '2026-11-14', '2026-11-01', '2026-11-14', 'DEMO-C4', 'DEMO-S5', 254,  'WRONG_NUMBER',  NULL,          NULL, NULL,                 1, '2026-11-14 08:00:00'),
  ('demo-fr-06', '2026-11-01', '2026-11-19', '2026-11-06', '2026-11-19', 'DEMO-C1', 'DEMO-S1', 254,  'FORM_SENT',     NULL,          NULL, NULL,                 1, '2026-11-19 08:00:00'),
  ('demo-fr-07', '2026-11-01', '2026-11-20', '2026-11-11', '2026-11-20', 'DEMO-C2', 'DEMO-S3', 226,  'FORM_RECEIVED', NULL,          NULL, NULL,                 1, '2026-11-20 08:00:00'),
  ('demo-fr-08', '2026-11-01', '2026-11-25', '2026-11-13', '2026-11-25', 'DEMO-C3', 'DEMO-S4', 226,  'DONE',          'NO_RESPONSE', 226, '2026-11-27 17:00:00', 1, '2026-11-25 08:00:00'),
  ('demo-fr-09', '2026-11-01', '2026-11-26', '2026-11-07', '2026-11-26', 'DEMO-C1', 'DEMO-S2', NULL, 'TO_CALL',       NULL,          NULL, NULL,                 1, '2026-11-26 08:00:00'),
  ('demo-fr-10', '2026-11-01', '2026-11-28', '2026-11-15', '2026-11-28', 'DEMO-C4', 'DEMO-S5', 254,  'DONE',          'GOOD',        254, '2026-11-28 10:30:00', 1, '2026-11-28 08:00:00'),
  -- December
  ('demo-fr-11', '2026-12-01', '2026-12-01', '2026-11-20', '2026-12-01', 'DEMO-C1', 'DEMO-S1', 254,  'DONE',          'GOOD',        254, '2026-12-01 10:15:00', 1, '2026-12-01 08:00:00'),
  ('demo-fr-12', '2026-12-01', '2026-12-01', '2026-11-21', '2026-12-01', 'DEMO-C2', 'DEMO-S3', 226,  'TO_CALL',       NULL,          NULL, NULL,                 1, '2026-12-01 08:00:00'),
  ('demo-fr-13', '2026-12-01', '2026-12-08', '2026-11-26', '2026-12-08', 'DEMO-C3', 'DEMO-S4', 254,  'TO_CALL',       NULL,          NULL, NULL,                 1, '2026-12-01 08:00:00'),
  ('demo-fr-14', '2026-12-01', '2026-12-15', '2026-11-29', '2026-12-15', 'DEMO-C4', 'DEMO-S5', NULL, 'TO_CALL',       NULL,          NULL, NULL,                 1, '2026-12-01 08:00:00'),
  ('demo-fr-15', '2026-12-01', '2026-12-01', '2026-11-27', '2026-12-01', 'DEMO-C1', 'DEMO-S2', 254,  'NOT_ANSWERED',  NULL,          NULL, NULL,                 1, '2026-12-01 08:00:00');

INSERT INTO feedback_call_attempts (request_id, contact_name, phone, outcome, called_by_user_id, called_at) VALUES
  ('demo-fr-01', 'DEMO Manager', '9000000101', 'ANSWERED',     254, '2026-11-05 11:05:00'),
  ('demo-fr-02', 'DEMO Manager', '9000000102', 'NO_ANSWER',    254, '2026-11-06 10:00:00'),
  ('demo-fr-02', 'DEMO Manager', '9000000102', 'ANSWERED',     254, '2026-11-06 15:30:00'),
  ('demo-fr-03', 'DEMO Secretary', '9000000103', 'ANSWERED',   226, '2026-11-10 11:50:00'),
  ('demo-fr-04', 'DEMO Admin',   '9000000104', 'NO_ANSWER',    226, '2026-11-12 10:00:00'),
  ('demo-fr-04', 'DEMO Admin',   '9000000104', 'BUSY',         226, '2026-11-13 12:00:00'),
  ('demo-fr-04', 'DEMO Admin',   '9000000104', 'NO_ANSWER',    226, '2026-11-15 16:00:00'),
  ('demo-fr-05', 'DEMO Owner',   '9000000105', 'WRONG_NUMBER', 254, '2026-11-14 11:00:00'),
  ('demo-fr-06', 'DEMO Manager', '9000000101', 'NO_ANSWER',    254, '2026-11-19 10:00:00'),
  ('demo-fr-06', 'DEMO Manager', '9000000101', 'NO_ANSWER',    254, '2026-11-19 16:00:00'),
  ('demo-fr-07', 'DEMO Secretary', '9000000103', 'NO_ANSWER',  226, '2026-11-20 10:30:00'),
  ('demo-fr-08', 'DEMO Admin',   '9000000104', 'NO_ANSWER',    226, '2026-11-25 10:00:00'),
  ('demo-fr-08', 'DEMO Admin',   '9000000104', 'NO_ANSWER',    226, '2026-11-26 10:00:00'),
  ('demo-fr-08', 'DEMO Admin',   '9000000104', 'BUSY',         226, '2026-11-27 16:30:00'),
  ('demo-fr-10', 'DEMO Owner',   '9000000106', 'ANSWERED',     254, '2026-11-28 10:20:00'),
  ('demo-fr-11', 'DEMO Manager', '9000000101', 'ANSWERED',     254, '2026-12-01 10:10:00'),
  ('demo-fr-15', 'DEMO Manager', '9000000102', 'NO_ANSWER',    254, '2026-12-01 09:40:00');

-- Answers (CALL = on the phone, FORM = the customer filled the link)
INSERT INTO feedback_submissions (id, request_id, source, collected_by_user_id, has_issue, submitted_at) VALUES
  ('demo-fs-01', 'demo-fr-01', 'CALL', 254, 0, '2026-11-05 11:15:00'),
  ('demo-fs-02', 'demo-fr-02', 'CALL', 254, 1, '2026-11-06 15:38:00'),
  ('demo-fs-03', 'demo-fr-03', 'CALL', 226, 1, '2026-11-10 12:00:00'),
  ('demo-fs-07', 'demo-fr-07', 'FORM', NULL, 1, '2026-11-21 19:45:00'),
  ('demo-fs-10', 'demo-fr-10', 'CALL', 254, 1, '2026-11-28 10:28:00'),
  ('demo-fs-11', 'demo-fr-11', 'CALL', 254, 0, '2026-12-01 10:14:00');

INSERT INTO feedback_responses (submission_id, question_id, option_id, question_text, option_label, is_bad) VALUES
  ('demo-fs-01', 1, 1, 'Did our technician arrive at the scheduled time?', 'Yes , on time', 0),
  ('demo-fs-01', 2, 4, 'Is the problem solved?', 'Yes', 0),
  ('demo-fs-02', 1, 3, 'Did our technician arrive at the scheduled time?', 'No , there was a delay', 1),
  ('demo-fs-02', 2, 5, 'Is the problem solved?', 'Partly', 1),
  ('demo-fs-03', 1, 1, 'Did our technician arrive at the scheduled time?', 'Yes , on time', 0),
  ('demo-fs-03', 2, 6, 'Is the problem solved?', 'No', 1),
  ('demo-fs-07', 3, 8, 'Did the technician come on time?', 'No', 1),
  ('demo-fs-07', 2, 4, 'Is the problem solved?', 'Yes', 0),
  ('demo-fs-10', 1, 2, 'Did our technician arrive at the scheduled time?', 'Slightly delayed', 1),
  ('demo-fs-10', 2, 4, 'Is the problem solved?', 'Yes', 0),
  ('demo-fs-11', 1, 1, 'Did our technician arrive at the scheduled time?', 'Yes , on time', 0),
  ('demo-fs-11', 2, 4, 'Is the problem solved?', 'Yes', 0);

-- Tickets: every priority, open and closed, different actions
INSERT INTO feedback_tickets
  (id, ticket_number, request_id, submission_id, period_month, company_id, site_id, service_label, technician_user_id, issue_summary,
   status, suggested_priority, priority, action, raised_by, closed_by, closed_at, close_note, created_at) VALUES
  ('demo-ft-1', 'DEMO-T001', 'demo-fr-02', 'demo-fs-02', '2026-11-01', 'DEMO-C1', 'DEMO-S2', 'Cockroach Control (CC)', 145,
   'Cockroaches still seen in the kitchen; technician came late', 'ACTION_PENDING', 'HIGH', 'HIGH', 'SCHEDULE_REVISIT', 254, NULL, NULL, NULL, '2026-11-06 15:45:00'),
  ('demo-ft-2', 'DEMO-T002', 'demo-fr-03', 'demo-fs-03', '2026-11-01', 'DEMO-C2', 'DEMO-S3', 'General Pest Control (GPC)', 131,
   'Ants in the lobby after the service', 'CLOSED', 'MEDIUM', 'MEDIUM', 'RESOLVED_ON_CALL', 226, 226, '2026-11-11 10:00:00', 'Explained the follow-up spray; customer satisfied', '2026-11-10 12:10:00'),
  ('demo-ft-3', 'DEMO-T003', 'demo-fr-07', 'demo-fs-07', '2026-11-01', 'DEMO-C2', 'DEMO-S3', 'Mosquito Fogging', 145,
   'Fogging visit missed - residents complaining', 'ACTION_PENDING', 'VERY_HIGH', 'VERY_HIGH', 'ESCALATE_OPERATIONS', 226, NULL, NULL, NULL, '2026-11-22 09:30:00'),
  ('demo-ft-4', 'DEMO-T004', 'demo-fr-10', 'demo-fs-10', '2026-11-01', 'DEMO-C4', 'DEMO-S5', 'General Pest Control (GPC)', 146,
   'Technician slightly late', 'CLOSED', 'LOW', 'LOW', 'SUPERVISOR_VISIT', 254, 254, '2026-11-29 12:00:00', 'Supervisor visited and spoke to the owner', '2026-11-28 10:35:00'),
  ('demo-ft-5', 'DEMO-T005', 'demo-fr-08', NULL, '2026-11-01', 'DEMO-C3', 'DEMO-S4', 'General Pest Control (GPC)', 131,
   'No response for the month - service missed on 19 Nov', 'ACTION_PENDING', 'MEDIUM', 'MEDIUM', 'SITE_AUDIT', 226, NULL, NULL, NULL, '2026-11-27 17:05:00');

-- Who did what: calls and tickets by the feedback collector (Sanvi); coordinators /
-- operations managers own and resolve tickets (same as reports-demo-fix-roles.sql).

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

-- Departments each ticket was sent to (same as reports-demo-ticket-departments.sql).

INSERT IGNORE INTO feedback_ticket_parts
  (id, ticket_id, kind, issue_summary, priority, status, done_by, done_at, done_note, created_at) VALUES
  ('demo-tp-1', 'demo-ft-1', 'OPERATIONS', 'Re-treat the kitchen; check the technician''s timing', 'HIGH', 'PENDING', NULL, NULL, NULL, '2026-11-06 16:00:00'),
  ('demo-tp-2', 'demo-ft-2', 'ACCOUNTS', 'Customer asked why the November invoice is higher', 'MEDIUM', 'DONE', 226, '2026-11-11 10:00:00', 'Explained the extra fogging visit on the invoice', '2026-11-10 12:15:00'),
  ('demo-tp-3', 'demo-ft-3', 'OPERATIONS', 'Missed fogging visit - reschedule this week', 'VERY_HIGH', 'PENDING', NULL, NULL, NULL, '2026-11-22 09:35:00'),
  ('demo-tp-4', 'demo-ft-3', 'ACCOUNTS', 'Do not bill the missed fogging visit', 'HIGH', 'PENDING', NULL, NULL, NULL, '2026-11-22 09:36:00'),
  ('demo-tp-5', 'demo-ft-4', 'OPERATIONS', 'Supervisor to visit and speak to the owner', 'LOW', 'DONE', 226, '2026-11-29 11:30:00', 'Supervisor visited; owner satisfied', '2026-11-28 10:40:00'),
  ('demo-tp-6', 'demo-ft-5', 'SALES_TEAM', 'Customer unhappy - sales to review the contract scope', 'MEDIUM', 'PENDING', NULL, NULL, NULL, '2026-11-27 17:10:00');

COMMIT;
