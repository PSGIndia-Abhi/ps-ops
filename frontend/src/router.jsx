import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate } from "react-router-dom";
import AdminLayout from "./layouts/AdminLayout";
import AdminDashboard from "./pages/AdminDashboard";
import AdminTeamManagement from "./pages/AdminTeamManagement";
import AdminCompanies from "./pages/AdminCompanies";
import AdminBranches from "./pages/AdminBranches";
import MapView from "./pages/MapView";
import JobPage from "./pages/JobPage";
import BookingsPage from "./pages/BookingsPage";
import SupervisorDashboard from "./pages/SupervisorDashboard";
import TechnicianDashboard from "./pages/TechnicianDashboard";
import SupervisorTeamMonitor from "./pages/SupervisorTeamMonitor";
import Login from "./pages/Login";
import TemporaryAccessLogin from "./pages/TemporaryAccessLogin";
import Signup from "./pages/signup";
import AuthRedirect from "./auth/AuthRedirect";
import Terms from "./pages/terms";
import ProtectedRoute from "./auth/ProtectedRoute";
import SupervisorLayout from "./layouts/SupervisorLayout";
import TechnicianLayout from "./layouts/TechnicianLayout";
import ClientPortalLayout from "./clientPortal/ClientPortalLayout";
import PortalDashboard from "./clientPortal/PortalDashboard";
import PortalOutlets from "./clientPortal/PortalOutlets";
import PortalOutletDetail from "./clientPortal/PortalOutletDetail";
import PortalJobs from "./clientPortal/PortalJobs";
import PortalJobDetail from "./clientPortal/PortalJobDetail";
import PortalComplaints from "./clientPortal/PortalComplaints";
import PortalComplaintDetail from "./clientPortal/PortalComplaintDetail";
import PortalDocuments from "./clientPortal/PortalDocuments";
import PortalAudits from "./clientPortal/PortalAudits";
import PortalPhotos from "./clientPortal/PortalPhotos";
import PortalRequestService from "./clientPortal/PortalRequestService";
import PortalRequestSent from "./clientPortal/PortalRequestSent";
import PortalMyRequests from "./clientPortal/PortalMyRequests";
import PortalRequestDetail from "./clientPortal/PortalRequestDetail";
import PortalProfile from "./clientPortal/PortalProfile";
import AccountantLayout from "./layouts/AccountantLayout";
import AccountantPlaceholder from "./pages/AccountantPlaceholder";
import AccountantDashboard from "./pages/accountant/AccountantDashboard";
import UploadInvoice from "./pages/accountant/UploadInvoice";
import ReviewImport from "./pages/accountant/ReviewImport";
import InvoiceList from "./pages/accountant/InvoiceList";
import InvoiceDetails from "./pages/accountant/InvoiceDetails";
import TaskManagement from "./pages/accountant/TaskManagement";
import RecordPayment from "./pages/accountant/RecordPayment";
import PaymentTracking from "./pages/accountant/PaymentTracking";
import Outstanding from "./pages/accountant/Outstanding";
import PaymentList from "./pages/accountant/PaymentList";
import CustomerOutstanding from "./pages/accountant/CustomerOutstanding";
import CollectionReport from "./pages/accountant/reports/CollectionReport";
import SetTargets from "./pages/accountant/reports/SetTargets";
import BucketDetails from "./pages/accountant/reports/BucketDetails";
import CustomerSummary from "./pages/accountant/reports/CustomerSummary";
import TdsSettings from "./pages/accountant/TdsSettings";
import FollowUpDetails from "./pages/accountant/FollowUpDetails";
import CustomerContactsPage from "./pages/accountant/CustomerContactsPage";
import ProfilePage from "./pages/ProfilePage";
import AcceptInvite from "./pages/AcceptInvite";
import SiteContactsPage from "./pages/SiteContactsPage";
import AdminTickets from "./pages/AdminTickets";
import AdminAuditLog from "./pages/AdminAuditLog";
import ContactsPage from "./pages/contactsPage";
import TemporaryWorkerHome from "./pages/TemporaryWorkerHome";
import TrackingHistory from "./pages/TrackingHistory";
import AdminAnalysis from "./pages/AdminAnalysis";
import CompanyDashboard from "./pages/companyDashboard/CompanyDashboard";
import AnalysisDataPage from "./pages/AnalysisDataPage";
import UpcomingCalendarPage from "./pages/UpcomingCalendarPage";
import AdminUserManagement from "./pages/AdminUserManagement";
import AdminGroupManagement from "./pages/AdminGroupManagement";
import ClientAccounts from "./pages/clientAccounts/ClientAccounts";
import ServiceRequests from "./pages/serviceRequests/ServiceRequests";
import TechnicianReports from "./pages/reports/TechnicianReports";
import ReportsHub from "./pages/reports/ReportsHub";
import RoleReport from "./pages/reports/RoleReport";
import ServiceCoordinatorReport from "./pages/reports/ServiceCoordinatorReport";
import FeedbackReport from "./pages/reports/FeedbackReport";
import SalesReport from "./pages/reports/SalesReport";
import AccountsReport from "./pages/reports/AccountsReport";
import BrigadeReport from "./pages/reports/BrigadeReport";
import SupervisorReport from "./pages/reports/SupervisorReport";
import AdminUserHierarchy from "./pages/AdminUserHierarchy";
import AdminDepartments from "./pages/AdminDepartments";
import AdminUserActivity from "./pages/AdminUserActivity";
import StaffLayout from "./layouts/StaffLayout";
// TaskPro (task management) — self-contained module, see pages/taskpro/
import TaskProLayout from "./pages/taskpro/TaskProLayout";
import TaskDashboard from "./pages/taskpro/TaskDashboard";
import TaskList from "./pages/taskpro/TaskList";
import TaskDetail from "./pages/taskpro/TaskDetail";
import TaskProRequests from "./pages/taskpro/RescheduleRequests";
import TaskProReports from "./pages/taskpro/TaskReports";
import TaskProProfile from "./pages/taskpro/TaskProfile";
import TaskProNotifications from "./pages/taskpro/Notifications";
import TaskProFeedback from "./pages/taskpro/Feedback";
import { ACCOUNTANT_PANEL_ROLES, TASKPRO_HOME, TASKPRO_ROLES } from "./pages/taskpro/access";
import HelpdeskDesk from "./helpdesk/HelpdeskDesk";
import LeadsLayout from "./pages/leads/LeadsLayout";
import LeadsHome from "./pages/leads/Home";
import LeadsList from "./pages/leads/LeadsList";
import LeadDetail from "./pages/leads/LeadDetail";
import ResidentialLeads from "./pages/leads/ResidentialLeads";
import { ResidentialDashboard, ResidentialLeadPage, ResidentialNewLead } from "./pages/leads/residential";
import { FollowUps, LeadFollowUps, Meetings, Providers, SubmitLead } from "./pages/leads/Pages";
import LeadsPerformance, { TargetsPage as LeadsTargets } from "./pages/leads/Performance";
import LeadSources from "./pages/leads/LeadSources";
import IndustryTypes from "./pages/leads/IndustryTypes";
import ContactDesignations from "./pages/leads/ContactDesignations";
import MySignature from "./pages/leads/MySignature";
import QuoteMaster from "./pages/leads/QuoteMaster";
import PricingMaster from "./pages/leads/PricingMaster";
import TeamVisits from "./pages/leads/TeamVisits";
import FieldTracking from "./pages/leads/FieldTracking";
import LeadReminders from "./pages/leads/Reminders";
import { LEADS_HOME, LEADS_ROLES } from "./pages/leads/access";
import StaffHome from "./pages/StaffHome";
import InvoicesPage from "./pages/InvoicesPage";
import PaymentsPage from "./pages/PaymentsPage";
import TasksPage from "./pages/TasksPage";
import AuditsList from "./pages/audits/AuditsList";
import AuditDetail from "./pages/audits/AuditDetail";
// Brigade Executive module — see pages/brigade/
import BrigadeLayout from "./pages/brigade/BrigadeLayout";
import BrigadeDashboard from "./pages/brigade/BrigadeDashboard";
import BrigadeMasters from "./pages/brigade/BrigadeMasters";
import BrigadeContacts from "./pages/brigade/BrigadeContacts";
import BrigadeLocations from "./pages/brigade/BrigadeLocations";
import BrigadeInvoices from "./pages/brigade/BrigadeInvoices";
import BrigadeBilling from "./pages/brigade/BrigadeBilling";
import BrigadePos from "./pages/brigade/BrigadePos";
import BrigadeImport from "./pages/brigade/BrigadeImport";
import BrigadeImportFixes from "./pages/brigade/BrigadeImportFixes";
import BrigadeNoPo from "./pages/brigade/BrigadeNoPo";
import BrigadeHome from "./pages/brigade/BrigadeHome";
// Customer Feedback desk + the customer's form — see pages/feedback/
import FeedbackLayout from "./pages/feedback/FeedbackLayout";
import FeedbackCallList from "./pages/feedback/CallList";
import FeedbackCallPage from "./pages/feedback/CallPage";
import FeedbackTicketList from "./pages/feedback/TicketList";
import FeedbackComplaintList from "./pages/feedback/complaints/ComplaintList";
import FeedbackComplaintPage from "./pages/feedback/complaints/ComplaintPage";
import FeedbackTicketPage from "./pages/feedback/TicketPage";
import FeedbackCustomerReport from "./pages/feedback/CustomerReport";
import FeedbackAlerts from "./pages/feedback/Alerts";
import FeedbackQuestions from "./pages/feedback/QuestionsMaster";
import FeedbackIssues from "./pages/feedback/IssuesMaster";
import FeedbackTicketsShell from "./pages/feedback/FeedbackTicketsShell";
import FeedbackRequests from "./pages/feedback/NumberRequests";
import FeedbackSchedule from "./pages/feedback/ScheduleMaster";
import FeedbackTemplatesSettings from "./pages/feedback/TemplatesSettings";
import PublicFeedbackForm from "./pages/feedback/PublicFeedbackForm";
import PublicQuotationAccept from "./pages/leads/PublicQuotationAccept";
import PublicQuotationMoreInfo from "./pages/leads/PublicQuotationMoreInfo";
import PublicAgreementAccept, { PublicAgreementMoreInfo } from "./pages/leads/PublicAgreement";
import FeedbackGate from "./pages/feedback/FeedbackGate";
import { FEEDBACK_HOME } from "./pages/feedback/access";
// Billing (Invoice Generation) — Accounts department and Service Coordinator, see pages/billing/
// Loaded on demand: the billing pages are a separate download, fetched only when /billing is opened.
const BillingLayout = lazy(() => import("./pages/billing/BillingLayout"));
const BillingHome = lazy(() => import("./pages/billing/BillingHome"));
const BillingBillRun = lazy(() => import("./pages/billing/BillRun"));
const BillingBeforeGenerate = lazy(() => import("./pages/billing/BeforeGenerate"));
const BillingDraftInvoices = lazy(() => import("./pages/billing/DraftInvoices"));
const BillingDraftEditor = lazy(() => import("./pages/billing/DraftEditor"));
const BillingIssuedInvoices = lazy(() => import("./pages/billing/IssuedInvoices"));
const BillingInvoiceView = lazy(() => import("./pages/billing/InvoiceView"));
const BillingSosList = lazy(() => import("./pages/billing/SosList"));
const BillingSosEntry = lazy(() => import("./pages/billing/SosEntry"));
const BillingAccountsDashboard = lazy(() => import("./pages/billing/AccountsDashboard"));
const BillingContracts = lazy(() => import("./pages/billing/Contracts"));
const BillingContractForm = lazy(() => import("./pages/billing/ContractForm"));
const BillingNewContract = lazy(() => import("./pages/billing/NewContract"));
const BillingManualInvoice = lazy(() => import("./pages/billing/ManualInvoice"));
const BillingInvoiceDescriptions = lazy(() => import("./pages/billing/InvoiceDescriptions"));
const BillingFrequencies = lazy(() => import("./pages/billing/BillingFrequencies"));
const BillingPurchaseOrders = lazy(() => import("./pages/billing/PurchaseOrders"));
const BillingMasters = lazy(() => import("./pages/billing/MastersPage"));
import { BILLING_HOME, BILLING_ROLES } from "./pages/billing/access";

