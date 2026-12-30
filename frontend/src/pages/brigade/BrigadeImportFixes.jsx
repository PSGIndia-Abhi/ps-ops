import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import ConfirmDialog from "../../components/ConfirmDialog";
import {
  checkImportFixes,
  downloadImportFixes,
  formatDate,
  formatInr,
  listImportFixes,
  listImports,
  saveImportFixes,
  setImportFixLeftOut,
  startImportFixes,
} from "./brigadeShared";
import FilterSelect from "../../components/FilterSelect";
import "./brigade.css";

// Import fixes (/brigade/import-fixes): the rows of the Excel tracker and the invoice report that the
// import held back, in an Excel-like grid with the same columns. Cells with a problem are red (hover
// for the reason); edit them in place, Save, Check (the same rules as the import, a whole PO at a
// time) and import the rows that are clean. A junk row can be left out.

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const FLAG_HEADERS = new Set([
  "floorguard", "electricalpointshifting", "electricalchipping", "electricalcipping", "tvunit",
  "plumbingwork", "debrisremoval", "debrisremove", "deepcleaning", "taskstatus",
]);
const FLAG_OPTIONS = ["", "Yes", "NA"];
const PAINT_OPTIONS = ["", "Painting Touch Up", "Painting One Round"];
const TXN_OPTIONS = ["Sale", "Sale[Cancelled]"];

/** The dropdown a column gets, or null for a text box. */
function optionsFor(header, bhkOptions) {
  const k = norm(header);
  if (FLAG_HEADERS.has(k)) return FLAG_OPTIONS;
  if (k === "bhk") return ["", ...bhkOptions];
  if (k === "tasktype5") return PAINT_OPTIONS;
  if (k === "transactiontype") return TXN_OPTIONS;
  return null;
}

const STATUS_TABS = [
  ["OPEN", "To fix"],
  ["DISMISSED", "Left out"],
  ["IMPORTED", "Imported"],
];

