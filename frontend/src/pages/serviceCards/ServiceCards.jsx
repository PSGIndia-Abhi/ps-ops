import { useCallback, useEffect, useMemo, useState } from "react";
import {
  HiOutlineClipboardDocumentCheck, HiOutlineMagnifyingGlass, HiOutlineCheckCircle, HiOutlineXCircle,
  HiOutlineClock, HiOutlineExclamationTriangle, HiOutlineXMark, HiOutlineChevronLeft, HiOutlineChevronRight,
  HiOutlinePhoto, HiOutlineArrowUturnLeft, HiOutlineMagnifyingGlassPlus, HiOutlineMagnifyingGlassMinus,
  HiOutlineArrowPath,
} from "react-icons/hi2";
import { apiFetch, safeJson } from "../../api";
import StatusAlertModal from "../../components/StatusAlertModal";
import "./ServiceCards.css";

// Admin > Service cards: review the signed service cards technicians upload every month.
// Approve -> the card shows in that outlet's client portal (Service photos). Reject / withdraw
// need a reason; the technician sees it in the app and the reminder comes back.
// API: backend/src/routes/service-cards.routes.js (/api/service-cards/admin...).

const TABS = [
  { key: "PENDING", label: "Waiting for approval", icon: HiOutlineClock },
  { key: "APPROVED", label: "Approved", icon: HiOutlineCheckCircle },
  { key: "REJECTED", label: "Rejected", icon: HiOutlineXCircle },
  { key: "MISSING", label: "Missing", icon: HiOutlineExclamationTriangle },
];
const STATUS_LABEL = { PENDING: "Waiting for approval", APPROVED: "Approved", REJECTED: "Rejected" };
const HISTORY_LABEL = {
  UPLOADED: "Uploaded", REPLACED: "Photos replaced", APPROVED: "Approved",
  REJECTED: "Rejected", WITHDRAWN: "Approval withdrawn", DELETED: "Deleted",
};
const PAGE_SIZE = 15;
const MAX_REASON = 300;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const monthLabel = (m) => {
  const [y, mm] = String(m || "").split("-").map(Number);
  return y && mm ? `${MONTHS[mm - 1]} ${y}` : "—";
};
const thisMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
const lastMonth = () => {
  const [y, m] = thisMonth().split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};
