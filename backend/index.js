require('dotenv').config({
  path: '.env.production'
});

const express = require('express');
const cors = require('cors');
const app = express();
const { testConnection, pool } = require('./db');
const { startRecurringScheduler } = require("./src/services/recurring.service");
const jobsRoutes = require('./src/routes/jobs.routes');
const debugRoutes = require('./src/routes/debug.routes');
const usersRoutes = require("./src/routes/users.routes");
const contactRoutes = require("./src/routes/contacts.routes");
const companiesRoutes = require("./src/routes/companies.routes");
const groupsRoutes = require("./src/routes/groups.routes");
const sitesRoutes = require("./src/routes/sites.routes");
const branchesRoutes = require("./src/routes/branches.routes");
const attachmentsRouter = require("./src/routes/attachments.routes");
const authroutes = require("./src/routes/auth.routes");
const teamRoutes = require("./src/routes/teams.routes");
const dashboardRoutes = require("./src/routes/dashboard.routes");
const bookingsRoutes = require('./src/routes/bookings.routes');
const visitRoutes = require('./src/routes/visits.routes');
const clientInviteRoutes = require("./src/routes/clientInvite.routes");
const inviteAcceptRoutes = require("./src/routes/invite.accept.routes");
const ticketsRoutes = require("./src/routes/tickets.routes");
const helpdeskRoutes = require("./src/routes/helpdesk.routes");
const notificationsRoutes = require("./src/routes/notifications.routes");
const pushRoutes = require("./src/routes/push.routes");
const rolesRoutes = require("./src/routes/roles.routes");
const { startVisitMissedCron } = require("./src/jobs/visitMissed.cron");
const { startInvoiceStatusCron } = require("./src/jobs/invoiceStatus.cron");
const { startCollectionMonthEndCron } = require("./src/jobs/collectionMonthEnd.cron");
const { startShiftAutoEndCron } = require("./src/jobs/shiftAutoEnd.cron");
const { startPaymentReminderCron } = require("./src/jobs/paymentReminder.cron");
const { startLeadReminderCron } = require("./src/jobs/leadReminder.cron");
const { startLeadTemperatureCron } = require("./src/jobs/leadTemperature.cron");
const { startTaskReminderCron } = require("./src/jobs/taskReminder.cron");
const { startAuditQueueCron } = require("./src/jobs/auditQueue.cron");
const { startUserActivityCleanupCron } = require("./src/jobs/userActivityCleanup.cron");
const { startFeedbackCron } = require("./src/jobs/feedbackDaily.cron");
const shiftRoutes = require("./src/routes/shifts.routes");
const invoicesRoutes = require("./src/routes/invoices.routes");
const paymentsRoutes = require("./src/routes/payments.routes");
const auditRoutes = require("./src/routes/audit.routes");
const reportsRoutes = require("./src/routes/reports.routes");
const tasksRoutes = require("./src/routes/tasks.routes");
const designationsRoutes = require("./src/routes/designations.routes");
const orgUnitsRoutes = require("./src/routes/org-units.routes");
const userHierarchyRoutes = require("./src/routes/user-hierarchy.routes");
const hierarchyRoutes = require("./src/routes/hierarchy.routes");
const crmRoutes = require("./src/routes/crm.routes");
const crmLeadManagementRoutes = require("./src/routes/crm-lead-management.routes");
const crmLeadMeetingsRoutes = require("./src/routes/crm-lead-meetings.routes");
const crmLeadFollowupsRoutes = require("./src/routes/crm-lead-followups.routes");
const crmLeadQuotationsRoutes = require("./src/routes/crm-lead-quotations.routes");
const crmLeadAgreementsRoutes = require("./src/routes/crm-lead-agreements.routes");
const crmLeadProviderRoutes = require("./src/routes/crm-lead-provider.routes");
const crmLeadReportsRoutes = require("./src/routes/crm-lead-reports.routes");
const crmLeadMobileRoutes = require("./src/routes/crm-lead-mobile.routes");
const crmLeadWorkspaceRoutes = require("./src/routes/crm-lead-workspace.routes");
const crmQuoteMasterRoutes = require("./src/routes/crm-quote-master.routes");
const crmPublicRoutes = require("./src/routes/crm.public.routes");
const workTasksRoutes = require("./src/routes/work-tasks.routes");
const employeeFeedbackRoutes = require("./src/routes/employee-feedback.routes");
const workTaskSeriesRoutes = require("./src/routes/work-task-series.routes");
const auditsRoutes = require("./src/routes/audits.routes");
const userActivityRoutes = require("./src/routes/user-activity.routes");
const salesFieldTrackingRoutes = require("./src/routes/sales-field-tracking.routes");
const { startSalesShiftAutoEndCron } = require("./src/jobs/salesShiftAutoEnd.cron");
const { startSupervisorShiftAutoEndCron } = require("./src/jobs/supervisorShiftAutoEnd.cron");
const { startSalesFieldAlertsCron } = require("./src/jobs/salesFieldAlerts.cron");
const brigadeRoutes = require("./src/routes/brigade.routes");
const feedbackRoutes = require("./src/routes/feedback.routes");
const feedbackPublicRoutes = require("./src/routes/feedback.public.routes");
const clientAccountsRoutes = require("./src/routes/client-accounts.routes");
const clientPortalRoutes = require("./src/routes/client-portal.routes");
const complaintDeskRoutes = require("./src/routes/complaint-desk.routes");
const serviceRequestsRoutes = require("./src/routes/service-requests.routes");
const billingRoutes = require("./src/routes/billing.routes");
const billingPublicRoutes = require("./src/routes/billing.public.routes");
const { startBillingDailyCron } = require("./src/jobs/billingDaily.cron");
const tendersRoutes = require("./src/routes/tenders.routes");
const { startTenderDeadlineCron } = require("./src/jobs/tenderDeadline.cron");
const { startWorkTaskScheduler } = require("./src/utils/workTaskRecurrence");
const { connectRedis } = require("./src/utils/redis");

