import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  FiArrowLeft,
  FiArrowRight,
  FiBarChart2,
  FiBriefcase,
  FiBell,
  FiInbox,
  FiCalendar,
  FiCheckCircle,
  FiCheckSquare,
  FiChevronDown,
  FiClipboard,
  FiFileText,
  FiGrid,
  FiList,
  FiLogOut,
  FiMenu,
  FiMessageSquare,
  FiPlus,
  FiSearch,
  FiUsers,
  FiAlertCircle,
  FiUser,
  FiRefreshCw,
  FiStar,
} from "react-icons/fi";
import { ACCOUNTANT_PANEL_ROLES, LEAD_MANAGER_ROLES, LEAD_ROLES, TASKPRO_HOME } from "./access";
import { FEEDBACK_ROLE } from "./Feedback";
import { FEEDBACK_HOME } from "../feedback/access";
import { BILLING_HOME, canOpenBilling } from "../billing/access";
import { TICKET_PERMISSIONS, useFeedbackPermissions, useFeedbackSwitchCount, useFeedbackTicketCount } from "../feedback/useHasFeedbackAccess";
import { useUnseenCounts } from "../feedback/unseenCounts";
import NewTaskModal from "./NewTaskModal";
import ToastProvider from "./ToastProvider";
import TaskReminderAlerts from "./TaskReminderAlerts";
import { countsFor } from "./selectors";
import { refreshNotifications, useIncomingRequests, useNotifications, useTaskStore } from "./tasksApi";
import { MarkAllRead, NotificationRow } from "./Notifications";
import ViewerProvider from "./ViewerProvider";
import { useViewer } from "./viewerContext";
import { Avatar } from "./ui";
import { isHelpdeskAgentRole, useHelpdeskSummary } from "../../helpdesk/helpdeskHooks";
import { FiLifeBuoy } from "react-icons/fi";
import "./taskpro.css";
import { showRole } from "../../utils/roleDisplay";

const NAV = [
  { label: "Dashboard", to: TASKPRO_HOME, icon: FiGrid, end: true },
  // Task lists first (All, My, Team), then the status views (Upcoming, Overdue, Completed), then Requests.
  { label: "All Tasks", to: `${TASKPRO_HOME}/all-tasks`, icon: FiList },
  { label: "My Tasks", to: `${TASKPRO_HOME}/my-tasks`, icon: FiClipboard },
  // Only for people who manage someone (or admin) — see showNavItem below.
  { label: "Team Tasks", to: `${TASKPRO_HOME}/team-tasks`, icon: FiUsers, needsTeam: true },
  { label: "Upcoming", to: `${TASKPRO_HOME}/upcoming`, icon: FiCalendar },
  { label: "Overdue", to: `${TASKPRO_HOME}/overdue`, icon: FiAlertCircle, badge: "overdue" },
  { label: "Completed", to: `${TASKPRO_HOME}/completed`, icon: FiCheckCircle },
  { label: "Requests", to: `${TASKPRO_HOME}/requests`, icon: FiRefreshCw, badge: "requests" },
  // Customer Feedback tickets, for anyone whose feedback permissions include tickets (see showNavItem).
  { label: "Tickets", to: `${TASKPRO_HOME}/tickets`, icon: FiInbox, feedbackTickets: true },
  { divider: true },
  { label: "Reports", to: `${TASKPRO_HOME}/reports`, icon: FiBarChart2 },
  // The Managing Director's private notes on their team - see showNavItem below.
  { label: "Feedback", to: `${TASKPRO_HOME}/feedback`, icon: FiStar, mdOnly: true },
  { divider: true },
  { label: "My Profile", to: `${TASKPRO_HOME}/profile`, icon: FiUser },
];

function useOutsideClose(ref, onClose) {
  useEffect(() => {
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [ref, onClose]);
}

function useIsMobile(breakpoint = 900) {
  const [mobile, setMobile] = useState(() => window.innerWidth <= breakpoint);
  useEffect(() => {
    const on = () => setMobile(window.innerWidth <= breakpoint);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [breakpoint]);
  return mobile;
}

/** "New task" button + its panel. Kept separate so opening/closing the
 *  panel only re-renders this, not the whole shell behind it. */
function NewTaskButton() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="tp-btn primary tp-new" onClick={() => setOpen(true)}>
        <FiPlus /> <span>New task</span>
      </button>
      {open && <NewTaskModal onClose={() => setOpen(false)} onCreated={(task) => navigate(`${TASKPRO_HOME}/tasks/${task.id}`)} />}
    </>
  );
}

