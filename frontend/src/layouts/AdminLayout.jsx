import { Navigate, Outlet, useNavigate, useLocation } from "react-router-dom";
import logo from "../assets/logo.png";
import useMe from "../hooks/useMe";
import { useState, useEffect } from "react";
import DashboardActions from "../components/DashboardActions";
import NotificationsMenu from "../components/NotificationsMenu";
import UserMenu from "../components/UserMenu";
import AuditsNav from "../pages/audits/AuditsNav";
import useServiceRequestCount from "../pages/serviceRequests/useServiceRequestCount";
import useServiceCardCount from "../pages/serviceCards/useServiceCardCount";
import {
  getPendingGroupManagementCounts,
  getPendingGroupManagementTotal,
  subscribePendingGroupManagementCounts,
} from "../utils/groupManagementNotice";

/* admin_assistant: this panel with only Dashboard, Bookings, Service Requests, Companies, Contacts and
   Group Management. Its data is limited to its own branch by the backend (Branch Admin rules). These are
   the pages it may open - the six sections plus the pages they link to (job, site contacts, profile, tracking). */
const ASSISTANT_PATHS = [
  /^\/admin\/?$/,
  /^\/admin\/jobs\//,
  /^\/admin\/bookings(\/|$)/,
  /^\/admin\/service-requests(\/|$)/,
  /^\/admin\/reports(\/|$)/,
  /^\/admin\/companies(\/|$)/,
  /^\/admin\/contacts(\/|$)/,
  /^\/admin\/sites\/[^/]+\/contacts/,
  /^\/admin\/group-management(\/|$)/,
  /^\/admin\/profile(\/|$)/,
  /^\/admin\/tracking\/history\//,
];

