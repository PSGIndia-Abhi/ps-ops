import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FiAlertTriangle, FiArrowRight, FiCheckCircle, FiEdit2, FiEdit3, FiLock, FiRotateCcw, FiUsers } from "react-icons/fi";
import { apiFetch, safeJson } from "../../api";
import ReassignRescheduleDialog from "../../components/ReassignRescheduleDialog";
import BrandLoader from "../../components/BrandLoader";
import { compareDateValues, toDateInputValue, toTimeInputValue } from "../../utils/date";
import { brigadeRequest, formatDate, formatInr, statusLabel } from "./brigadeShared";
import FilterSelect from "../../components/FilterSelect";
import "./brigade.css";

/**
 * Edit a Brigade booking after it is made: the BHK (every service is re-priced from the price master),
 * the client PO typed at booking, and each service's team and visit date (the existing Reassign /
 * Reschedule). Saving updates the booking, so every page and report shows the new values; the
 * server keeps invoiced services' prices and writes the change into each job's history.
 *   GET  /api/brigade/bookings/:id/edit          the booking as it stands
 *   POST /api/brigade/bookings/:id/edit/preview  what saving would do (nothing is saved)
 *   PUT  /api/brigade/bookings/:id               save
 */
export default function BrigadeEditBooking({ bookingId, onClose, onSaved }) {
  const [base, setBase] = useState(null); // the booking as saved
  const [loadError, setLoadError] = useState("");
  const [bhk, setBhk] = useState("");
  const [po, setPo] = useState({ number: "", source: "", date: "", amount: "" });
  // Prices typed for this booking only (the price master is not changed): sub_service -> text.
  const [typed, setTyped] = useState({});
  const [editingPrice, setEditingPrice] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [team, setTeam] = useState(null); // { job, visit } for Reassign / Reschedule
  const [teamLoading, setTeamLoading] = useState("");
  const [teamChanged, setTeamChanged] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const data = await brigadeRequest(`/api/brigade/bookings/${bookingId}/edit`);
      setBase(data);
      setBhk(data.bhk || "");
      setPo({
        number: data.client_po?.number || "",
        source: data.client_po?.source || "",
        date: data.client_po?.date || "",
        amount: data.client_po?.amount === null || data.client_po?.amount === undefined ? "" : String(data.client_po.amount),
      });
      setTyped({});
      setEditingPrice(null);
      setPreview(null);
      setPreviewError("");
    } catch (err) {
      setLoadError(err.message || "Could not load the booking");
    }
  }, [bookingId]);

  useEffect(() => {
    load();
  }, [load]);

  // A typed price as a number; undefined = nothing typed, null = not a valid price.
  const typedPrice = useCallback((sub) => {
    const v = typed[sub];
    if (v === undefined || v === "") return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
  }, [typed]);
  const badPrice = Object.keys(typed).find((sub) => typedPrice(sub) === null) || null;
  const savedPriceOf = (sub) => base?.services.find((s) => s.sub_service === sub)?.price ?? null;
  const resetTyped = (sub) => {
    setEditingPrice(null);
    setTyped((t) => {
      const next = { ...t };
      delete next[sub];
      return next;
    });
  };

  // What the user changed, in the shape the server takes.
  const changes = useMemo(() => {
    if (!base) return null;
    const out = {};
    if (bhk && bhk !== base.bhk) out.bhk = bhk;
    const prices = {};
    for (const sub of Object.keys(typed)) {
      const p = typedPrice(sub);
      const saved = base.services.find((s) => s.sub_service === sub)?.price ?? null;
      // A typed price counts when it differs from the saved one - or when the BHK changes too
      // (it then keeps the typed price instead of the new BHK's master price).
      if (p !== undefined && p !== null && (out.bhk || saved === null || Math.abs(p - saved) > 0.004)) prices[sub] = p;
    }
    if (Object.keys(prices).length) out.prices = prices;
    const was = base.client_po || {};
    const now = { number: po.number.trim(), source: po.source.trim(), date: po.date, amount: po.amount === "" ? null : Number(po.amount) };
    const same =
      (was.number || "") === now.number &&
      (was.source || "") === now.source &&
      (was.date || "") === (now.date || "") &&
      (was.amount ?? null) === (now.amount ?? null);
    if (!same) out.client_po = now;
    return Object.keys(out).length ? out : null;
  }, [base, bhk, po, typed, typedPrice]);

  // Escape closes the editor - not while Reassign / Reschedule is open over it (capture phase: this
  // runs before that dialog closes itself), and not while there are unsaved changes.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !saving && !team && !editingPrice && !changes && !teamChanged) onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, saving, team, editingPrice, changes, teamChanged]);

  // Preview: run the change on the server (rolled back) so prices and notes match the save exactly.
  useEffect(() => {
    if (!changes || badPrice) {
      setPreview(null);
      setPreviewError("");
      setPreviewing(false);
      return undefined;
    }
    const mine = ++seq.current;
    setPreviewing(true);
    setPreview(null); // never show the last change's result while this one is checked
    setPreviewError("");
    const timer = setTimeout(async () => {
      try {
        const data = await brigadeRequest(`/api/brigade/bookings/${bookingId}/edit/preview`, {
          method: "POST",
          body: JSON.stringify(changes),
        });
        if (mine !== seq.current) return;
        setPreview(data);
        setPreviewError("");
      } catch (err) {
        if (mine !== seq.current) return;
        setPreview(null);
        setPreviewError(err.message || "This change cannot be saved");
      } finally {
        if (mine === seq.current) setPreviewing(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [changes, bookingId, badPrice]);

  async function save() {
    if (!changes || badPrice || previewError || previewing) return;
    setSaving(true);
    setSaveError("");
    try {
      const data = await brigadeRequest(`/api/brigade/bookings/${bookingId}`, { method: "PUT", body: JSON.stringify(changes) });
      onSaved?.(data, { teamChanged });
    } catch (err) {
      setSaveError(err.message || "Could not save the booking");
      setSaving(false);
    }
  }

  async function openTeam(service) {
    setTeamLoading(service.job_id);
    try {
      const [jobRes, visitsRes] = await Promise.all([
        apiFetch(`/api/jobs/${service.job_id}`),
        apiFetch(`/api/visits/jobs/${service.job_id}/visits`),
      ]);
      if (!jobRes?.ok) throw new Error((await safeJson(jobRes))?.error || "Could not open the job");
      const job = await jobRes.json();
      const visitsData = (await safeJson(visitsRes)) || [];
      const visits = Array.isArray(visitsData) ? visitsData : visitsData.visits || [];
      const visit =
        [...visits]
          .filter((v) => !["COMPLETED", "CANCELED"].includes(String(v.status || "").toUpperCase()))
          .sort((a, b) => compareDateValues(a.scheduled_date, b.scheduled_date))[0] || null;
      setTeam({ job, visit });
    } catch (err) {
      setSaveError(err.message || "Could not open the job");
    } finally {
      setTeamLoading("");
    }
  }

  const shown = preview || base;
  const close = () => {
    if (teamChanged) onSaved?.(null, { teamChanged: true });
    else onClose();
  };

  return (
    <div className="bgm-overlay" onMouseDown={(e) => e.target === e.currentTarget && !saving && close()}>
      <div className="bge-modal" role="dialog" aria-modal="true" aria-labelledby="bge-title">
        <div className="bgm-header">
          <div>
            <h3 id="bge-title">
              <FiEdit3 aria-hidden="true" /> Edit booking{base ? ` · Flat ${base.flat_number}` : ""}
            </h3>
            <p>
              {base
                ? [base.property, base.site_name && base.site_name !== base.property ? base.site_name : null, base.booking_code].filter(Boolean).join(" · ")
                : "Loading the booking"}
            </p>
          </div>
          <button type="button" className="bgm-close" onClick={close} aria-label="Close" disabled={saving}>
            ×
          </button>
        </div>

        {!base ? (
          <div className="bge-body bge-center">
            {loadError ? (
              <div className="bge-alert err" role="alert">
                <FiAlertTriangle aria-hidden="true" /> {loadError}
              </div>
            ) : (
              <BrandLoader label="Loading the booking…" />
            )}
          </div>
        ) : (
          <div className="bge-body">
            {/* 1. BHK and prices */}
            <section className="bgm-section">
              <div className="bgm-section-head">
                <span className="bgm-step">1</span>
                <h4>BHK &amp; prices</h4>
                {!base.can_change_bhk && (
                  <span className="bge-lock">
                    <FiLock aria-hidden="true" /> Every service is invoiced or canceled
                  </span>
                )}
              </div>
              <div className="bge-row">
                <div className="bg-field bge-bhk">
                  <label htmlFor="bge-bhk">BHK</label>
                  <FilterSelect
                    id="bge-bhk"
                    floating
                    block
                    searchable
                    searchPlaceholder="Search BHK…"
                    value={bhk}
                    onChange={setBhk}
                    disabled={!base.can_change_bhk || saving}
                    options={[...(base.bhk_types.includes(base.bhk) ? [] : [base.bhk]), ...base.bhk_types].map((name) => ({ value: name, label: name }))}
                  />
                  <span className="bg-field-hint">Was {base.bhk} · prices come from the price master; use the pencil to change one for this booking only</span>
                </div>
                <div className="bge-total">
                  <span>Booking total (excl. GST)</span>
                  {shown.changes?.total ? (
                    <strong>
                      <s>{formatInr(shown.changes.total.from)}</s>
                      <FiArrowRight aria-hidden="true" />
                      {formatInr(shown.changes.total.to)}
                    </strong>
                  ) : (
                    <strong>{formatInr(shown.total_price)}</strong>
                  )}
                </div>
              </div>

              <table className="bge-table">
                <thead>
                  <tr>
                    <th>Service</th>
                    <th>Status</th>
                    <th className="num">Price</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.services.map((s) => {
                    const moved = preview && s.old_price !== null && s.price !== null && Math.abs(s.old_price - s.price) > 0.004;
                    return (
                      <tr key={s.job_id}>
                        <td>
                          <span className="bge-strong">{s.sub_service}</span>
                          <span className="bge-sub">{s.code}</span>
                        </td>
                        <td>
                          <span className={`bge-status ${String(s.status).toLowerCase()}`}>{statusLabel(s.status)}</span>
                          {s.locked && (
                            <span className="bge-sub">
                              <FiLock aria-hidden="true" /> {s.locked} - price kept
                            </span>
                          )}
                        </td>
                        <td className="num">
                          {editingPrice === s.sub_service ? (
                            <input
                              className={`bge-price-input${typedPrice(s.sub_service) === null ? " invalid" : ""}`}
                              type="number"
                              min="0"
                              step="0.01"
                              autoFocus
                              value={typed[s.sub_service] ?? String(savedPriceOf(s.sub_service) ?? "")}
                              onChange={(e) => setTyped((t) => ({ ...t, [s.sub_service]: e.target.value }))}
                              onBlur={() => {
                                setEditingPrice(null);
                                const p = typedPrice(s.sub_service);
                                if (p === undefined || (p !== null && !changes?.bhk && p === savedPriceOf(s.sub_service))) resetTyped(s.sub_service);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") e.currentTarget.blur();
                                else if (e.key === "Escape") {
                                  e.preventDefault();
                                  resetTyped(s.sub_service);
                                }
                              }}
                              aria-label={`Price for ${s.sub_service} (this booking only)`}
                            />
                          ) : (
                            <span className="bge-price-cell">
                              {moved ? (
                                <span className="bge-price-move">
                                  <s>{formatInr(s.old_price)}</s> <b>{formatInr(s.price)}</b>
                                </span>
                              ) : (
                                <b>{formatInr(typedPrice(s.sub_service) ?? s.price)}</b>
                              )}
                              {!s.locked && (
                                <button
                                  type="button"
                                  className="bgm-price-btn"
                                  onClick={() => setEditingPrice(s.sub_service)}
                                  disabled={saving}
                                  title="Change the price for this booking only - the price master is not changed"
                                  aria-label={`Change the price of ${s.sub_service}`}
                                >
                                  <FiEdit2 />
                                </button>
                              )}
                              {typed[s.sub_service] !== undefined && (
                                <button type="button" className="bgm-price-btn" onClick={() => resetTyped(s.sub_service)} disabled={saving} title="Undo the typed price" aria-label={`Undo the typed price of ${s.sub_service}`}>
                                  <FiRotateCcw />
                                </button>
                              )}
                            </span>
                          )}
                          {typedPrice(s.sub_service) === null && <span className="bge-sub bge-bad">Enter a valid price</span>}
                          {typed[s.sub_service] !== undefined && typedPrice(s.sub_service) !== null && editingPrice !== s.sub_service && <span className="bge-sub">Typed for this booking</span>}
                          {s.po_line && <span className="bge-sub">PO {s.po_line.po_number}: {formatInr(s.po_line.amount)}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            {/* 2. Client PO */}
            <section className="bgm-section">
              <div className="bgm-section-head">
                <span className="bgm-step">2</span>
                <h4>Client PO</h4>
                <span className="bg-field-hint">The PO typed at booking</span>
              </div>
              <div className="bge-grid">
                <div className="bg-field">
                  <label htmlFor="bge-po">PO number</label>
                  <input
                    id="bge-po"
                    value={po.number}
                    maxLength={100}
                    onChange={(e) => setPo((p) => ({ ...p, number: e.target.value }))}
                    disabled={!!base.po_number_lock || saving}
                    placeholder="No PO"
                  />
                  {base.po_number_lock && (
                    <span className="bg-field-hint">
                      <FiLock aria-hidden="true" /> {base.po_number_lock}
                    </span>
                  )}
                </div>
                <div className="bg-field">
                  <label htmlFor="bge-po-source">PO from</label>
                  <input id="bge-po-source" value={po.source} maxLength={255} onChange={(e) => setPo((p) => ({ ...p, source: e.target.value }))} disabled={saving} placeholder="e.g. Email from Brigade" />
                </div>
                <div className="bg-field">
                  <label htmlFor="bge-po-date">PO date</label>
                  <input id="bge-po-date" type="date" value={po.date} onChange={(e) => setPo((p) => ({ ...p, date: e.target.value }))} disabled={saving} />
                </div>
                <div className="bg-field">
                  <label htmlFor="bge-po-amount">PO amount (incl. GST)</label>
                  <input id="bge-po-amount" type="number" min="0" step="0.01" value={po.amount} onChange={(e) => setPo((p) => ({ ...p, amount: e.target.value }))} disabled={saving} />
                </div>
              </div>
            </section>

            {/* 3. Team and visit date */}
            <section className="bgm-section">
              <div className="bgm-section-head">
                <span className="bgm-step">3</span>
                <h4>Team &amp; visit date</h4>
                <span className="bg-field-hint">Saved straight away for each service</span>
              </div>
              <ul className="bge-team">
                {base.services.map((s) => {
                  const open = !["COMPLETED", "CANCELED"].includes(String(s.status).toUpperCase());
                  return (
                    <li key={s.job_id}>
                      <div>
                        <span className="bge-strong">{s.sub_service}</span>
                        <span className="bge-sub">
                          {s.code} · {statusLabel(s.status)}
                          {s.date ? ` · ${formatDate(s.date)}` : ""}
                        </span>
                      </div>
                      {open ? (
                        <button type="button" className="bgb-btn-outline" onClick={() => openTeam(s)} disabled={!!teamLoading || saving}>
                          <FiUsers aria-hidden="true" /> {teamLoading === s.job_id ? "Opening…" : "Reassign / Reschedule"}
                        </button>
                      ) : (
                        <span className="bge-sub">{String(s.status).toUpperCase() === "COMPLETED" ? "Done - team and date are final" : "Canceled"}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* What saving does */}
            {previewError && (
              <div className="bge-alert err" role="alert">
                <FiAlertTriangle aria-hidden="true" /> {previewError}
              </div>
            )}
            {preview && !previewError && (
              <div className="bge-alert ok" role="status">
                <FiCheckCircle aria-hidden="true" />
                <div>
                  <b>When you save:</b>
                  <ul>
                    {preview.changes.bhk && (
                      <li>
                        The booking, Flats page, PO pages and reports show {preview.changes.bhk.to}
                        {preview.changes.total ? ` and the new prices (total ${formatInr(preview.changes.total.to)})` : ""}.
                      </li>
                    )}
                    {preview.changes.prices_typed?.length > 0 && (
                      <li>
                        {preview.changes.prices_typed.join(", ")}: the price you typed is used for this booking only - the price master stays as it is.
                      </li>
                    )}
                    {preview.changes.master_updated && <li>Brigade Masters &gt; Flats is updated to {preview.changes.bhk.to} too.</li>}
                    {preview.changes.master_note && <li>{preview.changes.master_note}.</li>}
                    {preview.changes.po_lines_updated > 0 && (
                      <li>
                        {preview.changes.po_lines_updated} Billing PO line{preview.changes.po_lines_updated === 1 ? "" : "s"} move{preview.changes.po_lines_updated === 1 ? "s" : ""} to the new price.
                      </li>
                    )}
                    {preview.changes.po && <li>The booking&apos;s PO details are updated.</li>}
                    <li>Each job&apos;s history records the change.</li>
                  </ul>
                </div>
              </div>
            )}
            {saveError && (
              <div className="bge-alert err" role="alert">
                <FiAlertTriangle aria-hidden="true" /> {saveError}
              </div>
            )}
          </div>
        )}

        <div className="bge-foot">
          <span className={`bge-foot-note${(previewError || badPrice) && !previewing ? " err" : ""}`}>
            {previewing ? "Checking the change…" : badPrice ? `Enter a valid price for ${badPrice}` : previewError ? previewError : changes ? "" : "Change the BHK, a price or the PO to save"}
          </span>
          <button type="button" onClick={close} disabled={saving}>
            {changes ? "Cancel" : "Close"}
          </button>
          <button type="button" className="primary" onClick={save} disabled={!changes || !!badPrice || !!previewError || previewing || saving}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>

      {team && (
        <ReassignRescheduleDialog
          job={team.job}
          visit={team.visit}
          initialDate={team.visit ? toDateInputValue(team.visit.scheduled_date) : ""}
          initialTime={team.visit ? toTimeInputValue(team.visit.scheduled_date) : ""}
          onClose={() => setTeam(null)}
          onDone={async () => {
            setTeam(null);
            setTeamChanged(true);
            // Keep any unsaved BHK / PO change; refresh only the services' dates.
            try {
              const fresh = await brigadeRequest(`/api/brigade/bookings/${bookingId}/edit`);
              setBase((b) => (b ? { ...b, services: fresh.services } : fresh));
            } catch {
              // the list refreshes next time the editor opens
            }
          }}
        />
      )}
    </div>
  );
}
