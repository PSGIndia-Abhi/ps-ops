import { useCallback, useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  HiOutlineSquares2X2, HiOutlineBuildingStorefront, HiOutlineClipboardDocumentList, HiOutlineChatBubbleLeftRight,
  HiOutlineFolderOpen, HiOutlineShieldCheck, HiOutlineSparkles, HiOutlineUserCircle, HiOutlineBars3,
  HiOutlineArrowRightOnRectangle, HiOutlinePhone, HiOutlineEnvelope, HiOutlineMapPin, HiOutlinePlus, HiOutlinePhoto, HiOutlineInboxStack,
} from "react-icons/hi2";
import logo from "../assets/logo.png";
import { apiFetch, safeJson } from "../api";
import useMe from "../hooks/useMe";
import NotificationsMenu from "../components/NotificationsMenu";
import UserMenu from "../components/UserMenu";
import { loadSavedOutlet, saveOutlet, SUPPORT_CONTACT } from "./portalUtils";
import CompanyAvatar from "../pages/clientAccounts/CompanyAvatar";
import PortalLoader from "./PortalLoader";
import OutletPicker from "./OutletPicker";
import "./clientPortal.css";

const NAV_GROUPS = [
  {
    label: "Overview",
    items: [
      { to: "/client", label: "Dashboard", icon: <HiOutlineSquares2X2 aria-hidden="true" />, end: true },
      { to: "/client/outlets", label: "Outlets", icon: <HiOutlineBuildingStorefront aria-hidden="true" /> },
    ],
  },
  {
    label: "Services",
    items: [
      { to: "/client/jobs", label: "Jobs & Visits", icon: <HiOutlineClipboardDocumentList aria-hidden="true" /> },
      { to: "/client/request-service", label: "Request a Service", icon: <HiOutlineSparkles aria-hidden="true" /> },
      { to: "/client/requests", label: "My Requests", icon: <HiOutlineInboxStack aria-hidden="true" />, badge: "requests" },
    ],
  },
  {
    label: "Support",
    items: [
      { to: "/client/complaints", label: "Complaints", icon: <HiOutlineChatBubbleLeftRight aria-hidden="true" /> },
    ],
  },
  {
    label: "Records",
    items: [
      { to: "/client/documents", label: "Documents", icon: <HiOutlineFolderOpen aria-hidden="true" /> },
      { to: "/client/photos", label: "Service Photos", icon: <HiOutlinePhoto aria-hidden="true" /> },
      { to: "/client/audits", label: "Audit Reports", icon: <HiOutlineShieldCheck aria-hidden="true" /> },
    ],
  },
];
const ALL_NAV = [
  ...NAV_GROUPS.flatMap((g) => g.items),
  { to: "/client/profile", label: "Profile", end: false },
];

// The portal font, loaded once and only used inside .cp-shell.
const FONT_HREF = "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap";
function useJakartaFont() {
  useEffect(() => {
    if (document.querySelector(`link[href="${FONT_HREF}"]`)) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = FONT_HREF;
    document.head.appendChild(link);
  }, []);
}

