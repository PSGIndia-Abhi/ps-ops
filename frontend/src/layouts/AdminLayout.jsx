import { Navigate, Outlet, useNavigate, useLocation } from "react-router-dom";
import logo from "../assets/logo.png";
import useMe from "../hooks/useMe";
import { useState, useEffect } from "react";
import DashboardActions from "../components/DashboardActions";
import NotificationsMenu from "../components/NotificationsMenu";
import UserMenu from "../components/UserMenu";
import { useAreaSwitches } from "../components/areaSwitch";
import { useNewReferralCount } from "../pages/referrals/referralApi";
import {
  HiOutlineBriefcase,
  HiOutlineBuildingOffice2,
  HiOutlineBuildingStorefront,
  HiOutlineBanknotes,
  HiOutlineChatBubbleLeftRight,
  HiOutlineQueueList,
  HiOutlineCalendarDays,
  HiOutlineClipboardDocumentCheck,
  HiOutlineGift,
  HiOutlineClock,
  HiOutlineCog6Tooth,
  HiOutlineDocumentChartBar,
  HiOutlineIdentification,
  HiOutlineInboxArrowDown,
  HiOutlineMap,
  HiOutlineArrowsRightLeft,
  HiOutlinePresentationChartLine,
  HiOutlineRectangleGroup,
  HiOutlineSquare3Stack3D,
  HiOutlineSquares2X2,
  HiOutlineTicket,
  HiOutlineUser,
  HiOutlineUserCircle,
  HiOutlineUserGroup,
  HiOutlineUsers,
  HiOutlineWrenchScrewdriver,
} from "react-icons/hi2";
import useServiceRequestCount from "../pages/serviceRequests/useServiceRequestCount";
import useServiceCardCount from "../pages/serviceCards/useServiceCardCount";
import {
  getPendingGroupManagementCounts,
  getPendingGroupManagementTotal,
  subscribePendingGroupManagementCounts,
} from "../utils/groupManagementNotice";

/* admin_assistant: this panel with only Dashboard, Bookings, Service Requests, Reports, Service Cards and
   Reassign Log (no Master: Companies, Contacts and Group Management are hidden and blocked). Its data is limited to its own branch by the backend (Branch Admin rules). These are
   the pages it may open - the six sections plus the pages they link to (job, site contacts, profile, tracking). */
// Feedback Log menu item (Audits group) is hidden for now; set true to show it again for admin.
const SHOW_FEEDBACK_LOG = false;

const ASSISTANT_PATHS = [
  /^\/admin\/?$/,
  /^\/admin\/jobs\//,
  /^\/admin\/bookings(\/|$)/,
  /^\/admin\/service-requests(\/|$)/,
  /^\/admin\/reports\/?$/,
  /^\/admin\/reports\/(technicians|supervisors)(\/|$)/, // only these two reports for the assistant
  /^\/admin\/sites\/[^/]+\/contacts/,
  /^\/admin\/service-cards(\/|$)/, // own branch only (the backend limits it)
  /^\/admin\/reassign-log\/?$/, // own branch only (the backend limits it)
  /^\/admin\/profile(\/|$)/,
  /^\/admin\/refer\/?$/, // Refer & Earn: every staff login refers
  /^\/admin\/leave\/?$/, // Leave: every staff login applies / approves up the hierarchy
  /^\/admin\/tracking\/history\//,
];

