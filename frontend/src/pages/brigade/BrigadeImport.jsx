import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import ConfirmDialog from "../../components/ConfirmDialog";
import { checkImportFile, formatDate, formatInr, listImports, startImportFile, undoImport } from "./brigadeShared";
import KpiTile from "./KpiTile";
import FilterSelect from "../../components/FilterSelect";
import "./brigade.css";

// Brigade bulk import (/brigade/import): the client's Excel tracker (one sheet per
// property, one row per flat) and the invoice report into BestServe.
//   1. Choose the files -> Check: nothing is saved; every sheet is matched to a
//      property, site and requested-by contact, and every row is sorted into Ready or
//      Needs fixing (a whole PO waits when one of its rows is wrong).
//   2. Import: Ready rows come in (completed jobs, Pending flats, POs, invoice records);
//      the rest goes to Import fixes to be corrected there. It runs in the background;
//      an import can be undone from the history.
export default function BrigadeImport() {
  const inputRef = useRef(null);
  const invoicesRef = useRef(null);
  const [file, setFile] = useState(null);
  const [invoicesFile, setInvoicesFile] = useState(null);
  const [mapping, setMapping] = useState({});
  const [report, setReport] = useState(null);
  const [checkedMapping, setCheckedMapping] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [confirmImport, setConfirmImport] = useState(false);
  const [starting, setStarting] = useState(false);
  const [history, setHistory] = useState([]);
  const [undoTarget, setUndoTarget] = useState(null);
  const [notice, setNotice] = useState("");

  const loadHistory = useCallback(() => {
    listImports()
      .then((rows) => setHistory(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Poll while an import is running.
  const running = history.find((h) => h.status === "RUNNING");
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(loadHistory, 2000);
    return () => clearInterval(t);
  }, [running, loadHistory]);

  function pickFile(e) {
    const f = e.target.files?.[0] || null;
    setFile(f);
    resetCheck();
  }

  function pickInvoices(e) {
    setInvoicesFile(e.target.files?.[0] || null);
    resetCheck();
  }

  function resetCheck() {
    setReport(null);
    setMapping({});
    setCheckedMapping("");
    setError("");
    setNotice("");
  }

  async function runCheck(useMapping = mapping) {
    if (!file) return;
    setChecking(true);
    setError("");
    setNotice("");
    try {
      const data = await checkImportFile(file, useMapping, invoicesFile);
      const next = {};
      for (const s of data.sheets) if (s.is_project) next[s.name] = s.mapping;
      setReport(data);
      setMapping(next);
      setCheckedMapping(JSON.stringify(next));
    } catch (err) {
      setReport(null);
      setError(err.message || "Could not check the file");
    } finally {
      setChecking(false);
    }
  }

  async function runImport() {
    setConfirmImport(false);
    setStarting(true);
    setError("");
    try {
      await startImportFile(file, mapping, invoicesFile);
      setNotice("Import started. You can follow it below; it keeps running if you leave this page. Rows that need fixing are in Import fixes.");
      setReport(null);
      setFile(null);
      setInvoicesFile(null);
      if (inputRef.current) inputRef.current.value = "";
      if (invoicesRef.current) invoicesRef.current.value = "";
      loadHistory();
    } catch (err) {
      if (err.data?.totals) setReport((r) => ({ ...r, ...err.data }));
      setError(err.message || "Could not start the import");
    } finally {
      setStarting(false);
    }
  }

  async function runUndo() {
    const target = undoTarget;
    setUndoTarget(null);
    setError("");
    try {
      const res = await undoImport(target.id);
      const r = res.removed;
      setNotice(`Import undone: removed ${r.jobs} jobs, ${r.pending} Pending flats, ${r.pos || 0} POs, ${r.invoices || 0} invoice records and ${r.held || 0} rows waiting in Import fixes.`);
      loadHistory();
    } catch (err) {
      setError(err.message || "Could not undo the import");
    }
  }

  const dirty = report && JSON.stringify(mapping) !== checkedMapping;
  const totals = report?.totals;
  const canImport = Boolean(report?.can_import) && !dirty && !running && !starting;

  return (
    <div className="bg-page bgb bdz">
      <section className="bdz-hero bgx-hero">
        <div className="bdz-hero-top">
          <div>
            <span className="bdz-eyebrow">Brigade · Import</span>
            <h1>Import from Excel</h1>
            <p>
            Bring existing Brigade work from the project tracker into BestServe. One sheet per property, one row per flat.
            "Yes" means the service is done and becomes a completed job; a service listed in PO Items but not marked Yes goes to
            Pending. Invoices from the invoice report are saved as records on their PO - nothing is generated. Only clean rows are
            imported; the rest goes to Import fixes. Checking saves nothing.
            </p>
          </div>
        </div>
      </section>

      {error && <div className="bg-error">{error}</div>}
      {notice && <div className="bgx-notice">{notice}</div>}

      <section className="bgb-sheet bgx-step">
        <div className="bgx-step-head">
          <span className="bgx-step-no">1</span>
          <div>
            <h3>Choose the files</h3>
            <p>The .xlsx tracker as the client keeps it (filters and hidden rows are ignored: every row is read), and the invoice report (Sale Report) to bring in what is already billed.</p>
          </div>
        </div>
        <div className="bgx-files">
          <label className={`bgx-file ${file ? "has-file" : ""}`}>
            <span className="bgx-file-label">Status tracker <em>required</em></span>
            <input ref={inputRef} type="file" accept=".xlsx" onChange={pickFile} aria-label="Status tracker Excel file" />
          </label>
          <label className={`bgx-file ${invoicesFile ? "has-file" : ""}`}>
            <span className="bgx-file-label">Invoice report <em>optional</em></span>
            <input ref={invoicesRef} type="file" accept=".xlsx" onChange={pickInvoices} aria-label="Invoice report Excel file" />
          </label>
          <button type="button" className="primary" disabled={!file || checking} onClick={() => runCheck({})}>
            {checking && !report ? "Checking…" : report ? "Check from scratch" : "Check files"}
          </button>
        </div>
        {file && !invoicesFile && (
          <p className="bgx-file-hint">Without the invoice report no invoices are brought in, so PO balances will not show what is already billed.</p>
        )}
      </section>

      {report && (
        <>
          <section className="bgk-grid" aria-label="Check summary">
            <KpiTile
              icon="check"
              tone="green"
              label="Ready to import"
              value={`${totals.ready_rows} rows`}
              note={`${totals.completed} completed jobs · ${totals.pending_flats} Pending flats · ${totals.ready_pos} POs${totals.already ? ` · ${totals.already} jobs already in BestServe` : ""}`}
            />
            <KpiTile
              icon="alert"
              tone={totals.held_rows ? "red" : "green"}
              label="Needs fixing"
              value={`${totals.held_rows} rows`}
              note={totals.held_rows ? `${totals.held_pos} PO${totals.held_pos === 1 ? "" : "s"} held together - they go to Import fixes` : "Every row is clean"}
              noteTone={totals.held_rows ? "bad" : undefined}
            />
            <KpiTile
              icon="calendar"
              tone="violet"
              label="Invoice records"
              value={report.invoice_report ? totals.invoices_ready : "—"}
              note={report.invoice_report
                ? `${formatInr(totals.invoiced_amount)} billed${totals.invoices_cancelled ? ` · ${totals.invoices_cancelled} cancelled` : ""} · ${totals.invoices_held} to Import fixes${totals.invoices_already ? ` · ${totals.invoices_already} already in BestServe` : ""}`
                : "No invoice report chosen"}
            />
            <KpiTile
              icon="home"
              tone="blue"
              label="Flats · warnings"
              value={`${totals.flats} · ${totals.warnings}`}
              note={`${totals.sheets} sheet${totals.sheets === 1 ? "" : "s"} · warnings are imported as described`}
            />
          </section>

          <SheetMapping report={report} mapping={mapping} setMapping={setMapping} dirty={dirty} checking={checking} onRecheck={() => runCheck(mapping)} />

          <Issues issues={report.issues} fileName={report.file_name} />

          <section className="bgb-sheet bgx-step">
            <div className="bgx-step-head">
              <span className="bgx-step-no">4</span>
              <div>
                <h3>Import</h3>
                <p>
                  {dirty
                    ? "The sheet matching changed - check again before importing."
                    : totals.blocking
                      ? "Choose the property, site and requested-by contact for every sheet (step 2) and check again."
                      : !report.can_import
                        ? "Nothing new to import."
                        : `${importSummary(totals, report)} No notifications are sent.`}
                </p>
              </div>
              <button type="button" className="primary bgx-import-btn" disabled={!canImport} onClick={() => setConfirmImport(true)}>
                {starting ? "Starting…" : "Import"}
              </button>
            </div>
          </section>
        </>
      )}

      <ImportHistory history={history} onUndo={setUndoTarget} />

      <ConfirmDialog
        open={confirmImport}
        title="Import this file?"
        message={totals ? `${importSummary(totals, report)} You can undo it from the import history until any of it is invoiced or scheduled.` : ""}
        confirmLabel="Yes, import"
        onConfirm={runImport}
        onCancel={() => setConfirmImport(false)}
      />
      <ConfirmDialog
        open={Boolean(undoTarget)}
        title="Undo this import?"
        message={undoTarget ? `This removes the ${undoTarget.counts.jobs} jobs, ${undoTarget.counts.pending} Pending flats, ${undoTarget.counts.pos} POs and ${undoTarget.counts.invoices} invoice records created by ${undoTarget.file_name}, and its ${undoTarget.counts.held_rows + undoTarget.counts.held_invoices} rows waiting in Import fixes. It cannot be undone.` : ""}
        confirmLabel="Yes, undo import"
        onConfirm={runUndo}
        onCancel={() => setUndoTarget(null)}
      />
    </div>
  );
}

// "Imports 722 ready rows: ... 108 rows and 112 invoices go to Import fixes."
function importSummary(t, report) {
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts = [plural(t.completed, "completed job"), plural(t.pending_flats, "Pending flat"), plural(t.ready_pos, "PO")];
  if (report.invoice_report) parts.push(plural(t.invoices_ready, "invoice record"));
  const held = [t.held_rows ? plural(t.held_rows, "row") : "", t.invoices_held ? plural(t.invoices_held, "invoice") : ""].filter(Boolean);
  return `Imports ${plural(t.ready_rows, "ready row")}: ${parts.join(", ")}.${held.length ? ` ${held.join(" and ")} go to Import fixes.` : ""}`;
}

/* ------------------------------------------------------------------ */
/* Step 2: which property, site and contact each sheet belongs to     */
/* ------------------------------------------------------------------ */

function SheetMapping({ report, mapping, setMapping, dirty, checking, onRecheck }) {
  const options = report.options || [];
  const projectSheets = report.sheets.filter((s) => s.is_project);
  const otherSheets = report.sheets.filter((s) => !s.is_project);

  function change(sheet, patch) {
    setMapping((m) => {
      const cur = { ...m[sheet], ...patch };
      // A new property picks its only site / contact; a new site picks its only contact.
      if ("company_id" in patch) {
        const company = options.find((c) => String(c.id) === String(cur.company_id));
        cur.site_id = company?.sites.length === 1 ? company.sites[0].id : "";
        cur.contact_id = "";
      }
      if ("company_id" in patch || "site_id" in patch) {
        const site = options.find((c) => String(c.id) === String(cur.company_id))?.sites.find((s) => String(s.id) === String(cur.site_id));
        cur.contact_id = site?.contacts.length === 1 ? site.contacts[0].id : "";
      }
      return { ...m, [sheet]: cur };
    });
  }

  return (
    <section className="bgb-sheet bgx-step">
      <div className="bgx-step-head">
        <span className="bgx-step-no">2</span>
        <div>
          <h3>Match each sheet to a property</h3>
          <p>Guessed from the sheet name. A property, site or contact that is missing must be added first (Companies / Contacts).</p>
        </div>
        <button type="button" className={dirty ? "primary" : "bgb-btn-ghost"} disabled={checking} onClick={onRecheck}>
          {checking ? "Checking…" : "Check again"}
        </button>
      </div>
      <div className="bg-table-wrap">
        <table className="bgb-ledger bgx-map">
          <thead>
            <tr>
              <th>Sheet</th>
              <th>Property</th>
              <th>Site</th>
              <th>Requested by</th>
              <th className="num">Flats</th>
              <th className="num">Ready</th>
              <th className="num">Needs fixing</th>
              <th className="num">Completed</th>
              <th className="num">Pending</th>
              <th className="num">Warnings</th>
              <th>Import</th>
            </tr>
          </thead>
          <tbody>
            {projectSheets.map((s) => {
              const m = mapping[s.name] || {};
              const company = options.find((c) => String(c.id) === String(m.company_id));
              const site = company?.sites.find((x) => String(x.id) === String(m.site_id));
              const skip = Boolean(m.skip);
              return (
                <Fragment key={s.name}>
                <tr className={`${skip ? "bgx-muted" : ""} ${s.notes?.length && !skip ? "bgx-has-notes" : ""}`}>
                  <td><strong>{s.name}</strong></td>
                  <td>
                    <FilterSelect floating block searchable searchPlaceholder="Search property…" ariaLabel={`Property for ${s.name}`}
                      value={String(m.company_id || "")} disabled={skip} onChange={(v) => change(s.name, { company_id: v })}
                      options={[{ value: "", label: "Choose…" }, ...options.map((c) => ({ value: String(c.id), label: c.name }))]} />
                  </td>
                  <td>
                    <FilterSelect floating block searchable searchPlaceholder="Search site…" ariaLabel={`Site for ${s.name}`}
                      value={String(m.site_id || "")} disabled={skip || !company} onChange={(v) => change(s.name, { site_id: v })}
                      options={[{ value: "", label: "Choose…" }, ...(company?.sites || []).map((x) => ({ value: String(x.id), label: x.name }))]} />
                  </td>
                  <td>
                    <FilterSelect floating block searchable searchPlaceholder="Search name or phone…" ariaLabel={`Requested by for ${s.name}`}
                      value={String(m.contact_id || "")} disabled={skip || !site} onChange={(v) => change(s.name, { contact_id: v })}
                      options={[{ value: "", label: "Choose…" }, ...(site?.contacts || []).map((c) => ({ value: String(c.id), label: `${c.name}${c.phone ? ` · ${c.phone}` : ""}` }))]} />
                  </td>
                  <td className="num">{s.flats}</td>
                  <td className="num">{skip ? "—" : s.ready_rows}</td>
                  <td className={`num ${s.held_rows ? "bgx-bad" : ""}`}>{skip ? "—" : s.held_rows}</td>
                  <td className="num">{skip ? "—" : s.completed}</td>
                  <td className="num">{skip ? "—" : s.pending_flats}</td>
                  <td className={`num ${s.warnings ? "bgx-warn" : ""}`}>{skip ? "—" : s.warnings}</td>
                  <td>
                    <input
                      type="checkbox"
                      className="bgx-skip"
                      checked={!skip}
                      onChange={(e) => change(s.name, { skip: !e.target.checked })}
                      aria-label={`Import sheet ${s.name}`}
                      title={skip ? "Skipped - tick to import this sheet" : "Untick to skip this sheet"}
                    />
                  </td>
                </tr>
                {s.notes?.length > 0 && !skip && (
                  <tr className="bgx-notes-row">
                    <td />
                    <td colSpan={10}>{s.notes.join(" · ")}</td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {otherSheets.length > 0 && (
        <p className="bgx-other">
          Not imported: {otherSheets.map((s) => s.name).join(", ")} - no Flat No and service columns, so not a project sheet.
        </p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Step 3: problems, grouped by kind                                  */
/* ------------------------------------------------------------------ */

// "Flat L-0136 is in this sheet 2 times (rows 12, 40)" -> one group for every duplicate.
const groupKey = (msg) =>
  msg
    .replace(/^Invoice [^:]+: /, "Invoice: ")
    .replace(/[A-Z]{2,}[A-Z/]*\d{2}-\d{2}\/\d+/g, "…")
    .replace(/₹[\d,.]+/g, "₹…")
    .replace(/\b\d{6,}\b/g, "…")
    .replace(/\(…(, …)*\)/g, "")
    .replace(/(?<!like )[A-Z]-(\d{4}|\d{3}[A-Z])\b/g, "…")
    .replace(/\(rows [^)]*\)/, "")
    .replace(/row \d+/g, "another row")
    .replace(/\d+ times/, "more than once")
    .replace(/"[^"]*" (could not be read|is not Yes)/, "$1")
    .replace(/date "[^"]*"/, "date")
    .replace(/\("[^"]*"\)/, "")
    .replace(/PO "[^"]*"/, "PO")
    .replace(/Flat number "[^"]*"/, "Flat number")
    .trim();

function Issues({ issues, fileName }) {
  const [level, setLevel] = useState(issues.some((i) => i.level === "error") ? "error" : "warning");
  const [open, setOpen] = useState(null);
  const counts = { error: issues.filter((i) => i.level === "error").length, warning: issues.filter((i) => i.level === "warning").length };

  const groups = useMemo(() => {
    const map = new Map();
    for (const i of issues.filter((x) => x.level === level)) {
      const k = groupKey(i.message);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(i);
    }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [issues, level]);

  function download() {
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [["Level", "Sheet", "Row", "Flat", "Problem"].join(",")];
    for (const i of issues) lines.push([i.level === "error" ? "Needs fixing" : "Warning", i.sheet, i.row ?? "", i.flat ?? "", i.message].map(esc).join(","));
    const url = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `Import problems - ${fileName.replace(/\.xlsx$/i, "")}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  return (
    <section className="bgb-sheet bgx-step">
      <div className="bgx-step-head">
        <span className="bgx-step-no">3</span>
        <div>
          <h3>What needs fixing</h3>
          <p>These rows are not imported now - they go to Import fixes, where they can be corrected and imported later. Warnings are imported as described.</p>
        </div>
        <button type="button" className="bgb-btn-ghost" disabled={!issues.length} onClick={download}>
          Download list (.csv)
        </button>
      </div>
      <div className="bgb-sheet-toolbar">
        <div className="bgb-tabs" role="tablist" aria-label="Problem level">
          {[["error", "Needs fixing"], ["warning", "Warnings"]].map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={level === key} className={`bgb-tab ${level === key ? "active" : ""}`} onClick={() => { setLevel(key); setOpen(null); }}>
              {label}
              <span>{counts[key]}</span>
            </button>
          ))}
        </div>
      </div>
      {!groups.length ? (
        <div className="bg-empty-state">
          <strong>{level === "error" ? "Nothing needs fixing" : "No warnings"}</strong>
          {level === "error" ? "Every row can be imported." : "Nothing to note."}
        </div>
      ) : (
        <ul className="bgx-groups">
          {groups.map(([key, rows]) => (
            <li key={key} className={`bgx-group is-${level}`}>
              <button type="button" className="bgx-group-head" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                <span className="bgx-count">{rows.length}</span>
                <span className="bgx-msg">{rows.length === 1 ? rows[0].message : key}</span>
                <span className="bgx-chev" aria-hidden="true">{open === key ? "▴" : "▾"}</span>
              </button>
              {open === key && (
                <div className="bgx-rows-wrap">
                  <table className="bgx-rows">
                    <thead>
                      <tr>
                        <th>Sheet</th>
                        <th className="num">Excel row</th>
                        <th>Flat</th>
                        {rows.some((i) => i.message !== rows[0].message) && <th>Detail</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, 300).map((i, n) => (
                        <tr key={`${i.sheet}-${i.row}-${n}`}>
                          <td>{i.sheet}</td>
                          <td className="num">{i.row ?? "—"}</td>
                          <td>{i.flat ?? "—"}</td>
                          {rows.some((x) => x.message !== rows[0].message) && <td>{i.message}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {rows.length > 300 && <div className="bgx-more">Showing 300 of {rows.length}. Download the list for all of them.</div>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Import history, progress and undo                                  */
/* ------------------------------------------------------------------ */

const STATUS_LABEL = { RUNNING: "Running", DONE: "Done", FAILED: "Stopped", UNDONE: "Undone" };

function ImportHistory({ history, onUndo }) {
  if (!history.length) return null;
  return (
    <section className="bgb-sheet bgx-step">
      <div className="bgx-step-head">
        <div>
          <h3>Import history</h3>
          <p>An import can be undone while none of its jobs is invoiced since and none of its Pending flats is scheduled. A stopped import can be undone too - it removes what it saved before it stopped.</p>
        </div>
      </div>
      <div className="bg-table-wrap">
        <table className="bgb-ledger">
          <thead>
            <tr>
              <th>File</th>
              <th>Started</th>
              <th>By</th>
              <th>Status</th>
              <th className="num">Completed jobs</th>
              <th className="num">Pending flats</th>
              <th className="num">POs</th>
              <th className="num">Invoices</th>
              <th className="num">To fixes</th>
              <th>Notes</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {history.map((h) => {
              const s = h.summary || {};
              const steps = (s.flats_total || 0) + (s.pos_total || 0);
              const pct = steps ? Math.round((100 * ((s.flats_done || 0) + (s.pos_done || 0))) / steps) : 0;
              return (
                <tr key={h.id}>
                  <td><strong>{h.file_name}</strong></td>
                  <td>{formatDate(h.created_at)}</td>
                  <td>{h.created_by || "—"}</td>
                  <td>
                    <span className={`bgx-status ${h.status.toLowerCase()}`}>{STATUS_LABEL[h.status] || h.status}</span>
                    {h.status === "RUNNING" && (
                      <div className="bgx-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                        <span style={{ width: `${pct}%` }} />
                        <em>{s.flats_done || 0} / {s.flats_total || 0} flats{s.pos_total ? ` · ${s.pos_done || 0} / ${s.pos_total} POs` : ""}</em>
                      </div>
                    )}
                  </td>
                  <td className="num">{h.counts.jobs}</td>
                  <td className="num">{h.counts.pending}</td>
                  <td className="num">{h.counts.pos ?? 0}</td>
                  <td className="num">{h.counts.invoices ?? 0}</td>
                  <td className="num">{(h.counts.held_rows ?? 0) + (h.counts.held_invoices ?? 0)}</td>
                  <td className="bgx-small">
                    {h.status === "FAILED" && h.error}
                    {s.failed?.length > 0 && `${s.failed.length} failed: ${s.failed.slice(0, 3).map((f) => (f.po ? `PO ${f.po}` : `${f.sheet} ${f.flat}`)).join(", ")}${s.failed.length > 3 ? "…" : ""}`}
                    {h.status === "UNDONE" && `Undone ${formatDate(h.undone_at)}${h.undone_by ? ` by ${h.undone_by}` : ""}`}
                  </td>
                  <td className="num">
                    {(h.status === "DONE" || h.status === "FAILED") && (
                      <button type="button" className="bg-link-btn" onClick={() => onUndo(h)}>Undo</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
