import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiArchive, FiCheckCircle, FiChevronRight, FiInbox, FiLayers, FiMic, FiSearch, FiXCircle } from "react-icons/fi";
import { Chip, Empty, ErrorBox, Loading, PageHead, Tiles } from "../ui";
import { LEAVE_STATUS, LEVEL_LABEL, leaveRange, leaveRequest, leaveWhen } from "./leaveApi";
import "./leaves.css";

// Feedback Desk > Leave requests. "Waiting for me" = pending at the caller's level (GET /inbox);
// the other tiles = every request of their branch by status (GET /?status=).

export default function LeaveList() {
  const navigate = useNavigate();
  const [view, setView] = useState("MINE");
  const [inbox, setInbox] = useState(null);
  const [all, setAll] = useState(null);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  useEffect(() => {
    let live = true;
    const q = new URLSearchParams({ status: "ALL" });
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    Promise.all([leaveRequest("/inbox"), leaveRequest(`/?${q}`)])
      .then(([i, a]) => {
        if (!live) return;
        setInbox(i);
        setAll(a.leaves || []);
        setError(null);
      })
      .catch((err) => live && setError(err));
    return () => {
      live = false;
    };
  }, [from, to, reloadKey]);

  // New requests show up without a reload.
  useEffect(() => {
    const t = setInterval(() => setReloadKey((n) => n + 1), 60000);
    return () => clearInterval(t);
  }, []);

  const counts = useMemo(() => {
    const c = { MINE: inbox?.leaves?.length ?? 0, ALL: all?.length ?? 0 };
    for (const s of Object.keys(LEAVE_STATUS)) c[s] = (all || []).filter((l) => l.status === s).length;
    return c;
  }, [inbox, all]);

  const rows = useMemo(() => {
    const base = view === "MINE" ? inbox?.leaves || [] : view === "ALL" ? all || [] : (all || []).filter((l) => l.status === view);
    const q = searchInput.trim().toLowerCase();
    if (!q) return base;
    return base.filter((l) =>
      [l.technician?.name, l.technician?.phone, l.supervisor?.name, l.branch?.name, l.reason].some((v) => String(v || "").toLowerCase().includes(q)),
    );
  }, [view, inbox, all, searchInput]);

  const tile = (key, label, tone, icon) => ({ label, tone, icon, value: counts[key] ?? 0, active: view === key, onClick: () => setView(key) });
  const loading = !error && (!inbox || !all);

  return (
    <div className="lv-page">
      <PageHead title="Leave requests" sub="Technician leave from the app: Supervisor → Service Coordinator → Operations Manager" />

      <Tiles
        items={[
          tile("MINE", "Waiting for me", "danger", FiInbox),
          tile("PENDING", "Pending", "warn", FiLayers),
          tile("APPROVED", "Approved", "ok", FiCheckCircle),
          tile("REJECTED", "Rejected", "violet", FiXCircle),
          tile("CANCELLED", "Cancelled", "muted", FiArchive),
          tile("ALL", "All", "dark", FiLayers),
        ]}
      />

      <section className="fb-card lv-list">
        <div className="lv-filters">
          <label className="lv-search">
            <FiSearch aria-hidden="true" />
            <input className="fb-input" type="search" placeholder="Search technician, supervisor, branch or reason" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </label>
          <label className="lv-date">
            <span>Leave from</span>
            <input className="fb-input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="lv-date">
            <span>to</span>
            <input className="fb-input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </label>
          {(from || to) && (
            <button type="button" className="fb-btn fb-btn-sm fb-btn-link" onClick={() => { setFrom(""); setTo(""); }}>
              Clear dates
            </button>
          )}
        </div>

        {error ? (
          <ErrorBox error={error.message} onRetry={() => setReloadKey((n) => n + 1)} />
        ) : loading ? (
          <Loading text="Loading leave requests…" />
        ) : !rows.length ? (
          <Empty
            title={view === "MINE" ? "Nothing waiting for you" : "No leave requests here"}
            text={searchInput || from || to ? "Try another filter." : view === "MINE" ? "Requests that reach your level will appear here." : undefined}
          />
        ) : (
          <div className="fb-table-wrap">
            <table className="fb-table lv-table">
              <thead>
                <tr>
                  <th>Technician</th>
                  <th>Leave dates</th>
                  <th className="fb-right">Days</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Applied</th>
                  <th aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => {
                  const st = LEAVE_STATUS[l.status] || { label: l.status, tone: "muted" };
                  const open = () => navigate(l.id);
                  return (
                    <tr key={l.id} className="is-link" tabIndex={0} onClick={open} onKeyDown={(e) => e.key === "Enter" && open()}>
                      <td>
                        <strong>{l.technician?.name}</strong>
                        <small className="lv-meta">
                          {[l.branch?.name, l.supervisor?.name && `Supervisor: ${l.supervisor.name}`].filter(Boolean).join(" · ") || "—"}
                        </small>
                      </td>
                      <td className="lv-nowrap">{leaveRange(l)}</td>
                      <td className="fb-right fb-num">{l.days}</td>
                      <td className="lv-reason">
                        {l.reason ? <span title={l.reason}>{l.reason}</span> : <span className="fb-muted">—</span>}
                        {l.voice && (
                          <span className="lv-voice-tag" title="Has a voice message">
                            <FiMic aria-hidden="true" /> Voice
                          </span>
                        )}
                      </td>
                      <td>
                        <Chip tone={st.tone}>{st.label}</Chip>
                        {l.status === "PENDING" && <small className="lv-meta">With {LEVEL_LABEL[l.current_level]}</small>}
                        {l.status !== "PENDING" && l.decided_by && <small className="lv-meta">by {l.decided_by.name}</small>}
                      </td>
                      <td className="lv-nowrap">{leaveWhen(l.created_at)}</td>
                      <td className="lv-go">
                        <FiChevronRight aria-hidden="true" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