export default function BrigadeImportFixes() {
  const navigate = useNavigate();
  const [status, setStatus] = useState("OPEN");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [kind, setKind] = useState("ROW");
  const [sheet, setSheet] = useState("");
  const [search, setSearch] = useState("");
  const [show, setShow] = useState("all");
  const [problemFilter, setProblemFilter] = useState("");
  const [edits, setEdits] = useState({}); // id -> cells
  const [check, setCheck] = useState(null); // { byId: { id: { ready, problems, warnings } }, totals }
  const [busy, setBusy] = useState(""); // "save" | "check" | "import" | id
  const [confirmImport, setConfirmImport] = useState(false);
  const [runningId, setRunningId] = useState(null);

  const load = useCallback(async (which = status) => {
    setLoading(true);
    setError("");
    try {
      setData(await listImportFixes(which));
    } catch (err) {
      setError(err.message || "Could not load the rows");
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    load(status);
    setEdits({});
    setCheck(null);
  }, [status, load]);

  // Follow a running import of fixed rows, then reload.
  useEffect(() => {
    if (!runningId) return undefined;
    const t = setInterval(async () => {
      try {
        const runs = await listImports();
        const run = (runs || []).find((r) => r.id === runningId);
        if (run && run.status !== "RUNNING") {
          setRunningId(null);
          setNotice(run.status === "DONE"
            ? `Imported: ${run.counts.jobs} completed jobs, ${run.counts.pending} Pending flats, ${run.counts.pos} POs and ${run.counts.invoices} invoice records. It can be undone from Import → history.`
            : `The import stopped: ${run.error || "see Import → history"}`);
          setCheck(null);
          load("OPEN");
        }
      } catch {
        /* keep polling */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [runningId, load]);

  const rows = useMemo(() => (kind === "ROW" ? data?.rows : data?.invoices) || [], [data, kind]);
  const sheets = useMemo(() => {
    const map = new Map();
    for (const r of data?.rows || []) {
      const key = `${r.sheet}|${r.property || ""}`;
      if (!map.has(key)) map.set(key, { key, name: r.sheet, property: r.property, count: 0 });
      map.get(key).count++;
    }
    return [...map.values()];
  }, [data]);
  const activeSheet = kind === "ROW" ? (sheets.find((s) => s.key === sheet) ? sheet : sheets[0]?.key || "") : "";

  const cellsOf = useCallback((r) => edits[r.id] || r.cells, [edits]);
  const problemsOf = useCallback((r) => check?.byId[r.id]?.problems ?? r.problems, [check]);
  const dirtyIds = Object.keys(edits);

  // Problem kinds (numbers, amounts and flats taken out) for the filter.
  const problemKey = (m) => m
    .replace(/[A-Z]{2,}[A-Z/]*\d{2}-\d{2}\/\d+/g, "…")
    .replace(/₹[\d,.]+/g, "₹…")
    .replace(/\b\d{5,}\b/g, "…")
    .replace(/[A-Z]-(\d{4}|\d{3}[A-Z])\b/g, "…")
    .replace(/row \d+ of .+? needs/, "a row needs")
    .replace(/"[^"]*"/g, "…")
    .replace(/\(…(, …)*\)/g, "")
    .trim();

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (kind === "ROW" && `${r.sheet}|${r.property || ""}` !== activeSheet) return false;
      const probs = problemsOf(r);
      if (show === "red" && !probs.length) return false;
      if (show === "ready" && !check?.byId[r.id]?.ready) return false;
      if (show === "edited" && !edits[r.id]) return false;
      if (problemFilter && !probs.some((p) => problemKey(p.message) === problemFilter)) return false;
      if (q && !cellsOf(r).some((v) => String(v).toLowerCase().includes(q)) && !String(r.excel_row).includes(q)) return false;
      return true;
    });
  }, [rows, kind, activeSheet, show, problemFilter, search, check, edits, problemsOf, cellsOf]);

  const problemKinds = useMemo(() => {
    const map = new Map();
    for (const r of rows) {
      if (kind === "ROW" && `${r.sheet}|${r.property || ""}` !== activeSheet) continue;
      for (const p of problemsOf(r)) {
        const k = problemKey(p.message);
        map.set(k, (map.get(k) || 0) + 1);
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows, kind, activeSheet, problemsOf]);

  const headers = shown[0]?.headers || rows.find((r) => kind !== "ROW" || `${r.sheet}|${r.property || ""}` === activeSheet)?.headers || [];

  function editCell(r, col, value) {
    setEdits((e) => {
      const cells = [...(e[r.id] || r.cells)];
      cells[col] = value;
      return { ...e, [r.id]: cells };
    });
  }

  async function save() {
    if (!dirtyIds.length) return true;
    setBusy("save");
    setError("");
    try {
      await saveImportFixes(dirtyIds.map((id) => ({ id, cells: edits[id] })));
      setData((d) => ({
        ...d,
        rows: d.rows.map((r) => (edits[r.id] ? { ...r, cells: edits[r.id] } : r)),
        invoices: d.invoices.map((r) => (edits[r.id] ? { ...r, cells: edits[r.id] } : r)),
      }));
      setEdits({});
      return true;
    } catch (err) {
      setError(err.message || "Could not save the changes");
      return false;
    } finally {
      setBusy("");
    }
  }

  async function runCheck() {
    if (!(await save())) return;
    setBusy("check");
    setError("");
    setNotice("");
    try {
      const res = await checkImportFixes();
      const byId = Object.fromEntries((res.rows || []).map((r) => [r.id, r]));
      setCheck({ byId, totals: res.totals });
      setData((d) => ({
        ...d,
        rows: d.rows.map((r) => (byId[r.id] ? { ...r, problems: byId[r.id].problems } : r)),
        invoices: d.invoices.map((r) => (byId[r.id] ? { ...r, problems: byId[r.id].problems } : r)),
      }));
    } catch (err) {
      setError(err.message || "Could not check the rows");
    } finally {
      setBusy("");
    }
  }

  async function runImport() {
    setConfirmImport(false);
    setBusy("import");
    setError("");
    try {
      const res = await startImportFixes();
      setRunningId(res.import_id);
      setNotice(`Importing ${res.rows} fixed row${res.rows === 1 ? "" : "s"}… this page refreshes when it is done.`);
    } catch (err) {
      setError(err.message || "Could not start the import");
    } finally {
      setBusy("");
    }
  }

  async function leaveOut(r, out) {
    setBusy(r.id);
    setError("");
    try {
      await setImportFixLeftOut(r.id, out);
      setData((d) => ({ ...d, rows: d.rows.filter((x) => x.id !== r.id), invoices: d.invoices.filter((x) => x.id !== r.id) }));
      setEdits((e) => {
        const next = { ...e };
        delete next[r.id];
        return next;
      });
    } catch (err) {
      setError(err.message || "Could not update the row");
    } finally {
      setBusy("");
    }
  }

  async function download() {
    setError("");
    try {
      await downloadImportFixes();
    } catch (err) {
      setError(err.message || "Could not download");
    }
  }

  const open = status === "OPEN";
  const openRows = data?.rows || [];
  const openInvoices = data?.invoices || [];
  const heldPos = new Set(openRows.map((r) => r.po_number).filter(Boolean)).size;
  const t = check?.totals;
  const readyCount = t ? t.ready_rows + t.ready_invoices : 0;

  return (
    <div className="bg-page bgb bdz bfx">
      <section className="bdz-hero bgx-hero">
        <div className="bdz-hero-top">
          <div>
            <span className="bdz-eyebrow">Brigade · Import fixes</span>
            <h1>Import fixes</h1>
            <p>
              Rows the import held back, exactly as they were in the Excel. Red cells have a problem - hover to see why. Correct
              them here, Check, and import the rows that are clean. A PO is brought in only when all its rows and invoices are right.
            </p>
          </div>
        </div>
        {open && data && (
          <div className="bfx-stats">
            <div className="bfx-stat red"><span>Rows to fix</span><b>{openRows.length}</b><em>{sheets.length} sheet{sheets.length === 1 ? "" : "s"}</em></div>
            <div className="bfx-stat amber"><span>POs held</span><b>{heldPos}</b><em>held with all their rows</em></div>
            <div className="bfx-stat violet"><span>Invoices to fix</span><b>{openInvoices.length}</b><em>from the invoice report</em></div>
            <div className={`bfx-stat ${t ? "green" : "slate"}`}>
              <span>Ready to import</span>
              <b>{t ? readyCount : "—"}</b>
              <em>{t ? `${t.completed} jobs · ${t.ready_pos} POs · ${formatInr(t.invoiced_amount)} invoiced` : "Check to see what is ready"}</em>
            </div>
          </div>
        )}
      </section>

      {error && <div className="bg-error">{error}</div>}
      {notice && <div className="bgx-notice">{notice}</div>}

      <section className="bgb-sheet bfx-sheet">
        <div className="bfx-toolbar">
          <div className="bgb-tabs" role="tablist" aria-label="Row status">
            {STATUS_TABS.map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={status === key} className={`bgb-tab ${status === key ? "active" : ""}`} onClick={() => setStatus(key)}>
                {label}
                <span>{(data?.counts || []).filter((c) => c.status === key).reduce((s, c) => s + c.n, 0)}</span>
              </button>
            ))}
          </div>
          <div className="bfx-actions">
            {open && (
              <>
                <button type="button" className="bgb-btn-ghost" onClick={download} disabled={!openRows.length && !openInvoices.length}>Download Excel</button>
                <button type="button" className="bgb-btn-ghost" onClick={save} disabled={!dirtyIds.length || Boolean(busy)}>
                  {busy === "save" ? "Saving…" : `Save${dirtyIds.length ? ` (${dirtyIds.length})` : ""}`}
                </button>
                <button type="button" className="bgb-btn-ghost bfx-check" onClick={runCheck} disabled={Boolean(busy) || Boolean(runningId) || (!openRows.length && !openInvoices.length)}>
                  {busy === "check" ? "Checking…" : "Check"}
                </button>
                <button type="button" className="primary" onClick={() => setConfirmImport(true)} disabled={!t || !readyCount || Boolean(busy) || Boolean(runningId) || dirtyIds.length > 0}>
                  {runningId ? "Importing…" : busy === "import" ? "Starting…" : `Import ready rows${t ? ` (${readyCount})` : ""}`}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="bfx-filters">
          <div className="bfx-kind" role="tablist" aria-label="What to show">
            <button type="button" role="tab" aria-selected={kind === "ROW"} className={kind === "ROW" ? "active" : ""} onClick={() => { setKind("ROW"); setProblemFilter(""); }}>
              Status rows <span>{openRows.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={kind === "INVOICE"} className={kind === "INVOICE" ? "active" : ""} onClick={() => { setKind("INVOICE"); setProblemFilter(""); }}>
              Invoices <span>{openInvoices.length}</span>
            </button>
          </div>
          {kind === "ROW" && sheets.length > 0 && (
            <div className="bfx-sheets" role="tablist" aria-label="Sheet">
              {sheets.map((s) => (
                <button key={s.key} type="button" role="tab" aria-selected={activeSheet === s.key} className={activeSheet === s.key ? "active" : ""} onClick={() => { setSheet(s.key); setProblemFilter(""); }} title={s.property || ""}>
                  {s.name} <span>{s.count}</span>
                </button>
              ))}
            </div>
          )}
          <div className="bfx-filter-row">
            <input type="search" className="bfx-search" placeholder="Search flat, PO, invoice…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search rows" />
            <FilterSelect
              floating
              ariaLabel="Show"
              value={show}
              onChange={setShow}
              options={[
                { value: "all", label: "All rows" },
                { value: "red", label: "With a problem" },
                { value: "ready", label: "Ready after check", disabled: !check },
                { value: "edited", label: "Edited, not saved" },
              ]}
            />
            <FilterSelect
              floating
              block
              searchable
              searchPlaceholder="Search problem…"
              ariaLabel="Problem"
              className="bfx-problem-select"
              value={problemFilter}
              onChange={setProblemFilter}
              options={[{ value: "", label: "Every problem" }, ...problemKinds.map(([k, n]) => ({ value: k, label: `${n} × ${k}` }))]}
            />
          </div>
        </div>

        {loading && !data ? (
          <div className="bfx-skel" role="status" aria-label="Loading rows">
            {Array.from({ length: 8 }).map((_, i) => <span key={i} style={{ width: `${70 + ((i * 13) % 30)}%` }} />)}
          </div>
        ) : !rows.length ? (
          <div className="bg-empty-state">
            <strong>{open ? (kind === "ROW" ? "No status rows to fix" : "No invoices to fix") : status === "DISMISSED" ? "Nothing left out" : "Nothing imported from here yet"}</strong>
            {open ? "Everything the import held back is sorted." : " "}
          </div>
        ) : (
          <div className="bfx-grid-wrap">
            <table className="bfx-grid">
              <thead>
                <tr>
                  <th className="bfx-sticky bfx-c-act" aria-label="Row" />
                  <th className="bfx-sticky bfx-c-row">Row</th>
                  <th className="bfx-sticky bfx-c-why">Needs fixing</th>
                  {headers.map((h, i) => <th key={i} title={h}>{h || `Column ${i + 1}`}</th>)}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const cells = cellsOf(r);
                  const probs = problemsOf(r);
                  const byCol = new Map();
                  for (const p of probs) if (p.column) byCol.set(p.column - 1, [...(byCol.get(p.column - 1) || []), p.message]);
                  const ready = check?.byId[r.id]?.ready;
                  const warnings = check?.byId[r.id]?.warnings || [];
                  return (
                    <tr key={r.id} className={`${ready ? "is-ready" : probs.length ? "is-bad" : ""} ${edits[r.id] ? "is-edited" : ""}`}>
                      <td className="bfx-sticky bfx-c-act">
                        {open ? (
                          <button type="button" className="bfx-out" onClick={() => leaveOut(r, true)} disabled={busy === r.id} title="Leave this row out (it will not be imported)">
                            Leave out
                          </button>
                        ) : status === "DISMISSED" ? (
                          <button type="button" className="bfx-out" onClick={() => leaveOut(r, false)} disabled={busy === r.id}>Restore</button>
                        ) : (
                          <span className="binv-chip">Imported</span>
                        )}
                      </td>
                      <td className="bfx-sticky bfx-c-row">
                        <b>{r.excel_row}</b>
                        <small title={r.file_name || ""}>{formatDate(r.created_at)}</small>
                      </td>
                      <td className="bfx-sticky bfx-c-why">
                        {ready ? (
                          <span className="bfx-ready">Ready{warnings.length ? ` · ${warnings.length} note${warnings.length === 1 ? "" : "s"}` : ""}</span>
                        ) : probs.length ? (
                          <ul>
                            {probs.slice(0, 3).map((p, i) => <li key={i}>{p.message}</li>)}
                            {probs.length > 3 && <li className="bfx-more">+{probs.length - 3} more</li>}
                          </ul>
                        ) : (
                          <span className="bfx-muted">{edits[r.id] ? "Edited - Save and Check" : "—"}</span>
                        )}
                      </td>
                      {headers.map((h, col) => {
                        const value = cells[col] ?? "";
                        const why = byCol.get(col);
                        const opts = optionsFor(h, data?.bhk_options || []);
                        const edited = edits[r.id] && String(edits[r.id][col] ?? "") !== String(r.cells[col] ?? "");
                        const cls = `bfx-cell ${why ? "bad" : ""} ${edited ? "edited" : ""}`;
                        return (
                          <td key={col} className={cls} title={why ? why.join("\n") : undefined}>
                            {!open ? (
                              <span>{String(value)}</span>
                            ) : opts ? (
                              <select value={String(value)} onChange={(e) => editCell(r, col, e.target.value)} aria-label={`${h} row ${r.excel_row}`}>
                                {!opts.includes(String(value)) && <option value={String(value)}>{String(value)}</option>}
                                {opts.map((o) => <option key={o} value={o}>{o || "—"}</option>)}
                              </select>
                            ) : (
                              <input value={String(value)} onChange={(e) => editCell(r, col, e.target.value)} aria-label={`${h} row ${r.excel_row}`} />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!shown.length && <div className="bg-empty-state"><strong>No row matches</strong>Change the search or filters.</div>}
          </div>
        )}
        {rows.length > 0 && (
          <div className="bfx-foot">
            Showing {shown.length} of {kind === "ROW" ? sheets.find((s) => s.key === activeSheet)?.count ?? rows.length : rows.length}
            {dirtyIds.length > 0 && <span className="bfx-unsaved"> · {dirtyIds.length} edited row{dirtyIds.length === 1 ? "" : "s"} not saved</span>}
            <button type="button" className="bg-link-btn" onClick={() => navigate("/brigade/import")}>Import history</button>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmImport}
        title="Import the ready rows?"
        message={t ? `This imports ${t.ready_rows} row${t.ready_rows === 1 ? "" : "s"} and ${t.ready_invoices} invoice${t.ready_invoices === 1 ? "" : "s"}: ${t.completed} completed jobs, ${t.pending_flats} Pending flats and ${t.ready_pos} POs. Rows still red stay here. It can be undone from Import → history.` : ""}
        confirmLabel="Yes, import"
        onConfirm={runImport}
        onCancel={() => setConfirmImport(false)}
      />
    </div>
  );
}
