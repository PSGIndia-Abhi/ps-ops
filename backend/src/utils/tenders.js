// Shared pieces of the Tender module (routes/tenders.routes.js, jobs/tenderDeadline.cron.js):
// stage names, who is told about what, and the in-app + push + email notifications.
const path = require("path");
const { pool } = require("../../db");
const { notifyUsers } = require("../services/notifications.service");
const { sendTenderEmail } = require("./mailer");

const STAGES = ["DRAFT", "WITH_PA", "PREPARING", "SUBMITTED", "IN_REVIEW", "WON", "LOST", "NOT_BIDDING", "CANCELLED"];
const FINAL_STAGES = ["WON", "LOST", "NOT_BIDDING", "CANCELLED"];
const STAGE_LABEL = {
  DRAFT: "Draft",
  WITH_PA: "Received",
  PREPARING: "Preparing",
  SUBMITTED: "Submitted",
  IN_REVIEW: "In Review",
  WON: "Won",
  LOST: "Lost",
  NOT_BIDDING: "Not Bidding",
  CANCELLED: "Cancelled",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-10 17:00" -> "10 Dec 2026, 5:00 PM" (the strings the queries format; no time-zone shifts). */
function formatDateTime(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(value || ""));
  if (!m) return "";
  const date = `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
  if (m[4] === undefined) return date;
  const h = Number(m[4]);
  return `${date}, ${h % 12 || 12}:${m[5]} ${h < 12 ? "AM" : "PM"}`;
}

/** Active users whose role holds this permission. */
async function usersWithPermission(permission, executor = pool) {
  const [rows] = await executor.query(
    `SELECT DISTINCT u.id, u.name, u.email
       FROM users u
       JOIN role_permissions rp ON rp.role_id = u.role_id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE p.name = ? AND (u.is_active IS NULL OR u.is_active = 1)`,
    [permission]
  );
  return rows;
}

// The BestServe logo, attached inside each email (cid) so it shows even when a mail app blocks
// outside images. The same file the quotations print.
const LOGO_CID = "bestserve-logo";
const LOGO_ATTACHMENT = {
  filename: "bestserve-logo.png",
  path: path.join(__dirname, "..", "..", "assets", "quotation-logo.png"),
  cid: LOGO_CID,
};

const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function tenderEmailHtml({ heading, intro, tender }) {
  const rows = [
    ["Tender", tender.title],
    ["Organisation", `${tender.organisation_name}${tender.tender_no ? ` · ${tender.tender_no}` : ""}`],
    ["Stage", STAGE_LABEL[tender.stage] || tender.stage],
    ["Submission deadline", formatDateTime(tender.submission_deadline)],
  ];
  const cells = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 0;color:#4B5563;width:42%;border-bottom:1px solid #F3F4F6">${escapeHtml(k)}</td>` +
        `<td style="padding:8px 0;font-weight:600;color:#111827;border-bottom:1px solid #F3F4F6">${escapeHtml(v)}</td></tr>`
    )
    .join("");
  return `<!doctype html><html><body style="margin:0;background:#EEF1F6;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EEF1F6;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-radius:12px;overflow:hidden">
<tr><td style="background:#FFFFFF;padding:18px 28px 14px;border-bottom:1px solid #EEF1F6">
<img src="cid:${LOGO_CID}" alt="BestServe" width="170" style="display:block;width:170px;max-width:60%;height:auto;border:0"></td></tr>
<tr><td style="background:#1E40AF;padding:20px 28px;color:#FFFFFF">
<div style="font-size:12px;font-weight:bold;letter-spacing:1px;color:#DBEAFE">BESTSERVE · TENDERS</div>
<div style="font-size:20px;font-weight:bold;margin-top:4px">${escapeHtml(heading)}</div></td></tr>
<tr><td style="padding:22px 28px">
<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#374151">${escapeHtml(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">${cells}</table>
<p style="margin:18px 0 0;font-size:13px;color:#4B5563">Open the BestServe app → Tenders to see the full details.</p>
</td></tr></table></td></tr></table></body></html>`;
}

/**
 * Builds the title / message / email for one event. `extra` carries the event's own details
 * (bid number, result, reason).
 */