export default function ClientPortalLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user: me } = useMe();
  useJakartaFont();

  const [portal, setPortal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [outletId, setOutletIdState] = useState(loadSavedOutlet);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem("clientPortal.sidebarCollapsed") === "1";
    } catch {
      return false;
    }
  });

  // ☰ button: on phones it opens/closes the slide-out menu, on desktop it collapses the sidebar to icons.
  function toggleMenu() {
    if (window.matchMedia("(max-width: 860px)").matches) {
      setDrawerOpen((open) => !open);
      return;
    }
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("clientPortal.sidebarCollapsed", next ? "1" : "0");
      } catch {
        /* not remembered */
      }
      return next;
    });
  }

  const loadPortal = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch("/api/client-portal/me");
      const data = await safeJson(res);
      if (!res?.ok) throw new Error(data?.error || "Could not load your account");
      setPortal(data);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPortal();
  }, [loadPortal]);

  // Sidebar badge on "My Requests": requests still waiting for our team. Refreshed on every page change.
  const [waitingRequests, setWaitingRequests] = useState(0);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/api/client-portal/service-requests?status=open");
        const body = await safeJson(res);
        if (!cancelled && res?.ok) setWaitingRequests((body.requests || []).length);
      } catch {
        /* badge is optional */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [location.pathname]);
  const badges = { requests: waitingRequests };

  // Close the mobile drawer whenever the page changes.
  const [lastPath, setLastPath] = useState(location.pathname);
  if (lastPath !== location.pathname) {
    setLastPath(location.pathname);
    if (drawerOpen) setDrawerOpen(false);
  }

  // Forget a saved outlet the user no longer has access to.
  const validOutletId = useMemo(() => {
    if (!portal || !outletId) return "";
    return portal.outlets.some((o) => o.id === outletId) ? outletId : "";
  }, [portal, outletId]);

  const setOutletId = useCallback((id) => {
    setOutletIdState(id || "");
    saveOutlet(id || "");
  }, []);

  function logout() {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    navigate("/login");
  }

  const company = portal?.companies?.[0];
  const companyName = String(company?.display_name || company?.name || "").trim();
  const current = ALL_NAV.find((n) =>
    n.end ? location.pathname === n.to || location.pathname === `${n.to}/` : location.pathname.startsWith(n.to)
  );
  const pageTitle = current?.label || "Client Portal";

  // First load: show the real page frame (sidebar, top bar) with shimmering placeholders
  // instead of a blank screen, so the portal feels instant.
  if (loading && !portal) {
    return (
      <div className={`cp-shell cp-shell-loading ${collapsed ? "collapsed" : ""}`} aria-busy="true" aria-label="Loading your portal">
        <aside className="cp-sidebar">
          <div className="cp-brand">
            <span className="cp-brand-mark"><img src={logo} alt="" /></span>
            <span className="cp-brand-text">
              <strong>BestServe</strong>
              <small>Client Portal</small>
            </span>
          </div>
          <div className="cp-sk-side cp-sk-company" />
          <div className="cp-sk-nav">
            {Array.from({ length: 7 }).map((_, i) => <div key={i} className="cp-sk-side cp-sk-link" />)}
          </div>
          <div className="cp-sk-side cp-sk-card" />
        </aside>
        <div className="cp-main">
          <header className="cp-topbar">
            <div className="cp-sk-line w-160" />
            <div className="cp-topbar-right">
              <div className="cp-sk-line w-140 tall" />
              <div className="cp-sk-dot" />
              <div className="cp-sk-dot" />
            </div>
          </header>
          <main className="cp-content">
            <PortalLoader label="Loading your portal…" />
          </main>
        </div>
      </div>
    );
  }

  if (error && !portal) {
    return (
      <div className="cp-fullscreen">
        <div className="cp-noaccess">
          <img src={logo} alt="BestServe" />
          <h2>We couldn’t open your portal</h2>
          <p>{error}</p>
          <div className="cp-noaccess-actions">
            <button className="cp-btn" onClick={loadPortal}>Try again</button>
            <button className="cp-btn cp-btn-ghost" onClick={logout}>Log out</button>
          </div>
        </div>
      </div>
    );
  }

  const outlets = portal.outlets || [];

  return (
    <div className={`cp-shell ${collapsed ? "collapsed" : ""}`}>
      <aside className={`cp-sidebar ${drawerOpen ? "open" : ""}`}>
        <div className="cp-brand">
          <span className="cp-brand-mark"><img src={logo} alt="" /></span>
          <span className="cp-brand-text">
            <strong>BestServe</strong>
            <small>Client Portal</small>
          </span>
        </div>

        <div className="cp-company" title={companyName}>
          <CompanyAvatar name={companyName} size={38} className="cp-company-avatar-modern" />
          <div className="cp-company-text">
            <strong>{companyName}</strong>
            <small>
              <HiOutlineMapPin aria-hidden="true" />
              {portal.access === "company" ? `All outlets · ${outlets.length}` : `${outlets.length} outlet${outlets.length === 1 ? "" : "s"}`}
            </small>
          </div>
        </div>

        <nav className="cp-nav" aria-label="Portal">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="cp-nav-group">
              <span className="cp-nav-label">{group.label}</span>
              {group.items.map(({ to, label, icon, end, badge }) => (
                <NavLink key={to} to={to} end={end} title={label} className={({ isActive }) => `cp-nav-link ${isActive ? "active" : ""}`}>
                  {icon}
                  <span>{label}</span>
                  {badge && badges[badge] > 0 && <b className="cp-nav-badge" aria-label={`${badges[badge]} waiting`}>{badges[badge]}</b>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="cp-manager cp-support">
          <div className="cp-manager-top">
            <span className="cp-manager-avatar cp-support-logo"><img src={logo} alt="" /></span>
            <div>
              <small>Contact BestServe</small>
              <strong>We’re here to help</strong>
            </div>
          </div>
          <a className="cp-support-line" href={`mailto:${SUPPORT_CONTACT.email}`}>
            <HiOutlineEnvelope aria-hidden="true" /> <span>{SUPPORT_CONTACT.email}</span>
          </a>
          <a className="cp-support-line" href={`tel:${SUPPORT_CONTACT.phone}`}>
            <HiOutlinePhone aria-hidden="true" /> <span>{SUPPORT_CONTACT.phoneDisplay}</span>
          </a>
        </div>

        <div className="cp-side-foot">
          <NavLink to="/client/profile" title="Profile" className={({ isActive }) => `cp-nav-link ${isActive ? "active" : ""}`}>
            <HiOutlineUserCircle aria-hidden="true" /><span>Profile</span>
          </NavLink>
          <button className="cp-logout" onClick={logout} title="Log out"><HiOutlineArrowRightOnRectangle aria-hidden="true" /> <span>Log out</span></button>
        </div>
      </aside>

      {drawerOpen && <div className="cp-backdrop" onClick={() => setDrawerOpen(false)} />}

      <div className="cp-main">
        <header className="cp-topbar">
          <button className="cp-icon-btn cp-menu-btn" onClick={toggleMenu} aria-label="Toggle menu">
            <HiOutlineBars3 />
          </button>
          <div className="cp-topbar-title">
            <h1 className="cp-page-title">{pageTitle}</h1>
            <small>{companyName}</small>
          </div>

          {/* Dashboard only: outlet filter beside the title. */}
          {(location.pathname === "/client" || location.pathname === "/client/") && (
            <div className="cp-topbar-tools">
              {(portal.outlets || []).length > 0 && (
                <OutletPicker outlets={portal.outlets} value={validOutletId} onChange={setOutletId} className="cp-picker-top" />
              )}
            </div>
          )}

          <div className="cp-topbar-right">
            <button className="cp-btn cp-topbar-cta" onClick={() => navigate("/client/request-service")}>
              <HiOutlinePlus /> <span>Request service</span>
            </button>
            <NotificationsMenu iconOnly />
            <UserMenu
              user={me}
              onLogout={logout}
              actions={[{ label: "Profile", onClick: () => navigate("/client/profile") }]}
            />
          </div>
        </header>

        <main className="cp-content">
          <Outlet context={{ portal, outletId: validOutletId, setOutletId }} />
        </main>
      </div>
    </div>
  );
}
