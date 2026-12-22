// Reports > Brigade (admin only).
//
// GET /api/reports/brigade?from=YYYY-MM-DD&to=YYYY-MM-DD&company_id=<property>&format=xlsx
//   The six Brigade figures for the period, each with the list behind it:
//     requests        services requested in the period (by booking date), with PO and without PO
//     completed       services completed in the period (by completion date), flat by flat
//     paint           painting services requested in the period, done and pending
//     deep            deep cleaning services requested in the period, done and pending
//     invoices        Brigade invoices dated in the period, copy received and not received
//     floor_guards    floor guards (Floor Protection) installed - completed - in the period
//   "Services" are Brigade jobs (one per service on a flat), the same rows the Brigade pages show.
//   A service is "with PO" when it is under a PO (brigade_po_lines) or its booking carries a PO number.
//   ?format=xlsx downloads the same as an Excel file.
//
// PUT /api/reports/brigade/invoices/:id/copy { received: true | false }
//   Marks a Brigade invoice's copy as received (or not). Table brigade_invoice_copies
//   (migration 20261204_brigade_invoice_copies.sql).

const express = require("express");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const { sendReportWorkbook, fmtDate } = require("../utils/reportExcel");

const router = express.Router();

const PAINT = ["Painting Work", "Painting Touch Up", "Painting One Round"];
const DEEP = ["Deep Cleaning", "Deep Cleaning with Scrubbing", "Deep Cleaning with Sticker Removal"];
const FLOOR_GUARD = ["Floor Protection"];

const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const istToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

function adminOnly(req, res) {
  const role = req.user?.role_name || req.user?.role;
  // Admin, and the Brigade Executive (Brigade panel > Report: all Brigade properties, which they run).
  if (role !== "admin" && role !== "brigade_executive") {
    res.status(403).json({ error: "The Brigade report is for admin and the Brigade Executive" });
    return false;
  }
  return true;
}

/** The period: ?from / ?to (both days included); this month by default. */
function period(req) {
  const today = istToday();
  const from = isDate(req.query.from) ? req.query.from : `${today.slice(0, 7)}-01`;
  const to = isDate(req.query.to) ? req.query.to : today;
  return from <= to ? { from, to } : { from: to, to: from };
}

