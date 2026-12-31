const crypto = require("crypto");
const { pool } = require("../../db");
const { HttpError, inTransaction, addHistory, hasAnyPerm, tenDigitPhone, callContacts, callContact, saveCallContact, callOwner, takeCallIfFree } = require("./feedback.service");

// ---------------------------------------------------------------------------
// Customer Feedback - requests for the right number (Feedback Desk > Requests).
//
// A call reached a wrong number (status WRONG_NUMBER): its collector sends a request. The service
// coordinator (or a desk manager) finds the right number and saves it - on the wrong contact, or as
// a new contact of the site. The call goes back to TO_CALL with a call-back due now, so the
// collector calls the right number. One open request per call; the collector can cancel it.
// ---------------------------------------------------------------------------

// Who finds the right numbers: service coordinators (FEEDBACK_ISSUES / FEEDBACK_SCHEDULE), desk
// managers and admin.
const HANDLERS = ["FEEDBACK_ADMIN", "FEEDBACK_MANAGE", "FEEDBACK_ISSUES", "FEEDBACK_SCHEDULE"];
const isHandler = (req) => hasAnyPerm(req, HANDLERS);

const text = (value, label, max) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new HttpError(400, `Invalid ${label}`);
  const t = value.trim();
  if (t.length > max) throw new HttpError(400, `The ${label} is too long (at most ${max} characters)`);
  return t || null;
};
const person = (id, name) => (id ? { id: Number(id), name: name || null } : null);

const SELECT = `
  SELECT q.*, co.name AS company_name, s.name AS site_name, s.city AS site_city, g.name AS group_name,
         DATE_FORMAT(r.due_date, '%Y-%m-%d') AS due_date, r.status AS call_status,
         rb.name AS requested_by_name, xb.name AS resolved_by_name
  FROM feedback_number_requests q
  JOIN feedback_requests r ON r.id = q.request_id
  LEFT JOIN companies co ON co.is_active = 1 AND co.id = q.company_id
  LEFT JOIN sites s ON s.is_active = 1 AND s.id = q.site_id
  LEFT JOIN group_name g ON g.id = q.group_id
  JOIN users rb ON rb.id = q.requested_by
  LEFT JOIN users xb ON xb.id = q.resolved_by`;
// A request's customer and site (inactive ones leave the list), or its group (a group head call's).
const LIVE = "(IF(q.site_id IS NULL, q.group_id IS NOT NULL AND g.id IS NOT NULL, s.id IS NOT NULL AND co.id IS NOT NULL))";

function row(q) {
  return {
    id: q.id,
    call_id: q.request_id,
    call_status: q.call_status,
    due_date: q.due_date,
    ...callOwner(q),
    wrong: { contact_id: q.contact_id, name: q.wrong_name, phone: q.wrong_phone },
    // NUMBER_REQUESTED: asked for a number ("Request number", or the site had none) - no wrong
    // number with it (a wrong-number request has the number that was called).
    kind: q.wrong_phone || q.wrong_name || q.contact_id ? "WRONG_NUMBER" : "NUMBER_REQUESTED",
    note: q.note,
    status: q.status,
    requested_by: person(q.requested_by, q.requested_by_name),
    requested_at: q.requested_at,
    resolved_by: person(q.resolved_by, q.resolved_by_name),
    resolved_at: q.resolved_at,
    right: q.new_phone ? { contact_id: q.new_contact_id, name: q.new_name, phone: q.new_phone } : null,
    resolve_note: q.resolve_note,
  };
}

