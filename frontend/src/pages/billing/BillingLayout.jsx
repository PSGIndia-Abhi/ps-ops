import { Suspense, useEffect, useRef, useState } from "react";
import { Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  FiBarChart2,
  FiCheckSquare,
  FiChevronsLeft,
  FiChevronsRight,
  FiClipboard,
  FiEdit3,
  FiFileText,
  FiGrid,
  FiHome,
  FiLayers,
  FiLogOut,
  FiMenu,
  FiPlayCircle,
  FiZap,
} from "react-icons/fi";
import logo from "../../assets/logo.png";
import useMe from "../../hooks/useMe";
import useStackedTables from "../../hooks/useStackedTables";
import NotificationsMenu from "../../components/NotificationsMenu";
import UserMenu from "../../components/UserMenu";
import { useAreaSwitches } from "../../components/areaSwitch";
import { TASKPRO_HOME, TASKPRO_ROLES } from "../taskpro/access";
import { billingGet } from "./billingApi";
import { BILLING_HOME, useBillingMe } from "./access";
import { CenterSpinner } from "./Skeletons";
import "../../layouts/AccountantLayout.css";
import "../accountant/accountant.css";
import "./billing.css";

// The Billing area (Invoice Generation) for the Accounts department (Accounts Head / Executive)
// and the Service Coordinator. Same look as the Accountant Panel; the menu follows the user's
// billing permissions (GET /api/billing/me).

// The permission each page needs (the API checks it again on every call).
// A list = any one of them.
const PAGE_PERMISSION = {
  dashboard: "VIEW_BILLING",
  sos: ["VIEW_SERVICE_TRACKER", "VIEW_BILLING"],
  "my-report": ["MANAGE_SERVICE_PLANS", "VIEW_SERVICE_TRACKER"],
  // Service cards (Service Coordinator): allowed by role, see navFor; the API checks it on every call.
  "service-cards": ["MANAGE_SERVICE_PLANS", "VIEW_SERVICE_TRACKER"],
  "my-accounts-report": "VIEW_BILLING",
  run: "VIEW_BILLING",
  generate: "GENERATE_INVOICE",
  drafts: "VIEW_BILLING",
  invoices: "VIEW_BILLING",
  brigade: "VIEW_BILLING",
  masters: "VIEW_BILLING",
  contracts: "VIEW_BILLING",
  pos: "VIEW_BILLING",
  descriptions: "VIEW_BILLING",
  frequencies: "VIEW_BILLING",
};

// Pages that belong to a menu item without being in the menu (opened from Masters).
const MENU_OF = { contracts: "masters", pos: "masters", descriptions: "masters", frequencies: "masters" };

/**
 * The menu: flat sections, every item one click away. Accounts (VIEW_BILLING) bill; the Service
 * Coordinator (MANAGE_SERVICE_PLANS) plans services. Someone with both (admin) sees both sections.
 */
