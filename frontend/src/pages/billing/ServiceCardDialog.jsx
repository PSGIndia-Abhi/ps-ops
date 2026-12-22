import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FiCheckCircle, FiChevronLeft, FiChevronRight, FiClock, FiDownload, FiImage, FiX, FiXCircle } from "react-icons/fi";
import { LuClipboardCheck } from "react-icons/lu";
import { apiFetch } from "../../api";
import { CARDS_API as API, getJson } from "./useServiceCardCounts";
import { Msg } from "./ui";

// Service cards on the Monthly SOS screens (Service Coordinator, Accounts).
//   <ServiceCardButton companyId month count />  the button and its dialog
// The dialog lists the customer's outlets for the month with their cards: approved ones can be
// viewed and downloaded (view only: cards are uploaded by technicians and approved by an admin)
// (backend routes/service-cards.routes.js, /api/service-cards/sos).

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const slug = (s) => String(s || "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "card";
const shortMonth = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]}${m.slice(0, 4)}`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

// Saves one photo (fetched with the login token) under `name`.
async function savePhoto(path, name) {
  const res = await apiFetch(path);
  if (!res?.ok) throw new Error("Could not download the photo");
  const blob = await res.blob();
  const ext = (blob.type.split("/")[1] || "jpg").replace("jpeg", "jpg");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.${ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Downloads every photo of the given cards, one after another.
async function downloadCards(company, month, items) {
  for (const { outlet, card } of items) {
    for (let i = 0; i < card.photos.length; i += 1) {
      const suffix = card.photos.length > 1 ? `-${i + 1}` : "";
      await savePhoto(card.photos[i].path, `${slug(company)}-${slug(outlet.name)}-${shortMonth(month)}-service-card${suffix}`);
      await pause(300);
    }
  }
}

/** An image streamed from the API with the login token. */
function AuthImage({ path, alt, className }) {
  const [state, setState] = useState({ path: null, url: null, failed: false });
  useEffect(() => {
    let url = null;
    let alive = true;
    apiFetch(path)
      .then(async (res) => {
        if (!res?.ok) throw new Error("failed");
        const blob = await res.blob();
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setState({ path, url, failed: false });
      })
      .catch(() => alive && setState({ path, url: null, failed: true }));
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  const current = state.path === path;
  if (current && state.failed) return <span className={`scard-img-missing ${className || ""}`}><FiImage /></span>;
  if (!current) return <span className={`scard-img-loading ${className || ""}`} />;
  return <img src={state.url} alt={alt} className={className} />;
}

/** The "Service card" button; opens the dialog. Green once every outlet has an approved card
 * (`count` = { outlets, approved }, optional). With `siteId` the dialog shows that one outlet only,
 * and `approved` (true/false) makes the button green. */
export function ServiceCardButton({ companyId, month, count, siteId = null, approved = false, className = "" }) {
  const [open, setOpen] = useState(false);
  const all = siteId ? approved : count && count.outlets > 0 && count.approved >= count.outlets;
  return (
    <>
      <button
        type="button"
        className={`ac-btn sm scard-btn${all ? " done" : ""} ${className}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={
          siteId
            ? all ? "Service card approved for this outlet - view or download" : "View or download this outlet's service card for this month"
            : all ? "Service cards approved for every outlet - view or download" : "View or download the service cards of this month"
        }
      >
        {all ? <FiCheckCircle /> : <LuClipboardCheck />} Service card
      </button>
      {/* Drawn on document.body, so the table cell it sits in (nowrap, click handlers) cannot affect it. */}
      {open && createPortal(<div className="bl-app"><ServiceCardDialog companyId={companyId} month={month} siteId={siteId} onClose={() => setOpen(false)} /></div>, document.body)}
    </>
  );
}

const STATUS = {
  APPROVED: { label: "Approved", cls: "ok", Icon: FiCheckCircle },
  PENDING: { label: "Waiting approval", cls: "warn", Icon: FiClock },
  REJECTED: { label: "Rejected", cls: "err", Icon: FiXCircle },
};

