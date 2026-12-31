import type { NavigatorScreenParams } from '@react-navigation/native';

export type RootStackParamList = {
  Login: undefined;
  ForgotPassword: undefined;
};

/**
 * The outer stack mounted once a user is signed in. `Tabs` renders whichever
 * role's bottom-tab navigator applies (see RoleTabs) - `JobDetail` and
 * `TeamOverview` sit above it so any tab can push into them without each
 * role needing its own parallel stack.
 */
export type AuthenticatedStackParamList = {
  /** The role's tabs; a screen may be named to open a technician tab, e.g. { screen: 'Performance' }. */
  Tabs: NavigatorScreenParams<TechnicianTabParamList> | undefined;
  JobDetail: { jobId: string };
  TeamOverview: undefined;
  Companies: undefined;
  CompanyDetail: { companyId: string; companyName: string };
  Groups: undefined;
  BookingDetail: { bookingId: string };
  CreateBooking: undefined;
  Notifications: undefined;
  /** Reached from AppHeader's avatar - identity/contact info, own screen (no longer the "More" tab). */
  Profile: undefined;
  ChangePassword: undefined;
  /** Help & Support (helpdesk/) - reachable from every app's Profile / More screen. `from` = where it was opened (sent with a new ticket). */
  Helpdesk: { from?: string } | undefined;
  HelpdeskNew: { from?: string } | undefined;
  /** `justRaised` = the new ticket's code, to confirm it was raised. */
  HelpdeskTicket: { ticketId: string; justRaised?: string };
  /** The technical team's queue (Technical Lead / Team only). */
  HelpdeskDesk: undefined;
  /** Customer Feedback tickets as a page, opened from "More" (supervisor). */
  FeedbackTickets: undefined;
  /** Technician's level / badges (also the Performance bottom tab). */
  MyPerformance: undefined;
  /** Technician's monthly signed service cards, opened from More. `month` = YYYY-MM to open on. */
  ServiceCards: { month?: string } | undefined;
  /** Every staff login's More: refer someone for work (app-only form for now - see staffForms/). */
  StaffEmployeeReference: undefined;
  /** Every staff login's More: bring a new customer (app-only form for now - see staffForms/). */
  StaffNewLead: undefined;
  /** Supervisor: the team's monthly service cards, and one card's review (Approve / Reject). */
  TeamCards: undefined;
  TeamCardReview: { cardId: string };
  /** Supervisor: team visits waiting for approval (Approve / Send back). */
  Approvals: undefined;
  /** Supervisor site visits: pick a site / today's team job and punch in; the open visit; history. */
  SiteVisitStart: undefined;
  SiteVisit: { visitId: string; justStarted?: boolean };
  MySiteVisits: undefined;
  SiteVisitDetail: { visitId: string; justClosed?: boolean };
};

/**
 * Client-side-only status buckets for the Jobs list drill-down (Supervisor
 * Home's stat cards) - each mirrors the exact definition
 * GET /api/dashboard/summary's SQL already uses (backend/src/routes/
 * dashboard.routes.js), so a card's count and its filtered list always agree:
 *  - 'inProgress' -> status = 'IN_PROGRESS'
 *  - 'completed'  -> status = 'COMPLETED'
 *  - 'created'    -> status = 'CREATED' ("pending work")
 *  - 'overdue'    -> due_date < today AND status NOT IN (COMPLETED, CANCELED)
 */
export type JobsListFilter = 'all' | 'inProgress' | 'completed' | 'created' | 'overdue';

export type AdminTabParamList = {
  Home: undefined;
  Jobs: { filter?: JobsListFilter } | undefined;
  Bookings: undefined;
  More: undefined;
};

export type SupervisorTabParamList = {
  /** Customer Feedback tickets (a department's team, assigned supervisors / salespeople). */
  FeedbackTickets: undefined;
  Home: undefined;
  Jobs: { filter?: JobsListFilter } | undefined;
  Team: undefined;
  /** Site Audits (audits/AuditsNavigator) - its own stack inside the tab. */
  Audits: undefined;
  More: undefined;
};

/**
 * The technician work-queue's filter, covering both the visible
 * Today/Pending/Tomorrow/More tabs (section 2/3 of the work-queue phase) and
 * the Home stat-card drill-downs (section 4) - 'pendingToday'/'inProgress'
 * aren't shown as their own top-level tab (they're what "Pending today" and
 * "In progress" on Home mean specifically: today's work by status), while
 * 'pending' mirrors the web app's own "Pending" tab definition (overdue
 * backlog, not "not started yet" - see utils/date.ts's isBeforeToday doc
 * comment). 'all'/'completed' live under the "More" pill.
 */
export type TechnicianWorkQueueFilter =
  | 'today'
  | 'pending'
  | 'tomorrow'
  | 'inProgress'
  | 'pendingToday'
  | 'completed'
  | 'all';

export type TechnicianTabParamList = {
  Home: undefined;
  /** Defaults to 'today' when absent (see MyJobsScreen) - reused for both the bottom tab and every Home stat-card drill-down rather than creating separate screens. */
  MyJobs: { filter?: TechnicianWorkQueueFilter } | undefined;
  /** Start / end the working day (GET|POST /api/shifts/*). Replaced the old "Schedule" tab - tomorrow's jobs are still one tap away on the "Tomorrow" tile inside My Jobs. */
  Shift: undefined;
  /** Level, badges and progress (Service cards moved to More). */
  Performance: undefined;
  More: undefined;
};
