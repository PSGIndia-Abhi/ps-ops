// Complaint Desk: the client complaints (job_tickets raised by client logins from the Client
// Portal) are handled in the Feedback Desk by the feedback collector and the service coordinator
// (not admin). Shared by routes/complaint-desk.routes.js and routes/client-portal.routes.js.
const { pool } = require("../../db");
const { notifyUsers } = require("./notifications.service");

// Real role names (users.role_id -> roles.name) that work client complaints.
const COMPLAINT_DESK_ROLES = ["feedback_collector", "Service Coordinator"];

// Automatic replies the client sees before a team member joins the chat. Not stored: worked out
// when the thread is read, right after the client message they answer.
const AUTO_REPLIES = {
  greeting: "Hi! 👋 Thanks for contacting BestServe. Please tell us what the problem is, and add a photo if you can.",
  detail: "Thank you for the details. We have received your complaint and our team will connect with you shortly.",
  thanks: "You're welcome! Our team will update you here.",
  photo: "Thank you, we've received your photo. Our team will check it and get back to you.",
};
const AUTO_REPLY_TEXT = AUTO_REPLIES.detail; // kept for older callers

const GREETING_RE = /^(hi+|hey+|hello+|helo+|hai+|hlo+|heya|hiya|yo|gm|good (morning|afternoon|evening|day)|namaste|namaskar|namaskara|vanakkam)( (there|team|sir|madam|mam|maam|all|bestserve|everyone))*$/;
const THANKS_RE = /^(thanks?( (you|u))?|thank (you|u)|thanku|thankyou|thx|tnx|ty|ok+|okay+|okk+|k|kk|fine|sure|noted|got it|alright|great|cool)( (sir|madam|mam|team|so much|a lot|very much|bestserve))*$/;

// Which automatic reply a client message gets: greeting / thanks / photo / detail (or none).
function autoReplyKind(m) {
  const raw = String(m.message || "").trim();
  const text = raw === "(attachment)" ? "" : raw;
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!words) return (m.attachments || []).length ? "photo" : text ? "greeting" : null; // emoji-only counts as a greeting
  if (GREETING_RE.test(words)) return "greeting";
  if (THANKS_RE.test(words)) return "thanks";
  return "detail";
}

// SQL condition on users u: the user is a client login.
const CLIENT_USER_SQL =
  "LOWER(COALESCE((SELECT r.name FROM roles r WHERE r.id = u.role_id), u.role, '')) = 'client'";

function canUseComplaintDesk(user) {
  return COMPLAINT_DESK_ROLES.includes(user?.role_name) || COMPLAINT_DESK_ROLES.includes(user?.role);
}

async function complaintDeskUserIds() {
  const [rows] = await pool.query(
    `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
     WHERE r.name IN (${COMPLAINT_DESK_ROLES.map(() => "?").join(",")}) AND COALESCE(u.is_active, 1) = 1`,
    COMPLAINT_DESK_ROLES
  );
  return rows.map((r) => r.id);
}

// Web bell for the desk: a new complaint or a client reply. Best effort, never throws.
async function notifyComplaintDesk({ ticketId, title, message, exceptUserId = null }) {
  try {
    const ids = await complaintDeskUserIds();
    if (!ids.length) return 0;
    return await notifyUsers(
      ids,
      { type: "CLIENT_COMPLAINT", title, message: String(message || "").slice(0, 160), entityType: "desk_complaint", entityId: ticketId },
      { exceptUserId }
    );
  } catch (err) {
    console.error("[complaint-desk] notify failed:", err.message);
    return 0;
  }
}

// Adds the automatic replies to a thread (messages in time order):
// - each client message gets the reply for its kind (greeting / detail / thanks / photo);
// - stops for good once a team member has replied, so it never cuts into a real conversation;
// - the same reply is not repeated twice in a row ("hi" then "hello" -> one greeting).
// `isClient(m)` says whether a message is the client's; `make(m, text, kind)` builds the reply
// object in the caller's shape.
function withAutoReply(messages, isClient, make) {
  const out = [];
  let teamJoined = false;
  let lastKind = null;
  for (const m of messages) {
    out.push(m);
    if (!isClient(m)) {
      teamJoined = true;
      continue;
    }
    if (teamJoined) continue;
    const kind = autoReplyKind(m);
    if (!kind || kind === lastKind) continue;
    lastKind = kind;
    out.push(make(m, AUTO_REPLIES[kind], kind));
  }
  return out;
}

// Deletes a photo / PDF from a complaint chat. Only the person who sent it may delete it, and not
// once the complaint is closed. The file is removed from storage too; a message that was only
// that attachment (no text) disappears as well. Throws { status, message } on a refusal.
async function deleteOwnAttachment({ ticket, attachmentId, userId, minioClient }) {
  const fail = (status, message) => Object.assign(new Error(message), { status });
  if (ticket.status === "CLOSED") throw fail(400, "This complaint is closed, so files can no longer be deleted.");
  const [[a]] = await pool.query(
    `SELECT a.id, a.object_key, a.message_id, m.created_by_user_id AS sender, m.message
     FROM ticket_attachments a LEFT JOIN job_ticket_messages m ON m.id = a.message_id
     WHERE a.id = ? AND a.ticket_id = ?`,
    [attachmentId, ticket.id]
  );
  if (!a) throw fail(404, "File not found");
  const sender = a.message_id ? a.sender : ticket.created_by_user_id;
  if (String(sender) !== String(userId)) throw fail(403, "You can only delete files you sent.");

  await pool.query("DELETE FROM ticket_attachments WHERE id = ?", [a.id]);
  if (a.message_id && String(a.message || "").trim() === "(attachment)") {
    const [[left]] = await pool.query("SELECT COUNT(*) AS n FROM ticket_attachments WHERE message_id = ?", [a.message_id]);
    if (!Number(left.n)) await pool.query("DELETE FROM job_ticket_messages WHERE id = ?", [a.message_id]);
  }
  await pool.query("UPDATE job_tickets SET updated_at = NOW() WHERE id = ?", [ticket.id]);
  try {
    if (a.object_key) await minioClient.removeObject(process.env.MINIO_BUCKET, a.object_key);
  } catch (err) {
    console.error("[complaint] attachment file delete failed:", err.message); // row is gone; file is orphaned
  }
}

module.exports = {
  deleteOwnAttachment,
  COMPLAINT_DESK_ROLES,
  AUTO_REPLY_TEXT,
  AUTO_REPLIES,
  autoReplyKind,
  CLIENT_USER_SQL,
  canUseComplaintDesk,
  notifyComplaintDesk,
  withAutoReply,
};