if (typeof window !== "undefined") {
  window._0xA13H1 = () => {
    console.log(
      atob("QnVpbHQgYnkgQWJoaSDigJQgbGF0ZSBuaWdodHMgJiBkZWRpY2F0aW9uIPCfjJk="),
    );
  };
}

const router = createBrowserRouter([
  {
    path: "/",
    element: <AuthRedirect />,
  },

  {
    path: "/terms",
    element: <Terms />,
  },

  {
    path: "/signup",
    element: <Signup />,
  },

  // -------------------------
  // COMPANY OVERVIEW DASHBOARD — admin only, full screen (outside AdminLayout
  // so it can fill a monitor or TV). The API checks the admin role too.
  // -------------------------
  {
    path: "/company-dashboard",
    element: (
      <ProtectedRoute allowedRoles={["admin"]}>
        <CompanyDashboard />
      </ProtectedRoute>
    ),
  },

  // -------------------------
  // ADMIN (protected)
  // -------------------------
  {
    path: "/admin",
    element: (
      <ProtectedRoute allowedRoles={["admin", "branch_admin", "admin_assistant"]}>
        <AdminLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <AdminDashboard /> },
      { path: "analysis", element: <AdminAnalysis /> },
      { path: "analysis/upcoming-calendar", element: <UpcomingCalendarPage /> },
      { path: "analysis/:dataset", element: <AnalysisDataPage /> },
      { path: "team", element: <AdminTeamManagement /> },
      { path: "user-management", element: <AdminUserManagement /> },
      { path: "user-hierarchy", element: <AdminUserHierarchy /> },
      { path: "departments", element: <AdminDepartments /> },
      { path: "user-activity", element: <AdminUserActivity /> },
      { path: "group-management", element: <AdminGroupManagement /> },
      { path: "companies", element: <AdminCompanies /> },
      { path: "client-accounts", element: <ClientAccounts /> },
      { path: "service-requests", element: <ServiceRequests /> },
      // Reports hub: one card per role; Technician is live, the others are being built.
      { path: "reports", element: <ReportsHub /> },
      { path: "reports/technicians", element: <TechnicianReports /> },
      { path: "reports/service-coordinators", element: <ServiceCoordinatorReport /> },
      { path: "reports/feedback", element: <FeedbackReport /> },
      { path: "reports/sales-executives", element: <SalesReport /> },
      { path: "reports/accounts-executives", element: <AccountsReport /> },
      // Brigade: admin only (the server checks too).
      { path: "reports/brigade", element: <ProtectedRoute allowedRoles={["admin"]}><BrigadeReport /></ProtectedRoute> },
      // Supervisor: admin, and admin assistant (own branch; the server also allows the Managing Director).
      { path: "reports/supervisors", element: <ProtectedRoute allowedRoles={["admin", "admin_assistant"]}><SupervisorReport /></ProtectedRoute> },
      // Collection Executive: the Accountant Panel's Collection Report and Set Targets, admin only.
      { path: "reports/collection-executives", element: <ProtectedRoute allowedRoles={["admin"]}><CollectionReport admin /></ProtectedRoute> },
      { path: "reports/collection-executives/targets", element: <ProtectedRoute allowedRoles={["admin"]}><SetTargets admin /></ProtectedRoute> },
      { path: "reports/collection-executives/buckets/:bucket", element: <ProtectedRoute allowedRoles={["admin"]}><BucketDetails /></ProtectedRoute> },
      { path: "reports/collection-executives/customers", element: <ProtectedRoute allowedRoles={["admin"]}><CustomerSummary /></ProtectedRoute> },
      { path: "reports/:role", element: <RoleReport /> },
      { path: "branches", element: <AdminBranches /> },
      { path: "map", element: <MapView /> },
      { path: "jobs/:jobId", element: <JobPage /> },
      { path: "bookings", element: <BookingsPage /> },
      { path: "sites/:siteId/contacts", element: <SiteContactsPage /> },
      { path: "tickets", element: <AdminTickets /> },
      { path: "invoices", element: <InvoicesPage /> },
      { path: "payments", element: <PaymentsPage /> },
      { path: "tasks", element: <TasksPage /> },
      { path: "audits", element: <AuditsList /> },
      { path: "audits/:auditId", element: <AuditDetail /> },
      // Audit Log: admin only (branch admins use this panel too, so it is guarded again here).
      { path: "audit-log", element: <ProtectedRoute allowedRoles={["admin"]}><AdminAuditLog /></ProtectedRoute> },
      { path: "profile", element: <ProfilePage /> },
      { path: "contacts", element: <ContactsPage /> },
      { path: "contacts/:contactId", element: <ContactsPage /> },
      { path: "tracking/history/:technicianId", element: <TrackingHistory /> },
    ],
  },

  // -------------------------
  // BRIGADE EXECUTIVE (protected) — Brigade Group only (scoped by the backend)
  // -------------------------
  {
    path: "/brigade",
    element: (
      <ProtectedRoute allowedRoles={["brigade_executive"]}>
        <BrigadeLayout />
      </ProtectedRoute>
    ),
    children: [
      // Jobs (same dashboard as admin, limited to Brigade Group by the backend) + Flats view.
      { index: true, element: <BrigadeDashboard /> },
      { path: "masters", element: <BrigadeMasters /> },
      // Master Settings: contacts and locations of the Brigade properties.
      { path: "masters/contacts", element: <BrigadeContacts /> },
      { path: "masters/locations", element: <BrigadeLocations /> },
      { path: "pos", element: <BrigadePos /> },
      { path: "no-po", element: <BrigadeNoPo /> },
      { path: "dashboard", element: <BrigadeHome /> },
      { path: "billing", element: <BrigadeBilling /> },
      { path: "invoices", element: <BrigadeInvoices /> },
      { path: "import", element: <BrigadeImport /> },
      // The Brigade report (requests, completed, paint, deep cleaning, invoice copies, floor guards).
      { path: "report", element: <BrigadeReport inPanel /> },
      { path: "import-fixes", element: <BrigadeImportFixes /> },
      { path: "jobs/:jobId", element: <JobPage /> },
      { path: "profile", element: <ProfilePage /> },
    ],
  },

  // -------------------------
  // SUPERVISOR (protected)
  // -------------------------
  {
    path: "/supervisor",
    element: (
      <ProtectedRoute allowedRoles={["supervisor"]}>
        <SupervisorLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <SupervisorDashboard /> },
      { path: "team", element: <SupervisorTeamMonitor /> },
      { path: "map", element: <MapView /> },
      { path: "jobs/:jobId", element: <JobPage /> },
      { path: "bookings", element: <BookingsPage /> },
      { path: "sites/:siteId/contacts", element: <SiteContactsPage /> },
      { path: "tickets", element: <AdminTickets /> },
      { path: "audits", element: <AuditsList /> },
      { path: "audits/:auditId", element: <AuditDetail /> },
      { path: "profile", element: <ProfilePage /> },
    ],
  },

  // -------------------------
  // TECHNICIAN (protected)
  // -------------------------
  {
    path: "/technician",
    element: (
      <ProtectedRoute allowedRoles={["technician"]}>
        <TechnicianLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <TechnicianDashboard /> },
      { path: "jobs/:jobId", element: <JobPage /> },
      // The technician's own report (visits done / missed, reschedules) with Excel download.
      { path: "my-report", element: <TechnicianReports mine /> },
      { path: "profile", element: <ProfilePage /> },
    ],
  },

  // -------------------------
  //Client  ROUTES
  // -------------------------
  {
    path: "/client",
    element: (
      <ProtectedRoute allowedRoles={["client"]}>
        <ClientPortalLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <PortalDashboard /> },
      { path: "outlets", element: <PortalOutlets /> },
      { path: "outlets/:siteId", element: <PortalOutletDetail /> },
      { path: "jobs", element: <PortalJobs /> },
      { path: "jobs/:jobId", element: <PortalJobDetail /> },
      { path: "complaints", element: <PortalComplaints /> },
      { path: "complaints/:complaintId", element: <PortalComplaintDetail /> },
      { path: "tickets", element: <Navigate to="/client/complaints" replace /> },
      { path: "documents", element: <PortalDocuments /> },
      { path: "audits", element: <PortalAudits /> },
      { path: "photos", element: <PortalPhotos /> },
      { path: "request-service", element: <PortalRequestService /> },
      { path: "request-service/sent", element: <PortalRequestSent /> },
      { path: "requests", element: <PortalMyRequests /> },
      { path: "requests/:requestId", element: <PortalRequestDetail /> },
      { path: "profile", element: <PortalProfile /> },
    ],
  },

  // -------------------------
  // STAFF ROUTES — the generic panel for people placed in the org hierarchy
  // under any role that has no dedicated panel of its own (roles are
  // admin-configurable via Roles & Permissions, so this can be any name —
  // "Marketing Executive", "Tech Lead", the seeded "staff" role, ...).
  // allowedRoles={["*"]} is ProtectedRoute's catch-all for exactly that.
  // -------------------------
  {
    path: "/staff",
    element: (
      <ProtectedRoute allowedRoles={["*"]}>
        <StaffLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <StaffHome /> },
      { path: "profile", element: <ProfilePage /> },
    ],
  },
  // ACCOUNTANT (protected)
  // -------------------------
  {
    path: "/accountant",
    element: (
      <ProtectedRoute allowedRoles={ACCOUNTANT_PANEL_ROLES}>
        <AccountantLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <AccountantDashboard /> },
      {
        path: "invoices",
        element: <Navigate to="/accountant/invoices/list" replace />,
      },
      { path: "invoices/upload", element: <UploadInvoice /> },
      { path: "invoices/review", element: <ReviewImport /> },
      { path: "invoices/list", element: <InvoiceList /> },
      { path: "invoices/:invoiceId", element: <InvoiceDetails /> },
      { path: "invoices/tracking", element: <PaymentTracking /> },
      { path: "invoices/outstanding", element: <Outstanding /> },
      {
        path: "payments",
        element: <Navigate to="/accountant/payments/list" replace />,
      },
      { path: "payments/record", element: <RecordPayment /> },
      { path: "payments/list", element: <PaymentList /> },
      {
        path: "payments/pending",
        element: <AccountantPlaceholder title="Payment Pending" />,
      },
      {
        path: "payments/customer-outstanding",
        element: <CustomerOutstanding />,
      },
      { path: "tasks", element: <TaskManagement /> },
      { path: "follow-ups/:taskId", element: <FollowUpDetails /> },
      { path: "contacts", element: <CustomerContactsPage /> },
      { path: "settings", element: <TdsSettings /> },
      // Reports: the Collection Report and the monthly collection targets behind it.
      { path: "reports", element: <Navigate to="/accountant/reports/collection" replace /> },
      { path: "reports/collection", element: <CollectionReport /> },
      { path: "reports/targets", element: <SetTargets /> },
    ],
  },

  // LEADS — lead management: provider portal, telecaller, sales and sales manager
  // dashboards (protected; roles in pages/leads/access.js). The index page shows
  // the dashboard that matches the signed-in role.
  // -------------------------
  {
    path: LEADS_HOME,
    element: (
      <ProtectedRoute allowedRoles={LEADS_ROLES}>
        <LeadsLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <LeadsHome /> },
      { path: "submit", element: <SubmitLead /> },
      { path: "all", element: <LeadsList /> },
      { path: "team-visits", element: <TeamVisits /> },
      { path: "field-tracking", element: <FieldTracking /> },
      { path: "reminders", element: <LeadReminders /> },
      { path: "follow-ups", element: <FollowUps /> },
      { path: "follow-ups/lead/:id", element: <LeadFollowUps /> },
      { path: "meetings", element: <Meetings /> },
      { path: "providers", element: <Providers /> },
      { path: "performance", element: <LeadsPerformance /> },
      { path: "targets", element: <LeadsTargets /> },
      { path: "sources", element: <LeadSources /> },
      { path: "industry-types", element: <IndustryTypes /> },
      { path: "contact-designations", element: <ContactDesignations /> },
      { path: "my-signature", element: <MySignature /> },
      // The Sales Executive's own report (leads, meetings, quotations, conversions) with Excel download.
      { path: "my-report", element: <SalesReport mine /> },
      { path: "quote-master", element: <QuoteMaster /> },
      { path: "pricing-master", element: <PricingMaster /> },
      // Customer Feedback tickets for salespeople (a Sales step assigned to them) and other lead staff.
      {
        path: "tickets",
        element: <FeedbackTicketsShell base={`${LEADS_HOME}/tickets`} />,
        children: [
          { index: true, element: <FeedbackTicketList /> },
          { path: ":id", element: <FeedbackTicketPage /> },
        ],
      },
      // Residential (home-service) leads: the sales executive's and sales manager's second area.
      {
        path: "residential",
        children: [
          { index: true, element: <ResidentialDashboard /> },
          { path: "all", element: <ResidentialLeads /> },
          { path: "new", element: <ResidentialNewLead /> },
          { path: ":id", element: <ResidentialLeadPage /> },
        ],
      },
      { path: ":id", element: <LeadDetail /> },
    ],
  },

  // TASKPRO — task management dashboard (protected; roles in pages/taskpro/access.js)
  // -------------------------
  {
    path: TASKPRO_HOME,
    element: (
      <ProtectedRoute allowedRoles={TASKPRO_ROLES}>
        <TaskProLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <TaskDashboard /> },
      { path: "my-tasks", element: <TaskList mode="my" /> },
      { path: "team-tasks", element: <TaskList mode="team" /> },
      { path: "all-tasks", element: <TaskList mode="all" /> },
      { path: "overdue", element: <TaskList mode="overdue" /> },
      { path: "upcoming", element: <TaskList mode="upcoming" /> },
      { path: "completed", element: <TaskList mode="completed" /> },
      { path: "tasks/:id", element: <TaskDetail /> },
      { path: "requests", element: <TaskProRequests /> },
      { path: "reports", element: <TaskProReports /> },
      { path: "profile", element: <TaskProProfile /> },
      { path: "notifications", element: <TaskProNotifications /> },
      // Helpdesk desk for the technical team (the page and the server check the role).
      { path: "helpdesk", element: <HelpdeskDesk /> },
      { path: "helpdesk/:id", element: <HelpdeskDesk /> },
      // The Managing Director's private feedback on their team (the page and the server check the role).
      { path: "feedback", element: <TaskProFeedback /> },
      // Customer Feedback tickets for a department's team (e.g. Accounts) and assigned people.
      {
        path: "tickets",
        element: <FeedbackTicketsShell base={`${TASKPRO_HOME}/tickets`} />,
        children: [
          { index: true, element: <FeedbackTicketList /> },
          { path: ":id", element: <FeedbackTicketPage /> },
        ],
      },
    ],
  },

  // BILLING — Invoice Generation: service plans and tracker, bill run, drafts, issued invoices,
  // contracts, POs, billing customers. The menu follows GET /api/billing/me (the API checks every call).
  // -------------------------
  {
    path: BILLING_HOME,
    element: (
      <ProtectedRoute allowedRoles={BILLING_ROLES}>
        <Suspense fallback={null}>
          <BillingLayout />
        </Suspense>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <BillingHome /> },
      // Service Coordinator: the monthly SOS (Accounts read it too). The old coordinator dashboard is gone.
      { path: "coordinator", element: <Navigate to="/billing/sos" replace /> },
      // Accounts: the billing dashboard (one-click generate / issue / download, late alerts).
      { path: "dashboard", element: <BillingAccountsDashboard /> },
      { path: "sos", element: <BillingSosList /> },
      // Service Coordinator: their own report (SOS, service start / stop) with Excel download.
      { path: "my-report", element: <ServiceCoordinatorReport mine /> },
      // The Accounts Executive's own report (bills generated and how they reached customers) with Excel download.
      { path: "my-accounts-report", element: <AccountsReport mine /> },
      { path: "sos/:companyId", element: <BillingSosEntry /> },
      // Old Service Tracker / Service Plans pages: replaced by the monthly SOS.
      { path: "tracker", element: <Navigate to="/billing/sos" replace /> },
      { path: "run", element: <BillingBillRun /> },
      { path: "run/generate", element: <BillingBeforeGenerate /> },
      { path: "drafts", element: <BillingDraftInvoices /> },
      // Generate Invoice (manual): an extra bill from the contract's prices, issued at once.
      { path: "generate", element: <BillingManualInvoice /> },
      // Brigade invoices for Accounts: the Brigade Billing screens (POs -> completed services -> generate).
      { path: "brigade", element: <BrigadeBilling inBilling /> },
      { path: "drafts/manual", element: <Navigate to="/billing/generate" replace /> },
      { path: "drafts/:id", element: <BillingDraftEditor /> },
      { path: "invoices", element: <BillingIssuedInvoices /> },
      // One issued invoice: details, money (payments, TDS), prints / shares, actions.
      { path: "invoices/:id", element: <BillingInvoiceView /> },
      { path: "plans", element: <Navigate to="/billing/sos" replace /> },
      { path: "contracts", element: <BillingContracts /> },
      // A new contract is made step by step (customer, terms, PO, services, review); an existing one is edited on ContractForm.
      { path: "contracts/new", element: <BillingNewContract /> },
      { path: "contracts/:id", element: <BillingContractForm /> },
      { path: "pos", element: <BillingPurchaseOrders /> },
      // The old Customers pages: Bill To, print copies and email now live on the contract (Masters > Contracts).
      { path: "customers", element: <Navigate to="/billing/contracts" replace /> },
      { path: "customers/:companyId", element: <Navigate to="/billing/contracts" replace /> },
      // Masters: one page of cards (Contracts, POs, Invoice Descriptions, Billing Frequencies).
      { path: "masters", element: <BillingMasters /> },
      { path: "descriptions", element: <BillingInvoiceDescriptions /> },
      { path: "frequencies", element: <BillingFrequencies /> },
    ],
  },

  // CUSTOMER FEEDBACK — monthly feedback calls, tickets, report and masters. Opened by permission:
  // any role with a FEEDBACK_* permission (Roles & Permissions); screens per /api/feedback/me.
  // -------------------------
  {
    path: FEEDBACK_HOME,
    element: (
      <FeedbackGate>
        <FeedbackLayout />
      </FeedbackGate>
    ),
    children: [
      { index: true, element: <FeedbackCallList /> },
      { path: "calls/:id", element: <FeedbackCallPage /> },
      { path: "tickets", element: <FeedbackTicketList /> },
      { path: "tickets/:id", element: <FeedbackTicketPage /> },
      { path: "complaints", element: <FeedbackComplaintList /> },
      { path: "complaints/:id", element: <FeedbackComplaintPage /> },
      { path: "report", element: <FeedbackCustomerReport /> },
      { path: "alerts", element: <FeedbackAlerts /> },
      { path: "questions", element: <FeedbackQuestions /> },
      { path: "issues", element: <FeedbackIssues /> },
          { path: "schedule", element: <FeedbackSchedule /> },
      { path: "requests", element: <FeedbackRequests /> },
      { path: "settings", element: <FeedbackTemplatesSettings /> },
      // A feedback collector's own report (their calls and tickets) with Excel download.
      { path: "my-report", element: <FeedbackReport mine /> },
    ],
  },
  // The customer's feedback form from the WhatsApp link — no login, the token is the key.
  {
    path: "/feedback/:token",
    element: <PublicFeedbackForm />,
  },
  // The customer's "Accept quotation" page from the quotation PDF/email — no login, the signed link is the key.
  {
    path: "/quotation/accept/:id",
    element: <PublicQuotationAccept />,
  },
  // The customer's "Need more info" page from the NEED MORE INFO button in the quotation PDF — no login, the signed link is the key.
  {
    path: "/quotation/more-info/:id",
    element: <PublicQuotationMoreInfo />,
  },
  // The customer's "Accept agreement" / "Need more info" pages from the service agreement email (sent by
  // itself once they accept the quotation online) - no login, the signed link is the key.
  {
    path: "/agreement/accept/:id",
    element: <PublicAgreementAccept />,
  },
  {
    path: "/agreement/more-info/:id",
    element: <PublicAgreementMoreInfo />,
  },

  {
    path: "/login",
    element: <Login />,
  },
  {
    path: "/temp-access",
    element: <TemporaryAccessLogin />,
  },
  {
    path: "/temp",
    element: (
      <ProtectedRoute allowedRoles={["temporary_worker"]}>
        <TemporaryWorkerHome />
      </ProtectedRoute>
    ),
  },
  {
    path: "/temp/jobs/:jobId",
    element: (
      <ProtectedRoute allowedRoles={["temporary_worker"]}>
        <JobPage />
      </ProtectedRoute>
    ),
  },

  {
    path: "/invite/:token",
    element: <AcceptInvite />,
  },
]);

export default router;
