// Admin > Reassign Log: every reassignment (supervisor / technicians changed) and every visit
// reschedule, with when, who did it, old -> new people by NAME, old -> new date and the reason.
// Read only. Admin only.
//
// Source: job_history rows with action REASSIGNED / RESCHEDULED (services/reassignLog.service.js,
// visits.controller.js rescheduleVisit). Records written before names were kept have only user ids:
// the names are looked up here. An older reschedule has no supervisor recorded: the job's current
// supervisor is shown for it.
//
//   GET /api/reassign-log?from=&to=&type=&supervisor_id=&technician_id=&q=&page=&page_size=
//   GET /api/reassign-log/excel?<same filters>

const express = require("express");
const ExcelJS = require("exceljs");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const { userNameMap } = require("../services/reassignLog.service");

const router = express.Router();

const TYPES = { REASSIGNED: "Reassign", RESCHEDULED: "Reschedule" };

const isYmd = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const ymd = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const parseJson = (v) => {
  if (!v) return {};
  if (typeof v === "object") return v;
  try {
    return JSON.parse(v);
  } catch {
    return {};
  }
};
const ids = (list) => [...new Set((Array.isArray(list) ? list : []).map(Number).filter(Boolean))];

// Who may open it: admin (every branch) and admin_assistant (own branch only, like the rest of
// their panel). Returns { branchId } (null = all branches), or null after sending 403.
async function access(req, res) {
  const role = req.user?.role_name || req.user?.role;
  if (role === "admin") return { branchId: null };
  if (role !== "admin_assistant") {
    res.status(403).json({ error: "Reassign Log is for admin and admin assistant" });
    return null;
  }
  const [[me]] = await pool.query("SELECT branch_id FROM users WHERE id = ?", [req.user.id]);
  if (!me?.branch_id) {
    res.status(403).json({ error: "Branch not assigned" });
    return null;
  }
  return { branchId: me.branch_id };
}

// Period from ?from=&to= (YYYY-MM-DD); default: this month.
function periodOf(req) {
  const now = new Date();
  const from = isYmd(req.query.from) ? req.query.from : ymd(new Date(now.getFullYear(), now.getMonth(), 1));
  const to = isYmd(req.query.to) ? req.query.to : ymd(now);
  return from <= to ? { from, to } : { from: to, to: from };
}

