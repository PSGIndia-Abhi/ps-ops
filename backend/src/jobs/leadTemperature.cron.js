const cron = require("node-cron");
const { pool } = require("../../db");
const { notifyUsers } = require("../services/notifications.service");
const {
  HOT_DAYS, COLD_FROM_DAY, TEMPERATURE_CLOSED_STAGES, istTodayYmd, addDays, isSunday, workDaysBetween,
} = require("../utils/crmLeadManagement");

// Hot / Warm / Cold notifications. A lead marked Hot or Warm cools by itself while it is not
// converted (utils/crmLeadManagement temperatureToday), counted in working days - Monday to
// Saturday, Sundays do not count - the day it was marked being day 1:
//   Hot   working days 1-4,  Warm from working day 5 (HOT_DAYS = 4 working days after it was marked),
//   Cold  from working day 11 (COLD_FROM_DAY = 10 working days after it was marked).
// Every working morning (Monday to Saturday - nothing changes on a Sunday) this tells the people on
// the lead - its sales executive (who added it, who it is assigned to) and everyone who manages
// leads (sales manager, Managing Director, Personal Assistant) - about the leads that:
//   - turn Warm / Cold on the next working day (a warning, so it can still be saved - on a
//     Saturday it reads "on Monday"), and
//   - turned Warm / Cold today.
// Bell + phone (notifyUsers). Once per lead, kind and day: a restart or a second run the same day
// sends nothing again. Converted and closed leads are left out. Nothing on the lead is changed.

const KINDS = {
  WARM_TOMORROW: { type: "LEAD_TURNS_WARM_TOMORROW", title: (n, when) => `${n} turns Warm ${when}`, text: "Still Hot today - not converted yet." },
  COLD_TOMORROW: { type: "LEAD_TURNS_COLD_TOMORROW", title: (n, when) => `${n} turns Cold ${when}`, text: "Still Warm today - not converted yet." },
  WARM_TODAY: { type: "LEAD_TURNED_WARM", title: (n) => `${n} is now Warm`, text: `Was Hot - not converted in ${HOT_DAYS} working days.` },
  COLD_TODAY: { type: "LEAD_TURNED_COLD", title: (n) => `${n} is now Cold`, text: `Not converted in ${COLD_FROM_DAY} working days.` },
};
let running = false;

/**
 * Which notification a lead marked `picked`, `days` working days ago, gets today (or null). Each
 * working day adds one, so the next working day is `days + 1`.
 */
function kindFor(picked, days) {
  if (picked === "HOT" && days === HOT_DAYS - 1) return "WARM_TOMORROW";
  if (picked === "HOT" && days === HOT_DAYS) return "WARM_TODAY";
  if (days === COLD_FROM_DAY - 1) return "COLD_TOMORROW";
  if (days === COLD_FROM_DAY) return "COLD_TODAY";
  return null;
}

/** "tomorrow", or "on Monday" when tomorrow is a Sunday (the warning goes out on the Saturday). */
const nextWorkingDayWords = (today) => (isSunday(addDays(today, 1)) ? "on Monday" : "tomorrow");

/** Everyone who manages leads (MANAGE_LEADS): the sales manager, the Managing Director, the Personal Assistant. */
async function leadManagers() {
  const [rows] = await pool.query(
    `SELECT DISTINCT u.id FROM users u
       JOIN role_permissions rp ON rp.role_id = u.role_id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE p.name = 'MANAGE_LEADS' AND u.is_active = 1`
  );
  return rows.map((r) => Number(r.id));
}

async function sendTemperatureNotices() {
  const today = istTodayYmd();
  if (isSunday(today)) return 0; // nothing changes on a Sunday
  const when = nextWorkingDayWords(today);
  let leads;
  try {
    [leads] = await pool.query(
      `SELECT l.id, l.lead_temperature AS picked, DATE_FORMAT(l.temperature_set_at, '%Y-%m-%d') AS picked_on,
              l.company_name, l.customer_name, l.created_by_user_id, l.assigned_sales_employee_id
         FROM crm_leads l
        WHERE l.lead_temperature IN ('HOT', 'WARM') AND l.temperature_set_at IS NOT NULL
          AND (l.pipeline_stage IS NULL OR l.pipeline_stage NOT IN (?))
          AND (l.lead_status IS NULL OR l.lead_status <> 'converted')`,
      [TEMPERATURE_CLOSED_STAGES]
    );
  } catch (err) {
    if (err?.code === "ER_BAD_FIELD_ERROR") return 0; // Hot / Warm / Cold not set up on this server
    throw err;
  }

  const due = leads
    .map((l) => ({ ...l, kind: kindFor(l.picked, workDaysBetween(l.picked_on, today)) }))
    .filter((l) => l.kind);
  if (!due.length) return 0;

  const managers = await leadManagers();
  let sent = 0;
  for (const lead of due) {
    const kind = KINDS[lead.kind];
    // Already told today (a restart, or a second run)?
    const [[done]] = await pool.query(
      `SELECT 1 AS x FROM notifications
        WHERE type = ? AND entity_type = 'lead' AND entity_id = ? AND DATE(created_at) = CURDATE() LIMIT 1`,
      [kind.type, lead.id]
    );
    if (done) continue;
    const name = String(lead.company_name || lead.customer_name || "A lead").trim();
    const people = [lead.created_by_user_id, lead.assigned_sales_employee_id, ...managers].filter((id) => id !== null && id !== undefined);
    sent += await notifyUsers(people, {
      type: kind.type,
      title: kind.title(name, when).slice(0, 255),
      message: kind.text,
      entityType: "lead",
      entityId: lead.id,
    });
  }
  return sent;
}

// A run still going when the next one starts is skipped.
async function runLeadTemperatureNotices() {
  if (running) return;
  running = true;
  try {
    const sent = await sendTemperatureNotices();
    if (sent) console.log(`Lead Hot / Warm / Cold: ${sent} notification(s) sent`);
  } catch (err) {
    console.error("Lead temperature cron failed:", err);
  } finally {
    running = false;
  }
}

/** Every working morning, Monday to Saturday, at 9:30 (India time). */
function startLeadTemperatureCron() {
  cron.schedule("30 9 * * 1-6", runLeadTemperatureNotices, { timezone: "Asia/Kolkata" });
}

module.exports = { startLeadTemperatureCron, runLeadTemperatureNotices, kindFor };
