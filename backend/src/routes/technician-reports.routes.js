// Reports > Technicians (Admin panel): per technician, for a period -
//   visits (jobs) in the period, done / missed / pending, and every reschedule and reassignment with
//   its reason, who made it and the customer. Excel download for the list and for one technician.
//
// Reschedules / reassignments come from job_history (actions RESCHEDULED / REASSIGNED, written by
// PATCH /api/visits/:id/reschedule and POST /api/jobs/assign); their metadata holds the reason and
// the technicians involved. Older changes (before reasons were recorded) are not there.
//
// Who may open it: admin (everything) and admin_assistant (own branch only, like the rest of their panel).

const express = require("express");
const ExcelJS = require("exceljs");
const { sendReportPdf } = require("../utils/reportPdf");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");

const router = express.Router();
const ALLOWED = ["admin", "admin_assistant"];

// ---------- helpers ----------

const ymd = (d) => {
  const x = new Date(d);
  const p = (n) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
};
const isYmd = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const showDate = (d) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const showDateTime = (d) =>
  d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const parseJson = (v) => {
  if (!v) return {};
  if (typeof v === "object") return v;
  try {
    return JSON.parse(v);
  } catch {
    return {};
  }
};

// Period from ?from=&to= (YYYY-MM-DD); default: this month.
function periodOf(req) {
  const now = new Date();
  const from = isYmd(req.query.from) ? req.query.from : ymd(new Date(now.getFullYear(), now.getMonth(), 1));
  const to = isYmd(req.query.to) ? req.query.to : ymd(now);
  return from <= to ? { from, to } : { from: to, to: from };
}

async function access(req, res) {
  const role = req.user?.role_name || req.user?.role;
  // A technician sees only their own report (Technician panel > My report, /technicians/me).
  if (role === "technician") return { branchId: null, self: Number(req.user.id) };
  if (!ALLOWED.includes(role)) {
    res.status(403).json({ error: "Reports are for admin and admin assistant" });
    return null;
  }
  if (role === "admin") return { branchId: null };
  const [[me]] = await pool.query("SELECT branch_id FROM users WHERE id = ?", [req.user.id]);
  if (!me?.branch_id) {
    res.status(403).json({ error: "Branch not assigned" });
    return null;
  }
  return { branchId: me.branch_id };
}

async function technicians(branchId) {
  const [rows] = await pool.query(
    `SELECT u.id, u.name, b.name AS branch_name
     FROM users u
     LEFT JOIN roles r ON r.id = u.role_id
     LEFT JOIN branches b ON b.id = u.branch_id
     WHERE LOWER(COALESCE(r.name, u.role, '')) = 'technician' AND COALESCE(u.is_active, 1) = 1
       ${branchId ? "AND u.branch_id = ?" : ""}
     ORDER BY u.name`,
    branchId ? [branchId] : []
  );
  return rows;
}

// Visits in the period (by scheduled date) for some technicians, with job + customer.
async function visitsFor(techIds, { from, to }, branchId) {
  if (!techIds.length) return [];
  const [rows] = await pool.query(
    `SELECT vt.technician_id, v.id AS visit_id, v.visit_number, v.status, v.scheduled_date, v.started_at, v.completed_at,
            j.id AS job_id, j.code AS job_code, j.sub_service AS job_title,
            s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
     FROM visit_technicians vt
     JOIN job_visits v ON v.id = vt.visit_id
     JOIN jobs j ON j.id = v.job_id
     LEFT JOIN sites s ON s.id = j.company_id
     LEFT JOIN companies c ON c.id = s.company_id
     WHERE vt.technician_id IN (?) AND v.status <> 'CANCELED'
       AND v.scheduled_date >= ? AND v.scheduled_date < DATE_ADD(?, INTERVAL 1 DAY)
       ${branchId ? "AND j.branch_id = ?" : ""}
     ORDER BY v.scheduled_date`,
    branchId ? [techIds, from, to, branchId] : [techIds, from, to]
  );
  return rows;
}

// Reschedules / reassignments made in the period, with who did it and the customer.
async function changesIn({ from, to }, branchId) {
  const [rows] = await pool.query(
    `SELECT h.id, h.action, h.message, h.metadata, h.created_at, u.name AS by_name,
            j.id AS job_id, j.code AS job_code, j.sub_service AS job_title,
            s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
     FROM job_history h
     JOIN jobs j ON j.id = h.job_id
     LEFT JOIN users u ON u.id = h.created_by_user_id
     LEFT JOIN sites s ON s.id = j.company_id
     LEFT JOIN companies c ON c.id = s.company_id
     WHERE h.action IN ('RESCHEDULED', 'REASSIGNED')
       AND h.created_at >= ? AND h.created_at < DATE_ADD(?, INTERVAL 1 DAY)
       ${branchId ? "AND j.branch_id = ?" : ""}
     ORDER BY h.created_at DESC`,
    branchId ? [from, to, branchId] : [from, to]
  );
  return rows.map((r) => ({ ...r, meta: parseJson(r.metadata) }));
}