// All entries in the period, newest first, with every person as a name.
async function loadEntries({ from, to }, branchId = null) {
  const [rows] = await pool.query(
    `SELECT h.id, h.action, h.metadata, h.created_at,
            h.created_by_user_id, u.name AS by_name, COALESCE(r.name, u.role) AS by_role,
            j.id AS job_id, j.code AS job_code, j.sub_service AS job_title, j.supervisor_id AS job_supervisor_id, j.start_date AS job_start_date,
            s.name AS site_name, COALESCE(NULLIF(c.display_name, ''), c.name) AS company_name
     FROM job_history h
     JOIN jobs j ON j.id = h.job_id
     LEFT JOIN users u ON u.id = h.created_by_user_id
     LEFT JOIN roles r ON r.id = u.role_id
     LEFT JOIN sites s ON s.id = j.company_id
     LEFT JOIN companies c ON c.id = s.company_id
     WHERE h.action IN ('REASSIGNED', 'RESCHEDULED')
       AND h.created_at >= ? AND h.created_at < DATE_ADD(?, INTERVAL 1 DAY)
       ${branchId ? "AND j.branch_id = ?" : ""}
     ORDER BY h.created_at DESC, h.id DESC`,
    branchId ? [from, to, branchId] : [from, to]
  );

  const metas = rows.map((r) => parseJson(r.metadata));

  // One lookup for every user id that has no stored name.
  const need = [];
  rows.forEach((r, i) => {
    const m = metas[i];
    if (r.action === "REASSIGNED") {
      need.push(m.old_supervisor_id, m.new_supervisor_id, ...ids(m.old_technician_ids), ...ids(m.new_technician_ids));
    } else {
      need.push(m.supervisor_id || r.job_supervisor_id, ...ids(m.technician_ids));
    }
  });
  const names = await userNameMap(pool, need);
  const nameOf = (id) => (id ? names.get(Number(id)) || "Unknown user" : null);
  const namesOf = (stored, idList) => (Array.isArray(stored) ? stored : ids(idList).map(nameOf));

  return rows.map((r, i) => {
    const m = metas[i];
    const base = {
      id: r.id,
      type: r.action,
      type_label: TYPES[r.action],
      created_at: r.created_at,
      changed_by: r.by_name || "System",
      changed_by_role: r.by_role || null,
      changed_by_id: r.created_by_user_id ? Number(r.created_by_user_id) : null,
      job_id: r.job_id,
      job_code: r.job_code,
      job_title: r.job_title,
      customer: r.company_name || null,
      site: r.site_name || null,
      reason: m.reason || null,
    };

    if (r.action === "REASSIGNED") {
      const oldTechIds = ids(m.old_technician_ids);
      const newTechIds = ids(m.new_technician_ids);
      return {
        ...base,
        old_supervisor: m.old_supervisor_name ?? nameOf(m.old_supervisor_id),
        new_supervisor: m.new_supervisor_name ?? nameOf(m.new_supervisor_id),
        old_technicians: namesOf(m.old_technician_names, oldTechIds),
        new_technicians: namesOf(m.new_technician_names, newTechIds),
        old_date: null,
        new_date: null,
        // The visit the team was changed for. Older records did not keep it: the job's current
        // scheduled date is shown instead, marked visit_date_recorded = false.
        visit_date: m.visit_date || r.job_start_date || null,
        visit_date_recorded: !!m.visit_date,
        // ids are used only for the filters below, never sent to the page
        _supervisorIds: ids([m.old_supervisor_id, m.new_supervisor_id]),
        _technicianIds: ids([...oldTechIds, ...newTechIds]),
      };
    }

    // RESCHEDULED: the same people before and after.
    const supId = m.supervisor_id || r.job_supervisor_id;
    const supervisor = m.supervisor_name ?? nameOf(supId);
    const techs = namesOf(m.technician_names, m.technician_ids);
    return {
      ...base,
      visit_number: m.visit_number || null,
      old_supervisor: supervisor,
      new_supervisor: supervisor,
      old_technicians: techs,
      new_technicians: techs,
      old_date: m.old_date || null,
      new_date: m.new_date || null,
      _supervisorIds: ids([supId]),
      _technicianIds: ids(m.technician_ids),
    };
  });
}

function applyFilters(entries, query) {
  const type = String(query.type || "").toUpperCase();
  const supervisorId = Number(query.supervisor_id) || null;
  const technicianId = Number(query.technician_id) || null;
  const q = String(query.q || "").trim().toLowerCase();
  return entries.filter((e) => {
    if (TYPES[type] && e.type !== type) return false;
    if (supervisorId && !e._supervisorIds.includes(supervisorId)) return false;
    if (technicianId && !e._technicianIds.includes(technicianId)) return false;
    if (q) {
      const text = [e.job_code, e.job_title, e.customer, e.site, e.changed_by, e.reason,
        e.old_supervisor, e.new_supervisor, ...e.old_technicians, ...e.new_technicians].join(" ").toLowerCase();
      if (!text.includes(q)) return false;
    }
    return true;
  });
}

const publicEntry = ({ _supervisorIds, _technicianIds, ...rest }) => rest;

