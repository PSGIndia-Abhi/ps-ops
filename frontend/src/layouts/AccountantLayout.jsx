import { useEffect, useRef, useState } from "react";
import { Outlet, useNavigate, useLocation } from "react-router-dom";
import {
  FiActivity,
  FiBarChart2,
  FiAlertTriangle,
  FiBell,
  FiChevronDown,
  FiCheckSquare,
  FiChevronUp,
  FiClock,
  FiCreditCard,
  FiEdit2,
  FiFileText,
  FiGrid,
  FiList,
  FiLogOut,
  FiMenu,
  FiPercent,
  FiPhone,
  FiTarget,
  FiUploadCloud,
  FiUsers,
} from "react-icons/fi";
import logo from "../assets/logo.png";
import useMe from "../hooks/useMe";
import useStackedTables from "../hooks/useStackedTables";
import NotificationsMenu from "../components/NotificationsMenu";
import ReminderAlerts from "../components/accountant/ReminderAlerts";
import UserMenu from "../components/UserMenu";
import { useAreaSwitches } from "../components/areaSwitch";
import { useNotificationsFor } from "../pages/taskpro/tasksApi";
import { BUSINESSES, useBusiness } from "../pages/accountant/business";
import "./AccountantLayout.css";
import "../pages/accountant/accountant.css";

// A tab with `children` is a collapsible group; otherwise it is a direct link.
const NAV_ITEMS = [
  { label: "Dashboard", path: "/accountant", icon: FiGrid, exact: true },
  // The three pages used every day sit at the top, outside the dropdowns.
  { label: "Invoice List", path: "/accountant/invoices/list", icon: FiFileText },
  { label: "Record Payment", path: "/accountant/payments/record", icon: FiEdit2 },
  { label: "Customer Outstanding", path: "/accountant/payments/customer-outstanding", icon: FiUsers },
  {
    label: "Invoices",
    icon: FiFileText,
    children: [
      {
        label: "Invoice Upload",
        path: "/accountant/invoices/upload",
        icon: FiUploadCloud,
      },
      {
        label: "Review & Validate",
        path: "/accountant/invoices/review",
        icon: FiCheckSquare,
      },
      // { label: "Payment Tracking", path: "/accountant/invoices/tracking", icon: FiActivity },
      {
        label: "Outstanding",
        path: "/accountant/invoices/outstanding",
        icon: FiAlertTriangle,
      },
    ],
  },
  {
    label: "Payments",
    icon: FiCreditCard,
    children: [
      {
        label: "Payment List",
        path: "/accountant/payments/list",
        icon: FiList,
      },
      // { label: "Payment Pending", path: "/accountant/payments/pending", icon: FiClock },
    ],
  },
  { label: "Tasks & Reminders", path: "/accountant/tasks", icon: FiBell, also: ["/accountant/follow-ups"] },
  { label: "Contacts", path: "/accountant/contacts", icon: FiPhone },
  { label: "TDS", path: "/accountant/settings", icon: FiPercent },
  {
    label: "Reports",
    icon: FiBarChart2,
    children: [
      { label: "Collection Report", path: "/accountant/reports/collection", icon: FiBarChart2 },
      { label: "Set Targets", path: "/accountant/reports/targets", icon: FiTarget },
    ],
  },
];

