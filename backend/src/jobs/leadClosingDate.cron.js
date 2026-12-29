const cron = require("node-cron");
const { pool } = require("../../db");
const { notifyUsers } = require("../services/notifications.service");
const { TEMPERATURE_CLOSED_STAGES, istTodayYmd, addDays } = require("../utils/crmLeadManagement");

// The lead's expected closing date: its sales person is told twice, every morning at 9:30 (India time):
//   - the day before: a notification ("<lead> closes tomorrow"),
//   - on the closing date: a reminder ("Reminder: <lead> closes today").
// The sales person: the one the lead is assigned to, else who added it. Bell + phone (notifyUsers);
// the phone opens the lead. Once per lead, kind and day: a restart or a second run sends nothing
// again. Converted and closed leads are left out. Nothing on the lead is changed.
// A closing date given after 9:30 for today or tomorrow is told at once (sendClosingDateAlerts(leadId),
// called when the date is saved).

const KINDS = {
  TOMORROW: {
    type: "LEAD_CLOSING_TOMORROW",
    title: (n) => `${n} closes tomorrow`,
    text: (d) => `Expected closing date ${d}. Follow up to close it.`,
  },
  TODAY: {
    type: "LEAD_CLOSING_TODAY",
    title: (n) => `Reminder: ${n} closes today`,
    text: () => "Today is the expected closing date. Convert it, or give a new closing date.",
  },
};
let running = false;

const pretty = (ymd) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The alerts due now (all leads, or one lead); returns how many were sent. */
async function sendClosingDateAlerts(leadId = null) {
  const today = istTodayYmd();
  const tomorrow = addDays(today, 1);
  let leads;
  try {
    [leads] = await pool.query(
      `SELECT l.id, DATE_FORMAT(l.expected_closing_date, '%Y-%m-%d') AS closing, l.company_name, l.customer_name,
              COALESCE(l.assigned_sales_employee_id, l.created_by_user_id) AS sales_person
         FROM crm_leads l
        WHERE l.expected_closing_date IN (?, ?)
          AND (l.pipeline_stage IS NULL OR l.pipeline_stage NOT IN (?))
          AND (l.lead_status IS NULL OR l.lead_status <> 'converted')
          ${leadId ? "AND l.id = ?" : ""}`,
      [today, tomorrow, TEMPERATURE_CLOSED_STAGES, ...(leadId ? [leadId] : [])]
    );
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return 0; // the closing date is not set up on this server
    throw err;
  }

  let sent = 0;
  for (const lead of leads) {
    if (lead.sales_person === null || lead.sales_person === undefined) continue;
    const kind = KINDS[lead.closing === today ? "TODAY" : "TOMORROW"];
    // Already told today (a restart, a second run, or the date saved again)?
    const [[done]] = await pool.query(
      `SELECT 1 AS x FROM notifications
        WHERE type = ? AND entity_type = 'lead' AND entity_id = ? AND user_id = ? AND DATE(created_at) = CURDATE() LIMIT 1`,
      [kind.type, lead.id, lead.sales_person]
    );
    if (done) continue;
    const name = String(lead.company_name || lead.customer_name || "A lead").trim();
    sent += await notifyUsers([lead.sales_person], {
      type: kind.type,
      title: kind.title(name).slice(0, 255),
      message: kind.text(pretty(lead.closing)),
      entityType: "lead",
      entityId: lead.id,
    });
  }
  return sent;
}

/** After a closing date is saved: past the morning run, a date for today or tomorrow is told now. */
async function closingDateSaved(leadId) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false })
    .format(new Date())
    .split(":")
    .map(Number);
  if (h * 60 + m < 9 * 60 + 30) return; // the 9:30 run tells it
  try {
    await sendClosingDateAlerts(leadId);
  } catch (err) {
    console.error("Lead closing date alert failed:", err);
  }
}

// A run still going when the next one starts is skipped.
async function runLeadClosingDateAlerts() {
  if (running) return;
  running = true;
  try {
    const sent = await sendClosingDateAlerts();
    if (sent) console.log(`Lead closing date: ${sent} notification(s) sent`);
  } catch (err) {
    console.error("Lead closing date cron failed:", err);
  } finally {
    running = false;
  }
}

/** Every morning at 9:30 (India time). */
function startLeadClosingDateCron() {
  cron.schedule("30 9 * * *", runLeadClosingDateAlerts, { timezone: "Asia/Kolkata" });
}

module.exports = { startLeadClosingDateCron, runLeadClosingDateAlerts, sendClosingDateAlerts, closingDateSaved };
