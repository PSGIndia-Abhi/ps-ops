// Admin > Logs > Feedback Log: every customer feedback given - when, which customer and site,
// who collected it (or "Customer form" when the customer filled the link), whom they spoke with,
// the answers (good / bad), other comments and the complaint tickets raised from it.
// Read only. Admin only.
//
// Source: feedback_submissions (one per feedback given) + feedback_responses (its answers)
// + feedback_requests (customer / site) + feedback_tickets (complaints raised from it).
//
//   GET /api/feedback-log?from=&to=&result=&collector_id=&q=&page=&page_size=
//   GET /api/feedback-log/excel?<same filters>

const express = require("express");
const ExcelJS = require("exceljs");
const { pool } = require("../../db");
const { liveSite, liveCustomer } = require("../utils/softDeleted");
const auth = require("../middleware/auth.middleware");

const router = express.Router();

const isYmd = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const ymd = (d) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

function isAdmin(req, res) {
  const role = req.user?.role_name || req.user?.role;
  if (role === "admin") return true;
  res.status(403).json({ error: "Feedback Log is for admin" });
  return false;
}

// Period from ?from=&to= (YYYY-MM-DD); default: this month.
function periodOf(req) {
  const now = new Date();
  const from = isYmd(req.query.from) ? req.query.from : ymd(new Date(now.getFullYear(), now.getMonth(), 1));
  const to = isYmd(req.query.to) ? req.query.to : ymd(now);
  return from <= to ? { from, to } : { from: to, to: from };
}

// Every feedback given in the period, newest first.
async function loadEntries({ from, to }) {
  const [rows] = await pool.query(
    `SELECT fs.id, fs.source, fs.submitted_at, fs.started_at, fs.spoke_with_name, fs.other_feedback, fs.has_issue,
            fs.collected_by_user_id, u.name AS collected_by,
            COALESCE(NULLIF(c.display_name, ''), c.name, TRIM(g.name)) AS customer,
            IF(r.site_id IS NULL AND r.group_id IS NOT NULL, 'Group head', s.name) AS site,
            DATE_FORMAT(r.period_month, '%Y-%m-%d') AS period_month
       FROM feedback_submissions fs
       JOIN feedback_requests r ON r.id = fs.request_id
       LEFT JOIN companies c ON c.id = r.company_id
       LEFT JOIN sites s ON s.id = r.site_id
       LEFT JOIN group_name g ON g.id = r.group_id
       LEFT JOIN users u ON u.id = fs.collected_by_user_id
      WHERE fs.submitted_at >= ? AND fs.submitted_at < DATE_ADD(?, INTERVAL 1 DAY)
      ORDER BY fs.submitted_at DESC, fs.id DESC`,
    [from, to]
  );
  if (!rows.length) return [];

  const ids = rows.map((r) => r.id);
  const [answers] = await pool.query(
    `SELECT submission_id, question_text, option_label, is_bad
       FROM feedback_responses WHERE submission_id IN (?) ORDER BY id`,
    [ids]
  );
  const [tickets] = await pool.query(
    `SELECT submission_id, COALESCE(ticket_number, CONCAT('#', seq)) AS ticket, status
       FROM feedback_tickets WHERE ${liveCustomer("company_id")} AND ${liveSite("site_id")} AND (submission_id IN (?)) ORDER BY created_at`,
    [ids]
  );
  const group = (list) => {
    const m = new Map();
    list.forEach((x) => {
      if (!m.has(x.submission_id)) m.set(x.submission_id, []);
      m.get(x.submission_id).push(x);
    });
    return m;
  };
  const answersBy = group(answers);
  const ticketsBy = group(tickets);

  return rows.map((r) => {
    const list = (answersBy.get(r.id) || []).map((a) => ({
      question: a.question_text,
      answer: a.option_label,
      bad: !!Number(a.is_bad),
    }));
    const bad = list.filter((a) => a.bad).length;
    const isForm = r.source === "FORM";
    return {
      id: r.id,
      submitted_at: r.submitted_at,
      source: r.source,
      source_label: isForm ? "Form" : "Call",
      customer: r.customer || null,
      site: r.site || null,
      period_month: r.period_month,
      collected_by: r.collected_by || (isForm ? "Customer form" : "Unknown"),
      collected_by_id: r.collected_by_user_id ? Number(r.collected_by_user_id) : null,
      spoke_with: r.spoke_with_name || null,
      answers: list,
      good: list.length - bad,
      bad,
      other_feedback: r.other_feedback || null,
      has_issue: !!Number(r.has_issue) || bad > 0,
      tickets: (ticketsBy.get(r.id) || []).map((t) => ({ ticket: t.ticket, status: t.status })),
    };
  });
}

