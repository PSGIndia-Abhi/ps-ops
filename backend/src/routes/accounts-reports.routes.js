// Reports > Accounts Executive (Admin panel). Read-only.
// GET /api/reports/accounts-executive?from=YYYY-MM-DD&to=YYYY-MM-DD (or ?month=YYYY-MM)[&user_id=][&format=xlsx][&sheet=]
//
// For a period (a month or a date range): bills generated (issued invoices) and how each reached the customer, from what the
// Billing module already records:
//   billing_invoices        issued_by / issued_at, total, status (ISSUED / CANCELLED)
//   billing_invoice_shares  every delivery: EMAIL (manual or "Sent automatically" on issue), WHATSAPP,
//                           PRINT, LINK, OTHER - with status SENT / FAILED / LOGGED and who did it
//   billing_profiles        customer billing profiles created in the month
// Bill handovers to a person, couriers and portal (VMS) uploads are not recorded by Billing yet, so
// they are not in this report.
//
// Access: admin (all) and admin assistant (Accounts Executives of their branch), like the other reports.

const express = require("express");
const { pool } = require("../../db");
const { liveCustomerSite, liveCustomer } = require("../utils/softDeleted");
const auth = require("../middleware/auth.middleware");
const { sendReportWorkbook, fmtDate, fmtDateTime } = require("../utils/reportExcel");
const { reportPeriod } = require("../utils/reportPeriod");

const router = express.Router();
// Admin only (the admin assistant sees just the Technician and Supervisor reports).
const ALLOWED = ["admin"];
const EXEC_ROLE = "Accounts Executive";
const MINE_ROLES = ["Accounts Executive"]; // see their own report in Billing > My report
const CHANNELS = ["EMAIL", "WHATSAPP", "PRINT", "LINK", "OTHER"];

const todayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const num = (v) => Number(v || 0);
const round2 = (v) => Math.round(num(v) * 100) / 100;
const clean = (s) => String(s || "").trim();
const isAuto = (note) => /^sent automatically/i.test(String(note || ""));