// GET /number-requests?status=OPEN|DONE|CANCELLED (none = all) - a handler sees every request, a
// collector the ones they sent. Open first, newest first.
async function listNumberRequests(req) {
  const where = [LIVE];
  const params = [];
  if (!isHandler(req)) { where.push("q.requested_by = ?"); params.push(req.user.id); }
  const status = String(req.query?.status || "").toUpperCase();
  if (status) {
    if (!["OPEN", "DONE", "CANCELLED"].includes(status)) throw new HttpError(400, "Unknown status");
    where.push("q.status = ?");
    params.push(status);
  }
  const [rows] = await pool.query(
    `${SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY q.status = 'OPEN' DESC, q.requested_at DESC LIMIT 300`,
    params
  );
  const [[counts]] = await pool.query(
    `SELECT COALESCE(SUM(status = 'OPEN'), 0) AS open, COALESCE(SUM(status = 'DONE'), 0) AS done, COUNT(*) AS total
     FROM feedback_number_requests q ${isHandler(req) ? "" : "WHERE q.requested_by = ?"}`,
    isHandler(req) ? [] : [req.user.id]
  );
  // Open ones: the site's saved contacts (a group head's: the group's), to help find the right number.
  const openSites = [...new Set(rows.filter((q) => q.status === "OPEN" && q.site_id).map((q) => q.site_id))];
  const contacts = new Map();
  for (const groupId of new Set(rows.filter((q) => q.status === "OPEN" && !q.site_id && q.group_id).map((q) => q.group_id))) {
    contacts.set(`g:${groupId}`, (await callContacts(pool, { site_id: null, group_id: groupId })).map((c) => ({ id: c.id, name: c.name, phone: c.phone, role: c.role })));
  }
  if (openSites.length) {
    const [list] = await pool.query(
      "SELECT id, company_id AS site_id, name, phone, role FROM contacts WHERE company_id IN (?) AND COALESCE(is_active, 1) = 1 ORDER BY is_primary DESC, name",
      [openSites]
    );
    for (const c of list) {
      if (!contacts.has(c.site_id)) contacts.set(c.site_id, []);
      contacts.get(c.site_id).push({ id: c.id, name: c.name, phone: c.phone, role: c.role });
    }
  }
  return {
    requests: rows.map((q) => ({ ...row(q), site_contacts: q.status === "OPEN" ? contacts.get(q.site_id || `g:${q.group_id}`) || [] : undefined })),
    counts: { OPEN: Number(counts.open), DONE: Number(counts.done), ALL: Number(counts.total) },
    can_resolve: isHandler(req),
  };
}

// The requests of one call (for the call page).
async function callNumberRequests(callId) {
  const [rows] = await pool.query(`${SELECT} WHERE q.request_id = ? ORDER BY q.requested_at DESC`, [callId]);
  return rows.map(row);
}