const isMissed = (v) => {
  const s = String(v.status || "").toUpperCase();
  return s === "MISSED" || (s === "SCHEDULED" && new Date(v.scheduled_date) < new Date(new Date().toDateString()));
};

function summarise(techVisits, techChanges) {
  const jobs = new Set(techVisits.map((v) => v.job_id));
  const done = techVisits.filter((v) => String(v.status).toUpperCase() === "COMPLETED").length;
  const missed = techVisits.filter(isMissed).length;
  return {
    jobs: jobs.size,
    visits: techVisits.length,
    done,
    missed,
    pending: techVisits.length - done - missed,
    rescheduled: techChanges.filter((c) => c.action === "RESCHEDULED").length,
    reassigned: techChanges.filter((c) => c.action === "REASSIGNED").length,
  };
}

const involves = (change, techId) => (change.meta.technician_ids || []).map(Number).includes(Number(techId));
const customerOf = (r) => [r.company_name, r.site_name].filter(Boolean).join(" – ") || "—";

async function userNames(ids) {
  const list = [...new Set(ids.filter(Boolean).map(Number))];
  if (!list.length) return new Map();
  const [rows] = await pool.query("SELECT id, name FROM users WHERE id IN (?)", [list]);
  return new Map(rows.map((r) => [Number(r.id), r.name]));
}

// One change as the report shows it.
function describe(c, names) {
  const m = c.meta;
  const nameList = (ids) => (ids || []).map((id) => names.get(Number(id)) || `#${id}`).join(", ") || "—";
  if (c.action === "RESCHEDULED") {
    return {
      type: "Rescheduled",
      change: `${showDate(m.old_date)} → ${showDate(m.new_date)}`,
    };
  }
  const parts = [];
  if (Number(m.old_supervisor_id || 0) !== Number(m.new_supervisor_id || 0)) {
    parts.push(`Supervisor: ${names.get(Number(m.old_supervisor_id)) || "—"} → ${names.get(Number(m.new_supervisor_id)) || "—"}`);
  }
  parts.push(`Technicians: ${nameList(m.old_technician_ids)} → ${nameList(m.new_technician_ids)}`);
  return { type: "Reassigned", change: parts.join(" · ") };
}

async function technicianDetail(techId, period, branchId) {
  const [[tech]] = await pool.query(
    `SELECT u.id, u.name, u.branch_id, b.name AS branch_name FROM users u LEFT JOIN branches b ON b.id = u.branch_id WHERE u.id = ?`,
    [techId]
  );
  if (!tech) return null;
  if (branchId && Number(tech.branch_id) !== Number(branchId)) return null;

  const visits = await visitsFor([Number(techId)], period, branchId);
  const changes = (await changesIn(period, branchId)).filter((c) => involves(c, techId));
  const names = await userNames(
    changes.flatMap((c) => [c.meta.old_supervisor_id, c.meta.new_supervisor_id, ...(c.meta.old_technician_ids || []), ...(c.meta.new_technician_ids || [])])
  );

  const byCustomer = new Map();
  for (const c of changes.filter((x) => x.action === "RESCHEDULED")) {
    const k = customerOf(c);
    byCustomer.set(k, (byCustomer.get(k) || 0) + 1);
  }

  return {
    technician: { id: tech.id, name: tech.name, branch: tech.branch_name },
    period,
    summary: summarise(visits, changes),
    rescheduled_by_customer: [...byCustomer.entries()].map(([customer, count]) => ({ customer, count })).sort((a, b) => b.count - a.count),
    changes: changes.map((c) => ({
      id: c.id,
      at: c.created_at,
      job_id: c.job_id,
      job_code: c.job_code,
      customer: customerOf(c),
      ...describe(c, names),
      reason: c.meta.reason || null,
      by: c.by_name || "—",
    })),
    visits: visits.map((v) => ({
      visit_id: v.visit_id,
      job_id: v.job_id,
      job_code: v.job_code,
      job_title: v.job_title,
      customer: customerOf(v),
      visit_number: v.visit_number,
      scheduled_date: v.scheduled_date,
      completed_at: v.completed_at,
      status: isMissed(v) ? "MISSED" : String(v.status || "").toUpperCase(),
    })),
  };
}