function applyFilters(entries, query) {
  const result = String(query.result || "").toUpperCase();
  const collectorId = Number(query.collector_id) || null;
  const q = String(query.q || "").trim().toLowerCase();
  return entries.filter((e) => {
    if (result === "GOOD" && e.has_issue) return false;
    if (result === "ISSUE" && !e.has_issue) return false;
    if (collectorId && e.collected_by_id !== collectorId) return false;
    if (q) {
      const text = [e.customer, e.site, e.collected_by, e.spoke_with, e.other_feedback,
        ...e.answers.map((a) => `${a.question} ${a.answer}`), ...e.tickets.map((t) => t.ticket)].join(" ").toLowerCase();
      if (!text.includes(q)) return false;
    }
    return true;
  });
}

// Everyone who has ever collected feedback, for the "Collected by" filter.
async function collectorOptions() {
  const [rows] = await pool.query(
    `SELECT DISTINCT u.id, u.name FROM feedback_submissions fs JOIN users u ON u.id = fs.collected_by_user_id ORDER BY u.name`
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

router.get("/", auth, async (req, res) => {
  try {
    if (!isAdmin(req, res)) return;
    const period = periodOf(req);
    const all = applyFilters(await loadEntries(period), req.query);
    const pageSize = Math.min(Math.max(Number(req.query.page_size) || 25, 1), 200);
    const page = Math.max(Number(req.query.page) || 1, 1);
    res.json({
      period,
      total: all.length,
      summary: {
        total: all.length,
        good: all.filter((e) => !e.has_issue).length,
        issues: all.filter((e) => e.has_issue).length,
        tickets: all.reduce((n, e) => n + e.tickets.length, 0),
      },
      rows: all.slice((page - 1) * pageSize, page * pageSize),
      collectors: await collectorOptions(),
    });
  } catch (err) {
    console.error("Feedback log failed:", err);
    res.status(500).json({ error: "Failed to load the feedback log" });
  }
});

const showDateTime = (d) => {
  if (!d) return "";
  const x = d instanceof Date ? d : new Date(String(d));
  if (Number.isNaN(x.getTime())) return String(d);
  return x.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
};

router.get("/excel", auth, async (req, res) => {
  try {
    if (!isAdmin(req, res)) return;
    const period = periodOf(req);
    const all = applyFilters(await loadEntries(period), req.query);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Feedback Log", { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = [
      { header: "Date & Time", key: "when", width: 22 },
      { header: "Customer", key: "customer", width: 28 },
      { header: "Site", key: "site", width: 24 },
      { header: "Via", key: "via", width: 8 },
      { header: "Collected by", key: "by", width: 20 },
      { header: "Spoke with", key: "spoke", width: 20 },
      { header: "Result", key: "result", width: 10 },
      { header: "Answers", key: "answers", width: 60 },
      { header: "Other feedback", key: "other", width: 40 },
      { header: "Complaints raised", key: "tickets", width: 20 },
    ];
    ws.getRow(1).font = { bold: true };
    all.forEach((e) =>
      ws.addRow({
        when: showDateTime(e.submitted_at),
        customer: e.customer || "",
        site: e.site || "",
        via: e.source_label,
        by: e.collected_by,
        spoke: e.spoke_with || "",
        result: e.has_issue ? "Issue" : "Good",
        answers: e.answers.map((a) => `${a.question}: ${a.answer}`).join("\n"),
        other: e.other_feedback || "",
        tickets: e.tickets.map((t) => t.ticket).join(", "),
      })
    );
    ws.getColumn("answers").alignment = { wrapText: true, vertical: "top" };

    const file = `Feedback log ${period.from} to ${period.to}.xlsx`;
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${file}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error("Feedback log Excel failed:", err);
    if (!res.headersSent) res.status(500).json({ error: "Failed to build the Excel file" });
  }
});

module.exports = router;