// siteId (optional): show only that outlet (the per-outlet button on the SOS entry page).
export default function ServiceCardDialog({ companyId, month, siteId = null, onClose }) {
  const [raw, setData] = useState(null);
  const data = raw && siteId ? { ...raw, outlets: raw.outlets.filter((o) => o.site_id === siteId) } : raw;
  if (data && siteId) data.approved = data.outlets.filter((o) => o.cards.some((c) => c.status === "APPROVED")).length;
  const [error, setError] = useState("");
  const [msg, setMsg] = useState({});
  const [viewer, setViewer] = useState(null); // { outlet, card, index }
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await getJson(`${API}/sos/${encodeURIComponent(companyId)}?month=${month}`));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, [companyId, month]);

  useEffect(() => {
    load();
  }, [load]);

  // Escape closes the photo viewer first, then the dialog.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (viewer) setViewer(null);
      else if (!busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [viewer, busy, onClose]);

  const approvedItems = (data?.outlets || []).flatMap((o) =>
    o.cards.filter((c) => c.status === "APPROVED" && c.photos.length).map((c) => ({ outlet: o, card: c }))
  );

  async function download(items, key) {
    setMsg({});
    setBusy(key);
    try {
      await downloadCards(data.company_name, month, items);
    } catch (err) {
      setMsg({ error: err.message });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="ac-overlay" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="bl-modal scard-modal" role="dialog" aria-modal="true" aria-label="Service cards">
        <div className="bl-m-head">
          <div className="scard-head-icon"><LuClipboardCheck /></div>
          <div style={{ minWidth: 0 }}>
            <h3>Service cards</h3>
            <div className="ac-sub">{data ? `${data.company_name} · ${data.label}` : "Loading…"}</div>
          </div>
          <div className="scard-head-actions">
            {approvedItems.length > 0 && (
              <button type="button" className="ac-btn sm" disabled={!!busy} onClick={() => download(approvedItems, "all")}>
                <FiDownload /> {busy === "all" ? "Downloading…" : "Download all"}
              </button>
            )}
            <button type="button" className="bl-x" onClick={onClose} disabled={!!busy && busy !== "all"} aria-label="Close"><FiX /></button>
          </div>
        </div>

        <div className="bl-m-body scard-body">
          {error && <Msg error={error} />}
          <Msg ok={msg.ok} error={msg.error} />
          {!data && !error && <div className="scard-loading">Loading the service cards…</div>}
          {data && (
            <>
              {siteId ? (
                data.outlets.length > 0 && (
                  <div className="scard-summary">
                    {data.approved ? "This outlet has an approved service card" : "This outlet has no approved service card yet"} for {data.label}.
                  </div>
                )
              ) : (
                <div className="scard-summary">
                  <b>{data.approved}</b> of <b>{data.outlets.length}</b> outlet{data.outlets.length === 1 ? "" : "s"} have an approved service card for {data.label}.
                </div>
              )}
              {data.outlets.length === 0 && <div className="scard-empty">{siteId ? `No service card for this outlet in ${data.label}.` : `This customer has no outlets for ${data.label}.`}</div>}
              <div className="scard-outlets">
                {data.outlets.map((o) => {
                  const approved = o.cards.find((c) => c.status === "APPROVED");
                  const others = o.cards.filter((c) => c.status !== "APPROVED");
                  return (
                    <div key={o.site_id} className={`scard-outlet${approved ? " done" : ""}`}>
                      <div className="scard-outlet-head">
                        <div style={{ minWidth: 0 }}>
                          <div className="scard-outlet-name">{o.customer_name || o.name}</div>
                          {o.city && <div className="scard-outlet-city">{o.city}</div>}
                        </div>
                        <div className="scard-outlet-actions">
                          {approved ? (
                            <>
                              <span className="bl-tag ok"><FiCheckCircle /> Approved</span>
                              {approved.photos.length > 0 && (
                                <button type="button" className="ac-btn sm" disabled={!!busy} onClick={() => download([{ outlet: o, card: approved }], approved.id)}>
                                  <FiDownload /> {busy === approved.id ? "Downloading…" : "Download"}
                                </button>
                              )}
                            </>
                          ) : (
                            !others.length && <span className="bl-tag">No card</span>
                          )}
                        </div>
                      </div>

                      {approved && (
                        <>
                          <div className="scard-thumbs">
                            {approved.photos.map((p, i) => (
                              <button type="button" key={p.id} className="scard-thumb" onClick={() => setViewer({ outlet: o, card: approved, index: i })} aria-label={`View photo ${i + 1}`}>
                                <AuthImage path={p.path} alt={`${o.name} service card ${i + 1}`} />
                              </button>
                            ))}
                          </div>
                          <div className="scard-meta">
                            Uploaded by {approved.uploaded_by} · {when(approved.uploaded_at)}
                            {approved.reviewed_by && <> · approved by {approved.reviewed_by}</>}
                            {approved.note && <div className="scard-note">“{approved.note}”</div>}
                          </div>
                        </>
                      )}

                      {!approved && others.map((c) => {
                        const s = STATUS[c.status] || STATUS.PENDING;
                        return (
                          <div key={c.id} className="scard-other">
                            <span className={`bl-tag ${s.cls}`}><s.Icon /> {s.label}</span>
                            <span>{c.uploaded_by} · {when(c.uploaded_at)}</span>
                            {c.status === "REJECTED" && c.reject_reason && <span className="scard-reason">Reason: {c.reject_reason}</span>}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {viewer && (
        <PhotoViewer
          viewer={viewer}
          setViewer={setViewer}
          onDownload={(p, i) =>
            savePhoto(p.path, `${slug(data.company_name)}-${slug(viewer.outlet.name)}-${shortMonth(month)}-service-card${viewer.card.photos.length > 1 ? `-${i + 1}` : ""}`).catch((err) => setMsg({ error: err.message }))
          }
        />
      )}
    </div>
  );
}

function PhotoViewer({ viewer, setViewer, onDownload }) {
  const { outlet, card, index } = viewer;
  const count = card.photos.length;
  const go = (n) => setViewer({ ...viewer, index: (index + n + count) % count });
  useEffect(() => {
    const onKey = (e) => {
      if (count < 2) return;
      if (e.key === "ArrowLeft") setViewer((v) => ({ ...v, index: (v.index - 1 + count) % count }));
      if (e.key === "ArrowRight") setViewer((v) => ({ ...v, index: (v.index + 1) % count }));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [count, setViewer]);
  const photo = card.photos[index];
  return (
    <div className="scard-viewer" onMouseDown={(e) => e.target === e.currentTarget && setViewer(null)}>
      <div className="scard-viewer-bar">
        <span>{outlet.name} · photo {index + 1} of {count}</span>
        <button type="button" className="scard-viewer-btn" onClick={() => onDownload(photo, index)} aria-label="Download this photo"><FiDownload /></button>
        <button type="button" className="scard-viewer-btn" onClick={() => setViewer(null)} aria-label="Close"><FiX /></button>
      </div>
      {count > 1 && <button type="button" className="scard-viewer-nav prev" onClick={() => go(-1)} aria-label="Previous photo"><FiChevronLeft /></button>}
      <AuthImage key={photo.id} path={photo.path} alt={`${outlet.name} service card ${index + 1}`} className="scard-viewer-img" />
      {count > 1 && <button type="button" className="scard-viewer-nav next" onClick={() => go(1)} aria-label="Next photo"><FiChevronRight /></button>}
    </div>
  );
}