function describeEvent(event, tender, actorName, extra = {}) {
  const deadline = formatDateTime(tender.submission_deadline);
  const by = actorName ? ` by ${actorName}` : "";
  switch (event) {
    case "SENT_TO_PA":
      return {
        title: `New tender: ${tender.title}`,
        message: `${tender.organisation_name} · closes ${deadline}`,
        heading: "New tender received",
        intro: `A new tender was sent to the PA${by}. Submission closes ${deadline}.`,
      };
    case "DEADLINE_3D":
      return {
        title: `Tender closes in 3 days: ${tender.title}`,
        message: `${tender.organisation_name} · closes ${deadline} · now ${STAGE_LABEL[tender.stage]}`,
        heading: "Tender deadline in 3 days",
        intro: `This tender is not submitted yet. Submission closes ${deadline}.`,
      };
    case "DEADLINE_1D":
      return {
        title: `Tender closes within a day: ${tender.title}`,
        message: `${tender.organisation_name} · closes ${deadline} · now ${STAGE_LABEL[tender.stage]}`,
        heading: "Tender deadline within 24 hours",
        intro: `This tender is not submitted yet. Submission closes ${deadline}.`,
      };
    case "SUBMITTED":
      return {
        title: `Tender submitted: ${tender.title}`,
        message: `${tender.organisation_name}${extra.bidAckNo ? ` · Bid no. ${extra.bidAckNo}` : ""}`,
        heading: "Tender submitted",
        intro: `The tender was marked submitted${by}${extra.bidAckNo ? ` (bid no. ${extra.bidAckNo})` : ""}.`,
      };
    case "STAGE_CHANGED": {
      const label = STAGE_LABEL[tender.stage] || tender.stage;
      const note = extra.note ? ` · ${extra.note}` : "";
      return {
        title: `Tender ${label.toLowerCase()}: ${tender.title}`,
        message: `${tender.organisation_name} · now ${label}${note}`,
        heading: tender.stage === "WON" ? "Tender won" : tender.stage === "LOST" ? "Tender lost" : `Tender moved to ${label}`,
        intro: `The tender's stage was changed to ${label}${by}.${extra.note ? ` Note: ${extra.note}` : ""}`,
      };
    }
    default:
      return { title: tender.title, message: tender.organisation_name, heading: tender.title, intro: "" };
  }
}

/**
 * Tells the right people about a tender event - in the app (saved notification), on their phones
 * (push) and by email. Best effort: never throws, so it can never fail the save that caused it.
 *  - SENT_TO_PA, DEADLINE_3D, DEADLINE_1D: the PA (TENDER_MANAGE) and the MD (TENDER_VIEW_ALL)
 *  - SUBMITTED, STAGE_CHANGED: the same, plus the tender person who entered it
 * The person who did it is never told about their own action.
 */
async function notifyTenderEvent(event, tender, { actorId = null, actorName = null, extra = {} } = {}) {
  try {
    const [managers, viewers] = await Promise.all([usersWithPermission("TENDER_MANAGE"), usersWithPermission("TENDER_VIEW_ALL")]);
    const people = new Map();
    for (const u of [...managers, ...viewers]) people.set(String(u.id), u);
    if (event === "SUBMITTED" || event === "STAGE_CHANGED") {
      const [[creator]] = await pool.query("SELECT id, name, email FROM users WHERE id = ? AND (is_active IS NULL OR is_active = 1)", [
        tender.created_by,
      ]);
      if (creator) people.set(String(creator.id), creator);
    }
    if (actorId !== null && actorId !== undefined) people.delete(String(actorId));
    const recipients = [...people.values()];
    if (!recipients.length) return;

    const text = describeEvent(event, tender, actorName, extra);
    await notifyUsers(
      recipients.map((u) => u.id),
      {
        type: `TENDER_${event}`,
        title: text.title.slice(0, 255),
        message: text.message.slice(0, 500),
        entityType: "tender",
        entityId: tender.id,
      }
    );

    const emails = [...new Set(recipients.map((u) => String(u.email || "").trim()).filter((e) => /\S+@\S+\.\S+/.test(e)))];
    if (emails.length) {
      setImmediate(() => {
        sendTenderEmail({
          to: emails,
          subject: `[Tender] ${text.title}`.slice(0, 250),
          text: `${text.intro}\n\nTender: ${tender.title}\nOrganisation: ${tender.organisation_name} · ${tender.tender_no}\nStage: ${
            STAGE_LABEL[tender.stage]
          }\nSubmission deadline: ${formatDateTime(tender.submission_deadline)}\n\nOpen the BestServe app → Tenders for details.`,
          html: tenderEmailHtml({ heading: text.heading, intro: text.intro, tender }),
          attachments: [LOGO_ATTACHMENT],
        }).catch((err) => console.error(`[tenders] email for ${event} failed:`, err.message));
      });
    }
  } catch (err) {
    console.error(`[tenders] notify ${event} failed:`, err.message);
  }
}

module.exports = { STAGES, FINAL_STAGES, STAGE_LABEL, formatDateTime, usersWithPermission, notifyTenderEvent };