function navFor(can, drafts, role = "") {
  const accounts = can("VIEW_BILLING");
  const coordinator = can("MANAGE_SERVICE_PLANS") || (!accounts && can("VIEW_SERVICE_TRACKER"));
  const sections = [];
  if (accounts) {
    sections.push(
      {
        heading: "Billing",
        items: [
          { key: "dashboard", label: "Dashboard", icon: FiGrid },
          // Generate Invoice: a manual (extra) invoice, made and issued in one go - needs both permissions
          ...(can("GENERATE_INVOICE") && can("ISSUE_INVOICE") ? [{ key: "generate", label: "Generate Invoice", icon: FiZap }] : []),
          { key: "run", label: "Bill Run", icon: FiPlayCircle },
          { key: "drafts", label: "Draft", icon: FiEdit3, badge: drafts },
          { key: "invoices", label: "Invoices", icon: FiFileText },
          // Brigade invoices (Brigade POs -> completed services -> BSBR invoices), the same screens as the Brigade panel
          { key: "brigade", label: "Brigade", icon: FiHome },
          { key: "sos", label: "Monthly SOS", icon: FiCheckSquare },
          // The Accounts Executive's own report (bills generated, how they reached customers) with Excel.
          ...(role === "Accounts Executive" ? [{ key: "my-accounts-report", label: "My report", icon: FiBarChart2 }] : []),
        ],
      },
      {
        heading: "Setup",
        items: [{ key: "masters", label: "Masters", icon: FiLayers }],
      }
    );
  }
  // The Service Coordinator: the monthly SOS only, no dashboard (Accounts reach the SOS from Billing).
  if (coordinator && !accounts) {
    sections.push({
      key: "coordinator",
      heading: "", // no heading: just the Monthly SOS item
      items: [
        { key: "sos", label: "Monthly SOS", icon: FiCheckSquare },
        // Technicians' monthly service cards: the same review page as the Admin Assistant (own branch),
        // to approve what the assistant has not done yet. By role: the API allows it by role too.
        ...(role === "Service Coordinator" ? [{ key: "service-cards", label: "Service Cards", icon: FiClipboard }] : []),
        // Their own report (SOS, service start / stop) with Excel download.
        { key: "my-report", label: "My report", icon: FiBarChart2 },
      ],
    });
  }
  return sections;
}

