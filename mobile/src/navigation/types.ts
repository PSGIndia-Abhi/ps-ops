import type { NavigatorScreenParams } from '@react-navigation/native';
import type { AuditsStackParamList } from '../audits/AuditsNavigator';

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
  /** The role's tabs; a screen may be named to open a technician or supervisor tab, e.g. { screen: 'Performance' }. */
  Tabs: NavigatorScreenParams<TechnicianTabParamList> | NavigatorScreenParams<SupervisorTabParamList> | undefined;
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
  /** month: open the upload form for it. show: only filter the list to it. */
  ServiceCards: { month?: string; show?: string } | undefined;
  /** Every staff login's More: refer someone for work (app-only form for now - see staffForms/). */
  StaffEmployeeReference: undefined;
  /** Every staff login's More: bring a new customer (app-only form for now - see staffForms/). */
  StaffNewLead: undefined;
  /** Supervisor: the team's monthly service cards, and one card's review (Approve / Reject). */
  TeamCards: undefined;
  TeamCardReview: { cardId: string };
  /** Supervisor: team visits waiting for approval (Approve / Send back). */
  Approvals: undefined;
  /** Supervisor site visits: pick a technician's service and punch in; the open visit; history. */
  SiteVisitStart: undefined;
  SiteVisit: { visitId: string; justStarted?: boolean };
  MySiteVisits: undefined;
  /** Supervisor: own past shifts with hours worked, a month at a time. */
  MyShifts: undefined;
  SiteVisitDetail: { visitId: string; justClosed?: boolean };
  /** Technician leave: own requests (`sent` = one was just sent) and the form; the supervisor's list; one request. */
  MyLeave: { sent?: boolean } | undefined;
  ApplyLeave: undefined;
  LeaveRequests: undefined;
  LeaveRequest: { leaveId: string };
  /** Staff leave up the reporting line (every other staff login): mine + my team's (`sentTo` = one was just sent), the form, one request. */
  StaffLeave: { sentTo?: string } | undefined;
  StaffLeaveApply: undefined;
  StaffLeaveRequest: { leaveId: string };
  /** Complaints from site visits: the supervisor's own, or the branch's for the operations team; and one complaint. */
  Complaints: undefined;
  Complaint: { complaintId: string };
  /** Feedback on one technician: the supervisor gives it, the operations team reads it; and every technician's average (operations team). */
  TechnicianFeedback: { technicianId: string; name: string };
  FeedbackSummary: undefined;
  /** Refer & Earn (technician / supervisor, from More): the choices + own referrals (`sent` = one was just sent), and the two forms. */
  ReferEarn: { sent?: 'employee' | 'business' } | undefined;
  ReferEmployee: undefined;
  ReferBusiness: undefined;
};

/** The Jobs tab's filters, opened from the counts on the supervisor's Home. Their rules: utils/supervisorJobs.ts. */
export type JobsListFilter = 'all' | 'inProgress' | 'completed' | 'notStarted' | 'today' | 'overdue';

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
  Audits: NavigatorScreenParams<AuditsStackParamList> | undefined;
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