function TaskProShell() {
  // Customer Feedback: desk users get a link to the Feedback Desk; everyone who works tickets (desk
  // users too, and a department's team such as Accounts, an assigned supervisor / salesperson) gets
  // "Tickets" here as well.
  const { permissions: feedbackPerms, ticketsOnly } = useFeedbackPermissions();
  const hasFeedback = feedbackPerms.length > 0 && !ticketsOnly;
  // The Accounts department works feedback tickets too: the "Customer Feedback" switch shows for them
  // even when they only have ticket permissions (the desk opens on their tickets).
  const ACCOUNTS_ROLES = ["Accounts Head", "Accounts Executive"];
  const showFeedbackLink = hasFeedback || (feedbackPerms.length > 0 && ACCOUNTS_ROLES.includes(localStorage.getItem("role")));
  const showTickets = feedbackPerms.some((p) => TICKET_PERMISSIONS.includes(p));
  const navigate = useNavigate();
  const location = useLocation();
  // Open tickets waiting for them: the number on "Tickets" (reloaded on each page change).
  const ticketCount = useFeedbackTicketCount(showTickets, location.pathname);
  // What waits in the Feedback Desk: the number on the "Customer Feedback" switch.
  const feedbackCount = useFeedbackSwitchCount(hasFeedback, location.pathname);
  const viewer = useViewer();
  // The switch's number clears once clicked; only new ones show after (see unseenCounts).
  const { unseen, markSeen } = useUnseenCounts(viewer.id ? `${viewer.id}.taskpro` : null, { feedback: feedbackCount, tickets: ticketCount });
  // Being on Tickets counts as opening it (also when reached from a link, not the menu).
  const onTickets = location.pathname.startsWith(`${TASKPRO_HOME}/tickets`);
  const unseenTickets = unseen("tickets");
  useEffect(() => {
    if (onTickets && unseenTickets > 0) markSeen("tickets");
  });
  // Helpdesk desk: technical team only; the badge counts tickets with new messages for them.
  const isHelpdeskAgent = isHelpdeskAgentRole(localStorage.getItem("role"));
  const helpdesk = useHelpdeskSummary(isHelpdeskAgent, location.pathname);
  const { tasks, ready } = useTaskStore();
  const isMobile = useIsMobile();

  // The content area is the scroller (see .tp-root / .tp-main in the CSS);
  // start each page at the top.
  const mainRef = useRef(null);
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [location.pathname]);

  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [query, setQuery] = useState("");
  const [bellOpen, setBellOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);

  const searchRef = useRef(null);
  const bellRef = useRef(null);
  const userRef = useRef(null);
  useOutsideClose(bellRef, () => setBellOpen(false));
  useOutsideClose(userRef, () => setUserOpen(false));

  // "/" jumps to search, like most task tools.
  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName;
      if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const { incoming: requests } = useIncomingRequests();
  const counts = useMemo(() => ({ ...countsFor(tasks, viewer.id), requests: requests.length }), [tasks, viewer.id, requests.length]);

  // Notifications: what other people did that concerns me (activity feed).
  // The bell previews the latest few and counts the unread ones; opening one
  // marks it read, "Mark all read" clears the count. The page has 30 days.
  const { items: events, unread, isUnread } = useNotifications();
  const BELL_ROWS = 8;
  function toggleBell() {
    if (!bellOpen) refreshNotifications();
    setBellOpen((o) => !o);
  }
  const openAll = () => {
    setBellOpen(false);
    navigate(`${TASKPRO_HOME}/notifications`);
  };

  function submitSearch(e) {
    e.preventDefault();
    const q = query.trim();
    // A task ID (as shown on the task page, e.g. 93751632) that matches
    // exactly one task opens it straight away.
    const idLike = q.replace(/^#/, "").toLowerCase();
    if (/^[0-9a-f-]{6,36}$/.test(idLike)) {
      const hits = tasks.filter((t) => t.id.startsWith(idLike));
      if (hits.length === 1) {
        navigate(`${TASKPRO_HOME}/tasks/${hits[0].id}`);
        setQuery("");
        setDrawer(false);
        return;
      }
    }
    navigate(`${TASKPRO_HOME}/all-tasks${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    setDrawer(false);
  }

  function logout() {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    navigate("/login");
  }

  // Team Tasks is pointless for someone nobody reports to. Hidden until the
  // team has loaded, so it never flashes up and disappears.
  const showNavItem = (item) =>
    item.feedbackTickets ? showTickets : !item.needsTeam || (viewer.ready && (viewer.isAdmin || viewer.team.length > 0));

  const toggleMenu = () => (isMobile ? setDrawer((d) => !d) : setCollapsed((c) => !c));
  const name = viewer.name;

  return (
    <div className={`tp-root ${collapsed && !isMobile ? "collapsed" : ""} ${drawer ? "drawer-open" : ""}`}>
      <ToastProvider>
        {isMobile && <div className="tp-scrim" onClick={() => setDrawer(false)} />}

        <aside className="tp-sidebar">
          <div className="tp-brand">
            <span className="tp-brand-mark">
              <FiCheckSquare />
            </span>
            <span className="tp-brand-text">
              <strong>BestServe</strong>
              <small>Task Management</small>
            </span>
          </div>

          <nav className="tp-nav">
            {NAV.filter(showNavItem).map((item, i) =>
              item.divider ? (
                <hr key={`d${i}`} className="tp-nav-divider" />
              ) : (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `tp-nav-item ${isActive ? "active" : ""}`}
                  onClick={() => setDrawer(false)}
                  title={collapsed ? item.label : undefined}
                >
                  <item.icon className="tp-nav-icon" />
                  <span className="tp-nav-label">{item.label}</span>
                  {item.badge && ready && counts[item.badge] > 0 && <span className="tp-nav-badge">{counts[item.badge]}</span>}
                  {item.feedbackTickets && unseenTickets > 0 && <span className="tp-nav-badge">{unseenTickets}</span>}
                </NavLink>
              ),
            )}
            {isHelpdeskAgent && (
              <NavLink
                to={`${TASKPRO_HOME}/helpdesk`}
                className={({ isActive }) => `tp-nav-item ${isActive ? "active" : ""}`}
                onClick={() => setDrawer(false)}
                title={collapsed ? "Helpdesk" : undefined}
              >
                <FiLifeBuoy className="tp-nav-icon" />
                <span className="tp-nav-label">Helpdesk</span>
                {(helpdesk?.unread || helpdesk?.unassigned) > 0 && (
                  <span className="tp-nav-badge">{Math.max(helpdesk.unread, helpdesk.unassigned)}</span>
                )}
              </NavLink>
            )}
          </nav>

          {/* Lead staff come here from Lead Management, so they get a way back without logging in again. */}
          {/* Managing Director / Personal Assistant also work Lead Management, as a sales manager. */}
          {LEAD_MANAGER_ROLES.includes(localStorage.getItem("role")) && (
            <button type="button" className="tp-nav-item" onClick={() => navigate("/leads")} title={collapsed ? "Lead Management" : undefined}>
              <FiBriefcase className="tp-nav-icon" />
              <span className="tp-nav-label">Lead Management</span>
            </button>
          )}
          {LEAD_ROLES.includes(localStorage.getItem("role")) && (
            <button type="button" className="tp-nav-item" onClick={() => navigate("/leads")} title={collapsed ? "Lead Management" : undefined}>
              <FiArrowLeft className="tp-nav-icon" />
              <span className="tp-nav-label">Lead Management</span>
            </button>
          )}
          {/* The Collection Executive comes here from the Accountant Panel: the same way back. */}
          {ACCOUNTANT_PANEL_ROLES.includes(localStorage.getItem("role")) && (
            <button type="button" className="tp-nav-item" onClick={() => navigate("/accountant")} title={collapsed ? "Accountant Panel" : undefined}>
              <FiArrowLeft className="tp-nav-icon" />
              <span className="tp-nav-label">Accountant Panel</span>
            </button>
          )}
          {/* Accounts Head / Accounts Executive (Billing) and the Service Coordinator (Service Plans). */}
          {canOpenBilling(localStorage.getItem("role")) && (
            <button type="button" className="tp-nav-item" onClick={() => navigate(BILLING_HOME)} title={collapsed ? "Billing" : undefined}>
              <FiFileText className="tp-nav-icon" />
              <span className="tp-nav-label">{localStorage.getItem("role") === "Service Coordinator" ? "Service Plans" : "Billing"}</span>
            </button>
          )}
          {/* Roles that admin gave a Customer Feedback permission (e.g. Operations Manager) open the desk here. */}
          {showFeedbackLink && (
            <button
              type="button"
              className="tp-nav-item"
              onClick={() => {
                markSeen("feedback");
                navigate(FEEDBACK_HOME);
              }}
              title={collapsed ? "Customer Feedback" : undefined}
            >
              <FiMessageSquare className="tp-nav-icon" />
              <span className="tp-nav-label">Customer Feedback</span>
              {unseen("feedback") > 0 && <span className="tp-nav-badge">{unseen("feedback")}</span>}
            </button>
          )}
          <button type="button" className="tp-nav-item tp-exit" onClick={logout} title="Log out">
            <FiLogOut className="tp-nav-icon" />
            <span className="tp-nav-label">Log out</span>
          </button>
        </aside>

        <div className="tp-main" ref={mainRef}>
          <header className="tp-topbar">
            <button type="button" className="tp-icon-btn" onClick={toggleMenu} aria-label="Toggle menu">
              <FiMenu />
            </button>

            <form className="tp-search" onSubmit={submitSearch} role="search">
              <FiSearch />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by title, person, department or task ID…"
                aria-label="Search tasks"
              />
              <kbd>/</kbd>
            </form>

            <NewTaskButton />

            <div className="tp-pop-root" ref={bellRef}>
              <button type="button" className="tp-icon-btn tp-bell" onClick={toggleBell} aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
                <FiBell />
                {unread > 0 && <span className="tp-bell-badge">{unread > 9 ? "9+" : unread}</span>}
              </button>
              {bellOpen && (
                <div className="tp-popover tp-bell-pop">
                  <div className="tp-pop-head">
                    <span>Notifications</span>
                    {unread > 0 && <em>{unread} unread</em>}
                    <MarkAllRead unread={unread} />
                  </div>

                  {events.length === 0 && (
                    <div className="tp-pop-empty">
                      <span className="tp-pop-empty-icon">
                        <FiCheckCircle />
                      </span>
                      <strong>No notifications yet</strong>
                      <small>You'll hear here when someone assigns you a task, updates one you gave out, or comments.</small>
                    </div>
                  )}

                  {events.slice(0, BELL_ROWS).map((e) => (
                    <NotificationRow key={e.id} e={e} unread={isUnread(e)} compact onOpen={() => setBellOpen(false)} />
                  ))}

                  {events.length > 0 && (
                    <button type="button" className="tp-pop-footer" onClick={openAll}>
                      View all notifications <FiArrowRight />
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="tp-pop-root" ref={userRef}>
              <button type="button" className="tp-user" onClick={() => setUserOpen((o) => !o)} aria-expanded={userOpen}>
                <Avatar name={name} size={36} />
                <span className="tp-user-text">
                  <strong>{name}</strong>
                  <small>{showRole(viewer.role)}</small>
                </span>
                <FiChevronDown className={`tp-user-caret ${userOpen ? "open" : ""}`} />
              </button>
              {userOpen && (
                <div className="tp-popover tp-user-pop">
                  {/* Switch app: people with Customer Feedback (e.g. the Operations / Accounts team). */}
                  {hasFeedback && (
                    <button
                      type="button"
                      className="tp-pop-row"
                      onClick={() => {
                        setUserOpen(false);
                        navigate(FEEDBACK_HOME);
                      }}
                    >
                      <FiMessageSquare />
                      <span>Switch to Customer Feedback</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="tp-pop-row"
                    onClick={() => {
                      setUserOpen(false);
                      navigate(`${TASKPRO_HOME}/profile`);
                    }}
                  >
                    <FiUser />
                    <span>My profile</span>
                  </button>
                  <button type="button" className="tp-pop-row danger" onClick={logout}>
                    <FiLogOut />
                    <span>Log out</span>
                  </button>
                </div>
              )}
            </div>
          </header>

          <main className="tp-content">
            <div key={location.pathname} className="tp-page">
              <Outlet />
              {/* pop-ups for task reminders that have just come due (assignee only) */}
              <TaskReminderAlerts />
            </div>
          </main>
        </div>

      </ToastProvider>
    </div>
  );
}

export default function TaskProLayout() {
  return (
    <ViewerProvider>
      <TaskProShell />
    </ViewerProvider>
  );
}
