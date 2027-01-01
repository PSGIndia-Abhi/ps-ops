import { useCallback, useEffect, useState } from "react";
import { FiBriefcase, FiSearch, FiUser, FiX } from "react-icons/fi";
import {
  BUSINESS_STATUS,
  jobLabel,
  EMPLOYEE_STATUS,
  RELATIONS,
  labelOf,
  referralRequest,
  useAuthImage,
  when,
} from "./referralApi";
import ReferralPhoto from "./ReferralPhoto";
import "./referrals.css";

// Admin panel > Refer & Earn: every employee and business referral, with who referred it. Admin
// (MANAGE_REFERRALS) sets the status: employee New -> Contacted -> Joined / Not suitable; business
// New -> Contacted -> Became customer / Not interested. Rewards come later.

const TABS = {
  employee: { label: "Employee referrals", icon: FiUser, status: EMPLOYEE_STATUS },
  business: { label: "Business referrals", icon: FiBriefcase, status: BUSINESS_STATUS },
};

function StatusChip({ map, status }) {
  const s = map[status] || { label: status, tone: "muted" };
  return <span className={`rf-chip rf-tone-${s.tone}`}>{s.label}</span>;
}

function BigPhoto({ path, name }) {
  const url = useAuthImage(path);
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" className="rf-big-photo" title="Open full size">
      <img src={url} alt={name} />
    </a>
  ) : (
    <div className="rf-big-photo rf-photo-empty">Loading photo…</div>
  );
}