async function loadReport(req) {
  const { from, to } = period(req);
  const companyId = typeof req.query.company_id === "string" && req.query.company_id.trim() ? req.query.company_id.trim() : null;

  let property = "All properties";
  if (companyId) {
    const [[co]] = await pool.query("SELECT name FROM companies WHERE id = ?", [companyId]);
    property = co?.name || property;
  }

  // Brigade services requested in the period, or completed in it (dates as plain text, never raw Dates).
  const params = [from, to, from, to];
  let filter = "";
  if (companyId) {
    filter = " AND bd.company_id = ?";
    params.push(companyId);
  }
  const [rows] = await pool.query(
    `SELECT j.id, j.code, j.sub_service, j.status,
            DATE_FORMAT(b.created_at, '%Y-%m-%d') AS requested_on,
            DATE_FORMAT(j.completed_at, '%Y-%m-%d') AS completed_on,
            bd.company_id, co.name AS property, bd.flat_number, bd.bhk,
            NULLIF(TRIM(bd.client_po_number), '') AS booking_po
       FROM jobs j
       JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
       JOIN bookings b ON b.id = j.booking_id
       LEFT JOIN companies co ON co.id = bd.company_id
      WHERE j.status <> 'CANCELED'
        AND ((DATE(b.created_at) BETWEEN ? AND ?) OR (j.status = 'COMPLETED' AND DATE(j.completed_at) BETWEEN ? AND ?))${filter}
      ORDER BY co.name ASC, bd.flat_number ASC, b.created_at ASC`,
    params
  );

  // The PO each service is under (billing tables may not exist on an older database).
  const poOf = new Map();
  if (rows.length) {
    try {
      const [lines] = await pool.query(
        `SELECT l.job_id, p.po_number FROM brigade_po_lines l JOIN customer_pos p ON p.id = l.po_id WHERE l.job_id IN (?)`,
        [rows.map((r) => r.id)]
      );
      for (const l of lines) poOf.set(String(l.job_id), l.po_number);
    } catch (err) {
      if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
    }
  }

  const service = (r) => ({
    job_id: r.id,
    code: r.code || "",
    property: r.property || "",
    flat_number: r.flat_number,
    bhk: r.bhk || "",
    service: r.sub_service || "",
    status: r.status,
    done: r.status === "COMPLETED",
    requested_on: r.requested_on,
    completed_on: r.completed_on,
    po_number: poOf.get(String(r.id)) || r.booking_po || "",
  });
  const all = rows.map(service);
  const booked = all.filter((s) => s.requested_on >= from && s.requested_on <= to);

  // Pending flats (saved on the Brigade "Pending" tab, not booked yet) saved in the period: each is one
  // request, its services listed together. They count in Total requests only.
  const pendParams = [from, to];
  let pendFilter = "";
  if (companyId) {
    pendFilter = " AND r.company_id = ?";
    pendParams.push(companyId);
  }
  let pending = [];
  try {
    const [reqs] = await pool.query(
      `SELECT r.id, r.flat_number, r.bhk, co.name AS property, DATE_FORMAT(r.created_at, '%Y-%m-%d') AS requested_on,
              NULLIF(TRIM(r.client_po_number), '') AS po_number,
              (SELECT GROUP_CONCAT(s.sub_service ORDER BY s.sort_order SEPARATOR ', ')
                 FROM brigade_flat_request_services s WHERE s.request_id = r.id) AS services
         FROM brigade_flat_requests r LEFT JOIN companies co ON co.id = r.company_id
        WHERE r.status = 'PENDING' AND r.booking_id IS NULL AND r.canceled_at IS NULL
          AND DATE(r.created_at) BETWEEN ? AND ?${pendFilter}
        ORDER BY co.name ASC, r.flat_number ASC`,
      pendParams
    );
    pending = reqs.map((r) => ({
      job_id: null,
      request_id: r.id,
      code: "",
      property: r.property || "",
      flat_number: r.flat_number,
      bhk: r.bhk || "",
      service: r.services || "No services yet",
      status: "NOT_BOOKED",
      done: false,
      not_booked: true,
      requested_on: r.requested_on,
      completed_on: null,
      po_number: r.po_number || "",
    }));
  } catch (err) {
    if (err?.code !== "ER_NO_SUCH_TABLE" && err?.code !== "ER_BAD_FIELD_ERROR") throw err;
  }
  const requested = [...booked, ...pending].sort(
    (a, b) => String(a.property).localeCompare(String(b.property)) || String(a.flat_number).localeCompare(String(b.flat_number))
  );
  const completed = all.filter((s) => s.done && s.completed_on && s.completed_on >= from && s.completed_on <= to);

  // Completed, flat by flat
  const flatMap = new Map();
  for (const s of completed) {
    const key = `${s.property}|${s.flat_number}`;
    if (!flatMap.has(key)) flatMap.set(key, { property: s.property, flat_number: s.flat_number, bhk: s.bhk, services: [] });
    flatMap.get(key).services.push({ service: s.service, completed_on: s.completed_on, code: s.code });
  }
  const completedFlats = [...flatMap.values()];

  // Paint and deep cleaning: booked services only
  const paint = booked.filter((s) => PAINT.includes(s.service));
  const deep = booked.filter((s) => DEEP.includes(s.service));
  const floorGuards = completed.filter((s) => FLOOR_GUARD.includes(s.service));

  // Brigade invoices dated in the period, and whether their copy came back
  const invParams = [from, to];
  let invFilter = "";
  if (companyId) {
    invFilter = " AND i.company_id = ?";
    invParams.push(companyId);
  }
  let invoices = [];
  try {
    const [inv] = await pool.query(
      `SELECT i.id, i.invoice_number, DATE_FORMAT(i.invoice_date, '%Y-%m-%d') AS invoice_date, i.total, co.name AS property
         FROM billing_invoices i LEFT JOIN companies co ON co.id = i.company_id
        WHERE i.source = 'BRIGADE' AND i.status <> 'CANCELLED' AND i.invoice_date BETWEEN ? AND ?${invFilter}
        ORDER BY i.invoice_date ASC, i.invoice_number ASC`,
      invParams
    );
    const received = new Map();
    if (inv.length) {
      try {
        const [copies] = await pool.query(
          `SELECT c.invoice_id, DATE_FORMAT(c.received_at, '%Y-%m-%d') AS received_on, u.name AS received_by
             FROM brigade_invoice_copies c LEFT JOIN users u ON u.id = c.received_by WHERE c.invoice_id IN (?)`,
          [inv.map((i) => i.id)]
        );
        for (const c of copies) received.set(c.invoice_id, c);
      } catch (err) {
        if (err?.code !== "ER_NO_SUCH_TABLE") throw err; // migration not run yet: none received
      }
    }
    invoices = inv.map((i) => ({
      id: i.id,
      invoice_number: i.invoice_number,
      invoice_date: i.invoice_date,
      property: i.property || "",
      total: Number(i.total) || 0,
      copy_received: received.has(i.id),
      received_on: received.get(i.id)?.received_on || null,
      received_by: received.get(i.id)?.received_by || "",
    }));
  } catch (err) {
    if (err?.code !== "ER_NO_SUCH_TABLE" && err?.code !== "ER_BAD_FIELD_ERROR") throw err;
  }

  const withPo = requested.filter((s) => s.po_number).length;
  return {
    from,
    to,
    property,
    company_id: companyId,
    summary: {
      requests: {
        total: requested.length,
        booked: booked.length,
        pending: pending.length,
        with_po: withPo,
        without_po: requested.length - withPo,
      },
      completed: { services: completed.length, flats: completedFlats.length },
      paint: { total: paint.length, done: paint.filter((s) => s.done).length, pending: paint.filter((s) => !s.done).length },
      deep: { total: deep.length, done: deep.filter((s) => s.done).length, pending: deep.filter((s) => !s.done).length },
      invoices: { total: invoices.length, received: invoices.filter((i) => i.copy_received).length, not_received: invoices.filter((i) => !i.copy_received).length },
      floor_guards: floorGuards.length,
    },
    lists: { requests: requested, completed_flats: completedFlats, paint, deep, invoices, floor_guards: floorGuards },
  };
}

