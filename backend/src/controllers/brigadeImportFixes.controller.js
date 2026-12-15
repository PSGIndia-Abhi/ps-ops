// Brigade Import fixes (Brigade panel -> Import fixes): the rows the import held back because
// something about them is wrong (brigade_import_held), corrected in an Excel-like grid and
// brought in from here.
//
//   GET   /api/brigade/import-fixes?status=OPEN|IMPORTED|DISMISSED|ALL  -> rows + invoices, grouped by sheet
//   PATCH /api/brigade/import-fixes                { rows: [{ id, cells }] } -> saves edited cells
//   POST  /api/brigade/import-fixes/check          -> re-checks every open row, saves the new reasons
//   POST  /api/brigade/import-fixes/import         -> imports the rows that are clean now (background run)
//   POST  /api/brigade/import-fixes/:id/dismiss    -> leaves a row out (e.g. a junk row)
//   POST  /api/brigade/import-fixes/:id/restore    -> puts a left-out row back to open
//   GET   /api/brigade/import-fixes/download       -> the open rows as Excel, with their reasons
//
// A check rebuilds the open rows into a workbook (one sheet per property sheet, plus the invoice
// report) and runs it through the same import check (brigadeImport.controller buildPlan), so a
// fixed row is held to exactly the same rules as on the first import - whole POs together.
// Table: database/brigade/09_brigade_import_fixes.sql.

const ExcelJS = require("exceljs");
const { v4: uuid } = require("uuid");
const { pool } = require("../../db");
const { buildPlan, runImport, markStoppedRuns, HttpError, sendError } = require("./brigadeImport.controller");

const STATUSES = new Set(["OPEN", "IMPORTED", "DISMISSED"]);

function parseJson(v, fallback) {
  if (v === null || v === undefined) return fallback;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return fallback; }
}

const toRow = (r) => ({
  id: r.id,
  import_id: r.import_id,
  file_name: r.file_name || null,
  kind: r.kind,
  sheet: r.sheet,
  company_id: r.company_id,
  property: r.property || null,
  excel_row: r.excel_row,
  flat_number: r.flat_number,
  po_number: r.po_number,
  invoice_number: r.invoice_number,
  headers: parseJson(r.headers, []),
  cells: parseJson(r.cells, []),
  problems: parseJson(r.problems, []),
  status: r.status,
  fixed_import_id: r.fixed_import_id,
  updated_by: r.updated_by || null,
  updated_at: r.updated_at,
  created_at: r.created_at,
});

async function loadRows(db, status = "OPEN") {
  const [rows] = await db.query(
    `SELECT h.*, i.file_name, TRIM(co.name) AS property, u.name AS updated_by
       FROM brigade_import_held h
       LEFT JOIN brigade_imports i ON i.id = h.import_id
       LEFT JOIN companies co ON co.id = h.company_id
       LEFT JOIN users u ON u.id = h.updated_by_user_id
      ${status === "ALL" ? "" : "WHERE h.status = ?"}
      ORDER BY h.kind ASC, h.sheet ASC, h.created_at ASC, h.excel_row ASC`,
    status === "ALL" ? [] : [status]
  );
  return rows.map(toRow);
}

// GET /api/brigade/import-fixes
async function listFixes(req, res) {
  try {
    const status = String(req.query.status || "OPEN").toUpperCase();
    if (status !== "ALL" && !STATUSES.has(status)) throw new HttpError(400, "Unknown status");
    const [counts] = await pool.query("SELECT kind, status, COUNT(*) AS n FROM brigade_import_held GROUP BY kind, status");
    // ?summary=1: the counts only (the sidebar badge)
    if (req.query.summary) return res.json({ counts: counts.map((c) => ({ kind: c.kind, status: c.status, n: Number(c.n) })) });
    const rows = await loadRows(pool, status);
    const [bhk] = await pool.query("SELECT name FROM brigade_bhk_types WHERE is_active = 1 ORDER BY name ASC");
    res.json({
      rows: rows.filter((r) => r.kind === "ROW"),
      invoices: rows.filter((r) => r.kind === "INVOICE"),
      counts: counts.map((c) => ({ kind: c.kind, status: c.status, n: Number(c.n) })),
      bhk_options: bhk.map((b) => b.name),
    });
  } catch (err) {
    sendError(res, err, "Failed to load the rows to fix");
  }
}

