import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FiClipboard, FiLogOut } from "react-icons/fi";
import logo from "../../assets/logo.png";
import useMe from "../../hooks/useMe";
import UserMenu from "../../components/UserMenu";
import NotificationsMenu from "../../components/NotificationsMenu";
import { complaintRequest } from "./complaints/complaintApi";
import { LEAVE_ROLES, isRequestDeskRole, leaveRequest } from "./leaves/leaveApi";
import { deptRequest } from "./deptRequestApi";
import { DEPT_REQUESTS_ON } from "./RequestsPage";
import { FEEDBACK_HOME } from "./access";
import { useAreaSwitches } from "../../components/areaSwitch";
import { getBadges, getDepartments, getMyAccess, getSchedules } from "./feedbackApi";
import { taskSwitchCount } from "../taskpro/tasksApi";
import { useUnseenCounts } from "./unseenCounts";
import { BILLING_HOME } from "../billing/access";
import { FeedbackContext } from "./feedbackContext";
import { ErrorBox, Loading } from "./ui";
import { useLeaveWaiting } from "../leave/useLeaveWaiting";
import "./feedback.css";

// Customer Feedback desk. Same shell classes as the admin panel; the sidebar shows only the
// screens the user's FEEDBACK_* permissions allow (from GET /api/feedback/me).
const DESK = ["FEEDBACK_VIEW", "FEEDBACK_MANAGE", "FEEDBACK_ADMIN"];
// A department member (Operations / Accounts team, FEEDBACK_DEPT only) works their tickets only.
const WORKERS = ["FEEDBACK_COLLECT", ...DESK];
const NAV = [
  { path: FEEDBACK_HOME, label: "Home page", exact: true, match: [`${FEEDBACK_HOME}/calls`], needs: WORKERS },
  // FEEDBACK_ASSIGNED: a supervisor / salesperson with a ticket's next step assigned to them.
  { path: `${FEEDBACK_HOME}/tickets`, label: "Tickets", needs: [...WORKERS, "FEEDBACK_DEPT", "FEEDBACK_ASSIGNED"], badge: "open_tickets" },
  // Wrong numbers: collectors ask, service coordinators (and desk managers) add the right number.
  { path: `${FEEDBACK_HOME}/requests`, label: "Requests", needs: [...WORKERS, "FEEDBACK_ISSUES", "FEEDBACK_SCHEDULE"], badge: "open_requests" },
  { path: `${FEEDBACK_HOME}/report`, label: "Customer report", needs: DESK },
  // A feedback collector's own calls and tickets for a month, with Excel download.
  { path: `${FEEDBACK_HOME}/my-report`, label: "My report", needs: ["FEEDBACK_COLLECT"] },
  // Ended call schedules to schedule again or close; the number stays until each one is dealt with.
  { path: `${FEEDBACK_HOME}/alerts`, label: "Alerts", needs: ["FEEDBACK_ADMIN", "FEEDBACK_SCHEDULE"], alerts: true },
  { group: "MASTERS", needs: ["FEEDBACK_ADMIN", "FEEDBACK_ISSUES", "FEEDBACK_SCHEDULE"] },
  // Which customers / sites get calls, and how often: admin, service coordinators, operations managers.
  { path: `${FEEDBACK_HOME}/schedule`, label: "Call schedule", needs: ["FEEDBACK_ADMIN", "FEEDBACK_SCHEDULE"] },
  { path: `${FEEDBACK_HOME}/questions`, label: "Questions", needs: ["FEEDBACK_ADMIN"] },
  { path: `${FEEDBACK_HOME}/issues`, label: "Issues", needs: ["FEEDBACK_ADMIN", "FEEDBACK_ISSUES"] },
  { path: `${FEEDBACK_HOME}/settings`, label: "Templates & settings", needs: ["FEEDBACK_ADMIN"] },
];

