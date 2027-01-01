import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate } from "react-router-dom";
import AdminLayout from "./layouts/AdminLayout";
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const AdminTeamManagement = lazy(() => import("./pages/AdminTeamManagement"));
const AdminCompanies = lazy(() => import("./pages/AdminCompanies"));
const AdminBranches = lazy(() => import("./pages/AdminBranches"));
const MapView = lazy(() => import("./pages/MapView"));
const JobPage = lazy(() => import("./pages/JobPage"));
const BookingsPage = lazy(() => import("./pages/BookingsPage"));
const SupervisorDashboard = lazy(() => import("./pages/SupervisorDashboard"));
const TechnicianDashboard = lazy(() => import("./pages/TechnicianDashboard"));
const SupervisorTeamMonitor = lazy(() => import("./pages/SupervisorTeamMonitor"));
import Login from "./pages/Login";
import TemporaryAccessLogin from "./pages/TemporaryAccessLogin";
const Signup = lazy(() => import("./pages/signup"));
import AuthRedirect from "./auth/AuthRedirect";
const Terms = lazy(() => import("./pages/terms"));
import ProtectedRoute from "./auth/ProtectedRoute";
import SupervisorLayout from "./layouts/SupervisorLayout";
import TechnicianLayout from "./layouts/TechnicianLayout";
import ClientPortalLayout from "./clientPortal/ClientPortalLayout";
const PortalDashboard = lazy(() => import("./clientPortal/PortalDashboard"));
const PortalOutlets = lazy(() => import("./clientPortal/PortalOutlets"));
const PortalOutletDetail = lazy(() => import("./clientPortal/PortalOutletDetail"));
const PortalJobs = lazy(() => import("./clientPortal/PortalJobs"));
const PortalJobDetail = lazy(() => import("./clientPortal/PortalJobDetail"));
const PortalComplaints = lazy(() => import("./clientPortal/PortalComplaints"));
const PortalComplaintDetail = lazy(() => import("./clientPortal/PortalComplaintDetail"));
const PortalDocuments = lazy(() => import("./clientPortal/PortalDocuments"));
const PortalAudits = lazy(() => import("./clientPortal/PortalAudits"));
const PortalPhotos = lazy(() => import("./clientPortal/PortalPhotos"));
const PortalRequestService = lazy(() => import("./clientPortal/PortalRequestService"));
const PortalRequestSent = lazy(() => import("./clientPortal/PortalRequestSent"));
const PortalMyRequests = lazy(() => import("./clientPortal/PortalMyRequests"));
const PortalRequestDetail = lazy(() => import("./clientPortal/PortalRequestDetail"));
const PortalProfile = lazy(() => import("./clientPortal/PortalProfile"));
import AccountantLayout from "./layouts/AccountantLayout";
const AccountantPlaceholder = lazy(() => import("./pages/AccountantPlaceholder"));
const AccountantDashboard = lazy(() => import("./pages/accountant/AccountantDashboard"));
const UploadInvoice = lazy(() => import("./pages/accountant/UploadInvoice"));
const ReviewImport = lazy(() => import("./pages/accountant/ReviewImport"));
const InvoiceList = lazy(() => import("./pages/accountant/InvoiceList"));
const InvoiceDetails = lazy(() => import("./pages/accountant/InvoiceDetails"));
const TaskManagement = lazy(() => import("./pages/accountant/TaskManagement"));
const RecordPayment = lazy(() => import("./pages/accountant/RecordPayment"));
const PaymentTracking = lazy(() => import("./pages/accountant/PaymentTracking"));
const Outstanding = lazy(() => import("./pages/accountant/Outstanding"));
const PaymentList = lazy(() => import("./pages/accountant/PaymentList"));
const CustomerOutstanding = lazy(() => import("./pages/accountant/CustomerOutstanding"));
const CollectionReport = lazy(() => import("./pages/accountant/reports/CollectionReport"));
const SetTargets = lazy(() => import("./pages/accountant/reports/SetTargets"));
const BucketDetails = lazy(() => import("./pages/accountant/reports/BucketDetails"));
const CustomerSummary = lazy(() => import("./pages/accountant/reports/CustomerSummary"));
const TdsSettings = lazy(() => import("./pages/accountant/TdsSettings"));
const FollowUpDetails = lazy(() => import("./pages/accountant/FollowUpDetails"));
const CustomerContactsPage = lazy(() => import("./pages/accountant/CustomerContactsPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const AcceptInvite = lazy(() => import("./pages/AcceptInvite"));
const SiteContactsPage = lazy(() => import("./pages/SiteContactsPage"));
const AdminTickets = lazy(() => import("./pages/AdminTickets"));
const AdminAuditLog = lazy(() => import("./pages/AdminAuditLog"));
const AdminReassignLog = lazy(() => import("./pages/AdminReassignLog"));
// const AdminFeedbackLog = lazy(() => import("./pages/AdminFeedbackLog")); // hidden for now, see the feedback-log route
const ContactsPage = lazy(() => import("./pages/contactsPage"));
const TemporaryWorkerHome = lazy(() => import("./pages/TemporaryWorkerHome"));
const TrackingHistory = lazy(() => import("./pages/TrackingHistory"));
const AdminAnalysis = lazy(() => import("./pages/AdminAnalysis"));
const CompanyDashboard = lazy(() => import("./pages/companyDashboard/CompanyDashboard"));
const AnalysisDataPage = lazy(() => import("./pages/AnalysisDataPage"));
const UpcomingCalendarPage = lazy(() => import("./pages/UpcomingCalendarPage"));
const AdminUserManagement = lazy(() => import("./pages/AdminUserManagement"));
const AdminGroupManagement = lazy(() => import("./pages/AdminGroupManagement"));
const ClientAccounts = lazy(() => import("./pages/clientAccounts/ClientAccounts"));
const ServiceCards = lazy(() => import("./pages/serviceCards/ServiceCards"));
const ServiceRequests = lazy(() => import("./pages/serviceRequests/ServiceRequests"));
const TechnicianReports = lazy(() => import("./pages/reports/TechnicianReports"));
const ReportsHub = lazy(() => import("./pages/reports/ReportsHub"));
const RoleReport = lazy(() => import("./pages/reports/RoleReport"));
const ServiceCoordinatorReport = lazy(() => import("./pages/reports/ServiceCoordinatorReport"));
const FeedbackReport = lazy(() => import("./pages/reports/FeedbackReport"));
const SalesReport = lazy(() => import("./pages/reports/SalesReport"));
const AccountsReport = lazy(() => import("./pages/reports/AccountsReport"));
const BrigadeReport = lazy(() => import("./pages/reports/BrigadeReport"));
const SupervisorReport = lazy(() => import("./pages/reports/SupervisorReport"));
const SupervisorSiteVisitsReport = lazy(() => import("./pages/reports/SupervisorSiteVisitsReport"));
const AdminUserHierarchy = lazy(() => import("./pages/AdminUserHierarchy"));
const AdminDepartments = lazy(() => import("./pages/AdminDepartments"));
const AdminUserActivity = lazy(() => import("./pages/AdminUserActivity"));
import StaffLayout from "./layouts/StaffLayout";
// TaskPro (task management) — self-contained module, see pages/taskpro/
import TaskProLayout from "./pages/taskpro/TaskProLayout";
const TaskDashboard = lazy(() => import("./pages/taskpro/TaskDashboard"));
const TaskList = lazy(() => import("./pages/taskpro/TaskList"));
const TaskDetail = lazy(() => import("./pages/taskpro/TaskDetail"));
const TaskProRequests = lazy(() => import("./pages/taskpro/RescheduleRequests"));
const TaskProReports = lazy(() => import("./pages/taskpro/TaskReports"));
const TaskProProfile = lazy(() => import("./pages/taskpro/TaskProfile"));
const TaskProNotifications = lazy(() => import("./pages/taskpro/Notifications"));
const TaskProFeedback = lazy(() => import("./pages/taskpro/Feedback"));
import { ACCOUNTANT_PANEL_ROLES, TASKPRO_HOME, TASKPRO_ROLES } from "./pages/taskpro/access";
const HelpdeskDesk = lazy(() => import("./helpdesk/HelpdeskDesk"));
import LeadsLayout from "./pages/leads/LeadsLayout";
const LeadsHome = lazy(() => import("./pages/leads/Home"));
const LeadsList = lazy(() => import("./pages/leads/LeadsList"));
const LeadDetail = lazy(() => import("./pages/leads/LeadDetail"));
const ResidentialLeads = lazy(() => import("./pages/leads/ResidentialLeads"));
// Pages that are named exports: load the file on demand and pick the export.
const lazyNamed = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })));
const loadResidential = () => import("./pages/leads/residential");
const ResidentialDashboard = lazyNamed(loadResidential, "ResidentialDashboard");
const ResidentialLeadPage = lazyNamed(loadResidential, "ResidentialLeadPage");
const ResidentialNewLead = lazyNamed(loadResidential, "ResidentialNewLead");
const loadLeadPages = () => import("./pages/leads/Pages");
const FollowUps = lazyNamed(loadLeadPages, "FollowUps");
const LeadFollowUps = lazyNamed(loadLeadPages, "LeadFollowUps");
const Meetings = lazyNamed(loadLeadPages, "Meetings");
const Providers = lazyNamed(loadLeadPages, "Providers");
const SubmitLead = lazyNamed(loadLeadPages, "SubmitLead");
const loadPerformance = () => import("./pages/leads/Performance");
const LeadsPerformance = lazyNamed(loadPerformance, "default");
const LeadsTargets = lazyNamed(loadPerformance, "TargetsPage");
const LeadSources = lazy(() => import("./pages/leads/LeadSources"));
const IndustryTypes = lazy(() => import("./pages/leads/IndustryTypes"));
const ContactDesignations = lazy(() => import("./pages/leads/ContactDesignations"));
const MySignature = lazy(() => import("./pages/leads/MySignature"));
const QuoteMaster = lazy(() => import("./pages/leads/QuoteMaster"));
const TeamVisits = lazy(() => import("./pages/leads/TeamVisits"));
const FieldTracking = lazy(() => import("./pages/leads/FieldTracking"));
const LeadReminders = lazy(() => import("./pages/leads/Reminders"));
import { LEADS_HOME, LEADS_ROLES } from "./pages/leads/access";
const StaffHome = lazy(() => import("./pages/StaffHome"));
const InvoicesPage = lazy(() => import("./pages/InvoicesPage"));
const PaymentsPage = lazy(() => import("./pages/PaymentsPage"));
const TasksPage = lazy(() => import("./pages/TasksPage"));
const AuditsList = lazy(() => import("./pages/audits/AuditsList"));
const AuditDetail = lazy(() => import("./pages/audits/AuditDetail"));
// Brigade Executive module — see pages/brigade/
import BrigadeLayout from "./pages/brigade/BrigadeLayout";
const BrigadeDashboard = lazy(() => import("./pages/brigade/BrigadeDashboard"));
const BrigadeMasters = lazy(() => import("./pages/brigade/BrigadeMasters"));
const BrigadeContacts = lazy(() => import("./pages/brigade/BrigadeContacts"));
const BrigadeLocations = lazy(() => import("./pages/brigade/BrigadeLocations"));
const BrigadeInvoices = lazy(() => import("./pages/brigade/BrigadeInvoices"));
const BrigadeBilling = lazy(() => import("./pages/brigade/BrigadeBilling"));
const BrigadePos = lazy(() => import("./pages/brigade/BrigadePos"));
const BrigadeImport = lazy(() => import("./pages/brigade/BrigadeImport"));
const BrigadeImportFixes = lazy(() => import("./pages/brigade/BrigadeImportFixes"));
const BrigadeNoPo = lazy(() => import("./pages/brigade/BrigadeNoPo"));
const BrigadeHome = lazy(() => import("./pages/brigade/BrigadeHome"));
// Customer Feedback desk + the customer's form — see pages/feedback/
import FeedbackLayout from "./pages/feedback/FeedbackLayout";
const FeedbackCallList = lazy(() => import("./pages/feedback/CallList"));
const FeedbackCallPage = lazy(() => import("./pages/feedback/CallPage"));
const FeedbackTicketList = lazy(() => import("./pages/feedback/TicketList"));
const FeedbackComplaintList = lazy(() => import("./pages/feedback/complaints/ComplaintList"));
const FeedbackComplaintPage = lazy(() => import("./pages/feedback/complaints/ComplaintPage"));
// Technician leave waiting for the Service Coordinator / Operations Manager (supervisor approves in the app).
const FeedbackLeaveList = lazy(() => import("./pages/feedback/leaves/LeaveList"));
const FeedbackLeavePage = lazy(() => import("./pages/feedback/leaves/LeavePage"));
// Refer & Earn: the tab at the bottom of every staff panel's menu (<panel>/refer); admin's list of referrals.
const ReferAndEarn = lazy(() => import("./pages/referrals/ReferAndEarn"));
const ReferralsAdmin = lazy(() => import("./pages/referrals/ReferralsAdmin"));
// Leave for website logins (every staff panel but Technician / Supervisor): up the user hierarchy.
const StaffLeavePage = lazy(() => import("./pages/leave/StaffLeavePage"));
const FeedbackTicketPage = lazy(() => import("./pages/feedback/TicketPage"));
const FeedbackCustomerReport = lazy(() => import("./pages/feedback/CustomerReport"));
const FeedbackAlerts = lazy(() => import("./pages/feedback/Alerts"));
const FeedbackQuestions = lazy(() => import("./pages/feedback/QuestionsMaster"));
const FeedbackIssues = lazy(() => import("./pages/feedback/IssuesMaster"));
import FeedbackTicketsShell from "./pages/feedback/FeedbackTicketsShell";
// Requests: Leaves / Numbers / Others for Service Coordinator and Operations Manager; number requests for everyone else.
const FeedbackRequests = lazy(() => import("./pages/feedback/RequestsPage"));
const FeedbackSchedule = lazy(() => import("./pages/feedback/ScheduleMaster"));
const FeedbackTemplatesSettings = lazy(() => import("./pages/feedback/TemplatesSettings"));
const PublicFeedbackForm = lazy(() => import("./pages/feedback/PublicFeedbackForm"));
const PublicQuotationAccept = lazy(() => import("./pages/leads/PublicQuotationAccept"));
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
      { path: "refer", element: <ReferAndEarn /> }, // Refer & Earn (pages/referrals)
      { path: "leave", element: <StaffLeavePage /> }, // Leave (pages/leave)
      { path: "referrals", element: <ProtectedRoute allowedRoles={["admin"]}><ReferralsAdmin /></ProtectedRoute> }, // every referral (MANAGE_REFERRALS)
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
      { path: "service-cards", element: <ServiceCards /> }, // technicians' monthly signed service cards (review)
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
      // Supervisor site visits (staff app, with GPS): admin (the server checks VIEW_SUPERVISOR_SITE_VISIT too).
      { path: "reports/supervisor-site-visits", element: <ProtectedRoute allowedRoles={["admin"]}><SupervisorSiteVisitsReport /></ProtectedRoute> },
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
      // Reassign Log: every reassign / reschedule, old -> new by name. Admin; admin assistant for its own branch.
      { path: "reassign-log", element: <ProtectedRoute allowedRoles={["admin", "admin_assistant"]}><AdminReassignLog /></ProtectedRoute> },
      { path: "feedback-log", element: <Navigate to="/admin" replace /> }, // Feedback Log hidden for now (page: AdminFeedbackLog)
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
      { path: "refer", element: <ReferAndEarn /> }, // Refer & Earn (pages/referrals)
      { path: "leave", element: <StaffLeavePage /> }, // Leave (pages/leave)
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
      { path: "refer", element: <ReferAndEarn /> }, // Refer & Earn (pages/referrals)
      { path: "leave", element: <StaffLeavePage /> }, // Leave (pages/leave)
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
      { path: "refer", element: <ReferAndEarn /> }, // Refer & Earn (pages/referrals)
      { path: "leave", element: <StaffLeavePage /> }, // Leave (pages/leave)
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
      { path: "refer", element: <ReferAndEarn /> }, // Refer & Earn (pages/referrals)
      { path: "leave", element: <StaffLeavePage /> }, // Leave (pages/leave)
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
      { path: "refer", element: <ReferAndEarn /> }, // Refer & Earn (pages/referrals)
      { path: "leave", element: <StaffLeavePage /> }, // Leave (pages/leave)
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
      { path: "refer", element: <ReferAndEarn /> }, // Refer & Earn (pages/referrals)
      { path: "leave", element: <StaffLeavePage /> }, // Leave (pages/leave)
      { index: true, element: <BillingHome /> },
      // Service Coordinator: the monthly SOS (Accounts read it too). The old coordinator dashboard is gone.
      { path: "coordinator", element: <Navigate to="/billing/sos" replace /> },
      // Accounts: the billing dashboard (one-click generate / issue / download, late alerts).
      { path: "dashboard", element: <BillingAccountsDashboard /> },
      { path: "sos", element: <BillingSosList /> },
      // Service Coordinator: their own report (SOS, service start / stop) with Excel download.
      { path: "my-report", element: <ServiceCoordinatorReport mine /> },
      // Service Coordinator: technicians' service cards, the same review page as the admin panel (own branch).
      { path: "service-cards", element: <ServiceCards /> },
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
      { path: "refer", element: <ReferAndEarn /> }, // Refer & Earn (pages/referrals)
      { path: "leave", element: <StaffLeavePage /> }, // Leave (pages/leave)
      { index: true, element: <FeedbackCallList /> },
      { path: "calls/:id", element: <FeedbackCallPage /> },
      { path: "tickets", element: <FeedbackTicketList /> },
      { path: "tickets/:id", element: <FeedbackTicketPage /> },
      { path: "complaints", element: <FeedbackComplaintList /> },
      { path: "complaints/:id", element: <FeedbackComplaintPage /> },
      { path: "leaves", element: <FeedbackLeaveList /> },
      { path: "leaves/:id", element: <FeedbackLeavePage /> },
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