export default function AdminLayout() {

  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useMe();
  const role = localStorage.getItem("role");
  // The other areas this login can open (Lead Management, Billing, Customer Feedback, ...).
  const switches = useAreaSwitches("admin");
  const isAssistant = role === "admin_assistant";

  /* ---------------- GROUP MANAGEMENT NOTIFICATION BADGE ---------------- */
  const [groupMgmtCount, setGroupMgmtCount] = useState(() =>
    getPendingGroupManagementTotal(getPendingGroupManagementCounts())
  );

  useEffect(() => {
    return subscribePendingGroupManagementCounts((counts) =>
      setGroupMgmtCount(getPendingGroupManagementTotal(counts))
    );
  }, []);

  /* ---------------- CLIENT SERVICE REQUESTS BADGE ---------------- */
  const serviceRequestCount = useServiceRequestCount(location.pathname);

  /* ---------------- SERVICE CARDS WAITING FOR APPROVAL BADGE (admin; admin assistant: own branch) ---------------- */
  const serviceCardCount = useServiceCardCount(location.pathname, role?.trim() === "admin" || isAssistant);

  /* ---------------- REFER & EARN: referrals still New (admin) ---------------- */
  const newReferralCount = useNewReferralCount(role?.trim() === "admin", location.pathname);

  /* ---------------- MOBILE DETECTION ---------------- */
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  /* ---------------- MOBILE PANELS ---------------- */
  const [mobilePanel, setMobilePanel] = useState(null);
  // null | "menu"

  /* ---------------- ACTION SHEET ---------------- */
  const [isActionsOpen, setIsActionsOpen] = useState(false);
  const [actionsConfig, setActionsConfig] = useState(null);
  const hasActions = Boolean(actionsConfig);

  function openActions() {
    setMobilePanel(null);
    setIsActionsOpen(true);
  }

  function closeActions() {
    setIsActionsOpen(false);
  }

  function goJobs() {
    setMobilePanel(null);
    setIsActionsOpen(false);
    navigate("/admin");
  }

  function openMenu() {
    setIsActionsOpen(false);
    setMobilePanel("menu");
  }

  /* ----- lock scroll when sheet open ----- */
  useEffect(() => {
    if (isActionsOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
  }, [isActionsOpen]);

  /* ----- close panels on route change ----- */
  useEffect(() => {
    setMobilePanel(null);
    setIsActionsOpen(false);
  }, [location.pathname]);

  function logout() {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    navigate("/login");
  }

  const isActive = (path) => location.pathname.startsWith(path);
  const isJobsActive = (location.pathname === "/admin" || location.pathname.startsWith("/admin/jobs"))
    && !isActionsOpen
    && mobilePanel === null;

  /* ---------------- "USERS" SIDEBAR GROUP ---------------- */
  // User Hierarchy and Departments are admin-only for now, like Branches:
  // /api/auth/me doesn't expose permissions, and other roles don't hold the
  // hierarchy permissions until an admin grants them.
  const isAdmin = role?.trim() === "admin";
  const inUsersGroup = ["/admin/user-management", "/admin/user-hierarchy", "/admin/departments"].some(isActive);
  const [usersOpen, setUsersOpen] = useState(inUsersGroup);

  /* ---------------- "MASTER" SIDEBAR GROUP ---------------- */
  // Set-up pages (companies, contacts, branches, team, users, groups, map, tickets) live under
  // one collapsible "Master" item so the sidebar stays short. Opens by itself on any of its pages.
  const inMasterGroup = [
    "/admin/companies",
    "/admin/contacts",
    "/admin/sites/",
    "/admin/branches",
    "/admin/team",
    "/admin/user-management",
    "/admin/user-hierarchy",
    "/admin/departments",
    "/admin/user-activity",
    "/admin/group-management",
    "/admin/map",
    "/admin/tickets",
  ].some(isActive);
  const [masterOpen, setMasterOpen] = useState(inMasterGroup);

  /* ---------------- "LOGS" SIDEBAR GROUP ---------------- */
  // Site Audits, Reassign Log, Collection Log (the Accountant Panel's audit log) and Feedback Log
  // under one collapsible "Audits" item. Opens by itself on any of its pages.
  const inLogsGroup = ["/admin/audits", "/admin/reassign-log", "/admin/audit-log", "/admin/feedback-log"].some(isActive);
  const [logsOpen, setLogsOpen] = useState(inLogsGroup);
  const [wasInLogs, setWasInLogs] = useState(inLogsGroup);
  if (inLogsGroup !== wasInLogs) {
    setWasInLogs(inLogsGroup);
    if (inLogsGroup) setLogsOpen(true);
  }
  const [wasInMaster, setWasInMaster] = useState(inMasterGroup);
  if (inMasterGroup !== wasInMaster) {
    setWasInMaster(inMasterGroup);
    if (inMasterGroup) setMasterOpen(true);
  }


  if (isAssistant && !ASSISTANT_PATHS.some((re) => re.test(location.pathname))) {
    return <Navigate to="/admin" replace />;
  }

  return (
    <div className="app-shell">

      {/* HEADER */}
      <header className="app-header">
        <button
          type="button"
          className="header-left header-left-btn"
          onClick={() => navigate(isAssistant ? "/admin" : "/admin/analysis")}
        >
          <img src={logo} alt="BestServe" className="logo" />
          <span className="header-title">{isAssistant ? "Booking Panel" : "Admin Panel"}</span>
        </button>

        <div className="header-right">
          <NotificationsMenu />
          <UserMenu
            user={user}
            onLogout={logout}
            actions={[
              {
                label: "Profile",
                onClick: () => navigate("/admin/profile"),
              },
            ]}
          />
        </div>
      </header>

      {/* BODY */}
      <div className="app-body">

        {/* DESKTOP SIDEBAR */}
        {!isMobile && (
          <aside className="sidebar">
            <nav className="nav nav-iconed">
              {/* Company Overview: full-screen, admin only */}
              {isAdmin && (
                <button className="nav-btn" onClick={() => navigate("/company-dashboard")}>
                  <span className="nav-ico"><HiOutlinePresentationChartLine aria-hidden="true" /></span>Overview
                </button>
              )}

              {/* Dashboard = the analysis overview (not shown to the admin assistant). */}
              {!isAssistant && (
                <button
                  className={`nav-btn ${isActive("/admin/analysis") ? "active" : ""}`}
                  onClick={() => navigate("/admin/analysis")}
                >
                  <span className="nav-ico"><HiOutlineSquares2X2 aria-hidden="true" /></span>Dashboard
                </button>
              )}

              {/* Jobs = the jobs board at /admin (and a job's own page). */}
              <button
                className={`nav-btn ${location.pathname === "/admin" || isActive("/admin/jobs") ? "active" : ""}`}
                onClick={() => navigate("/admin")}
              >
                <span className="nav-ico"><HiOutlineWrenchScrewdriver aria-hidden="true" /></span>Jobs
              </button>

              <button
                className={`nav-btn ${isActive("/admin/bookings") ? "active" : ""}`}
                onClick={() => navigate("/admin/bookings")}
              >
                <span className="nav-ico"><HiOutlineCalendarDays aria-hidden="true" /></span>Bookings
              </button>

              {/* Admin and Admin Assistant (the assistant sees its own branch's requests only). */}
              <button
                className={`nav-btn ${isActive("/admin/service-requests") ? "active" : ""}`}
                onClick={() => navigate("/admin/service-requests")}
              >
                <span className="nav-ico"><HiOutlineInboxArrowDown aria-hidden="true" /></span>Service Requests
                {serviceRequestCount > 0 && <span className="nav-badge">{serviceRequestCount}</span>}
              </button>

              {/* Technicians' monthly signed service cards - approve / reject (admin; admin assistant for its own branch). */}
              {(isAdmin || isAssistant) && (
                <button
                  className={`nav-btn ${isActive("/admin/service-cards") ? "active" : ""}`}
                  onClick={() => navigate("/admin/service-cards")}
                >
                  <span className="nav-ico"><HiOutlineClipboardDocumentCheck aria-hidden="true" /></span>Service Cards
                  {serviceCardCount > 0 && <span className="nav-badge">{serviceCardCount}</span>}
                </button>
              )}

              {/* Refer & Earn: every employee / business referral staff sent (admin). */}
              {isAdmin && (
                <button
                  className={`nav-btn ${isActive("/admin/referrals") ? "active" : ""}`}
                  onClick={() => navigate("/admin/referrals")}
                >
                  <span className="nav-ico"><HiOutlineGift aria-hidden="true" /></span>Referrals
                  {newReferralCount > 0 && <span className="nav-badge">{newReferralCount}</span>}
                </button>
              )}

              {!isAssistant && (
                <button
                  className={`nav-btn ${isActive("/admin/client-accounts") ? "active" : ""}`}
                  onClick={() => navigate("/admin/client-accounts")}
                >
                  <span className="nav-ico"><HiOutlineUserCircle aria-hidden="true" /></span>Client Accounts
                </button>
              )}

              {/* Reports > Technicians: admin and admin assistant (own branch) */}
              {(isAdmin || isAssistant) && (
                <button
                  className={`nav-btn ${isActive("/admin/reports") ? "active" : ""}`}
                  onClick={() => navigate("/admin/reports")}
                >
                  <span className="nav-ico"><HiOutlineDocumentChartBar aria-hidden="true" /></span>Reports
                </button>
              )}

              {/* Logs: Site Audits, Reassign Log, Collection Log, Feedback Log.
                  The admin assistant sees only Reassign Log (own branch). */}
              {(isAdmin || isAssistant) && (
                <>
              <button
                className={`nav-btn ${inLogsGroup ? "parent-active" : ""}`}
                onClick={() => setLogsOpen((open) => !open)}
                aria-expanded={logsOpen}
              >
                <span className="nav-ico"><HiOutlineQueueList aria-hidden="true" /></span>Audits
                <span className="nav-chevron">{logsOpen ? "▾" : "▸"}</span>
              </button>

              {logsOpen && (
                <div className="nav-sub">
                  {isAdmin && (
                    <button
                      className={`nav-btn nav-sub-btn ${isActive("/admin/audits") ? "active" : ""}`}
                      onClick={() => navigate("/admin/audits")}
                    >
                      <span className="nav-ico"><HiOutlineClipboardDocumentCheck aria-hidden="true" /></span>Site Audits
                    </button>
                  )}
                  <button
                    className={`nav-btn nav-sub-btn ${isActive("/admin/reassign-log") ? "active" : ""}`}
                    onClick={() => navigate("/admin/reassign-log")}
                  >
                    <span className="nav-ico"><HiOutlineArrowsRightLeft aria-hidden="true" /></span>Reassign Log
                  </button>
                  {isAdmin && (
                    <button
                      className={`nav-btn nav-sub-btn ${isActive("/admin/audit-log") ? "active" : ""}`}
                      onClick={() => navigate("/admin/audit-log")}
                    >
                      <span className="nav-ico"><HiOutlineBanknotes aria-hidden="true" /></span>Collection Log
                    </button>
                  )}
                  {isAdmin && SHOW_FEEDBACK_LOG && (
                    <button
                      className={`nav-btn nav-sub-btn ${isActive("/admin/feedback-log") ? "active" : ""}`}
                      onClick={() => navigate("/admin/feedback-log")}
                    >
                      <span className="nav-ico"><HiOutlineChatBubbleLeftRight aria-hidden="true" /></span>Feedback Log
                    </button>
                  )}
                </div>
              )}
                </>
              )}

              {/* Master (setup) last. Not for the admin assistant (Booking Panel). */}
              {!isAssistant && (
                <>
              <button
                className={`nav-btn ${inMasterGroup ? "parent-active" : ""}`}
                onClick={() => setMasterOpen((open) => !open)}
                aria-expanded={masterOpen}
              >
                <span className="nav-ico"><HiOutlineCog6Tooth aria-hidden="true" /></span>Master
                {!masterOpen && groupMgmtCount > 0 && <span className="nav-badge">{groupMgmtCount}</span>}
                <span className="nav-chevron">{masterOpen ? "▾" : "▸"}</span>
              </button>

              {masterOpen && (
                <div className="nav-sub">
                  <button
                    className={`nav-btn nav-sub-btn ${isActive("/admin/companies") ? "active" : ""}`}
                    onClick={() => navigate("/admin/companies")}
                  >
                    <span className="nav-ico"><HiOutlineBuildingOffice2 aria-hidden="true" /></span>Companies
                  </button>

                  <button
                    className={`nav-btn nav-sub-btn ${isActive("/admin/contacts") ? "active" : ""}`}
                    onClick={() => navigate("/admin/contacts")}
                  >
                    <span className="nav-ico"><HiOutlineIdentification aria-hidden="true" /></span>Contacts
                  </button>

                  {isAdmin && (
                    <button
                      className={`nav-btn nav-sub-btn ${isActive("/admin/branches") ? "active" : ""}`}
                      onClick={() => navigate("/admin/branches")}
                    >
                      <span className="nav-ico"><HiOutlineBuildingStorefront aria-hidden="true" /></span>Branches
                    </button>
                  )}

                  {!isAssistant && (
                    <button
                      className={`nav-btn nav-sub-btn ${isActive("/admin/team") ? "active" : ""}`}
                      onClick={() => navigate("/admin/team")}
                    >
                      <span className="nav-ico"><HiOutlineUserGroup aria-hidden="true" /></span>Team Management
                    </button>
                  )}

                  {!isAssistant && (
                    <button
                      className={`nav-btn nav-sub-btn ${inUsersGroup ? "parent-active" : ""}`}
                      onClick={() => setUsersOpen((open) => !open)}
                      aria-expanded={usersOpen}
                    >
                      <span className="nav-ico"><HiOutlineUsers aria-hidden="true" /></span>Users
                      <span className="nav-chevron">{usersOpen ? "▾" : "▸"}</span>
                    </button>
                  )}

                  {usersOpen && !isAssistant && (
                    <div className="nav-sub">
                      <button
                        className={`nav-btn nav-sub-btn ${isActive("/admin/user-management") ? "active" : ""}`}
                        onClick={() => navigate("/admin/user-management")}
                      >
                        <span className="nav-ico"><HiOutlineUser aria-hidden="true" /></span>User Management
                      </button>

                      {isAdmin && (
                        <>
                          <button
                            className={`nav-btn nav-sub-btn ${isActive("/admin/user-hierarchy") ? "active" : ""}`}
                            onClick={() => navigate("/admin/user-hierarchy")}
                          >
                            <span className="nav-ico"><HiOutlineSquare3Stack3D aria-hidden="true" /></span>User Hierarchy
                          </button>

                          <button
                            className={`nav-btn nav-sub-btn ${isActive("/admin/departments") ? "active" : ""}`}
                            onClick={() => navigate("/admin/departments")}
                          >
                            <span className="nav-ico"><HiOutlineBriefcase aria-hidden="true" /></span>Departments
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {/* Logins and daily app usage of every user - admin only (the API refuses other roles). */}
                  {isAdmin && (
                    <button
                      className={`nav-btn nav-sub-btn ${isActive("/admin/user-activity") ? "active" : ""}`}
                      onClick={() => navigate("/admin/user-activity")}
                    >
                      <span className="nav-ico"><HiOutlineClock aria-hidden="true" /></span>User Activity
                    </button>
                  )}

                  <button
                    className={`nav-btn nav-sub-btn ${isActive("/admin/group-management") ? "active" : ""}`}
                    onClick={() => navigate("/admin/group-management")}
                  >
                    <span className="nav-ico"><HiOutlineRectangleGroup aria-hidden="true" /></span>Group Management
                    {groupMgmtCount > 0 && <span className="nav-badge">{groupMgmtCount}</span>}
                  </button>

                  {!isAssistant && (
                    <button
                      className={`nav-btn nav-sub-btn ${isActive("/admin/map") ? "active" : ""}`}
                      onClick={() => navigate("/admin/map")}
                    >
                      <span className="nav-ico"><HiOutlineMap aria-hidden="true" /></span>Map
                    </button>
                  )}

                  {!isAssistant && (
                    <button
                      className={`nav-btn nav-sub-btn ${isActive("/admin/tickets") ? "active" : ""}`}
                      onClick={() => navigate("/admin/tickets")}
                    >
                      <span className="nav-ico"><HiOutlineTicket aria-hidden="true" /></span>Tickets
                    </button>
                  )}
                </div>
              )}
                </>
              )}

            </nav>

            {/* The other areas this login can open, at the bottom (components/areaSwitch.js). */}
            {switches.length > 0 && (
              <nav className="nav nav-iconed nav-switch" aria-label="Switch area">
                {switches.map((area) => {
                  const Icon = area.Icon;
                  return (
                    <button key={area.key} className="nav-btn" onClick={() => navigate(area.path)}>
                      <span className="nav-ico"><Icon aria-hidden="true" /></span>{area.label}
                    </button>
                  );
                })}
              </nav>
            )}
          </aside>
        )}

        {/* MAIN CONTENT — ALWAYS MOUNTED */}
        <main className="main-content">
          <Outlet context={{ setActionsConfig }} />
        </main>
      </div>

      {/* ---------- MOBILE PANELS ---------- */}

      {isMobile && mobilePanel === "menu" && (
        <div className="mobile-panel mobile-panel-menu">
          {isAdmin && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/company-dashboard");
              }}
            >
              Overview
            </button>
          )}
          {!isAssistant && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/analysis");
              }}
            >
              Dashboard
            </button>
          )}
          <button
            onClick={() => {
              setMobilePanel(null);
              navigate("/admin/bookings");
            }}
          >
            Bookings
          </button>
          <button
            onClick={() => {
              setMobilePanel(null);
              navigate("/admin/service-requests");
            }}
          >
            Service Requests
            {serviceRequestCount > 0 && <span className="nav-badge">{serviceRequestCount}</span>}
          </button>
          {(isAdmin || isAssistant) && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/service-cards");
              }}
            >
              Service Cards
              {serviceCardCount > 0 && <span className="nav-badge">{serviceCardCount}</span>}
            </button>
          )}
          {isAdmin && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/referrals");
              }}
            >
              Referrals
              {newReferralCount > 0 && <span className="nav-badge">{newReferralCount}</span>}
            </button>
          )}
          {!isAssistant && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/client-accounts");
              }}
            >
              Client Accounts
            </button>
          )}
          {(isAdmin || isAssistant) && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/reports");
              }}
            >
              Reports
            </button>
          )}
          {/* Audits group */}
          {isAdmin && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/audits");
              }}
            >
              Site Audits
            </button>
          )}
          {(isAdmin || isAssistant) && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/reassign-log");
              }}
            >
              Reassign Log
            </button>
          )}
          {isAdmin && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/audit-log");
              }}
            >
              Collection Log
            </button>
          )}
          {isAdmin && SHOW_FEEDBACK_LOG && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/feedback-log");
              }}
            >
              Feedback Log
            </button>
          )}
          {/* Master (setup) items last. Not for the admin assistant. */}
          {!isAssistant && (
            <>
              <button
                onClick={() => {
                  setMobilePanel(null);
                  navigate("/admin/companies");
                }}
              >
                Companies
              </button>
              <button
                onClick={() => {
                  setMobilePanel(null);
                  navigate("/admin/contacts");
                }}
              >
                Contacts
              </button>
            </>
          )}
          {role?.trim() === "admin" && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/branches");
              }}
            >
              Branches
            </button>
          )}
          {!isAssistant && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/team");
              }}
            >
              Team Management
            </button>
          )}
          {!isAssistant && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/user-management");
              }}
            >
              User Management
            </button>
          )}
          {isAdmin && (
            <>
              <button
                onClick={() => {
                  setMobilePanel(null);
                  navigate("/admin/user-hierarchy");
                }}
              >
                User Hierarchy
              </button>
              <button
                onClick={() => {
                  setMobilePanel(null);
                  navigate("/admin/departments");
                }}
              >
                Departments
              </button>
              <button
                onClick={() => {
                  setMobilePanel(null);
                  navigate("/admin/user-activity");
                }}
              >
                User Activity
              </button>
            </>
          )}
          {!isAssistant && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/group-management");
              }}
            >
              Group Management
              {groupMgmtCount > 0 && <span className="nav-badge">{groupMgmtCount}</span>}
            </button>
          )}
          {!isAssistant && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/map");
              }}
            >
              Map
            </button>
          )}

          {!isAssistant && (
            <button
              className={`nav-btn ${isActive("/admin/tickets") ? "active" : ""}`}
              onClick={() => navigate("/admin/tickets")}
            >
              Tickets
            </button>
          )}

          {switches.map((area) => (
            <button
              key={area.key}
              onClick={() => {
                setMobilePanel(null);
                navigate(area.path);
              }}
            >
              {area.label}
            </button>
          ))}

          <button
            onClick={() => {
              setMobilePanel(null);
              logout();
            }}
          >
            Logout
          </button>
        </div>
      )}

      {/* ---------- ACTIONS BOTTOM SHEET ---------- */}
      {isMobile && hasActions && isActionsOpen && (
        <DashboardActions
          onClose={closeActions}
          onCreate={actionsConfig?.onCreate}
          onAssign={actionsConfig?.onAssign}
          disableAssign={actionsConfig?.disableAssign ?? true}
        />
      )}

      {/* ---------- MOBILE TAB BAR ---------- */}
      {isMobile && (
        <div className="mobile-tabbar">
          <button
            onClick={goJobs}
            className={isJobsActive ? "active" : ""}
          >
            Jobs
          </button>
          <button
            onClick={openActions}
            disabled={!hasActions}
            className={isActionsOpen ? "active" : ""}
          >
            Actions
          </button>
          <button
            onClick={openMenu}
            className={mobilePanel === "menu" ? "active" : ""}
          >
            Menu
          </button>
        </div>
      )}
    </div>
  );
}