export default function FeedbackLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useMe();
  const role = localStorage.getItem("role");
  // The other areas this user can open, at the bottom of the menu (components/areaSwitch.js).
  const switches = useAreaSwitches("feedback");

  const [access, setAccess] = useState(null);
  const [departmentList, setDepartmentList] = useState([]);
  const [error, setError] = useState("");
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [menuOpen, setMenuOpen] = useState(false);

  const load = useCallback(() => {
    getMyAccess()
      .then((a) => {
        setAccess(a);
        setError("");
      })
      .catch((err) => setError(err.status === 403 ? "Your account has no access to Customer Feedback. Ask an admin to give your role a FEEDBACK permission." : err.message));
  }, []);

  useEffect(load, [load]);
  const loadDepartments = useCallback(() => {
    getDepartments()
      .then((d) => setDepartmentList(d.departments || []))
      .catch(() => {});
  }, []);
  useEffect(loadDepartments, [loadDepartments]);
  // The numbers on the menu (Requests waiting), reloaded on each page and every minute.
  const [badges, setBadges] = useState({});
  const [endedSchedules, setEndedSchedules] = useState(0); // the Alerts count
  const seesAlerts = Boolean(access) && ["FEEDBACK_ADMIN", "FEEDBACK_SCHEDULE"].some((p) => (access.permissions || []).includes(p));
  const loadBadges = useCallback(() => {
    getBadges()
      .then(setBadges)
      .catch(() => {});
    if (seesAlerts) {
      getSchedules()
        .then((d) => setEndedSchedules((d.schedules || []).filter((x) => x.ended).length))
        .catch(() => {});
    }
  }, [seesAlerts]);
  useEffect(() => {
    if (!access) return undefined;
    loadBadges();
    const timer = setInterval(loadBadges, 60000);
    return () => clearInterval(timer);
  }, [access, loadBadges, location.pathname]);

  // Complaints menu: shown when /api/complaint-desk lets this user in; the number = open complaints.
  const [complaintDesk, setComplaintDesk] = useState(null);
  useEffect(() => {
    if (!access) return undefined;
    let live = true;
    const load = () =>
      complaintRequest("/me")
        .then((d) => live && setComplaintDesk(d))
        .catch(() => live && setComplaintDesk({ allowed: false }));
    load();
    const timer = setInterval(load, 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [access, location.pathname]);

  // The number on the Leave link at the bottom.
  const leaveWaiting = useLeaveWaiting();

  // Leave requests menu (admin; the Service Coordinator / Operations Manager have it on the Leave page): all pending.
  // The login role is the real role name; access.role is the data-scope role.
  const leaveApprover = [role, access?.role].some((r) => LEAVE_ROLES.includes(r));
  const [leavePending, setLeavePending] = useState(0);
  useEffect(() => {
    if (!access || !leaveApprover) return undefined;
    let live = true;
    const load = () =>
      leaveRequest("/count")
        .then((d) => live && setLeavePending(Number(d?.pending) || 0))
        .catch(() => {});
    load();
    const timer = setInterval(load, 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [access, leaveApprover, location.pathname]);

  // Department requests waiting for my departments (Requests > "Department requests"): every login.
  const [deptOpen, setDeptOpen] = useState(0);
  const loadDeptCount = useCallback(() => {
    deptRequest("/counts")
      .then((d) => setDeptOpen(Number(d?.received_open) || 0))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!access || !DEPT_REQUESTS_ON) return undefined;
    loadDeptCount();
    const timer = setInterval(loadDeptCount, 60000);
    return () => clearInterval(timer);
  }, [access, loadDeptCount, location.pathname]);

  // The number on the "Task Management" switch: its menu's red numbers added up (Overdue + Requests).
  const switchesToTasks = switches.some((a) => a.key === "taskpro");
  const [taskUpdates, setTaskUpdates] = useState(null);
  useEffect(() => {
    if (!access || !switchesToTasks) return undefined;
    let live = true;
    const load = () =>
      taskSwitchCount()
        .then((n) => live && setTaskUpdates(n))
        .catch(() => {});
    load();
    const timer = setInterval(load, 60000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [access, switchesToTasks, location.pathname]);

  // Each red number clears once its item is opened, and only new ones show after (see unseenCounts).
  const { unseen, markSeen } = useUnseenCounts(access?.user_id ? `${access.user_id}.desk` : null, {
    open_tickets: badges.open_tickets ?? null,
    open_requests: badges.open_requests ?? null,
    tasks: taskUpdates,
  });

  // A department member opens straight on their tickets; a service coordinator (Issues only) on Issues.
  const deptOnly = Boolean(access) && !WORKERS.some((p) => (access.permissions || []).includes(p));
  const issuesOnly = deptOnly && !["FEEDBACK_DEPT", "FEEDBACK_ASSIGNED"].some((p) => (access.permissions || []).includes(p));
  useEffect(() => {
    if (deptOnly && location.pathname === FEEDBACK_HOME) navigate(`${FEEDBACK_HOME}/${issuesOnly ? "issues" : "tickets"}`, { replace: true });
  }, [deptOnly, issuesOnly, location.pathname, navigate]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const context = useMemo(() => {
    const permissions = access?.permissions || [];
    return {
      permissions,
      userId: access?.user_id ?? null,
      role: access?.role ?? role,
      can: (p) => permissions.includes(p),
      isDesk: DESK.some((p) => permissions.includes(p)),
      // departments: the keys of the departments this user works in (["ACCOUNTS"]); departmentList: every active one.
      departments: access?.departments || [],
      departmentList,
      reloadDepartments: loadDepartments,
      reloadBadges: loadBadges,
      reloadRequestCounts: loadDeptCount,
      deptOnly: !WORKERS.some((p) => permissions.includes(p)),
      // Where the ticket pages link to (Task Management shows them under its own path).
      ticketsBase: `${FEEDBACK_HOME}/tickets`,
    };
  }, [access, role, departmentList, loadDepartments, loadBadges, loadDeptCount]);

  const navByPermission = NAV.filter((item) => !item.needs || item.needs.some((p) => context.permissions.includes(p)));
  // Complaints (client complaints): feedback collector and service coordinator only, after Tickets.
  const withComplaints = complaintDesk?.allowed
    ? (() => {
        const item = { path: `${FEEDBACK_HOME}/complaints`, label: "Complaints", count: complaintDesk.open };
        const at = navByPermission.findIndex((n) => n.path === `${FEEDBACK_HOME}/tickets`);
        const list = [...navByPermission];
        list.splice(at >= 0 ? at + 1 : list.length, 0, item);
        return list;
      })()
    : navByPermission;
  // Requests is in every login's menu ("Send request" to a department). Its number: department requests
  // waiting for my departments. Leave is not here: it is the Leave link at the bottom, with its own number.
  const requestDesk = isRequestDeskRole(role, access?.role);
  const REQUESTS_PATH = `${FEEDBACK_HOME}/requests`;
  const requestsItem = NAV.find((n) => n.path === REQUESTS_PATH);
  // With department requests off, Requests is only for those who may see the number requests.
  const withDeskRequests = !access || !DEPT_REQUESTS_ON
    ? withComplaints
    : withComplaints.some((n) => n.path === REQUESTS_PATH)
      ? withComplaints.map((n) => (n.path === REQUESTS_PATH ? { ...n, count: deptOpen } : n))
      : (() => {
          const list = [...withComplaints];
          const after = list.findIndex((n) => n.path === `${FEEDBACK_HOME}/complaints`);
          const at = after >= 0 ? after : list.findIndex((n) => n.path === `${FEEDBACK_HOME}/tickets`);
          // No number-request permission: the item without its number-request badge.
          list.splice(at >= 0 ? at + 1 : list.length, 0, { ...requestsItem, badge: undefined, count: deptOpen });
          return list;
        })();
  // Leave requests (admin): after Complaints (or Tickets), before the reports and masters.
  const nav = leaveApprover && !requestDesk
    ? (() => {
        const item = { path: `${FEEDBACK_HOME}/leaves`, label: "Leave requests", count: leavePending };
        const after = withDeskRequests.findIndex((n) => n.path === `${FEEDBACK_HOME}/complaints`);
        const at = after >= 0 ? after : withDeskRequests.findIndex((n) => n.path === `${FEEDBACK_HOME}/tickets`);
        const list = [...withDeskRequests];
        list.splice(at >= 0 ? at + 1 : list.length, 0, item);
        return list;
      })()
    : withDeskRequests;

  function go(path) {
    setMenuOpen(false);
    navigate(path);
  }

  function logout() {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    navigate("/login");
  }

  const isActive = (item) =>
    item.exact
      ? location.pathname === item.path || (item.match || []).some((m) => location.pathname.startsWith(m))
      : location.pathname.startsWith(item.path);

  // Being on an item's page counts as opening it (also when reached from a link, not the menu).
  const openBadge = nav.find((item) => item.badge && isActive(item))?.badge;
  const openBadgeCount = openBadge ? unseen(openBadge) : 0;
  useEffect(() => {
    if (openBadge && openBadgeCount > 0) markSeen(openBadge);
  });

  const showSos = (access?.role ?? role) === "Service Coordinator";

  // Opening Task Management counts as seeing its number.
  function openArea(area) {
    if (area.key === "taskpro") markSeen("tasks");
    go(area.path);
  }

  return (
    <div className="app-shell fb-shell">
      <header className="app-header">
        <button type="button" className="header-left header-left-btn" onClick={() => navigate(FEEDBACK_HOME)}>
          <img src={logo} alt="BestServe" className="logo" />
          <span className="header-title">Feedback Desk</span>
        </button>

        <div className="header-right">
          <NotificationsMenu iconOnly />
          <UserMenu user={user} onLogout={logout} actions={switches.map((area) => ({ label: area.label, onClick: () => openArea(area) }))} />
        </div>
      </header>

      <div className="app-body">
        {!isMobile && (
          <aside className="sidebar">
            <nav className="nav" aria-label="Customer Feedback">
              {access &&
                nav.map((item) =>
                  item.group ? (
                    <div key={item.group} className="fb-nav-group">
                      {item.group}
                    </div>
                  ) : (
                    <button
                      key={item.path}
                      className={`nav-btn ${isActive(item) ? "active" : ""} ${item.alerts ? "fb-nav-alert" : ""}`}
                      aria-current={isActive(item) ? "page" : undefined}
                      onClick={() => {
                        if (item.badge) markSeen(item.badge);
                        navigate(item.path);
                      }}
                    >
                      <span>{item.label}</span>
                      {/* One number: the item's unseen badge and its own count added up. */}
                      {(item.badge ? unseen(item.badge) : 0) + (item.count || 0) > 0 && (
                        <span className="fb-nav-count">{(item.badge ? unseen(item.badge) : 0) + (item.count || 0)}</span>
                      )}
                      {item.alerts && endedSchedules > 0 && <span className="fb-nav-count">{endedSchedules}</span>}
                    </button>
                  ),
                )}
            </nav>
            {/* Switch to the user's other panel, at the bottom like Task Management's own switches. */}
            <div className="fb-nav-switch">
              {/* The Service Coordinator fills the Monthly SOS in the Billing area: one click from here. */}
              {showSos && (
                <button type="button" className="nav-btn" onClick={() => go(`${BILLING_HOME}/sos`)}>
                  <FiClipboard aria-hidden="true" />
                  <span>Monthly SOS</span>
                </button>
              )}
              {/* Every other area this user can open (components/areaSwitch.js). */}
              {switches.map((area) => {
                const Icon = area.Icon;
                return (
                  <button key={area.key} type="button" className="nav-btn" onClick={() => openArea(area)}>
                    <Icon aria-hidden="true" />
                    <span>{area.label}</span>
                    {area.key === "taskpro" && unseen("tasks") > 0 && <span className="fb-nav-count">{unseen("tasks")}</span>}
                    {area.key === "leave" && leaveWaiting > 0 && <span className="fb-nav-count">{leaveWaiting}</span>}
                  </button>
                );
              })}
              <button type="button" className="nav-btn" onClick={logout}>
                <FiLogOut aria-hidden="true" />
                <span>Logout</span>
              </button>
            </div>
          </aside>
        )}

        <main className="main-content fb-main">
          {error ? (
            <ErrorBox error={error} onRetry={load} />
          ) : !access ? (
            <Loading />
          ) : (
            <FeedbackContext.Provider value={context}>
              <Outlet />
            </FeedbackContext.Provider>
          )}
        </main>
      </div>

      {isMobile && menuOpen && (
        <div className="mobile-panel mobile-panel-menu">
          {nav
            .filter((item) => !item.group)
            .map((item) => (
              <button key={item.path} onClick={() => go(item.path)}>
                {item.label}
                {item.alerts && endedSchedules > 0 ? ` (${endedSchedules})` : ""}
              </button>
            ))}
          {showSos && <button onClick={() => go(`${BILLING_HOME}/sos`)}>Monthly SOS</button>}
          {switches.map((area) => (
            <button key={area.key} onClick={() => openArea(area)}>
              {area.label}
              {area.key === "taskpro" && unseen("tasks") > 0 ? ` (${unseen("tasks")})` : ""}
              {area.key === "leave" && leaveWaiting > 0 ? ` (${leaveWaiting})` : ""}
            </button>
          ))}
          <button onClick={logout}>Logout</button>
        </div>
      )}

      {isMobile && (
        <div className="mobile-tabbar three-col">
          {!deptOnly && (
            <button onClick={() => go(FEEDBACK_HOME)} className={isActive(NAV[0]) && !menuOpen ? "active" : ""}>
              Home page
            </button>
          )}
          <button onClick={() => go(`${FEEDBACK_HOME}/tickets`)} className={isActive(NAV[1]) && !menuOpen ? "active" : ""}>
            Tickets
          </button>
          <button onClick={() => setMenuOpen((open) => !open)} className={menuOpen ? "active" : ""}>
            Menu
          </button>
        </div>
      )}
    </div>
  );
}