// Middleware


app.use(cors());
// Raised from Express's 100kb default: confirming an invoice import now sends the whole
// checked file's rows back in one request (nothing is persisted until that point), which
// can be a few hundred KB for a large file. Every other route just gets a higher ceiling,
// nothing about how it parses JSON changes.
app.use(express.json({ limit: "15mb" }));

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Root check
app.get('/', (req, res) => {
  res.json({
    service: 'PS Ops Platform Backend',
    status: 'running'
  });
});

// API routes
app.use('/api/jobs', jobsRoutes);
app.use('/debug', debugRoutes);
app.use("/api/users", usersRoutes);
app.use("/api/contacts", contactRoutes);
app.use("/api/companies", companiesRoutes);
app.use("/api/groups", groupsRoutes);
app.use("/api/sites", sitesRoutes);
app.use("/api/branches", branchesRoutes);
app.use("/api/attachments", attachmentsRouter);
app.use("/api/auth", authroutes);
app.use("/api/teams", teamRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/company-dashboard", require("./src/routes/company-dashboard.routes"));
app.use(express.json());
app.use("/api/bookings", bookingsRoutes);
app.use("/api/visits", visitRoutes);
app.use("/api/reports", require("./src/routes/technician-reports.routes"));
app.use("/api/reports", require("./src/routes/coordinator-reports.routes"));
app.use("/api/reports", require("./src/routes/feedback-reports.routes"));
app.use("/api/reports", require("./src/routes/sales-reports.routes"));
app.use("/api/reports", require("./src/routes/accounts-reports.routes"));
app.use("/api/reports", require("./src/routes/brigade-reports.routes")); // Reports > Brigade (admin)
app.use("/api/reports", require("./src/routes/supervisor-reports.routes")); // Reports > Supervisor (admin, MD)
app.use("/api/reports", require("./src/routes/report-pdf.routes")); // POST /api/reports/pdf (tables built in the page -> PDF)
app.use("/api/brigade", brigadeRoutes);
app.use("/api/tickets", ticketsRoutes);
app.use("/api/notifications", notificationsRoutes);
app.use("/api/push", pushRoutes);
app.use("/api/roles", rolesRoutes);
app.use("/api", clientInviteRoutes);
app.use("/api/invite", inviteAcceptRoutes);
app.use("/api/shifts", shiftRoutes);
app.use("/api/invoices", invoicesRoutes);
app.use("/api/payments", paymentsRoutes);
app.use("/api/audit-logs", auditRoutes);
app.use("/api/reassign-log", require("./src/routes/reassign-log.routes")); // Admin > Reassign Log
app.use("/api/feedback-log", require("./src/routes/feedback-log.routes")); // Admin > Logs > Feedback Log
// Accountant Panel > Reports (Collection Report, monthly collection targets).
app.use("/api/reports", reportsRoutes);
app.use("/api/tasks", tasksRoutes);
app.use("/api/designations", designationsRoutes);
app.use("/api/org-units", orgUnitsRoutes);
// After usersRoutes (mounted above): adds /api/users/:id/org-unit etc.
app.use("/api/users", userHierarchyRoutes);
app.use("/api/hierarchy", hierarchyRoutes);
app.use("/api/crm", crmRoutes);
// Lead Management (telecaller/internal workflow for commercial leads) --
// mounted after crmRoutes: new paths only, no collisions with it.
app.use("/api/crm", crmLeadManagementRoutes);
app.use("/api/crm", crmLeadMeetingsRoutes);
app.use("/api/crm", crmLeadFollowupsRoutes);
app.use("/api/crm", crmLeadQuotationsRoutes);
app.use("/api/crm", crmLeadAgreementsRoutes);
app.use("/api/crm", crmLeadProviderRoutes);
app.use("/api/crm", crmLeadReportsRoutes);
app.use("/api/crm", crmLeadMobileRoutes);
app.use("/api/crm", crmLeadWorkspaceRoutes);
app.use("/api/crm", crmQuoteMasterRoutes);
app.use("/api/public", crmPublicRoutes);
// Images inside the quotation email (utils/quotationEmail.js): public, so the client's mail app can load them.
app.use("/api/public/email-assets", express.static(require("path").join(__dirname, "assets", "email"), { maxAge: "7d", index: false }));
// Generic Task Management module -- separate from /api/tasks (Accountant module).
app.use("/api/work-tasks", workTasksRoutes);
app.use("/api/employee-feedback", employeeFeedbackRoutes);
app.use("/api/work-task-series", workTaskSeriesRoutes);
// Admin User Activity report (logins + daily app usage, PDF/Excel export).
app.use("/api/user-activity", userActivityRoutes);
// Sales Executive Field Tracking (shift, background GPS, manager's day review).
app.use("/api/field-tracking", salesFieldTrackingRoutes);
// Supervisor app: shifts (attendance + GPS), site visits, complaints to operations, technician feedback;
// technician leave (supervisor -> Service Coordinator -> Operations Manager).
app.use("/api/supervisor-shifts", require("./src/routes/supervisor-shifts.routes"));
app.use("/api/supervisor-site-visits", require("./src/routes/supervisor-site-visits.routes"));
app.use("/api/supervisor-complaints", require("./src/routes/supervisor-complaints.routes"));
app.use("/api/technician-feedback", require("./src/routes/technician-feedback.routes"));
app.use("/api/technician-leaves", require("./src/routes/technician-leaves.routes"));
// Refer & Earn: staff refer a person for a job (with photo) or a business; admin works the list.
app.use("/api/referrals", require("./src/routes/referrals.routes"));
// Department requests: Feedback Desk > Requests > "Send request" (any staff login to any department).
app.use("/api/department-requests", require("./src/routes/department-requests.routes"));
// Staff leave up the user hierarchy: every staff panel's "Leave" link (technicians / supervisors: technician-leaves).
app.use("/api/staff-leaves", require("./src/routes/staff-leaves.routes"));
// Site Audits (supervisor inspections + Option B report)
app.use("/api/audits", auditsRoutes);
// Customer Feedback Tickets (feedback_* tables): questions master, tickets, desk.
app.use("/api/feedback", feedbackRoutes);
app.use("/api/public/feedback", feedbackPublicRoutes); // customer's form (no login, token in the link)
// Helpdesk: every user raises support tickets; the technical team answers (helpdesk_* tables).
app.use("/api/helpdesk", helpdeskRoutes);
// Client Portal: admin manages company/outlet logins; clients see only their company's data.
app.use("/api/client-accounts", clientAccountsRoutes);
// Monthly service cards: technician upload + admin review (staff), approved cards for clients.
// The client route is mounted before /api/client-portal so it is matched first.
app.use("/api/service-cards", require("./src/routes/service-cards.routes"));
app.use("/api/client-portal/service-cards", require("./src/routes/service-cards.client.routes"));
app.use("/api/return-copies", require("./src/routes/return-copies.routes"));
app.use("/api/client-portal", clientPortalRoutes);
app.use("/api/complaint-desk", complaintDeskRoutes);
app.use("/api/service-requests", serviceRequestsRoutes);
// Invoice Generation (Billing): service plans, tracker, contracts, POs, bill run, invoices, share.
app.use("/api/billing", billingRoutes);
app.use("/api/public/billing", billingPublicRoutes); // shared invoice link (no login, token in the link)
// Tenders (staff mobile app): tender person enters, PA works it, MD views (tenders* tables).
app.use("/api/tenders", tendersRoutes);



const PORT = process.env.PORT || 3000;

(async () => {
  try {
    await testConnection();
    await connectRedis();
    console.log("Redis connected successfully");

    startRecurringScheduler(pool);
    startVisitMissedCron();
    startInvoiceStatusCron();
    startCollectionMonthEndCron(); // Collection Report month-end snapshot (1st of the month; catch-up at start)
    startShiftAutoEndCron();
    startPaymentReminderCron();
    startLeadReminderCron();
    startLeadTemperatureCron(); // Hot / Warm / Cold: "turns Warm tomorrow", "is now Cold" (9:30 AM)
    startTaskReminderCron();
    startSalesShiftAutoEndCron();
    startSupervisorShiftAutoEndCron(); // supervisor shifts (and their open site visits) left running: ended at 23:59 IST
    startSalesFieldAlertsCron();
    startUserActivityCleanupCron();
    startAuditQueueCron();
    startFeedbackCron();
    startBillingDailyCron();
    startTenderDeadlineCron();
    startWorkTaskScheduler(pool);
  } catch (err) {
    console.error('MySQL connection failed:', err.message);
    process.exit(1);
  }
})();

app.listen(PORT, () => {
  console.log(`Backend server running on port ${PORT}`);
});