export default function BillingLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useMe();
  const me = useBillingMe();
  // The other areas this user can open, at the bottom of the menu (components/areaSwitch.js).
  const switches = useAreaSwitches("billing");
  const role = localStorage.getItem("role") || "";
  const mainRef = useRef(null);
  useStackedTables(mainRef);

  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [menuOpen, setMenuOpen] = useState(false);
  // Desktop menu collapsed to its icons (remembered on this computer).
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("billingNavCollapsed") === "1");
  const toggleCollapsed = () =>
    setCollapsed((c) => {
      localStorage.setItem("billingNavCollapsed", c ? "0" : "1");
      return !c;
    });
  const [drafts, setDrafts] = useState(0);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Number of drafts waiting to be issued (the count on "Draft", shown even at 0), refreshed per page.
  const accounts = me.can("VIEW_BILLING");
  useEffect(() => {
    if (!accounts) return undefined;
    let live = true;
    billingGet("/invoices?status=DRAFT&page_size=1")
      .then((r) => live && setDrafts(r?.total || 0))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [accounts, location.pathname]);

  // The permissions call failed (server down or still starting, network): say so and offer a retry,
  // instead of treating it as "no billing access" and bouncing back to Tasks.
  if (me.ready && me.error) {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
        <div className="bl-msg err" role="alert" style={{ maxWidth: 460, textAlign: "center" }}>
          <p style={{ margin: "0 0 6px", fontWeight: 600 }}>Could not load Billing</p>
          <p style={{ margin: "0 0 12px" }}>The server did not answer. It may be starting up; try again in a moment.</p>
          <span className="ac-actions" style={{ justifyContent: "center", gap: 8 }}>
            <button type="button" className="ac-btn" onClick={me.retry}>Try again</button>
            <button type="button" className="ac-btn" onClick={() => navigate(TASKPRO_ROLES.includes(role) ? TASKPRO_HOME : "/")}>Go back</button>
          </span>
        </div>
      </div>
    );
  }
  if (me.ready && !me.permissions.length) {
    return <Navigate to={TASKPRO_ROLES.includes(role) ? TASKPRO_HOME : "/"} replace />;
  }
  // A page the user's permissions do not cover (e.g. typed into the address bar) opens their home instead.
  const section = location.pathname.slice(BILLING_HOME.length + 1).split("/")[0];
  const needed = PAGE_PERMISSION[section];
  const allowed = !needed || (Array.isArray(needed) ? needed.some((p) => me.can(p)) : me.can(needed));
  if (me.ready && !allowed) return <Navigate to={BILLING_HOME} replace />;

  const nav = navFor(me.can, drafts, role);
  // An SOS opened from the Bill Run (?from=run) keeps the Bill Run tab lit.
  const current = section === "sos" && new URLSearchParams(location.search).get("from") === "run" ? "run" : MENU_OF[section] || section;

  function go(path) {
    setMenuOpen(false);
    navigate(path);
  }

  function logout() {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    navigate("/login");
  }

  // Icons only when the desktop menu is collapsed (never in the mobile panel).
  const slim = collapsed && !isMobile;
  const navEl = (
    <nav className="acc-nav bl-nav">
      {!isMobile && (
        // a row like the menu items: icon + "Collapse menu"; collapsed, the icon alone
        <button type="button" className="bl-nav-item bl-nav-collapse" onClick={toggleCollapsed}
          title={collapsed ? "Expand menu" : "Collapse menu"} aria-label={collapsed ? "Expand menu" : "Collapse menu"} aria-expanded={!collapsed}>
          {collapsed ? <FiChevronsRight className="acc-icon" /> : <FiChevronsLeft className="acc-icon" />}
          <span className="acc-label">Collapse menu</span>
        </button>
      )}
      {nav.map((sec) => (
        <div key={sec.key || sec.heading} className="bl-nav-sec">
          {sec.heading && <div className="bl-nav-heading">{sec.heading}</div>}
          {sec.items.map((item) => {
            const Icon = item.icon;
            const active = current === item.key;
            return (
              <button key={item.key} type="button" className={`bl-nav-item ${active ? "active" : ""}`} onClick={() => go(`${BILLING_HOME}/${item.key}`)} aria-current={active ? "page" : undefined}
                title={slim ? item.label : undefined} aria-label={slim ? item.label : undefined}>
                <Icon className="acc-icon" />
                <span className="acc-label">{item.label}</span>
                {typeof item.badge === "number" && <span className={`bl-nav-badge${item.badge ? "" : " is-zero"}`}>{item.badge}</span>}
              </button>
            );
          })}
        </div>
      ))}
      <div className="acc-foot">
        {/* The user's other areas (components/areaSwitch.js). */}
        {switches.map((area) => {
          const Icon = area.Icon;
          return (
            <button key={area.key} type="button" className="acc-item" onClick={() => go(area.path)} title={slim ? area.label : undefined} aria-label={slim ? area.label : undefined}>
              <Icon className="acc-icon" />
              <span className="acc-label">{area.label}</span>
            </button>
          );
        })}
        <button type="button" className="acc-item" onClick={logout} title={slim ? "Logout" : undefined} aria-label={slim ? "Logout" : undefined}>
          <FiLogOut className="acc-icon" />
          <span className="acc-label">Logout</span>
        </button>
      </div>
    </nav>
  );

  return (
    <div className="app-shell acc-square bl-app">
      <header className="app-header">
        <button type="button" className="header-left header-left-btn" onClick={() => navigate(BILLING_HOME)}>
          <img src={logo} alt="BestServe" className="logo" />
          <span className="header-title">{me.ready && !accounts ? "Service Coordinator" : "Accounts Department"}</span>
        </button>
        <div className="header-right">
          <NotificationsMenu iconOnly />
          <UserMenu user={user} onLogout={logout} actions={[]} />
        </div>
      </header>

      <div className="app-body">
        {!isMobile && <aside className={`sidebar acc-sidebar${collapsed ? " bl-collapsed" : ""}`}>{me.ready && navEl}</aside>}
        <main className="main-content" ref={mainRef}>
          {isMobile && (
            <>
              <button type="button" className="acc-mobile-toggle" onClick={() => setMenuOpen((o) => !o)}>
                <FiMenu /> Menu
              </button>
              {menuOpen && <div className="acc-mobile-panel">{navEl}</div>}
            </>
          )}
          {/* each billing page is loaded when first opened (see router.jsx): a spinner meanwhile */}
          {me.ready ? <Suspense fallback={<CenterSpinner label="Loading" />}><Outlet context={{ me }} /></Suspense> : <CenterSpinner label="Loading billing" />}
        </main>
      </div>
    </div>
  );
}
