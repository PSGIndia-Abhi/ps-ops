const PERMISSIONS = {
  // Jobs
  VIEW_JOB: 'VIEW_JOB',
  CREATE_JOB: 'CREATE_JOB',
  UPDATE_JOB: 'UPDATE_JOB',
  UPDATE_JOB_STATUS: 'UPDATE_JOB_STATUS',
  ADD_JOB_COMMENT: 'ADD_JOB_COMMENT',
  REASSIGN_JOB: 'REASSIGN_JOB',
  ASSIGN_RECURRING_JOB: 'ASSIGN_RECURRING_JOB',
  WHITELIST_CLIENT_COMMENT: 'WHITELIST_CLIENT_COMMENT',

  // Visits
  CREATE_VISIT: 'CREATE_VISIT',
  VIEW_VISIT: 'VIEW_VISIT',
  UPDATE_VISIT: 'UPDATE_VISIT',
  START_VISIT: 'START_VISIT',
  SUBMIT_VISIT: 'SUBMIT_VISIT',
  APPROVE_VISIT: 'APPROVE_VISIT',
  // Overrides: admin always has them; any other role only when granted in Team Management -> Roles.
  START_VISIT_ANYWHERE: 'START_VISIT_ANYWHERE', // start a visit without being at the job location
  END_VISIT_WITHOUT_PHOTOS: 'END_VISIT_WITHOUT_PHOTOS', // end a Brigade visit without the before/after photos

  // Contacts
  VIEW_CONTACT: 'VIEW_CONTACT',
  CREATE_CONTACT: 'CREATE_CONTACT',
  UPDATE_CONTACT: 'UPDATE_CONTACT',
  DELETE_CONTACT: 'DELETE_CONTACT',

  // Booking
  CREATE_BOOKING: 'CREATE_BOOKING',
  VIEW_BOOKING: 'VIEW_BOOKING',
  UPDATE_BOOKING: 'UPDATE_BOOKING',
  CANCEL_BOOKING: 'CANCEL_BOOKING',
  ARCHIVE_BOOKING: 'ARCHIVE_BOOKING',

  // Shifts
  START_SHIFT: 'START_SHIFT',
  END_SHIFT: 'END_SHIFT',
  VIEW_OWN_SHIFT: 'VIEW_OWN_SHIFT',

  // System
  VIEW_USER: 'VIEW_USER',
  CREATE_USER: 'CREATE_USER',
  UPDATE_USER: 'UPDATE_USER',
  DELETE_USER: 'DELETE_USER',
  CREATE_ROLE: 'CREATE_ROLE',
  VIEW_ROLE: 'VIEW_ROLE',
  UPDATE_ROLE: 'UPDATE_ROLE',
  DELETE_ROLE: 'DELETE_ROLE',
  VIEW_BRANCH: 'VIEW_BRANCH',
  CREATE_BRANCH: 'CREATE_BRANCH',
  UPDATE_BRANCH: 'UPDATE_BRANCH',
  DELETE_BRANCH: 'DELETE_BRANCH',
  ASSIGN_BRANCH_ADMIN: 'ASSIGN_BRANCH_ADMIN',
  UPDATE_BRANCH_ADMIN: 'UPDATE_BRANCH_ADMIN',
  DELETE_BRANCH_ADMIN: 'DELETE_BRANCH_ADMIN',

  // Org hierarchy (departments, designations, who reports to whom)
  VIEW_HIERARCHY: 'VIEW_HIERARCHY',
  MANAGE_HIERARCHY: 'MANAGE_HIERARCHY',
  MANAGE_DEPARTMENTS: 'MANAGE_DEPARTMENTS',

  // Analytics - for future use
  VIEW_ANALYTICS: 'VIEW_ANALYTICS',
  VIEW_BRANCH_ANALYTICS: 'VIEW_BRANCH_ANALYTICS',
  VIEW_GLOBAL_ANALYTICS: 'VIEW_GLOBAL_ANALYTICS',

  // Payment Tracking - Invoices
  VIEW_INVOICE: 'VIEW_INVOICE',
  CREATE_INVOICE: 'CREATE_INVOICE',
  UPDATE_INVOICE: 'UPDATE_INVOICE',
  CANCEL_INVOICE: 'CANCEL_INVOICE',

  // Payment Tracking - Payments
  VIEW_PAYMENT: 'VIEW_PAYMENT',
  CREATE_PAYMENT: 'CREATE_PAYMENT',

  // Payment Tracking - Tasks & Reminders
  VIEW_TASK: 'VIEW_TASK',
  CREATE_TASK: 'CREATE_TASK',
  UPDATE_TASK: 'UPDATE_TASK',

  // Work Tasks (generic Task Management module, separate from the Payment
  // Tracking tasks above). Acting on your own task needs no permission.
  VIEW_TEAM_WORK_TASKS: 'VIEW_TEAM_WORK_TASKS',
  MANAGE_TEAM_WORK_TASKS: 'MANAGE_TEAM_WORK_TASKS',
  VIEW_ALL_WORK_TASKS: 'VIEW_ALL_WORK_TASKS',
  DELETE_WORK_TASK: 'DELETE_WORK_TASK',

  // Site Audits
  VIEW_AUDIT: 'VIEW_AUDIT',
  CREATE_AUDIT: 'CREATE_AUDIT',
  UPDATE_AUDIT: 'UPDATE_AUDIT',
  SUBMIT_AUDIT: 'SUBMIT_AUDIT',
  AMEND_AUDIT: 'AMEND_AUDIT',
  GENERATE_AUDIT_REPORT: 'GENERATE_AUDIT_REPORT',
  OVERRIDE_AUDIT_RISK: 'OVERRIDE_AUDIT_RISK',
  MANAGE_AUDIT_SETTINGS: 'MANAGE_AUDIT_SETTINGS',
  // Brigade Executive module (see services/brigade.service.js)
  BRIGADE_ACCESS: 'BRIGADE_ACCESS',
  BRIGADE_MANAGE_MASTERS: 'BRIGADE_MANAGE_MASTERS',

  // Invoice Generation / Billing (routes/billing.routes.js, migration 20261116_billing_module.sql).
  // Cancelling an issued invoice reuses CANCEL_INVOICE above.
  VIEW_BILLING: 'VIEW_BILLING',
  MANAGE_BILLING_MASTERS: 'MANAGE_BILLING_MASTERS',
  GENERATE_INVOICE: 'GENERATE_INVOICE',
  ISSUE_INVOICE: 'ISSUE_INVOICE',
  SHARE_INVOICE: 'SHARE_INVOICE',
  MANAGE_SERVICE_PLANS: 'MANAGE_SERVICE_PLANS',
  VIEW_SERVICE_TRACKER: 'VIEW_SERVICE_TRACKER',

  // Tenders (routes/tenders.routes.js, migration 20261205_tenders.sql).
  TENDER_CREATE: 'TENDER_CREATE',     // Tender Executive: enter tenders, send them to the PA
  TENDER_MANAGE: 'TENDER_MANAGE',     // Personal Assistant: documents, submit, stage, result
  TENDER_VIEW_ALL: 'TENDER_VIEW_ALL', // Managing Director (and PA): see every tender

  // Monthly service cards (routes/service-cards.routes.js, migration 20261216_service_cards.sql).
  UPLOAD_SERVICE_CARD: 'UPLOAD_SERVICE_CARD',   // Technician: upload the signed card per outlet per month
  VIEW_SERVICE_CARD: 'VIEW_SERVICE_CARD',       // Admin panel: see the review page and the photos
  APPROVE_SERVICE_CARD: 'APPROVE_SERVICE_CARD', // Admin panel: approve, reject, withdraw

  // Supervisor site visits (staff app): punch in / notes / photos / punch out with GPS
  SUPERVISOR_SITE_VISIT: 'SUPERVISOR_SITE_VISIT',           // Supervisor: make own site visits
  VIEW_SUPERVISOR_SITE_VISIT: 'VIEW_SUPERVISOR_SITE_VISIT', // Report: see every supervisor's site visits

  // Refer & Earn (routes/referrals.routes.js, migration 20270101_refer_and_earn.sql)
  MANAGE_REFERRALS: 'MANAGE_REFERRALS', // See every employee / business referral and set its status
};

module.exports = PERMISSIONS;