function sendExcel(res, d, only = null) {
  const s = d.summary;
  const serviceCols = [
    { header: "Property", key: "property", width: 24 },
    { header: "Flat", key: "flat_number", width: 10 },
    { header: "BHK", key: "bhk", width: 8 },
    { header: "Service", key: "service", width: 30 },
    { header: "Job", key: "code", width: 14 },
    { header: "Requested on", key: "requested", width: 13 },
    { header: "Status", key: "state", width: 11 },
    { header: "Completed on", key: "completed", width: 13 },
    { header: "PO", key: "po_number", width: 16 },
  ];
  const serviceRow = (x) => ({
    ...x,
    requested: fmtDate(x.requested_on),
    completed: fmtDate(x.completed_on),
    state: x.not_booked ? "Not booked yet" : x.done ? "Done" : "Pending",
  });
  const prop = d.property.replace(/[\\/:*?"<>|]/g, "");
  // Dates written out (01 Dec 2026), so the file name reads well and is not taken for a YYYY-MM month.
  return sendReportWorkbook(res, `Brigade report ${fmtDate(d.from)} to ${fmtDate(d.to)} - ${prop}.xlsx`, [
    {
      name: "Summary",
      columns: [{ header: "Figure", key: "k", width: 36 }, { header: "Value", key: "v", width: 16 }],
      rows: [
        { k: "Period", v: `${fmtDate(d.from)} - ${fmtDate(d.to)}` },
        { k: "Property", v: d.property },
        { k: "Total requests", v: s.requests.total },
        { k: "   booked", v: s.requests.booked },
        { k: "   pending (not booked yet)", v: s.requests.pending },
        { k: "   with PO", v: s.requests.with_po },
        { k: "   without PO", v: s.requests.without_po },
        { k: "Completed requests (services)", v: s.completed.services },
        { k: "   flats", v: s.completed.flats },
        { k: "Paint - done", v: s.paint.done },
        { k: "Paint - pending", v: s.paint.pending },
        { k: "Deep cleaning - done", v: s.deep.done },
        { k: "Deep cleaning - pending", v: s.deep.pending },
        { k: "Invoice copies received", v: s.invoices.received },
        { k: "Invoice copies not received", v: s.invoices.not_received },
        { k: "Floor guards installed", v: s.floor_guards },
      ],
    },
    { name: "Requests", columns: serviceCols, rows: d.lists.requests.map(serviceRow) },
    {
      name: "Completed (flat-wise)",
      columns: [
        { header: "Property", key: "property", width: 24 },
        { header: "Flat", key: "flat_number", width: 10 },
        { header: "BHK", key: "bhk", width: 8 },
        { header: "Services completed", key: "services", width: 50 },
        { header: "Count", key: "count", width: 8 },
      ],
      rows: d.lists.completed_flats.map((f) => ({
        ...f,
        services: f.services.map((x) => `${x.service} (${fmtDate(x.completed_on)})`).join("\n"),
        count: f.services.length,
      })),
    },
    { name: "Paint", columns: serviceCols, rows: d.lists.paint.map(serviceRow) },
    { name: "Deep cleaning", columns: serviceCols, rows: d.lists.deep.map(serviceRow) },
    {
      name: "Invoice copies",
      columns: [
        { header: "Invoice", key: "invoice_number", width: 18 },
        { header: "Date", key: "date", width: 13 },
        { header: "Property", key: "property", width: 24 },
        { header: "Total", key: "total", width: 12 },
        { header: "Copy received", key: "copy", width: 14 },
        { header: "Received on", key: "on", width: 13 },
        { header: "Marked by", key: "received_by", width: 18 },
      ],
      rows: d.lists.invoices.map((i) => ({ ...i, date: fmtDate(i.invoice_date), copy: i.copy_received ? "Received" : "Not received", on: fmtDate(i.received_on) })),
    },
    { name: "Floor guards", columns: serviceCols, rows: d.lists.floor_guards.map(serviceRow) },
  ], only);
}

router.get("/brigade", auth, async (req, res) => {
  try {
    if (!adminOnly(req, res)) return;
    const data = await loadReport(req);
    if (["xlsx", "pdf"].includes(req.query.format)) return sendExcel(res, data, req.query.sheet);
    res.json(data);
  } catch (err) {
    console.error("Brigade report error:", err);
    res.status(500).json({ error: "Failed to load the Brigade report" });
  }
});

router.put("/brigade/invoices/:id/copy", auth, async (req, res) => {
  try {
    if (!adminOnly(req, res)) return;
    const [[inv]] = await pool.query("SELECT id FROM billing_invoices WHERE id = ? AND source = 'BRIGADE'", [req.params.id]);
    if (!inv) return res.status(404).json({ error: "Brigade invoice not found" });
    const received = req.body?.received === true;
    try {
      if (received) {
        await pool.query(
          `INSERT INTO brigade_invoice_copies (invoice_id, received_at, received_by) VALUES (?, NOW(), ?)
           ON DUPLICATE KEY UPDATE received_at = received_at`,
          [inv.id, req.user.id]
        );
      } else {
        await pool.query("DELETE FROM brigade_invoice_copies WHERE invoice_id = ?", [inv.id]);
      }
    } catch (err) {
      if (err?.code === "ER_NO_SUCH_TABLE") return res.status(503).json({ error: "Invoice copies are not set up on the server yet" });
      throw err;
    }
    res.json({ id: inv.id, copy_received: received });
  } catch (err) {
    console.error("Brigade invoice copy error:", err);
    res.status(500).json({ error: "Failed to save the invoice copy" });
  }
});

module.exports = router;