const formatWhen = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
};
const formatDay = (ymd) => {
  if (!ymd) return "—";
  const d = new Date(`${ymd}T00:00:00`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};
const companyLabel = (c) => c.display_name || c.name || c.id;

async function errorText(res, fallback) {
  const data = await safeJson(res);
  return data?.error || fallback;
}

// An image streamed from the API with the login token (no public links).
function AuthImage({ path, alt, className, onClick }) {
  // Keyed by path, so a new path shows the loader until its own image arrives.
  const [loaded, setLoaded] = useState({ path: null, url: null, failed: false });
  useEffect(() => {
    if (!path) return undefined;
    let url = null;
    let alive = true;
    apiFetch(path)
      .then(async (res) => {
        if (!res?.ok) throw new Error("failed");
        const blob = await res.blob();
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setLoaded({ path, url, failed: false });
      })
      .catch(() => alive && setLoaded({ path, url: null, failed: true }));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  const current = loaded.path === path;
  const failed = current && loaded.failed;
  const src = current ? loaded.url : null;
  if (!path || failed) return <span className={`scd-img-missing ${className || ""}`}><HiOutlinePhoto /></span>;
  if (!src) return <span className={`scd-img-loading ${className || ""}`} />;
  return <img src={src} alt={alt} className={className} onClick={onClick} />;
}

export default function ServiceCards() {
  const [tab, setTab] = useState("PENDING");
  const [month, setMonth] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [technicianId, setTechnicianId] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [companies, setCompanies] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [data, setData] = useState({ total: 0, counts: { PENDING: 0, APPROVED: 0, REJECTED: 0 }, cards: [] });
  const [missing, setMissing] = useState({ total: 0, rows: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [openId, setOpenId] = useState(null);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // Filter lists (best effort: the page still works without them).
  useEffect(() => {
    apiFetch("/api/companies").then(safeJson).then((rows) => Array.isArray(rows) && setCompanies(rows)).catch(() => {});
    apiFetch("/api/users?role=technician").then(safeJson).then((rows) => Array.isArray(rows) && setTechnicians(rows)).catch(() => {});
  }, []);

  // Search waits for the user to stop typing.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  // The Missing tab is always for one month (default: last month).
  const missingMonth = month || lastMonth();

  // Back to page 1 and no ticks when a filter or the tab changes.
  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [tab, month, companyId, technicianId, search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const q = new URLSearchParams();
    if (companyId) q.set("company_id", companyId);
    if (technicianId) q.set("technician_id", technicianId);
    if (search) q.set("search", search);
    try {
      if (tab === "MISSING") {
        q.set("month", missingMonth);
        const res = await apiFetch(`/api/service-cards/admin/missing?${q}`);
        if (!res?.ok) throw new Error(await errorText(res, "Could not load the missing cards"));
        setMissing(await safeJson(res));
        // Keep the tab counts fresh too.
        const countsQ = new URLSearchParams(q);
        countsQ.delete("month");
        if (month) countsQ.set("month", month);
        countsQ.set("page_size", "1");
        const cRes = await apiFetch(`/api/service-cards/admin?${countsQ}`);
        const cData = cRes?.ok ? await safeJson(cRes) : null;
        if (cData) setData((d) => ({ ...d, counts: cData.counts }));
      } else {
        q.set("status", tab);
        if (month) q.set("month", month);
        q.set("page", String(page));
        q.set("page_size", String(PAGE_SIZE));
        const res = await apiFetch(`/api/service-cards/admin?${q}`);
        if (!res?.ok) throw new Error(await errorText(res, "Could not load the service cards"));
        setData(await safeJson(res));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [tab, month, missingMonth, companyId, technicianId, search, page]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  const pages = Math.max(1, Math.ceil((data.total || 0) / PAGE_SIZE));
  const pageIds = useMemo(() => data.cards.map((c) => c.id), [data.cards]);
  const allTicked = pageIds.length > 0 && pageIds.every((id) => selected.has(id));

  const toggle = (id) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const toggleAll = () => setSelected(allTicked ? new Set() : new Set(pageIds.slice(0, 50)));

  async function approveSelected() {
    const ids = [...selected].slice(0, 50);
    if (!ids.length) return;
    setBusy(true);
    try {
      const res = await apiFetch("/api/service-cards/admin/approve-bulk", { method: "POST", body: JSON.stringify({ ids }) });
      if (!res?.ok) throw new Error(await errorText(res, "Could not approve the cards"));
      const out = await safeJson(res);
      const skipped = out?.skipped?.length || 0;
      setStatus({
        type: skipped ? "error" : "success",
        message: `${out?.approved?.length || 0} card${out?.approved?.length === 1 ? "" : "s"} approved${skipped ? `, ${skipped} skipped (no longer waiting for approval)` : ""}.`,
      });
      setSelected(new Set());
      setReloadKey((n) => n + 1);
      window.dispatchEvent(new Event("service-cards-changed")); // sidebar badge
    } catch (err) {
      setStatus({ type: "error", message: err.message });
    } finally {
      setBusy(false);
    }
  }

  const counts = data.counts || {};
  const filtered = Boolean(month || companyId || technicianId || search);

  return (
    <div className="scd-page">
      <header className="scd-hero">
        <div className="scd-hero-text">
          <span className="scd-hero-icon"><HiOutlineClipboardDocumentCheck /></span>
          <div>
            <h2>Service cards</h2>
            <p>Signed service cards uploaded by technicians every month. An approved card appears in that outlet's client portal, under Service photos.</p>
          </div>
        </div>
        <div className="scd-stats">
          <div className="scd-stat"><HiOutlineClock /><div><strong>{counts.PENDING ?? 0}</strong><span>Waiting</span></div></div>
          <div className="scd-stat"><HiOutlineCheckCircle /><div><strong>{counts.APPROVED ?? 0}</strong><span>Approved</span></div></div>
          <div className="scd-stat"><HiOutlineXCircle /><div><strong>{counts.REJECTED ?? 0}</strong><span>Rejected</span></div></div>
        </div>
      </header>

      <div className="scd-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? "active" : ""} onClick={() => setTab(t.key)}>
            <t.icon aria-hidden="true" /> {t.label}
            {t.key !== "MISSING" && <span className="scd-tab-count">{counts[t.key] ?? 0}</span>}
            {t.key === "MISSING" && tab === "MISSING" && <span className="scd-tab-count">{missing.total}</span>}
          </button>
        ))}
      </div>

      <div className="scd-filters">
        <label className="scd-search">
          <HiOutlineMagnifyingGlass aria-hidden="true" />
          <input type="search" placeholder="Search customer, outlet, city or technician" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
        </label>
        <label className="scd-field">
          <span>Month</span>
          <input type="month" value={tab === "MISSING" ? missingMonth : month} max={thisMonth()} onChange={(e) => setMonth(e.target.value)} />
          {month && <button type="button" className="scd-clear" onClick={() => setMonth("")} aria-label="Clear month"><HiOutlineXMark /></button>}
        </label>
        {companies.length > 0 && (
          <label className="scd-field">
            <span>Customer</span>
            <select value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              <option value="">All customers</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{companyLabel(c)}</option>)}
            </select>
          </label>
        )}
        {technicians.length > 0 && (
          <label className="scd-field">
            <span>Technician</span>
            <select value={technicianId} onChange={(e) => setTechnicianId(e.target.value)}>
              <option value="">All technicians</option>
              {technicians.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}
        <button type="button" className="scd-btn scd-btn-ghost" onClick={() => setReloadKey((n) => n + 1)} disabled={loading}>
          <HiOutlineArrowPath aria-hidden="true" /> Refresh
        </button>
      </div>

      {tab === "PENDING" && selected.size > 0 && (
        <div className="scd-bulkbar">
          <span>{selected.size} card{selected.size === 1 ? "" : "s"} selected</span>
          <button type="button" className="scd-btn scd-btn-ghost" onClick={() => setSelected(new Set())}>Clear</button>
          <button type="button" className="scd-btn scd-btn-approve" disabled={busy} onClick={approveSelected}>
            <HiOutlineCheckCircle aria-hidden="true" /> {busy ? "Approving…" : `Approve selected (${selected.size})`}
          </button>
        </div>
      )}

      {error && (
        <div className="scd-error">{error}<button type="button" className="scd-btn scd-btn-ghost" onClick={() => setReloadKey((n) => n + 1)}>Retry</button></div>
      )}

      <section className="scd-card">
        {tab === "MISSING" ? (
          <MissingTable rows={missing.rows} loading={loading} month={missingMonth} />
        ) : (
          <>
            <div className="scd-table-wrap">
              <table className="scd-table">
                <thead>
                  <tr>
                    {tab === "PENDING" && (
                      <th className="scd-check"><input type="checkbox" checked={allTicked} onChange={toggleAll} aria-label="Select all on this page" /></th>
                    )}
                    <th>Month</th>
                    <th>Customer · Outlet</th>
                    <th>Technician</th>
                    <th>Uploaded on</th>
                    <th>Photos</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && data.cards.length === 0 && Array.from({ length: 5 }).map((_, i) => (
                    <tr key={`s${i}`}><td colSpan={7}><div className="scd-skel" /></td></tr>
                  ))}
                  {!loading && !error && data.cards.length === 0 && (
                    <tr><td colSpan={7} className="scd-empty">{filtered ? "No cards match these filters." : tab === "PENDING" ? "Nothing waiting for approval." : "No cards here yet."}</td></tr>
                  )}
                  {data.cards.map((c) => (
                    <tr key={c.id} className={openId === c.id ? "active" : ""} onClick={() => setOpenId(c.id)}>
                      {tab === "PENDING" && (
                        <td className="scd-check" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} aria-label="Select card" />
                        </td>
                      )}
                      <td className="scd-nowrap">{monthLabel(c.month)}</td>
                      <td>
                        <strong className="scd-cell-title">{c.company_name}</strong>
                        <small className="scd-cell-sub">{c.site_name}{c.city ? `, ${c.city}` : ""}</small>
                      </td>
                      <td>{c.technician?.name || "—"}</td>
                      <td className="scd-nowrap">{formatWhen(c.uploaded_at)}</td>
                      <td>
                        <span className="scd-thumbcell">
                          <AuthImage path={c.thumb_path} alt="" className="scd-thumb" />
                          <span>{c.photo_count}</span>
                        </span>
                      </td>
                      <td>
                        <span className={`scd-pill scd-pill-${c.status.toLowerCase()}`}>{STATUS_LABEL[c.status]}</span>
                        {c.status === "REJECTED" && c.reject_reason && <small className="scd-cell-sub scd-reason" title={c.reject_reason}>{c.reject_reason}</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.total > 0 && (
              <footer className="scd-pager">
                <span>{(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, data.total)} of {data.total}</span>
                <div>
                  <button type="button" className="scd-btn scd-btn-ghost" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}><HiOutlineChevronLeft /> Previous</button>
                  <span className="scd-muted">Page {page} of {pages}</span>
                  <button type="button" className="scd-btn scd-btn-ghost" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>Next <HiOutlineChevronRight /></button>
                </div>
              </footer>
            )}
          </>
        )}
      </section>

      {openId && (
        <CardPanel
          id={openId}
          onClose={() => setOpenId(null)}
          onChanged={(message) => {
            setStatus({ type: "success", message });
            setSelected((s) => {
              const next = new Set(s);
              next.delete(openId);
              return next;
            });
            setReloadKey((n) => n + 1);
            window.dispatchEvent(new Event("service-cards-changed")); // sidebar badge
          }}
          onError={(message) => setStatus({ type: "error", message })}
        />
      )}

      <StatusAlertModal status={status} onClose={() => setStatus(null)} />
    </div>
  );
}

function MissingTable({ rows, loading, month }) {
  return (
    <>
      <p className="scd-missing-note">
        Technicians with completed visits in <b>{monthLabel(month)}</b> who have not uploaded the outlet's card, or whose card was rejected.
      </p>
      <div className="scd-table-wrap">
        <table className="scd-table">
          <thead>
            <tr><th>Technician</th><th>Customer · Outlet</th><th>Visits</th><th>Card</th></tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 && Array.from({ length: 5 }).map((_, i) => <tr key={`s${i}`}><td colSpan={4}><div className="scd-skel" /></td></tr>)}
            {!loading && rows.length === 0 && <tr><td colSpan={4} className="scd-empty">Every card for {monthLabel(month)} is in.</td></tr>}
            {rows.map((r) => (
              <tr key={`${r.technician.id}-${r.site_id}`} className="scd-static">
                <td>{r.technician.name}</td>
                <td>
                  <strong className="scd-cell-title">{r.company_name}</strong>
                  <small className="scd-cell-sub">{r.site_name}{r.city ? `, ${r.city}` : ""}</small>
                </td>
                <td>{r.visits}</td>
                <td>
                  {r.card_status === "REJECTED"
                    ? <span className="scd-pill scd-pill-rejected">Rejected</span>
                    : <span className="scd-pill scd-pill-missing">Not uploaded</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// Side panel: photos full size (zoom, previous / next), note, that month's visits at the outlet,
// history, and the review actions.
function CardPanel({ id, onClose, onChanged, onError }) {
  const [card, setCard] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(false);
  const [mode, setMode] = useState(null); // null | "reject" | "withdraw"
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setCard(null);
    setLoadError(null);
    setIndex(0);
    setZoom(false);
    setMode(null);
    setReason("");
    apiFetch(`/api/service-cards/admin/${encodeURIComponent(id)}`)
      .then(async (res) => {
        if (!res?.ok) throw new Error(await errorText(res, "Could not load the card"));
        const data = await safeJson(res);
        if (alive) setCard(data.card);
      })
      .catch((err) => alive && setLoadError(err.message));
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      if (!card?.photos?.length) return;
      if (e.key === "ArrowRight") setIndex((i) => (i + 1) % card.photos.length);
      if (e.key === "ArrowLeft") setIndex((i) => (i - 1 + card.photos.length) % card.photos.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card, onClose]);

  async function act(action) {
    const body = action === "approve" ? undefined : JSON.stringify({ reason: reason.trim() });
    setBusy(true);
    try {
      const res = await apiFetch(`/api/service-cards/admin/${encodeURIComponent(id)}/${action}`, { method: "POST", body });
      if (!res?.ok) throw new Error(await errorText(res, "Could not save"));
      const messages = {
        approve: "Card approved. The client can see it now.",
        reject: "Card rejected. The technician will see the reason.",
        withdraw: "Approval withdrawn. The card is no longer shown to the client.",
      };
      onChanged(messages[action]);
      onClose();
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const photos = card?.photos || [];
  const photo = photos[index];
  const reasonOk = reason.trim().length >= 3 && reason.trim().length <= MAX_REASON;

  return (
    <div className="scd-overlay" onClick={onClose}>
      <aside className="scd-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Service card">
        <header className="scd-panel-head">
          <div>
            <h3>{card ? `${card.company_name} · ${card.site_name}` : "Service card"}</h3>
            {card && <small>{card.label} · {card.technician?.name}{card.city ? ` · ${card.city}` : ""}</small>}
          </div>
          <button type="button" className="scd-icon-btn" onClick={onClose} aria-label="Close"><HiOutlineXMark /></button>
        </header>

        {loadError && <div className="scd-error">{loadError}</div>}
        {!card && !loadError && <div className="scd-panel-body"><div className="scd-skel scd-skel-tall" /></div>}

        {card && (
          <div className="scd-panel-body">
            <div className="scd-status-row">
              <span className={`scd-pill scd-pill-${card.status.toLowerCase()}`}>{STATUS_LABEL[card.status]}</span>
              <span className="scd-muted">Uploaded {formatWhen(card.uploaded_at)}</span>
            </div>
            {card.reject_reason && <div className="scd-reason-box"><b>Reason:</b> {card.reject_reason}</div>}

            <div className={`scd-viewer ${zoom ? "zoomed" : ""}`}>
              {photo ? (
                <AuthImage path={photo.path} alt={photo.file_name} className="scd-viewer-img" onClick={() => setZoom((z) => !z)} />
              ) : (
                <span className="scd-muted">No photos</span>
              )}
              {photos.length > 1 && (
                <>
                  <button type="button" className="scd-nav prev" onClick={() => setIndex((i) => (i - 1 + photos.length) % photos.length)} aria-label="Previous photo"><HiOutlineChevronLeft /></button>
                  <button type="button" className="scd-nav next" onClick={() => setIndex((i) => (i + 1) % photos.length)} aria-label="Next photo"><HiOutlineChevronRight /></button>
                </>
              )}
              {photo && (
                <button type="button" className="scd-zoom" onClick={() => setZoom((z) => !z)} aria-label={zoom ? "Zoom out" : "Zoom in"}>
                  {zoom ? <HiOutlineMagnifyingGlassMinus /> : <HiOutlineMagnifyingGlassPlus />}
                </button>
              )}
            </div>
            {photos.length > 1 && (
              <div className="scd-strip">
                {photos.map((p, i) => (
                  <button type="button" key={p.id} className={i === index ? "active" : ""} onClick={() => setIndex(i)} aria-label={`Photo ${i + 1}`}>
                    <AuthImage path={p.path} alt="" className="scd-strip-img" />
                  </button>
                ))}
              </div>
            )}
            {photo && <p className="scd-muted scd-center">Photo {index + 1} of {photos.length} · {photo.file_name}</p>}

            <section className="scd-section">
              <h4>Technician's note</h4>
              <p>{card.note || <span className="scd-muted">No note</span>}</p>
            </section>

            <section className="scd-section">
              <h4>Completed visits at this outlet in {card.label}</h4>
              {card.visits.length === 0 ? (
                <p className="scd-muted">No completed visits found for this month.</p>
              ) : (
                <table className="scd-mini">
                  <thead><tr><th>Date</th><th>Service</th><th>Visit</th><th>Job</th></tr></thead>
                  <tbody>
                    {card.visits.map((v) => (
                      <tr key={v.visit_id} className={v.by_this_technician ? "" : "scd-other"} title={v.technicians || undefined}>
                        <td>{formatDay(v.date)}</td>
                        <td>{v.service || "—"}</td>
                        <td>{v.visit_number ?? "—"}</td>
                        <td>{v.job_code}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="scd-section">
              <h4>History</h4>
              <ol className="scd-history">
                {card.history.map((h, i) => (
                  <li key={i}>
                    <b>{HISTORY_LABEL[h.action] || h.action}</b> by {h.by || "—"} · {formatWhen(h.at)}
                    {h.reason && <div className="scd-muted">“{h.reason}”</div>}
                  </li>
                ))}
              </ol>
            </section>
          </div>
        )}

        {card && (
          <footer className="scd-panel-foot">
            {mode ? (
              <div className="scd-reason-form">
                <label htmlFor="scd-reason">{mode === "reject" ? "Why is this card rejected?" : "Why is the approval withdrawn?"}</label>
                <textarea
                  id="scd-reason" rows={3} maxLength={MAX_REASON} value={reason} autoFocus
                  placeholder={mode === "reject" ? "e.g. Photo is blurred, card number not readable" : "e.g. Wrong outlet"}
                  onChange={(e) => setReason(e.target.value)}
                />
                <div className="scd-reason-actions">
                  <small className="scd-muted">{reason.trim().length}/{MAX_REASON} · the technician sees this</small>
                  <button type="button" className="scd-btn scd-btn-ghost" disabled={busy} onClick={() => { setMode(null); setReason(""); }}>Cancel</button>
                  <button type="button" className="scd-btn scd-btn-reject" disabled={busy || !reasonOk} onClick={() => act(mode)}>
                    {busy ? "Saving…" : mode === "reject" ? "Reject card" : "Withdraw approval"}
                  </button>
                </div>
              </div>
            ) : card.status === "PENDING" ? (
              <>
                <button type="button" className="scd-btn scd-btn-reject-ghost" disabled={busy} onClick={() => setMode("reject")}><HiOutlineXCircle /> Reject</button>
                <button type="button" className="scd-btn scd-btn-approve" disabled={busy} onClick={() => act("approve")}><HiOutlineCheckCircle /> {busy ? "Approving…" : "Approve"}</button>
              </>
            ) : card.status === "APPROVED" ? (
              <button type="button" className="scd-btn scd-btn-reject-ghost" disabled={busy} onClick={() => setMode("withdraw")}><HiOutlineArrowUturnLeft /> Withdraw approval</button>
            ) : (
              <span className="scd-muted">Rejected — waiting for the technician to upload again.</span>
            )}
          </footer>
        )}
      </aside>
    </div>
  );
}