// PATCH /api/brigade/import-fixes  { rows: [{ id, cells }] }
async function saveFixes(req, res) {
  const conn = await pool.getConnection();
  try {
    const list = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!list.length) throw new HttpError(400, "Nothing to save");
    if (list.length > 2000) throw new HttpError(400, "Too many rows at once");
    await conn.beginTransaction();
    const [current] = await conn.query("SELECT id, headers, status FROM brigade_import_held WHERE id IN (?) FOR UPDATE", [list.map((r) => String(r.id))]);
    const byId = new Map(current.map((r) => [r.id, r]));
    for (const r of list) {
      const row = byId.get(String(r.id));
      if (!row) throw new HttpError(404, "A row was not found - reload the page");
      if (row.status !== "OPEN") throw new HttpError(409, "Only open rows can be changed - reload the page");
      const headers = parseJson(row.headers, []);
      if (!Array.isArray(r.cells) || r.cells.length !== headers.length) throw new HttpError(400, "Every row needs one value per column");
      const cells = r.cells.map((v) => (typeof v === "number" && Number.isFinite(v) ? v : String(v ?? "").slice(0, 500)));
      await conn.query("UPDATE brigade_import_held SET cells = ?, updated_by_user_id = ? WHERE id = ?", [JSON.stringify(cells), req.user.id, row.id]);
    }
    await conn.commit();
    res.json({ saved: list.length });
  } catch (err) {
    await conn.rollback().catch(() => {});
    sendError(res, err, "Failed to save the changes");
  } finally {
    conn.release();
  }
}

/* ------------------------------------------------------------------ */
/* Check: rebuild the open rows into a workbook, run the import check  */
/* ------------------------------------------------------------------ */

const SHEET_NAME_BAD = /[[\]:*?/\\]/g;