async function technicianList(period, branchId) {
  const techs = await technicians(branchId);
  const visits = await visitsFor(techs.map((t) => Number(t.id)), period, branchId);
  const changes = await changesIn(period, branchId);
  return techs.map((t) => ({
    id: t.id,
    name: t.name,
    branch: t.branch_name,
    ...summarise(
      visits.filter((v) => Number(v.technician_id) === Number(t.id)),
      changes.filter((c) => involves(c, t.id))
    ),
  }));
}

// ---------- Excel ----------

const STATUS_WORD = { SCHEDULED: "Scheduled", IN_PROGRESS: "In progress", AWAITING_APPROVAL: "Awaiting approval", COMPLETED: "Completed", MISSED: "Missed" };

function styleSheet(ws, title, subtitle, header) {
  ws.addRow([title]).font = { bold: true, size: 14 };
  ws.addRow([subtitle]).font = { color: { argb: "FF5E6470" } };
  ws.addRow([]);
  const h = ws.addRow(header);
  h.font = { bold: true, color: { argb: "FFFFFFFF" } };
  h.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B57D0" } };
    cell.alignment = { vertical: "middle" };
  });
  ws.views = [{ state: "frozen", ySplit: 4 }];
}
const autoWidth = (ws) =>
  ws.columns.forEach((col) => {
    let w = 10;
    col.eachCell({ includeEmpty: false }, (cell, row) => {
      if (row > 3) w = Math.max(w, Math.min(60, String(cell.value ?? "").length + 2));
    });
    col.width = w;
  });

async function sendWorkbook(res, wb, fileName) {
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  await wb.xlsx.write(res);
  res.end();
}

// The technician in /technicians/:id - "me" is the logged-in user; a technician may open only their own.
function techIdOf(req, res, a) {
  const id = req.params.id === "me" ? Number(req.user.id) : Number(req.params.id);
  if (!id) { res.status(404).json({ error: "Technician not found" }); return null; }
  if (a.self && id !== a.self) { res.status(403).json({ error: "You can open only your own report" }); return null; }
  return id;
}

// ---------- routes ----------

// GET /api/reports/technicians?from=&to=
router.get("/technicians", auth, async (req, res) => {
  try {
    const a = await access(req, res);
    if (!a) return;
    if (a.self) return res.status(403).json({ error: "You can open only your own report" });
    const period = periodOf(req);
    res.json({ period, technicians: await technicianList(period, a.branchId) });
  } catch (err) {
    console.error("Technician report failed:", err);
    res.status(500).json({ error: "Failed to load the report" });
  }
});