// People for the filter drop-downs (names only shown; ids used as option values).
// branchId: only that branch's people (admin assistant).
async function peopleOptions(branchId = null) {
  const [rows] = await pool.query(
    `SELECT u.id, u.name, LOWER(COALESCE(r.name, u.role, '')) AS role
     FROM users u LEFT JOIN roles r ON r.id = u.role_id
     WHERE LOWER(COALESCE(r.name, u.role, '')) IN ('supervisor', 'technician')
       ${branchId ? "AND u.branch_id = ?" : ""}
     ORDER BY u.name`,
    branchId ? [branchId] : []
  );
  return {
    supervisors: rows.filter((r) => r.role === "supervisor").map((r) => ({ id: r.id, name: r.name })),
    technicians: rows.filter((r) => r.role === "technician").map((r) => ({ id: r.id, name: r.name })),
  };
}

router.get("/", auth, async (req, res) => {
  try {
    const a = await access(req, res);
    if (!a) return;
    const period = periodOf(req);
    const all = applyFilters(await loadEntries(period, a.branchId), req.query);
    const pageSize = Math.min(Math.max(Number(req.query.page_size) || 25, 1), 200);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const people = await peopleOptions(a.branchId);
    res.json({
      period,
      total: all.length,
      summary: {
        total: all.length,
        reassigned: all.filter((e) => e.type === "REASSIGNED").length,
        rescheduled: all.filter((e) => e.type === "RESCHEDULED").length,
        jobs: new Set(all.map((e) => e.job_id)).size,
      },
      rows: all.slice((page - 1) * pageSize, page * pageSize).map(publicEntry),
      ...people,
    });
  } catch (err) {
    console.error("Reassign log failed:", err);
    res.status(500).json({ error: "Failed to load the reassign log" });
  }
});

// Wall-clock text for a stored date ("2026-12-26 11:00:00" or a Date).
const showDateTime = (d) => {
  if (!d) return "";
  // A Date (from MySQL) or a stored string; "YYYY-MM-DD HH:MM:SS" is read as local time, like MySQL's.
  const x = d instanceof Date ? d : new Date(String(d));
  if (Number.isNaN(x.getTime())) return String(d);
  return x.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
};
const listText = (list) => (list.length ? list.join(", ") : "None");

router.get("/excel", auth, async (req, res) => {
  try {
    const a = await access(req, res);
    if (!a) return;
    const period = periodOf(req);
    const all = applyFilters(await loadEntries(period, a.branchId), req.query);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Reassign Log", { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = [
      { header: "Date & Time", key: "when", width: 22 },
      { header: "Customer", key: "customer", width: 28 },
      { header: "Site", key: "site", width: 24 },
      { header: "Type", key: "type", width: 12 },
      { header: "Changed by", key: "by", width: 20 },
      { header: "Old supervisor", key: "old_sup", width: 20 },
      { header: "New supervisor", key: "new_sup", width: 20 },
      { header: "Old technicians", key: "old_techs", width: 32 },
      { header: "New technicians", key: "new_techs", width: 32 },
      { header: "Visit date (reassign)", key: "visit_date", width: 24 },
      { header: "Old date & time", key: "old_date", width: 22 },
      { header: "New date & time", key: "new_date", width: 22 },
      { header: "Reason", key: "reason", width: 34 },
      { header: "Job", key: "job", width: 16 },
    ];
    ws.getRow(1).font = { bold: true };
    all.forEach((e) =>
      ws.addRow({
        when: showDateTime(e.created_at),
        job: e.job_code || "",
        customer: e.customer || "",
        site: e.site || "",
        type: e.type_label,
        by: e.changed_by,
        old_sup: e.old_supervisor || "None",
        new_sup: e.new_supervisor || "None",
        old_techs: listText(e.old_technicians),
        new_techs: listText(e.new_technicians),
        visit_date: e.visit_date ? `${showDateTime(e.visit_date)}${e.visit_date_recorded ? "" : " (job date now)"}` : "",
        old_date: showDateTime(e.old_date),
        new_date: showDateTime(e.new_date),
        reason: e.reason || "",
      })
    );

    const file = `Reassign log ${period.from} to ${period.to}.xlsx`;
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${file}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error("Reassign log Excel failed:", err);
    if (!res.headersSent) res.status(500).json({ error: "Failed to build the Excel file" });
  }
});

module.exports = router;
