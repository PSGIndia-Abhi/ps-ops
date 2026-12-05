import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiArrowLeft, FiCopy, FiSave, FiTarget } from "react-icons/fi";
import { DataError, Skeleton } from "../ui";
import { money } from "../format";
import { todayYmd, useAccountantData } from "../data";
import { BUSINESSES, useBusiness } from "../business";
import { BusinessSwitch } from "./CollectionReport";
import { fetchExecutives, fetchTargets, fyLabel, fyMonths, fyOf, monthLabel, monthOf, saveTarget } from "./reportData";
import "./reports.css";

// Monthly collection targets: one amount per Collection Executive, per month, for the business
// chosen in the header (Pest Control / Deep Clean). Shown a financial year (April - March) at a time,
// next to what was actually collected, so a target can be set with last months' numbers in view.
// Opened from the Accountant Panel (/accountant/reports/targets) or, with admin=true, from the
// Admin Panel (/admin/reports/collection-executives/targets), where the business switch sits on the page.
export default function SetTargets({ admin = false }) {
  const navigate = useNavigate();
  const { payments, business, loading: dataLoading } = useAccountantData();
  const [, setBusiness] = useBusiness();
  const reportPath = admin ? "/admin/reports/collection-executives" : "/accountant/reports/collection";
  const currentFy = fyOf(monthOf(todayYmd()));
  const [fy, setFy] = useState(currentFy);
  const [executives, setExecutives] = useState([]);
  const [executiveId, setExecutiveId] = useState("");
  const [saved, setSaved] = useState({}); // month -> { amount, updated_by_name, updated_at } for the chosen executive + business
  const [draft, setDraft] = useState({}); // month -> text being typed
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    fetchExecutives()
      .then((rows) => {
        setExecutives(rows);
        setExecutiveId((cur) => cur || (rows[0] ? String(rows[0].id) : ""));
        if (!rows.length) setLoading(false);
      })
      .catch((e) => { setError(e.message || "Could not load the collection executives"); setLoading(false); });
  }, []);

  const months = useMemo(() => fyMonths(fy), [fy]);

  const load = useCallback(async () => {
    if (!executiveId) return;
    setLoading(true);
    try {
      const rows = await fetchTargets(months[0], months[11]);
      const map = {};
      for (const t of rows) {
        if (String(t.user_id) === executiveId && t.business === business) map[t.month] = t;
      }
      setSaved(map);
      setDraft({});
      setError("");
    } catch (e) {
      setError(e.message || "Could not load the targets");
    } finally {
      setLoading(false);
    }
  }, [executiveId, months, business]);

  useEffect(() => { load(); }, [load]);

  // Collected per month by the chosen executive (payments they recorded), for comparison.
  const collectedBy = useMemo(() => {
    const map = {};
    for (const p of payments) {
      if (p.status === "CANCELLED" || p.created_by_id !== executiveId || !p.payment_date) continue;
      const m = monthOf(p.payment_date);
      map[m] = (map[m] || 0) + p.received_amount;
    }
    return map;
  }, [payments, executiveId]);

  const valueOf = (m) => (m in draft ? draft[m] : saved[m] ? String(Number(saved[m].amount)) : "");
  const parsed = (text) => (text === "" ? 0 : Number(String(text).replace(/,/g, "")));
  const changed = months.filter((m) => m in draft && parsed(draft[m]) !== Number(saved[m]?.amount || 0));
  const invalid = changed.filter((m) => !Number.isFinite(parsed(draft[m])) || parsed(draft[m]) < 0);

  const totalTarget = months.reduce((s, m) => s + (parsed(valueOf(m)) || 0), 0);
  const totalCollected = months.reduce((s, m) => s + (collectedBy[m] || 0), 0);
  const thisMonth = monthOf(todayYmd());

  function type(m, text) {
    setNotice("");
    setDraft((d) => ({ ...d, [m]: text.replace(/[^\d.,]/g, "") }));
  }

  // Copies the first filled month's amount into every empty month of the year.
  function fillEmpty() {
    const first = months.map(valueOf).find((v) => parsed(v) > 0);
    if (!first) return;
    setDraft((d) => {
      const next = { ...d };
      for (const m of months) if (!(parsed(valueOf(m)) > 0)) next[m] = first;
      return next;
    });
  }

  async function saveAll() {
    if (!changed.length || invalid.length) return;
    setSaving(true);
    setError("");
    try {
      for (const m of changed) {
        await saveTarget({ user_id: executiveId, month: m, business, amount: parsed(draft[m]) });
      }
      setNotice(`${changed.length} month${changed.length === 1 ? "" : "s"} saved`);
      await load();
    } catch (e) {
      setError(e.message || "Could not save the targets");
    } finally {
      setSaving(false);
    }
  }

  const businessLabel = BUSINESSES.find((b) => b.key === business)?.label || business;
  const busy = loading || dataLoading;

  return (
    <div className="ac-page ac-cr">
      <div className="ac-head">
        <div>
          <h2 className="ac-title ac-title-icon"><FiTarget /> Set Targets</h2>
          <p className="ac-sub">Monthly collection target per Collection Executive · {businessLabel}{admin ? "" : " (switch the business in the header)"}</p>
        </div>
        <div className="ac-actions">
          <button type="button" className="ac-btn" onClick={() => navigate(reportPath)}><FiArrowLeft /> Collection Report</button>
          <button type="button" className="ac-btn ac-btn-primary" onClick={saveAll} disabled={!changed.length || invalid.length > 0 || saving}>
            <FiSave /> {saving ? "Saving…" : changed.length ? `Save ${changed.length} change${changed.length === 1 ? "" : "s"}` : "Save"}
          </button>
        </div>
      </div>

      <div className="ac-card ac-cr-filters">
        <div className="ac-cr-fields">
          {admin && <BusinessSwitch value={business} onChange={setBusiness} disabled={changed.length > 0} />}
          <select className="ac-select" value={executiveId} onChange={(e) => setExecutiveId(e.target.value)} aria-label="Collection executive" disabled={changed.length > 0}>
            {!executives.length && <option value="">No Collection Executives found</option>}
            {executives.map((e) => <option key={e.id} value={String(e.id)}>{e.name}</option>)}
          </select>
          <select className="ac-select" value={fy} onChange={(e) => setFy(Number(e.target.value))} aria-label="Financial year" disabled={changed.length > 0}>
            {[currentFy - 1, currentFy, currentFy + 1].map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}
          </select>
          <button type="button" className="ac-btn" onClick={fillEmpty} title="Copy the first month's target into every empty month"><FiCopy /> Fill empty months</button>
        </div>
        {changed.length > 0 && <p className="ac-sub" style={{ margin: "8px 0 0" }}>Save or clear your changes before switching executive or year.</p>}
      </div>

      <DataError error={error} onRetry={load} />
      {notice && <div className="ac-cr-note ok">{notice}</div>}

      <div className="ac-card">
        <div className="ac-table-wrap">
          <table className="ac-table ac-stack ac-cr-targets">
            <thead>
              <tr><th>Month</th><th className="ac-num">Target (₹)</th><th className="ac-num">Collected</th><th className="ac-num">Achievement</th><th>Last changed</th></tr>
            </thead>
            <tbody>
              {months.map((m) => {
                const target = parsed(valueOf(m)) || 0;
                const got = collectedBy[m] || 0;
                const pct = target ? got / target : null;
                const isChanged = changed.includes(m);
                const bad = invalid.includes(m);
                const future = m > thisMonth;
                return (
                  <tr key={m} className={m === thisMonth ? "ac-cr-current" : ""}>
                    <td><strong>{monthLabel(m, true)}</strong>{m === thisMonth && <span className="ac-cr-tag">this month</span>}</td>
                    <td className="ac-num">
                      {busy ? <Skeleton width={120} height={30} /> : (
                        <input
                          className={`ac-input ac-cr-amount${isChanged ? " changed" : ""}${bad ? " bad" : ""}`}
                          inputMode="decimal"
                          value={valueOf(m)}
                          placeholder="not set"
                          onChange={(e) => type(m, e.target.value)}
                          aria-label={`Target for ${monthLabel(m, true)}`}
                        />
                      )}
                    </td>
                    <td className="ac-num">{future ? <span className="ac-sub">—</span> : money(got)}</td>
                    <td className={`ac-num ${pct == null || future ? "" : pct >= 1 ? "ac-cr-ok" : "ac-cr-bad"}`}>
                      {pct == null || future ? "—" : `${Math.round(pct * 100)}%`}
                    </td>
                    <td className="ac-sub">
                      {saved[m] ? `${saved[m].updated_by_name || "—"} · ${new Date(saved[m].updated_at).toLocaleDateString("en-GB")}` : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>{fyLabel(fy)} total</td>
                <td className="ac-num">{money(totalTarget)}</td>
                <td className="ac-num">{money(totalCollected)}</td>
                <td className="ac-num">{totalTarget ? `${Math.round((totalCollected / totalTarget) * 100)}%` : "—"}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="ac-sub" style={{ fontSize: 12, marginTop: 10 }}>
          Collected = payments recorded by this executive in that month. Clear an amount and save to remove that month's target. Every change is kept in the audit log.
        </p>
      </div>
    </div>
  );
}