// POST /calls/:id/number-request - Body: { contact_id?, note?, reason? } (reason REQUEST = ask for a
// number without a wrong number; also allowed any time the site has no number saved). The call's collector (or a desk
// manager) asks for the right number after a wrong number. contact_id = the contact that was wrong
// (default: the last number called).
async function sendNumberRequest(req, callId, body) {
  return inTransaction(async (conn) => {
    const [[r]] = await conn.query("SELECT id, site_id, company_id, group_id, status, collector_user_id FROM feedback_requests WHERE id = ? FOR UPDATE", [callId]);
    if (!r) throw new HttpError(404, "Feedback call not found");
    if (r.status !== "DONE") await takeCallIfFree(conn, req, r);
    if (Number(r.collector_user_id) !== Number(req.user.id) && !hasAnyPerm(req, ["FEEDBACK_MANAGE"])) {
      throw new HttpError(403, "Only the collector of this call can ask for the right number");
    }
    // A number request (no wrong number): the collector asked for one (reason REQUEST, "Request
    // number" on the call), or the site has no number saved at all.
    // (a group head call: the group head's saved numbers)
    const savedNumbers = (await callContacts(conn, r)).filter((c) => String(c.phone || "").trim()).length;
    const noNumber = body?.reason === "REQUEST" || (r.status !== "WRONG_NUMBER" && !Number(savedNumbers));
    if (!noNumber && r.status !== "WRONG_NUMBER") throw new HttpError(400, "Ask for the right number after a call reaches a wrong number");
    if (r.status === "DONE") throw new HttpError(400, "This call is already completed");
    const [[open]] = await conn.query("SELECT id FROM feedback_number_requests WHERE request_id = ? AND status = 'OPEN'", [r.id]);
    if (open) throw new HttpError(409, "A request for the number is already waiting for the service coordinator");

    // The wrong number: the contact given, else the last number called. None for a "no number" request.
    let wrong = null;
    if (noNumber) {
      wrong = null;
    } else if (body?.contact_id) {
      const c = await callContact(conn, r, String(body.contact_id));
      wrong = { contact_id: c.id, name: c.name, phone: c.phone };
    } else {
      [[wrong]] = await conn.query(
        "SELECT contact_id, contact_name AS name, phone FROM feedback_call_attempts WHERE request_id = ? AND outcome = 'WRONG_NUMBER' ORDER BY called_at DESC, id DESC LIMIT 1",
        [r.id]
      );
    }
    const note = text(body?.note, "note", 500);
    const id = crypto.randomUUID();
    await conn.query(
      `INSERT INTO feedback_number_requests (id, request_id, company_id, site_id, group_id, contact_id, wrong_name, wrong_phone, note, requested_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, r.id, r.company_id, r.site_id, r.site_id ? null : r.group_id, wrong?.contact_id || null, wrong?.name || null, wrong?.phone || null, note, req.user.id]
    );
    await addHistory(conn, {
      requestId: r.id, event: "NUMBER_REQUESTED",
      note: noNumber
        ? `Asked the service coordinator for a number${Number(savedNumbers) ? "" : ` - no number saved for the ${r.site_id ? "site" : "group head"}`}${note ? ` - ${note}` : ""}`
        : `Asked the service coordinator for the right number${wrong?.phone ? ` (wrong: ${[wrong.name, wrong.phone].filter(Boolean).join(", ")})` : ""}${note ? ` - ${note}` : ""}`,
      userId: req.user.id,
    });
    return id;
  });
}

// POST /number-requests/:id/resolve - Body: { name, phone, note? }. A handler saves the right number
// as a new contact of the site (shown under the old one, marked New on the call); the call goes back
// to TO_CALL with a call-back due now.
async function resolveNumberRequest(req, id, body) {
  if (!isHandler(req)) throw new HttpError(403, "Only the service coordinator can add the right number");
  return inTransaction(async (conn) => {
    const [[q]] = await conn.query("SELECT * FROM feedback_number_requests WHERE id = ? FOR UPDATE", [id]);
    if (!q) throw new HttpError(404, "Request not found");
    if (q.status !== "OPEN") throw new HttpError(409, q.status === "DONE" ? "The right number is already added" : "The collector cancelled this request");
    const name = text(body?.name, "name", 150);
    if (!name) throw new HttpError(400, "Enter the name of the person at the right number");
    const phone = tenDigitPhone(body?.phone);
    const note = text(body?.note, "note", 500);

    if (q.wrong_phone && String(q.wrong_phone).replace(/\D/g, "").slice(-10) === phone) {
      throw new HttpError(400, "That is the wrong number itself - enter the right one");
    }
    // the site's contact - or, for a group head call, the group head's
    const contactId = (await saveCallContact(conn, { site_id: q.site_id, group_id: q.group_id }, name, phone)).id;
    await conn.query(
      `UPDATE feedback_number_requests SET status = 'DONE', resolved_by = ?, resolved_at = NOW(), new_contact_id = ?, new_name = ?, new_phone = ?, resolve_note = ?
       WHERE id = ?`,
      [req.user.id, contactId, name, phone, note, q.id]
    );
    // Back on the collector's list: call the number now. A wrong-number call goes back to To call; a
    // "no number" one (still open, not answered...) keeps its status with a call-back due now.
    const [[call]] = await conn.query("SELECT status FROM feedback_requests WHERE id = ?", [q.request_id]);
    await conn.query(
      `UPDATE feedback_requests SET status = IF(status = 'WRONG_NUMBER', 'TO_CALL', status), next_call_at = NOW(), row_version = row_version + 1
       WHERE id = ? AND status <> 'DONE'`,
      [q.request_id]
    );
    await addHistory(conn, {
      requestId: q.request_id, event: "NUMBER_ADDED",
      from: call?.status === "WRONG_NUMBER" ? "WRONG_NUMBER" : null, to: call?.status === "WRONG_NUMBER" ? "TO_CALL" : null,
      note: `${q.wrong_phone ? "Right number" : "Number"} from the service coordinator: ${name}, ${phone}${note ? ` - ${note}` : ""}`,
      userId: req.user.id,
    });
    return q.id;
  });
}

// POST /number-requests/:id/cancel - the collector who sent it (e.g. found the number themselves).
async function cancelNumberRequest(req, id) {
  return inTransaction(async (conn) => {
    const [[q]] = await conn.query("SELECT id, request_id, status, requested_by FROM feedback_number_requests WHERE id = ? FOR UPDATE", [id]);
    if (!q) throw new HttpError(404, "Request not found");
    if (Number(q.requested_by) !== Number(req.user.id) && !hasAnyPerm(req, ["FEEDBACK_MANAGE"])) throw new HttpError(403, "Only the collector who sent it can cancel it");
    if (q.status !== "OPEN") throw new HttpError(409, "This request is not open");
    await conn.query("UPDATE feedback_number_requests SET status = 'CANCELLED', resolved_by = ?, resolved_at = NOW() WHERE id = ?", [req.user.id, q.id]);
    await addHistory(conn, { requestId: q.request_id, event: "NUMBER_REQUEST_CANCELLED", note: "Request for the right number cancelled", userId: req.user.id });
    return q.id;
  });
}

// Open requests: what a handler has to do (the number on Requests), or a collector's own waiting.
async function openNumberRequestCount(req) {
  const [[c]] = await pool.query(
    `SELECT COUNT(*) AS n FROM feedback_number_requests WHERE status = 'OPEN' ${isHandler(req) ? "" : "AND requested_by = ?"}`,
    isHandler(req) ? [] : [req.user.id]
  );
  return Number(c.n);
}

module.exports = {
  HANDLERS, listNumberRequests, callNumberRequests, sendNumberRequest, resolveNumberRequest, cancelNumberRequest, openNumberRequestCount,
};