// GET /api/reports/technicians/excel?from=&to=
router.get("/technicians/excel", auth, async (req, res) => {
  try {
    const a = await access(req, res);
    if (!a) return;
    if (a.self) return res.status(403).json({ error: "You can open only your own report" });
    const period = periodOf(req);
    const list = await technicianList(period, a.branchId);
    if (req.query.format === "pdf") {
      return sendReportPdf(res, `Technician report ${period.from} to ${period.to}.pdf`, [{
        name: "Technicians",
        columns: [["Technician", "name", 24], ["Branch", "branch", 16], ["Jobs", "jobs", 8], ["Visits", "visits", 8], ["Done", "done", 8], ["Missed", "missed", 8],
          ["Pending", "pending", 8], ["Rescheduled", "rescheduled", 11], ["Reassigned", "reassigned", 11]].map(([header, key, width]) => ({ header, key, width })),
        rows: list,
      }]);
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Technicians", { views: [{ showGridLines: false }] });
    styleSheet(ws, "Technician report", `${showDate(period.from)} – ${showDate(period.to)}`, [
      "Technician", "Branch", "Jobs", "Visits", "Done", "Missed", "Pending", "Rescheduled", "Reassigned",
    ]);
    list.forEach((t) => ws.addRow([t.name, t.branch || "", t.jobs, t.visits, t.done, t.missed, t.pending, t.rescheduled, t.reassigned]));
    autoWidth(ws);
    await sendWorkbook(res, wb, `Technician report ${period.from} to ${period.to}.xlsx`);
  } catch (err) {
    console.error("Technician report Excel failed:", err);
    if (!res.headersSent) res.status(500).json({ error: "Failed to build the Excel file" });
  }
});

// GET /api/reports/technicians/:id?from=&to=
router.get("/technicians/:id", auth, async (req, res) => {
  try {
    const a = await access(req, res);
    if (!a) return;
    const id = techIdOf(req, res, a);
    if (!id) return;
    const detail = await technicianDetail(id, periodOf(req), a.branchId);
    if (!detail) return res.status(404).json({ error: "Technician not found" });
    res.json(detail);
  } catch (err) {
    console.error("Technician detail report failed:", err);
    res.status(500).json({ error: "Failed to load the report" });
  }
});

// GET /api/reports/technicians/:id/excel?from=&to=
router.get("/technicians/:id/excel", auth, async (req, res) => {
  try {
    const a = await access(req, res);
    if (!a) return;
    const id = techIdOf(req, res, a);
    if (!id) return;
    const d = await technicianDetail(id, periodOf(req), a.branchId);
    if (!d) return res.status(404).json({ error: "Technician not found" });
    const sub = `${d.technician.name} · ${showDate(d.period.from)} – ${showDate(d.period.to)}`;
    if (req.query.format === "pdf") {
      const col = (header, key, width) => ({ header, key, width });
      const sheets = [
        { name: "Summary", columns: [col("Measure", "m", 30), col("Count", "n", 12)],
          rows: [["Jobs", "jobs"], ["Visits", "visits"], ["Done", "done"], ["Missed", "missed"], ["Pending", "pending"], ["Rescheduled", "rescheduled"], ["Reassigned", "reassigned"]]
            .map(([m, k]) => ({ m, n: d.summary[k] })) },
        { name: "Visits", columns: [col("Date", "date", 12), col("Job", "job", 12), col("Service", "service", 24), col("Customer", "customer", 26), col("Visit", "visit", 7), col("Status", "status", 14), col("Completed at", "done", 17)],
          rows: d.visits.map((r) => ({ date: showDate(r.scheduled_date), job: r.job_code || "", service: r.job_title || "", customer: r.customer, visit: `#${r.visit_number || 1}`, status: STATUS_WORD[r.status] || r.status, done: showDateTime(r.completed_at) })) },
        { name: "Reschedules & reassigns", columns: [col("When", "when", 16), col("Type", "type", 11), col("Job", "job", 11), col("Customer", "customer", 22), col("Change", "change", 22), col("Reason", "reason", 24), col("By", "by", 14)],
          rows: d.changes.map((r) => ({ when: showDateTime(r.at), type: r.type, job: r.job_code || "", customer: r.customer, change: r.change, reason: r.reason || "No reason given", by: r.by })) },
      ];
      if (d.rescheduled_by_customer.length) {
        sheets.splice(1, 0, { name: "Rescheduled by customer", columns: [col("Customer", "customer", 40), col("Times", "count", 10)], rows: d.rescheduled_by_customer });
      }
      return sendReportPdf(res, `${d.technician.name} report ${d.period.from} to ${d.period.to}.pdf`.replace(/[^\w .-]/g, "_"), sheets);
    }
    const wb = new ExcelJS.Workbook();

    const s = wb.addWorksheet("Summary", { views: [{ showGridLines: false }] });
    styleSheet(s, "Technician report", sub, ["Measure", "Count"]);
    [
      ["Jobs", d.summary.jobs], ["Visits", d.summary.visits], ["Done", d.summary.done], ["Missed", d.summary.missed],
      ["Pending", d.summary.pending], ["Rescheduled", d.summary.rescheduled], ["Reassigned", d.summary.reassigned],
    ].forEach((r) => s.addRow(r));
    if (d.rescheduled_by_customer.length) {
      s.addRow([]);
      s.addRow(["Rescheduled by customer", "Times"]).font = { bold: true };
      d.rescheduled_by_customer.forEach((r) => s.addRow([r.customer, r.count]));
    }
    autoWidth(s);

    const c = wb.addWorksheet("Reschedules & reassigns", { views: [{ showGridLines: false }] });
    styleSheet(c, "Reschedules & reassigns", sub, ["When", "Type", "Job", "Customer", "Change", "Reason", "By"]);
    d.changes.forEach((r) => c.addRow([showDateTime(r.at), r.type, r.job_code || "", r.customer, r.change, r.reason || "No reason given", r.by]));
    autoWidth(c);

    const v = wb.addWorksheet("Visits", { views: [{ showGridLines: false }] });
    styleSheet(v, "Visits", sub, ["Date", "Job", "Service", "Customer", "Visit", "Status", "Completed at"]);
    d.visits.forEach((r) =>
      v.addRow([showDate(r.scheduled_date), r.job_code || "", r.job_title || "", r.customer, `#${r.visit_number || 1}`, STATUS_WORD[r.status] || r.status, showDateTime(r.completed_at)])
    );
    autoWidth(v);

    await sendWorkbook(res, wb, `${d.technician.name} report ${d.period.from} to ${d.period.to}.xlsx`.replace(/[^\w .-]/g, "_"));
  } catch (err) {
    console.error("Technician detail Excel failed:", err);
    if (!res.headersSent) res.status(500).json({ error: "Failed to build the Excel file" });
  }
});

module.exports = router;
