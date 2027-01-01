-- Tender Executive gets everything a Sales Executive has.
--
-- The Tender Executive now works Lead Management and Task Management exactly as a Sales Executive,
-- next to their Tenders app (they switch between the three in the staff mobile app). So the role
-- gets every permission "Sales Executive" holds today (lead + task permissions, VIEW_HIERARCHY...).
-- Their own TENDER_CREATE stays. The role-name rules (own leads, lead assignee, targets, field
-- tracking, report) are in code: utils/crmLeadManagement.js, routes/sales-reports.routes.js.
--
-- Data only - no table changes. Safe to run more than once (INSERT IGNORE). Nothing is deleted.

INSERT IGNORE INTO `role_permissions` (`role_id`, `permission_id`)
SELECT te.id, rp.permission_id
  FROM `roles` se
  JOIN `role_permissions` rp ON rp.role_id = se.id
  JOIN `roles` te ON te.name = 'Tender Executive'
 WHERE se.name = 'Sales Executive';

-- Verify (Tender Executive should list every Sales Executive permission plus TENDER_CREATE)
-- SELECT r.name AS role, p.name AS permission FROM role_permissions rp
--   JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
--  WHERE r.name IN ('Sales Executive', 'Tender Executive') ORDER BY r.name, p.name;