async function workbookBuffer(sheets) {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    ws.addRow(s.headers);
    for (const cells of s.rows) ws.addRow(cells.map((v) => (v === "" ? null : v)));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The open rows as the two files the import reads, the sheet mapping, and Excel row -> held id. */
async function rebuild(rows) {
  const idOf = new Map();
  const mapping = {};
  const sheetFor = new Map(); // sheet|company -> { name, headers, rows }
  const used = new Set();
  for (const r of rows.filter((x) => x.kind === "ROW")) {
    const key = `${r.sheet}|${r.company_id || ""}`;
    if (!sheetFor.has(key)) {
      let name = r.sheet.replace(SHEET_NAME_BAD, " ").slice(0, 28) || "Sheet";
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${r.sheet.slice(0, 24)} (${n})`;
      used.add(name.toLowerCase());
      sheetFor.set(key, { name, headers: r.headers, rows: [] });
      mapping[name] = { company_id: r.company_id || "", site_id: r.site_id || "", contact_id: r.contact_id || "", skip: false };
    }
    const s = sheetFor.get(key);
    s.rows.push(r.cells);
    idOf.set(`ROW|${s.name}|${s.rows.length + 1}`, r.id);
  }
  const statusSheets = [...sheetFor.values()];
  const fileBuffer = await workbookBuffer(statusSheets.length ? statusSheets : [{ name: "Empty", headers: ["Nothing"], rows: [] }]);

  const invoices = rows.filter((x) => x.kind === "INVOICE");
  let reportBuffer = null;
  if (invoices.length) {
    const report = { name: "Sale Report", headers: invoices[0].headers, rows: [] };
    for (const r of invoices) {
      report.rows.push(r.cells);
      idOf.set(`INVOICE|${report.name}|${report.rows.length + 1}`, r.id);
    }
    reportBuffer = await workbookBuffer([report]);
  }
  return { fileBuffer, reportBuffer, mapping, idOf };
}

// Raw held rows (with site/contact, which toRow leaves out) for a rebuild.
async function loadOpenForCheck(db) {
  const [rows] = await db.query("SELECT * FROM brigade_import_held WHERE status = 'OPEN' ORDER BY kind, sheet, created_at, excel_row");
  return rows.map((r) => ({ ...toRow(r), site_id: r.site_id, contact_id: r.contact_id }));
}

/** Re-checks every open row and saves the reasons. Returns { built, open, heldIds, readyIds }. */
async function checkOpen(user) {
  const open = await loadOpenForCheck(pool);
  if (!open.length) return { built: null, open, heldIds: new Set(), readyIds: [] };
  const { fileBuffer, reportBuffer, mapping, idOf } = await rebuild(open);
  const built = await buildPlan(pool, fileBuffer, mapping, user, reportBuffer);
  if (built.report.totals.blocking) {
    const why = built.report.issues.filter((i) => i.blocking).map((i) => `${i.sheet}: ${i.message}`).join("; ");
    throw new HttpError(409, `The rows' property is no longer set up for import (${why})`);
  }
  const problemsOf = new Map();
  for (const h of built.held) {
    const id = idOf.get(`${h.kind}|${h.sheet}|${h.excel_row}`);
    if (id) problemsOf.set(id, h.problems);
  }
  // Row-level warnings (still imported) are passed back for the grid.
  const warningsOf = new Map();
  for (const i of built.report.issues.filter((x) => x.level === "warning" && x.row)) {
    const id = idOf.get(`ROW|${i.sheet}|${i.row}`);
    if (id) (warningsOf.get(id) || warningsOf.set(id, []).get(id)).push(i.message);
  }
  const updates = open.map((r) => ({ id: r.id, p: problemsOf.get(r.id) || [] }));
  await pool.query(
    `UPDATE brigade_import_held h
       JOIN JSON_TABLE(?, '$[*]' COLUMNS (id CHAR(36) PATH '$.id', p JSON PATH '$.p')) j ON j.id = h.id COLLATE utf8mb4_0900_ai_ci
        SET h.problems = j.p`,
    [JSON.stringify(updates)]
  );
  const heldIds = new Set(problemsOf.keys());
  return { built, open, heldIds, readyIds: open.filter((r) => !heldIds.has(r.id)).map((r) => r.id), problemsOf, warningsOf, idOf };
}

// POST /api/brigade/import-fixes/check
async function checkFixes(req, res) {
  try {
    const { built, open, heldIds, problemsOf, warningsOf } = await checkOpen(req.user);
    if (!built) return res.json({ rows: [], totals: null });
    const t = built.report.totals;
    res.json({
      rows: open.map((r) => ({ id: r.id, ready: !heldIds.has(r.id), problems: problemsOf.get(r.id) || [], warnings: warningsOf.get(r.id) || [] })),
      totals: {
        ready_rows: open.filter((r) => r.kind === "ROW" && !heldIds.has(r.id)).length,
        held_rows: open.filter((r) => r.kind === "ROW" && heldIds.has(r.id)).length,
        ready_invoices: open.filter((r) => r.kind === "INVOICE" && !heldIds.has(r.id)).length,
        held_invoices: open.filter((r) => r.kind === "INVOICE" && heldIds.has(r.id)).length,
        completed: t.completed,
        pending_flats: t.pending_flats,
        ready_pos: t.ready_pos,
        invoiced_amount: t.invoiced_amount,
        already: t.already,
      },
    });
  } catch (err) {
    sendError(res, err, "Failed to check the rows");
  }
}

// POST /api/brigade/import-fixes/import -> { import_id } and runs in the background
async function importFixes(req, res) {
  try {
    await markStoppedRuns(pool);
    const [[running]] = await pool.query(
      "SELECT id FROM brigade_imports WHERE status = 'RUNNING' AND created_at > NOW() - INTERVAL 1 HOUR LIMIT 1"
    );
    if (running) throw new HttpError(409, "Another import is still running. Wait for it to finish.");
    const { built, readyIds, idOf } = await checkOpen(req.user);
    if (!built || !readyIds.length) throw new HttpError(400, "No row is ready yet - fix the red cells and check again");

    const importId = uuid();
    const label = `Import fixes - ${readyIds.length} row${readyIds.length === 1 ? "" : "s"}`;
    await pool.query(
      "INSERT INTO brigade_imports (id, file_name, status, summary, created, created_by_user_id) VALUES (?, ?, 'RUNNING', ?, ?, ?)",
      [importId, label, JSON.stringify({ flats_total: built.plan.length, flats_done: 0, pos_total: built.pos.length, pos_done: 0 }),
        JSON.stringify({ booking_ids: [], job_ids: [], request_ids: [], po_ids: [], invoice_ids: [] }), req.user.id]
    );
    res.status(202).json({ import_id: importId, rows: readyIds.length });

    // Rows whose flat failed to save stay open, with the reason.
    const afterDone = async ({ summary }) => {
      const failed = new Map();
      for (const f of summary.failed || []) {
        const id = f.sheet ? idOf.get(`ROW|${f.sheet}|${f.row}`) : null;
        if (id) failed.set(id, f.error);
      }
      const done = readyIds.filter((id) => !failed.has(id));
      if (done.length) {
        await pool.query("UPDATE brigade_import_held SET status = 'IMPORTED', fixed_import_id = ?, updated_by_user_id = ? WHERE id IN (?) AND status = 'OPEN'", [importId, req.user.id, done]);
      }
      for (const [id, error] of failed) {
        await pool.query("UPDATE brigade_import_held SET problems = ? WHERE id = ?", [JSON.stringify([{ column: null, message: `Import failed: ${error}` }]), id]);
      }
    };
    runImport(importId, built, req.user.id, "Import fixes", { skipHeld: true, afterDone }).catch(async (err) => {
      console.error("Brigade import fixes failed", err);
      await pool.query("UPDATE brigade_imports SET status = 'FAILED', error = ?, finished_at = NOW() WHERE id = ?", [String(err.message).slice(0, 1000), importId]).catch(() => {});
    });
  } catch (err) {
    sendError(res, err, "Failed to start the import");
  }
}

async function setStatus(req, res, from, to) {
  try {
    const [r] = await pool.query(
      "UPDATE brigade_import_held SET status = ?, updated_by_user_id = ? WHERE id = ? AND status = ?",
      [to, req.user.id, req.params.id, from]
    );
    if (!r.affectedRows) throw new HttpError(409, "This row changed meanwhile - reload the page");
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, "Failed to update the row");
  }
}

// POST /api/brigade/import-fixes/:id/dismiss and /restore
const dismissFix = (req, res) => setStatus(req, res, "OPEN", "DISMISSED");
const restoreFix = (req, res) => setStatus(req, res, "DISMISSED", "OPEN");

// GET /api/brigade/import-fixes/download -> the open rows as Excel: one sheet per property sheet + the
// invoices, a "Needs fixing" column first, the cells with a problem filled red.
async function downloadFixes(req, res) {
  try {
    const rows = await loadRows(pool, "OPEN");
    const wb = new ExcelJS.Workbook();
    const groups = new Map();
    for (const r of rows) {
      const key = r.kind === "INVOICE" ? "Invoices" : r.sheet;
      if (!groups.has(key)) groups.set(key, { headers: r.headers, rows: [] });
      groups.get(key).rows.push(r);
    }
    const used = new Set();
    for (const [name, g] of groups) {
      let sheetName = name.replace(SHEET_NAME_BAD, " ").slice(0, 28) || "Sheet";
      for (let n = 2; used.has(sheetName.toLowerCase()); n++) sheetName = `${name.slice(0, 24)} (${n})`;
      used.add(sheetName.toLowerCase());
      const ws = wb.addWorksheet(sheetName);
      const head = ws.addRow(["Needs fixing", "Excel row", ...g.headers]);
      head.font = { bold: true };
      head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
      for (const r of g.rows) {
        const row = ws.addRow([r.problems.map((p) => p.message).join(" | "), r.excel_row, ...r.cells.map((v) => (v === "" ? null : v))]);
        row.getCell(1).font = { color: { argb: "FFB91C1C" } };
        row.getCell(1).alignment = { wrapText: true, vertical: "top" };
        for (const p of r.problems) {
          if (!p.column) continue;
          const cell = row.getCell(p.column + 2);
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFECACA" } };
          cell.note = p.message;
        }
      }
      ws.getColumn(1).width = 60;
      ws.views = [{ state: "frozen", xSplit: 2, ySplit: 1 }];
    }
    if (!groups.size) wb.addWorksheet("Nothing to fix");
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="Brigade import fixes.xlsx"');
    res.send(buf);
  } catch (err) {
    sendError(res, err, "Failed to download the rows");
  }
}

module.exports = { listFixes, saveFixes, checkFixes, importFixes, dismissFix, restoreFix, downloadFixes };