export default function AdminLayout() {

  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useMe();
  const role = localStorage.getItem("role");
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
  /* ---------------- SERVICE CARDS WAITING FOR APPROVAL BADGE (admin only) ---------------- */
  const serviceCardCount = useServiceCardCount(location.pathname, role?.trim() === "admin");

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
          <span className="header-title">Admin Panel</span>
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
            <nav className="nav">
              <button
                className={`nav-btn ${location.pathname === "/admin" ? "active" : ""}`}
                onClick={() => navigate("/admin")}
              >
                Dashboard
              </button>

              {/* Company Overview: full-screen, admin only */}
              {isAdmin && (
                <button className="nav-btn" onClick={() => navigate("/company-dashboard")}>
                  Overview
                </button>
              )}

              {!isAssistant && (
                <button
                  className={`nav-btn ${isActive("/admin/analysis") ? "active" : ""}`}
                  onClick={() => navigate("/admin/analysis")}
                >
                  Analysis
                </button>
              )}

              <button
                className={`nav-btn ${isActive("/admin/bookings") ? "active" : ""}`}
                onClick={() => navigate("/admin/bookings")}
              >
                Bookings
              </button>

              {/* Admin and Admin Assistant (the assistant sees its own branch's requests only). */}
              <button
                className={`nav-btn ${isActive("/admin/service-requests") ? "active" : ""}`}
                onClick={() => navigate("/admin/service-requests")}
              >
                Service Requests
                {serviceRequestCount > 0 && <span className="nav-badge">{serviceRequestCount}</span>}
              </button>

              {/* Reports > Technicians: admin and admin assistant (own branch) */}
              {(isAdmin || isAssistant) && (
                <button  
                  className={`nav-btn ${isActive("/admin/reports") ? "active" : ""}`}  
                  onClick={() => navigate("/admin/reports")}  
                >  
                  Reports  
                </button>
              )}

              <button
                className={`nav-btn ${isActive("/admin/companies") ? "active" : ""}`}
                onClick={() => navigate("/admin/companies")}
              >
                Companies
              </button>

              {!isAssistant && (
                <button
                  className={`nav-btn ${isActive("/admin/client-accounts") ? "active" : ""}`}
                  onClick={() => navigate("/admin/client-accounts")}
                >
                  Client Accounts
                </button>
              )}

              {/* Technicians' monthly signed service cards - approve / reject (admin only). */}
              {role?.trim() === "admin" && (
                <button
                  className={`nav-btn ${isActive("/admin/service-cards") ? "active" : ""}`}
                  onClick={() => navigate("/admin/service-cards")}
                >
                  Service Cards
                  {serviceCardCount > 0 && <span className="nav-badge">{serviceCardCount}</span>}
                </button>
              )}

              <button
                className={`nav-btn ${isActive("/admin/contacts") ? "active" : ""}`}
                onClick={() => navigate("/admin/contacts")}
              >
                Contacts
              </button>

              {role?.trim() === "admin" && (
                <button
                  className={`nav-btn ${isActive("/admin/branches") ? "active" : ""}`}
                  onClick={() => navigate("/admin/branches")}
                >
                  Branches
                </button>)}

              {!isAssistant && (
                <button
                  className={`nav-btn ${isActive("/admin/team") ? "active" : ""}`}
                  onClick={() => navigate("/admin/team")}
                >
                  Team Management
                </button>
              )}

              {!isAssistant && (
                <button
                  className={`nav-btn ${inUsersGroup ? "parent-active" : ""}`}
                  onClick={() => setUsersOpen((open) => !open)}
                  aria-expanded={usersOpen}
                >
                  Users
                  <span className="nav-chevron">{usersOpen ? "▾" : "▸"}</span>
                </button>
              )}

              {usersOpen && !isAssistant && (
                <div className="nav-sub">
                  <button
                    className={`nav-btn nav-sub-btn ${isActive("/admin/user-management") ? "active" : ""}`}
                    onClick={() => navigate("/admin/user-management")}
                  >
                    User Management
                  </button>

                  {isAdmin && (
                    <>
                      <button
                        className={`nav-btn nav-sub-btn ${isActive("/admin/user-hierarchy") ? "active" : ""}`}
                        onClick={() => navigate("/admin/user-hierarchy")}
                      >
                        User Hierarchy
                      </button>

                      <button
                        className={`nav-btn nav-sub-btn ${isActive("/admin/departments") ? "active" : ""}`}
                        onClick={() => navigate("/admin/departments")}
                      >
                        Departments
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Logins and daily app usage of every user - admin only (the API refuses other roles). */}
              {isAdmin && (
                <button
                  className={`nav-btn ${isActive("/admin/user-activity") ? "active" : ""}`}
                  onClick={() => navigate("/admin/user-activity")}
                >
                  User Activity
                </button>
              )}

              <button
                className={`nav-btn ${isActive("/admin/group-management") ? "active" : ""}`}
                onClick={() => navigate("/admin/group-management")}
              >
                Group Management
                {groupMgmtCount > 0 && <span className="nav-badge">{groupMgmtCount}</span>}
              </button>

              {!isAssistant && (
                <button
                  className={`nav-btn ${isActive("/admin/map") ? "active" : ""}`}
                  onClick={() => navigate("/admin/map")}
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

              {isAdmin && <AuditsNav base="/admin" />}

              {/* Audit Log: who changed what in the Accountant Panel (admin only). */}
              {isAdmin && (
                <button
                  className={`nav-btn ${isActive("/admin/audit-log") ? "active" : ""}`}
                  onClick={() => navigate("/admin/audit-log")}
                >
                  Audit Log
                </button>
              )}

              {/* Lead Management is its own area (pages/leads); admin can look at every dashboard there. */}
              {role === "admin" && (
                <button className="nav-btn" onClick={() => navigate("/leads")}>
                  Lead Management
                </button>
              )}

              {/* Customer Feedback desk is its own area (pages/feedback). */}
              {role === "admin" && (
                <button className="nav-btn" onClick={() => navigate("/feedback-desk")}>
                  Customer Feedback
                </button>
              )}

            </nav>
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
              Analysis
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
                navigate("/admin/reports");  
              }}  
            >  
              Reports  
            </button>
          )}
          <button
            onClick={() => {
              setMobilePanel(null);
              navigate("/admin/companies");
            }}
          >
            Companies
          </button>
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
          {role?.trim() === "admin" && (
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
          <button
            onClick={() => {
              setMobilePanel(null);
              navigate("/admin/contacts");
            }}
          >
            Contacts
          </button>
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
          <button
            onClick={() => {
              setMobilePanel(null);
              navigate("/admin/group-management");
            }}
          >
            Group Management
            {groupMgmtCount > 0 && <span className="nav-badge">{groupMgmtCount}</span>}
          </button>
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

          {role === "admin" && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/feedback-desk");
              }}
            >
              Customer Feedback
            </button>
          )}

          {isAdmin && (
            <button
              onClick={() => {
                setMobilePanel(null);
                navigate("/admin/audit-log");
              }}
            >
              Audit Log
            </button>
          )}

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
