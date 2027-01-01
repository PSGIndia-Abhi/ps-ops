import { FiBriefcase, FiCalendar, FiCheckSquare, FiDollarSign, FiFileText, FiGift, FiGrid, FiHome, FiMessageSquare, FiTool, FiUsers } from "react-icons/fi";
import { ACCOUNTANT_PANEL_ROLES, TASKPRO_HOME, TASKPRO_ROLES } from "../pages/taskpro/access";
import { LEADS_HOME, LEADS_ROLES } from "../pages/leads/access";
import { BILLING_HOME, BILLING_ROLES } from "../pages/billing/access";
import { FEEDBACK_HOME } from "../pages/feedback/access";
import { useFeedbackPermissions } from "../pages/feedback/useHasFeedbackAccess";

// The staff website's areas, and who may open each one - the same rules as the route guards in
// router.jsx. Every area's sidebar lists, at its bottom, the OTHER areas the signed-in user can open
// (useAreaSwitches), so someone with four areas always sees the other three wherever they are.
// Only what the UI shows: the backend checks every call again.

// Accounts work feedback tickets too: the desk opens for them even with ticket-only permissions.
const ACCOUNTS_ROLES = ["Accounts Head", "Accounts Executive"];

const AREAS = [
  { key: "admin", label: "Admin Panel", path: "/admin", Icon: FiGrid, roles: ["admin", "branch_admin", "admin_assistant"] },
  { key: "taskpro", label: "Task Management", path: TASKPRO_HOME, Icon: FiCheckSquare, roles: TASKPRO_ROLES },
  { key: "leads", label: "Lead Management", path: LEADS_HOME, Icon: FiBriefcase, roles: LEADS_ROLES },
  { key: "accountant", label: "Accountant Panel", path: "/accountant", Icon: FiDollarSign, roles: ACCOUNTANT_PANEL_ROLES },
  { key: "billing", label: "Billing", path: BILLING_HOME, Icon: FiFileText, roles: BILLING_ROLES },
  { key: "feedback", label: "Customer Feedback", path: FEEDBACK_HOME, Icon: FiMessageSquare, feedback: true },
  { key: "supervisor", label: "Supervisor Panel", path: "/supervisor", Icon: FiUsers, roles: ["supervisor"] },
  { key: "technician", label: "Technician Panel", path: "/technician", Icon: FiTool, roles: ["technician"] },
  { key: "brigade", label: "Brigade Panel", path: "/brigade", Icon: FiHome, roles: ["brigade_executive"] },
];

// Refer & Earn (pages/referrals/ReferAndEarn.jsx) opens inside the panel the user is in: <panel>/refer.
// Every panel's router entry has a "refer" child for it.
// Not in the Technician and Supervisor panels: those logins use the mobile app, which has its own Refer & Earn.
const NO_REFER_PANELS = ["technician", "supervisor"];
const PANEL_HOME = { ...Object.fromEntries(AREAS.map((a) => [a.key, a.path])), staff: "/staff" };
const NO_REFER = ["client", "temporary_worker"];

/**
 * The areas the signed-in user can open, except `current` (the area they are in), in a fixed order.
 * Each: { key, label, path, Icon }. Customer Feedback is opened by permission (GET /api/feedback/me),
 * so it joins the list once that has loaded.
 */
export function useAreaSwitches(current) {
  const role = localStorage.getItem("role") || "";
  const { permissions, ticketsOnly } = useFeedbackPermissions();
  const feedbackOk = role === "admin" || (permissions.length > 0 && (!ticketsOnly || ACCOUNTS_ROLES.includes(role)));
  const areas = AREAS.filter((a) => a.key !== current && (a.feedback ? feedbackOk : a.roles.includes(role))).map((a) => ({
    key: a.key,
    // The Service Coordinator's part of Billing is the service plans.
    label: a.key === "billing" && role === "Service Coordinator" ? "Service Plans" : a.label,
    path: a.path,
    Icon: a.Icon,
  }));
  // First of the bottom links in every staff panel: Leave (pages/leave/StaffLeavePage.jsx - apply, and
  // approve my team's up the user hierarchy) and Refer & Earn, both in this panel (<panel>/leave, /refer).
  // Technicians and supervisors have both in the app instead.
  const home = PANEL_HOME[current];
  if (!home || NO_REFER.includes(role) || NO_REFER_PANELS.includes(current)) return areas;
  if (["technician", "supervisor"].includes(role)) return areas;
  return [
    { key: "leave", label: "Leave", path: `${home}/leave`, Icon: FiCalendar },
    { key: "refer", label: "Refer & Earn", path: `${home}/refer`, Icon: FiGift },
    ...areas,
  ];
}
