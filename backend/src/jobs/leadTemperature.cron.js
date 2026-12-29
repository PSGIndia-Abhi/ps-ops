const cron = require("node-cron");
const { pool } = require("../../db");
const { notifyUsers } = require("../services/notifications.service");
const {
  loadTemperatureDays, TEMPERATURE_CLOSED_STAGES, istTodayYmd, daysBetween, syncTemperatureAudit,
} = require("../utils/crmLeadManagement");

// Hot / Warm / Cold notifications. An open lead cools by itself (utils/crmLeadManagement
// temperatureToday): Hot turns Warm after the master's hot_days, and Hot or Warm turns Cold after its
// cold_days, counted from the day the expected closing date was given. Every day counts.
// Every morning this tells the people on the lead - its sales executive (who added it, who it is
// assigned to) and everyone who manages leads (sales manager, Managing Director, Personal
// Assistant) - about the leads that turn Warm / Cold tomorrow (so it can still be saved), and those
// that turned Warm / Cold today.
// Bell + phone (notifyUsers). Once per lead, kind and day: a restart or a second run the same day
// sends nothing again. Converted and closed leads are left out. Nothing on the lead is changed.

const KINDS = {
  WARM_TOMORROW: { type: "LEAD_TURNS_WARM_TOMORROW", title: (n) => `${n} turns Warm tomorrow`, text: () => "Still Hot today - not converted yet." },
  COLD_TOMORROW: { type: "LEAD_TURNS_COLD_TOMORROW", title: (n) => `${n} turns Cold tomorrow`, text: () => "Not converted yet." },
  WARM_TODAY: { type: "LEAD_TURNED_WARM", title: (n) => `${n} is now Warm`, text: (d) => `Was Hot - not converted in ${d.hot_days} days.` },
  COLD_TODAY: { type: "LEAD_TURNED_COLD", title: (n) => `${n} is now Cold`, text: (d) => `Not converted in ${d.cold_days} days. Give a new closing date to open it again.` },
};
let running = false;

/** Which notification a lead that started as `picked`, `gone` days ago, gets today (or null). */
function kindFor(picked, gone, days) {
  if (gone === days.cold_days) return "COLD_TODAY";
  if (gone === days.cold_days - 1) return "COLD_TOMORROW";
  if (picked === "HOT" && gone === days.hot_days) return "WARM_TODAY";
  if (picked === "HOT" && gone === days.hot_days - 1) return "WARM_TOMORROW";
  return null;
}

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
  const days = await loadTemperatureDays(pool);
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
    .map((l) => ({ ...l, kind: kindFor(l.picked, daysBetween(l.picked_on, today), days) }))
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
      title: kind.title(name).slice(0, 255),
      message: kind.text(days),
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

// ---- The audit of the automatic changes (crm_lead_temperature_audit) ----
// Writes Hot -> Warm and Warm -> Cold for the open leads that have made them and have no row yet, on
// the day each was due - so days the server was down are filled in too. Each lead in its own
// transaction; one that fails is logged and tried again on the next run. The lead is not changed.
let auditing = false;

async function writeTemperatureAudit() {
  const days = await loadTemperatureDays(pool);
  const gone = "DATEDIFF(?, DATE(l.temperature_set_at))";
  const missing = (type) =>
    `NOT EXISTS (SELECT 1 FROM crm_lead_temperature_audit a
                  WHERE a.lead_id = l.id AND a.change_type = '${type}' AND a.cycle_start = l.temperature_set_at)`;
  const today = istTodayYmd();
  let leads;
  try {
    [leads] = await pool.query(
      `SELECT l.id FROM crm_leads l
        WHERE l.lead_temperature IN ('HOT', 'WARM') AND l.temperature_set_at IS NOT NULL
          AND (l.pipeline_stage IS NULL OR l.pipeline_stage NOT IN (?))
          AND (l.lead_status IS NULL OR l.lead_status <> 'converted')
          AND ((l.lead_temperature = 'HOT' AND ${gone} >= ? AND ${missing("AUTO_HOT_TO_WARM")})
            OR (${gone} >= ? AND ${missing("AUTO_WARM_TO_COLD")}))`,
      [TEMPERATURE_CLOSED_STAGES, today, days.hot_days, today, days.cold_days]
    );
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE" || err?.code === "ER_BAD_FIELD_ERROR") return 0; // not set up on this server
    throw err;
  }

  let done = 0;
  for (const { id } of leads) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await syncTemperatureAudit(conn, id);
      await conn.commit();
      done += 1;
    } catch (err) {
      await conn.rollback().catch(() => {});
      console.error(`Lead temperature audit failed for lead ${id}:`, err);
    } finally {
      conn.release();
    }
  }
  return done;
}

async function runLeadTemperatureAudit() {
  if (auditing) return;
  auditing = true;
  try {
    const done = await writeTemperatureAudit();
    if (done) console.log(`Lead Hot / Warm / Cold audit: ${done} lead(s) written`);
  } catch (err) {
    console.error("Lead temperature audit cron failed:", err);
  } finally {
    auditing = false;
  }
}

/** The audit just after midnight (and once at start, to catch up); the notifications at 9:30 (India time). */
function startLeadTemperatureCron() {
  cron.schedule("5 0 * * *", runLeadTemperatureAudit, { timezone: "Asia/Kolkata" });
  cron.schedule("30 9 * * *", runLeadTemperatureNotices, { timezone: "Asia/Kolkata" });
  runLeadTemperatureAudit();
}

module.exports = { startLeadTemperatureCron, runLeadTemperatureNotices, runLeadTemperatureAudit, kindFor };