async function access(req, res) {
  const role = req.user?.role_name || req.user?.role;
  // The executive's own report (their panel's "My report"): only their own figures.
  if (MINE_ROLES.includes(role)) {
    const [[me]] = await pool.query("SELECT id, name FROM users WHERE id = ?", [req.user.id]);
    return { branchId: null, mine: { id: Number(req.user.id), name: String(me?.name || "Me").trim() } };
  }
  if (!ALLOWED.includes(role)) {
    res.status(403).json({ error: "This report is for admin" });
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

async function executivesFor(branchId) {
  const [rows] = await pool.query(
    `SELECT u.id, u.name FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name = ? AND COALESCE(u.is_active, 1) = 1 ${branchId ? "AND u.branch_id = ?" : ""}
      ORDER BY u.name`,
    branchId ? [EXEC_ROLE, branchId] : [EXEC_ROLE]
  );
  return rows.map((r) => ({ id: Number(r.id), name: clean(r.name) }));
}

router.get("/accounts-executive", auth, async (req, res) => {
  try {
    const scope = await access(req, res);
    if (!scope) return;
    const period = reportPeriod(req.query);
    const { start, next, month } = period;

    const people = scope.mine ? [] : await executivesFor(scope.branchId);
    const pick = Number(req.query.user_id);
    let person = scope.mine || null;
    if (pick && !scope.mine) {
      person = people.find((p) => p.id === pick) || null;
      if (!person) return res.status(404).json({ error: "That accounts executive was not found" });
    }
    // Who counts: one person, or (all) everyone for admin / the branch's executives for an assistant.
    const byWho = person ? [person.id] : scope.branchId ? (people.length ? people.map((p) => p.id) : [0]) : null;
    const whoSql = (col) => (byWho ? ` AND ${col} IN (?)` : "");
    const whoArgs = byWho ? [byWho] : [];

    // ---- bills issued in the month (cancelled ones too, shown separately) ----
    const [invoices] = await pool.query(
      `SELECT bi.id, bi.invoice_number, DATE_FORMAT(bi.invoice_date, '%Y-%m-%d') AS invoice_date, bi.issued_at, bi.status,
              bi.total, bi.issued_by, iu.name AS issued_by_name, bi.company_id, c.name AS customer, s.name AS site,
              bi.is_manual, bi.cancelled_at
         FROM billing_invoices bi
         LEFT JOIN companies c ON c.id = bi.company_id
         LEFT JOIN sites s ON s.id = bi.site_id
         LEFT JOIN users iu ON iu.id = bi.issued_by
        WHERE bi.status IN ('ISSUED', 'CANCELLED') AND bi.issued_at >= ? AND bi.issued_at < ?${whoSql("bi.issued_by")}
          AND ${liveCustomerSite("bi.company_id", "bi.site_id")}
        ORDER BY bi.issued_at DESC`,
      [start, next, ...whoArgs]
    );
    const invIds = invoices.length ? invoices.map((i) => i.id) : ["-"];

    // Every delivery ever logged on those bills (a bill issued this month may be sent later).
    const [shares] = await pool.query(
      `SELECT sh.billing_invoice_id, sh.channel, sh.status, sh.note, sh.created_at
         FROM billing_invoice_shares sh WHERE sh.billing_invoice_id IN (?) ORDER BY sh.created_at`,
      [invIds]
    );
    const sharesBy = new Map();
    for (const sh of shares) {
      if (!sharesBy.has(sh.billing_invoice_id)) sharesBy.set(sh.billing_invoice_id, []);
      sharesBy.get(sh.billing_invoice_id).push(sh);
    }

    const bills = invoices.map((i) => {
      const list = sharesBy.get(i.id) || [];
      const ok = list.filter((x) => x.status !== "FAILED");
      const has = (ch) => ok.some((x) => x.channel === ch);
      const emailed = has("EMAIL");
      return {
        id: i.id,
        invoice_number: i.invoice_number,
        invoice_date: i.invoice_date,
        issued_at: i.issued_at,
        status: i.status,
        total: round2(i.total),
        customer: clean(i.customer),
        site: clean(i.site),
        issued_by_id: i.issued_by ? Number(i.issued_by) : null,
        issued_by: clean(i.issued_by_name) || "—",
        manual: Boolean(Number(i.is_manual)),
        channels: CHANNELS.filter(has),
        emailed,
        email_auto: emailed && ok.some((x) => x.channel === "EMAIL" && isAuto(x.note)),
        email_failed: !emailed && list.some((x) => x.channel === "EMAIL" && x.status === "FAILED"),
        delivered: ok.length > 0,
        first_sent_at: ok[0]?.created_at || null,
      };
    });
    const live = bills.filter((b) => b.status === "ISSUED");
    const count = (list, fn) => list.filter(fn).length;
    const sum = (list) => round2(list.reduce((t, b) => t + b.total, 0));

    // ---- deliveries done in the month (activity log) ----
    const [deliveries] = await pool.query(
      `SELECT sh.id, sh.channel, sh.status, sh.note, sh.recipients, sh.copies, sh.created_at, sh.created_by,
              u.name AS by_name, bi.invoice_number, bi.total, c.name AS customer
         FROM billing_invoice_shares sh
         JOIN billing_invoices bi ON bi.id = sh.billing_invoice_id
         LEFT JOIN companies c ON c.id = bi.company_id
         LEFT JOIN users u ON u.id = sh.created_by
        WHERE sh.created_at >= ? AND sh.created_at < ?${whoSql("sh.created_by")}
          AND ${liveCustomerSite("bi.company_id", "bi.site_id")}
        ORDER BY sh.created_at DESC LIMIT 2000`,
      [start, next, ...whoArgs]
    );
    const recipientsOf = (v) => {
      if (!v) return [];
      try { const x = typeof v === "string" ? JSON.parse(v) : v; return Array.isArray(x) ? x.map(String) : []; } catch { return []; }
    };
    const deliveryList = deliveries.map((d) => ({
      id: d.id,
      at: d.created_at,
      channel: d.channel,
      auto: d.channel === "EMAIL" && isAuto(d.note),
      status: d.status,
      invoice_number: d.invoice_number,
      customer: clean(d.customer),
      total: round2(d.total),
      to: recipientsOf(d.recipients),
      copies: d.copies,
      note: d.note,
      by_id: d.created_by ? Number(d.created_by) : null,
      by: clean(d.by_name) || "—",
    }));

    // ---- customer billing profiles created in the month ----
    const [profiles] = await pool.query(
      `SELECT bp.company_id, bp.billing_name, bp.state_name, bp.payment_terms_days, bp.is_active, bp.created_at, bp.created_by,
              u.name AS by_name, c.name AS customer
         FROM billing_profiles bp
         LEFT JOIN companies c ON c.id = bp.company_id
         LEFT JOIN users u ON u.id = bp.created_by
        WHERE bp.created_at >= ? AND bp.created_at < ?${whoSql("bp.created_by")}
          AND ${liveCustomer("bp.company_id")}
        ORDER BY bp.created_at DESC`,
      [start, next, ...whoArgs]
    );
    const profileList = profiles.map((p) => ({
      company_id: p.company_id,
      customer: clean(p.customer),
      billing_name: clean(p.billing_name),
      state: clean(p.state_name),
      payment_terms_days: p.payment_terms_days,
      active: Boolean(Number(p.is_active)),
      created_at: p.created_at,
      by_id: p.created_by ? Number(p.created_by) : null,
      by: clean(p.by_name) || "—",
    }));

    // ---- per executive (everyone who issued or delivered, plus the Accounts Executives) ----
    const execMap = new Map();
    const row = (id, name) => {
      const key = id || 0;
      if (!execMap.has(key)) execMap.set(key, { id: key || null, name: name || "—", issued: 0, value: 0, cancelled: 0, emailed: 0, whatsapp: 0, printed: 0, link: 0, other: 0, not_sent: 0, email_failed: 0, deliveries: 0, profiles: 0 });
      return execMap.get(key);
    };
    if (!person) for (const p of people) row(p.id, p.name);
    else row(person.id, person.name);
    for (const b of bills) {
      const r = row(b.issued_by_id, b.issued_by);
      if (b.status === "CANCELLED") { r.cancelled += 1; continue; }
      r.issued += 1;
      r.value = round2(r.value + b.total);
      if (b.emailed) r.emailed += 1;
      if (b.channels.includes("WHATSAPP")) r.whatsapp += 1;
      if (b.channels.includes("PRINT")) r.printed += 1;
      if (b.channels.includes("LINK")) r.link += 1;
      if (b.channels.includes("OTHER")) r.other += 1;
      if (!b.delivered) r.not_sent += 1;
      if (b.email_failed) r.email_failed += 1;
    }
    for (const d of deliveryList) if (d.status !== "FAILED") row(d.by_id, d.by).deliveries += 1;
    for (const p of profileList) row(p.by_id, p.by).profiles += 1;
    const executives = [...execMap.values()].sort((a, b) => b.issued - a.issued || a.name.localeCompare(b.name));

    // ---- bills issued per day (for the dashboard) ----
    const perDay = new Map();
    for (const b of live) {
      const d = String(b.invoice_date || "").slice(0, 10);
      if (d) perDay.set(d, (perDay.get(d) || 0) + 1);
    }

    const summary = {
      generated: live.length,
      value: sum(live),
      cancelled: count(bills, (b) => b.status === "CANCELLED"),
      emailed: count(live, (b) => b.emailed),
      emailed_auto: count(live, (b) => b.email_auto),
      whatsapp: count(live, (b) => b.channels.includes("WHATSAPP")),
      printed: count(live, (b) => b.channels.includes("PRINT")),
      link: count(live, (b) => b.channels.includes("LINK")),
      other: count(live, (b) => b.channels.includes("OTHER")),
      delivered: count(live, (b) => b.delivered),
      not_sent: count(live, (b) => !b.delivered),
      not_sent_value: sum(live.filter((b) => !b.delivered)),
      email_failed: count(live, (b) => b.email_failed),
      manual: count(live, (b) => b.manual),
      customers: new Set(live.map((b) => b.customer)).size,
      deliveries: count(deliveryList, (d) => d.status !== "FAILED"),
      profiles: profileList.length,
    };

    const payload = {
      month,
      from: period.from,
      to: period.to,
      period: period.label,
      file_label: period.fileLabel,
      as_of: todayIst(),
      person,
      people,
      summary,
      per_day: [...perDay.entries()].sort().map(([date, n]) => ({ date, n })),
      executives,
      bills,
      deliveries: deliveryList,
      profiles: profileList,
    };
    if (["xlsx", "pdf"].includes(req.query.format)) return sendAccountsExcel(res, payload, req.query.sheet);
    res.json(payload);
  } catch (err) {
    console.error("Accounts executive report error:", err);
    res.status(500).json({ error: "Failed to load the accounts executive report" });
  }
});

const CH_LABEL = { EMAIL: "Email", WHATSAPP: "WhatsApp", PRINT: "Printed", LINK: "Link", OTHER: "Other" };

function sendAccountsExcel(res, d, only = null) {
  const s = d.summary;
  const who = d.person ? ` - ${d.person.name.replace(/[\\/:*?"<>|]/g, "")}` : "";
  return sendReportWorkbook(res, `Accounts Executive report ${d.file_label}${who}.xlsx`, [
    {
      name: "Summary",
      columns: [{ header: "Figure", key: "k", width: 34 }, { header: "Value", key: "v", width: 18 }],
      rows: [
        { k: "Period", v: d.period },
        { k: "Accounts executive", v: d.person ? d.person.name : "All accounts executives" },
        { k: "Bills generated", v: s.generated },
        { k: "Bill value", v: s.value },
        { k: "Customers billed", v: s.customers },
        { k: "Bills mailed to the customer", v: s.emailed },
        { k: "  of which sent automatically on issue", v: s.emailed_auto },
        { k: "Bills sent on WhatsApp", v: s.whatsapp },
        { k: "Bills printed", v: s.printed },
        { k: "Bills shared as a link", v: s.link },
        { k: "Bills shared another way", v: s.other },
        { k: "Bills not sent yet", v: s.not_sent },
        { k: "Value not sent yet", v: s.not_sent_value },
        { k: "Email failed (not resent)", v: s.email_failed },
        { k: "Bills cancelled", v: s.cancelled },
        { k: "Customer profiles created", v: s.profiles },
      ],
    },
    {
      name: "By executive",
      columns: [
        { header: "Executive", key: "name", width: 26 }, { header: "Bills generated", key: "issued", width: 15 },
        { header: "Bill value", key: "value", width: 15 }, { header: "Mailed", key: "emailed", width: 10 },
        { header: "WhatsApp", key: "whatsapp", width: 11 }, { header: "Printed", key: "printed", width: 10 },
        { header: "Link", key: "link", width: 8 }, { header: "Other", key: "other", width: 8 },
        { header: "Not sent", key: "not_sent", width: 10 }, { header: "Email failed", key: "email_failed", width: 12 },
        { header: "Cancelled", key: "cancelled", width: 11 }, { header: "Deliveries done", key: "deliveries", width: 15 },
        { header: "Profiles created", key: "profiles", width: 15 },
      ],
      rows: d.executives,
    },
    {
      name: "Bills",
      columns: [
        { header: "Invoice", key: "no", width: 20 }, { header: "Invoice date", key: "date", width: 14 },
        { header: "Customer", key: "customer", width: 34 }, { header: "Site", key: "site", width: 22 },
        { header: "Amount", key: "total", width: 14 }, { header: "Issued by", key: "by", width: 22 },
        { header: "Issued at", key: "at", width: 20 }, { header: "Status", key: "status", width: 12 },
        { header: "Sent as", key: "sent", width: 26 }, { header: "First sent", key: "first", width: 20 },
      ],
      rows: d.bills.map((b) => ({
        no: b.invoice_number, date: fmtDate(b.invoice_date), customer: b.customer, site: b.site, total: b.total,
        by: b.issued_by, at: fmtDateTime(b.issued_at), status: b.status === "CANCELLED" ? "Cancelled" : "Issued",
        sent: b.channels.length ? b.channels.map((c) => CH_LABEL[c]).join(", ") : b.email_failed ? "Email failed" : "Not sent yet",
        first: fmtDateTime(b.first_sent_at),
      })),
    },
    {
      name: "Deliveries",
      columns: [
        { header: "When", key: "at", width: 20 }, { header: "Sent as", key: "ch", width: 18 }, { header: "Status", key: "status", width: 10 },
        { header: "Invoice", key: "no", width: 20 }, { header: "Customer", key: "customer", width: 34 },
        { header: "To", key: "to", width: 40 }, { header: "Note", key: "note", width: 40 }, { header: "By", key: "by", width: 22 },
      ],
      rows: d.deliveries.map((x) => ({
        at: fmtDateTime(x.at), ch: `${CH_LABEL[x.channel] || x.channel}${x.auto ? " (automatic)" : ""}`, status: x.status,
        no: x.invoice_number, customer: x.customer, to: x.to.join(", "), note: x.note || "", by: x.by,
      })),
    },
    {
      name: "Profiles",
      columns: [
        { header: "Customer", key: "customer", width: 34 }, { header: "Bill to name", key: "billing_name", width: 34 },
        { header: "State", key: "state", width: 16 }, { header: "Payment terms (days)", key: "payment_terms_days", width: 18 },
        { header: "Active", key: "active", width: 9 }, { header: "Created", key: "created", width: 20 }, { header: "By", key: "by", width: 22 },
      ],
      rows: d.profiles.map((p) => ({ ...p, active: p.active ? "Yes" : "No", created: fmtDateTime(p.created_at) })),
    },
  ], only);
}

module.exports = router;