function Detail({ type, referral, onClose, onSaved }) {
  const map = TABS[type].status;
  const [status, setStatus] = useState(referral.status);
  const [note, setNote] = useState(referral.status_note || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function save() {
    setSaving(true);
    setError("");
    try {
      const d = await referralRequest(`/${type}/${encodeURIComponent(referral.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status, note: note.trim() || null }),
      });
      onSaved(d.referral);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const rows =
    type === "employee"
      ? [
          ["Phone", referral.phone],
          ["Email", referral.email],
          ["Work wanted", jobLabel(referral)],
          ["Experience", referral.experience_years === null ? null : `${referral.experience_years} yr`],
          ["Area / city", referral.city],
          ["Relation", referral.relation ? labelOf(RELATIONS, referral.relation) : null],
          ["Notes", referral.notes],
        ]
      : [
          ["Type", referral.business_type_name],
          ["Contact person", referral.contact_person],
          ["Phone", referral.phone],
          ["Email", referral.email],
          ["Needs", referral.service_needed],
          ["Address", [referral.address, referral.city, referral.pincode].filter(Boolean).join(", ")],
          ["Notes", referral.notes],
        ];

  return (
    <div className="rf-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="rf-modal" role="dialog" aria-modal="true" aria-label="Referral">
        <div className="rf-modal-h">
          <h2>{type === "employee" ? referral.full_name : referral.business_name}</h2>
          <button type="button" className="rf-icon-btn" onClick={onClose} aria-label="Close">
            <FiX />
          </button>
        </div>
        <div className="rf-modal-b">
          {type === "employee" && referral.photo_path && <BigPhoto path={referral.photo_path} name={referral.full_name} />}
          <dl className="rf-kv">
            {rows
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            <div>
              <dt>Referred by</dt>
              <dd>
                {referral.referred_by?.name}
                {referral.referred_by?.role && <span className="rf-muted"> · {referral.referred_by.role}</span>} · {when(referral.created_at)}
              </dd>
            </div>
            {referral.handled_by && (
              <div>
                <dt>Last update</dt>
                <dd>
                  {referral.handled_by.name} · {when(referral.handled_at)}
                </dd>
              </div>
            )}
          </dl>

          <div className="rf-status-box">
            <span className="rf-label">Status</span>
            <div className="rf-pills">
              {Object.entries(map).map(([k, s]) => (
                <button key={k} type="button" className={`rf-pill ${status === k ? "is-on" : ""}`} onClick={() => setStatus(k)} aria-pressed={status === k}>
                  {s.label}
                </button>
              ))}
            </div>
            <textarea className="rf-input rf-textarea" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional): called on…, joined as…" />
            {error && <div className="rf-error">{error}</div>}
          </div>
        </div>
        <div className="rf-modal-f">
          <button type="button" className="rf-btn" onClick={onClose} disabled={saving}>
            Close
          </button>
          <button type="button" className="rf-btn rf-btn-primary" onClick={save} disabled={saving || (status === referral.status && note === (referral.status_note || ""))}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ReferralsAdmin() {
  const [tab, setTab] = useState("employee");
  const [status, setStatus] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [counts, setCounts] = useState(null);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(null);
  const map = TABS[tab].status;

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const load = useCallback(() => {
    const q = new URLSearchParams();
    if (status) q.set("status", status);
    if (search) q.set("q", search);
    // The old rows stay on screen until the new ones arrive.
    Promise.all([referralRequest(`/${tab}?${q}`), referralRequest("/counts")])
      .then(([list, c]) => {
        setRows(list.referrals);
        setCounts(c);
        setError("");
      })
      .catch((err) => setError(err.message));
  }, [tab, status, search]);
  useEffect(load, [load]);

  const tabCounts = counts?.[tab] || {};
  const total = Object.values(tabCounts).reduce((a, b) => a + b, 0);

  return (
    <div className="rf-page rf-admin">
      <div className="rf-head">
        <div>
          <h1>Refer &amp; Earn</h1>
          <p>People and businesses referred by staff. Update the status as the office follows each one up.</p>
        </div>
      </div>

      <div className="rf-tabs rf-tabs-big" role="tablist">
        {Object.entries(TABS).map(([key, t]) => {
          const Icon = t.icon;
          const n = counts ? Object.values(counts[key]).reduce((a, b) => a + b, 0) : null;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`rf-tab ${tab === key ? "is-on" : ""}`}
              onClick={() => {
                setTab(key);
                setStatus("");
              }}
            >
              <Icon aria-hidden="true" /> {t.label}
              {n !== null && <span className="rf-tab-n">{n}</span>}
            </button>
          );
        })}
      </div>

      <div className="rf-status-tiles">
        <button type="button" className={`rf-stile ${status === "" ? "is-on" : ""}`} onClick={() => setStatus("")}>
          <b>{total}</b>
          <span>All</span>
        </button>
        {Object.entries(map).map(([k, s]) => (
          <button key={k} type="button" className={`rf-stile rf-stile-${s.tone} ${status === k ? "is-on" : ""}`} onClick={() => setStatus(k)}>
            <b>{tabCounts[k] ?? 0}</b>
            <span>{s.label}</span>
          </button>
        ))}
      </div>

      <section className="rf-card">
        <div className="rf-toolbar">
          <label className="rf-search">
            <FiSearch aria-hidden="true" />
            <input
              className="rf-input"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={tab === "employee" ? "Search name, phone, city or who referred" : "Search business, contact, phone, city or who referred"}
            />
          </label>
        </div>
        {error ? (
          <div className="rf-error rf-pad" role="alert">
            {error} <button type="button" className="rf-btn rf-btn-sm" onClick={load}>Try again</button>
          </div>
        ) : !rows ? (
          <div className="rf-muted rf-pad">Loading…</div>
        ) : !rows.length ? (
          <div className="rf-empty">No referrals here{search || status ? " — try another filter" : " yet"}.</div>
        ) : (
          <div className="rf-table-wrap">
            <table className="rf-table">
              <thead>
                {tab === "employee" ? (
                  <tr>
                    <th>Person</th>
                    <th>Work wanted</th>
                    <th>Area</th>
                    <th>Referred by</th>
                    <th>Date</th>
                    <th>Status</th>
                  </tr>
                ) : (
                  <tr>
                    <th>Business</th>
                    <th>Needs</th>
                    <th>City</th>
                    <th>Referred by</th>
                    <th>Date</th>
                    <th>Status</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} tabIndex={0} onClick={() => setOpen(r)} onKeyDown={(e) => e.key === "Enter" && setOpen(r)}>
                    {tab === "employee" ? (
                      <>
                        <td>
                          <div className="rf-person">
                            <ReferralPhoto path={r.photo_path} name={r.full_name} size={38} />
                            <div>
                              <strong>{r.full_name}</strong>
                              <span>{r.phone}</span>
                            </div>
                          </div>
                        </td>
                        <td>
                          {jobLabel(r)}
                          {r.experience_years !== null && <span className="rf-sub">{r.experience_years} yr experience</span>}
                        </td>
                        <td>{r.city}</td>
                      </>
                    ) : (
                      <>
                        <td>
                          <strong>{r.business_name}</strong>
                          <span className="rf-sub">
                            {r.contact_person} · {r.phone}
                          </span>
                        </td>
                        <td className="rf-clip">{r.service_needed}</td>
                        <td>{r.city}</td>
                      </>
                    )}
                    <td>
                      {r.referred_by?.name}
                      {r.referred_by?.role && <span className="rf-sub">{r.referred_by.role}</span>}
                    </td>
                    <td className="rf-nowrap">{when(r.created_at)}</td>
                    <td>
                      <StatusChip map={map} status={r.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {open && (
        <Detail
          type={tab}
          referral={open}
          onClose={() => setOpen(null)}
          onSaved={(updated) => {
            setRows((list) => (list || []).map((r) => (r.id === updated.id ? updated : r)));
            setOpen(null);
            referralRequest("/counts").then(setCounts).catch(() => {});
          }}
        />
      )}
    </div>
  );
}