export default function AccountantLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useMe();
  const { unread: taskUnread } = useNotificationsFor(user?.id ?? null);
  // The other areas this user can open, at the bottom of the menu.
  const switches = useAreaSwitches("accountant");
  const [business, setBusiness] = useBusiness();

  const mainRef = useRef(null);
  useStackedTables(mainRef);

  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [menuOpen, setMenuOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState({});

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  function go(path) {
    setMenuOpen(false);
    navigate(path);
  }

  function logout() {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    navigate("/login");
  }

  // `also`: other pages that belong to this item (e.g. a follow-up opened from Tasks & Reminders).
  const isPathActive = (item) =>
    item.exact
      ? location.pathname === item.path
      : location.pathname.startsWith(item.path) ||
        Boolean(item.also?.some((p) => location.pathname.startsWith(p)));

  const groupHasActiveChild = (group) => group.children.some(isPathActive);

  // A group is open if the user toggled it, or (by default) if it holds the current page.
  const isGroupOpen = (group) =>
    openGroups[group.label] ?? groupHasActiveChild(group);

  function toggleGroup(group) {
    setOpenGroups((prev) => ({ ...prev, [group.label]: !isGroupOpen(group) }));
  }

  const nav = (
    <nav className="acc-nav">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;

        if (!item.children) {
          return (
            <button
              key={item.label}
              className={`acc-item ${isPathActive(item) ? "active" : ""}`}
              onClick={() => go(item.path)}
            >
              <Icon className="acc-icon" />
              <span className="acc-label">{item.label}</span>
            </button>
          );
        }

        const open = isGroupOpen(item);
        return (
          <div key={item.label}>
            <button
              className={`acc-parent ${
                groupHasActiveChild(item) ? "active" : ""
              }`}
              onClick={() => toggleGroup(item)}
              aria-expanded={open}
            >
              <Icon className="acc-icon" />
              <span className="acc-label">{item.label}</span>
              {open ? (
                <FiChevronUp className="acc-chevron" />
              ) : (
                <FiChevronDown className="acc-chevron" />
              )}
            </button>

            {open && (
              <div className="acc-children">
                {item.children.map((child) => {
                  const ChildIcon = child.icon;
                  return (
                    <button
                      key={child.path}
                      className={`acc-child ${
                        isPathActive(child) ? "active" : ""
                      }`}
                      onClick={() => go(child.path)}
                    >
                      <ChildIcon className="acc-icon" />
                      <span className="acc-label">{child.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      <div className="acc-foot">
        {/* The shared Task Management area (same login); it has an "Accountant Panel" link back here.
            The red number is its unread notifications, the same count as the bell inside it. */}
        {/* Every other area this user can open (components/areaSwitch.js). */}
        {switches.map((area) => {
          const Icon = area.Icon;
          const badge = area.key === "taskpro" ? taskUnread : 0;
          return (
            <button key={area.key} type="button" className="acc-item" onClick={() => go(area.path)}
              aria-label={badge ? `${area.label}, ${badge} unread` : area.label}>
              <Icon className="acc-icon" />
              <span className="acc-label">{area.label}</span>
              {badge > 0 && <span className="acc-badge">{badge > 9 ? "9+" : badge}</span>}
            </button>
          );
        })}
        <button type="button" className="acc-item" onClick={logout}>
          <FiLogOut className="acc-icon" />
          <span className="acc-label">Logout</span>
        </button>
      </div>
    </nav>
  );

  return (
    <div className="app-shell acc-square">
      {/* HEADER */}
      <header className="app-header">
        <button
          type="button"
          className="header-left header-left-btn"
          onClick={() => navigate("/accountant")}
        >
          <img src={logo} alt="BestServe" className="logo" />
          <span className="header-title">Accountant Panel</span>
        </button>

        <div className="header-right">
          {/* Pest Control shows every customer except Brigade; Deep Clean shows only Brigade */}
          <div className="acc-biz-switch" role="radiogroup" aria-label="Business">
            {BUSINESSES.map((b) => (
              <button key={b.key} type="button" role="radio" aria-checked={business === b.key}
                className={business === b.key ? "on" : ""} onClick={() => setBusiness(b.key)}>
                {b.label}
              </button>
            ))}
          </div>
          <NotificationsMenu iconOnly />
          <UserMenu user={user} onLogout={logout} actions={[]} />
        </div>
      </header>

      {/* BODY */}
      <div className="app-body">
        {!isMobile && <aside className="sidebar acc-sidebar">{nav}</aside>}


        <main className="main-content" ref={mainRef}>
          {/* The sidebar is hidden on phones, so offer the same menu above the page */}
          {isMobile && (
            <>
              <button
                type="button"
                className="acc-mobile-toggle"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <FiMenu /> Menu
              </button>
              {menuOpen && <div className="acc-mobile-panel">{nav}</div>}
            </>
          )} 
          <Outlet />
          {/* pop-ups for payment reminders that have just come due */}
          <ReminderAlerts />
        </main>
      </div>
    </div>
  );
}
