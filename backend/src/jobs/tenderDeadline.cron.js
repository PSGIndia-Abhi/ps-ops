const { pool } = require("../../db");
const { notifyTenderEvent } = require("../utils/tenders");

// Tender deadline reminders: 3 days and 1 day before the submission deadline of a tender that is
// with the PA and not submitted yet (WITH_PA / PREPARING), the PA and the MD are told - in the
// app, on their phones and by email (utils/tenders.js). Each reminder is sent once per deadline:
// alert_3d_sent_at / alert_1d_sent_at mark it, and moving the deadline clears them
// (PATCH /api/tenders/:id). A tender entered less than 3 days before its deadline only gets the
// 1-day reminder when that comes due, never a late "3 days" one.

const INTERVAL_MS = 5 * 60 * 1000;
let running = false;

const DT = "DATE_FORMAT(submission_deadline, '%Y-%m-%d %H:%i') AS submission_deadline";
const COLS = `id, tender_no, title, organisation_name, stage, created_by, ${DT}`;

async function sendTenderDeadlineAlerts() {
  let sent = 0;

  const [dayBefore] = await pool.query(
    `SELECT ${COLS} FROM tenders
      WHERE stage IN ('WITH_PA','PREPARING') AND alert_1d_sent_at IS NULL
        AND submission_deadline > NOW() AND submission_deadline <= NOW() + INTERVAL 1 DAY`
  );
  for (const t of dayBefore) {
    // Marked first, so a slow email can never make the next run send it again.
    const [r] = await pool.query(
      "UPDATE tenders SET alert_1d_sent_at = NOW(), alert_3d_sent_at = COALESCE(alert_3d_sent_at, NOW()) WHERE id = ? AND alert_1d_sent_at IS NULL",
      [t.id]
    );
    if (!r.affectedRows) continue;
    await notifyTenderEvent("DEADLINE_1D", t);
    sent += 1;
  }

  const [threeDays] = await pool.query(
    `SELECT ${COLS} FROM tenders
      WHERE stage IN ('WITH_PA','PREPARING') AND alert_3d_sent_at IS NULL
        AND submission_deadline > NOW() + INTERVAL 1 DAY AND submission_deadline <= NOW() + INTERVAL 3 DAY`
  );
  for (const t of threeDays) {
    const [r] = await pool.query("UPDATE tenders SET alert_3d_sent_at = NOW() WHERE id = ? AND alert_3d_sent_at IS NULL", [t.id]);
    if (!r.affectedRows) continue;
    await notifyTenderEvent("DEADLINE_3D", t);
    sent += 1;
  }

  return sent;
}

// A run still going when the next one starts is skipped.
async function runTenderDeadlineAlerts() {
  if (running) return;
  running = true;
  try {
    const sent = await sendTenderDeadlineAlerts();
    if (sent) console.log(`Tender deadlines: ${sent} reminder(s) sent`);
  } catch (err) {
    // Before the tender migration is applied the table is missing: stay quiet, try again later.
    if (err && err.code === "ER_NO_SUCH_TABLE") return;
    console.error("Tender deadline cron failed:", err);
  } finally {
    running = false;
  }
}

function startTenderDeadlineCron() {
  runTenderDeadlineAlerts();
  setInterval(runTenderDeadlineAlerts, INTERVAL_MS);
}

module.exports = { startTenderDeadlineCron, sendTenderDeadlineAlerts };
