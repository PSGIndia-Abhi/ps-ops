// Invoice return copies (/api/return-copies) - phase 1, optional.
//
//   POST /                         upload one copy for 1-20 invoices of one customer
//                                  (multipart: invoice_ids JSON array, received_on, note, photos x1-3)   CREATE_PAYMENT
//   GET  /status?invoice_ids=a,b   added / not added for up to 500 invoices; with &at=<ISO date-time>
//                                  it answers for that moment (e.g. when a payment was recorded)           VIEW_INVOICE
//   GET  /?customer_id= | ?invoice_id=   active copies with photos and invoices, newest first           VIEW_INVOICE
//   GET  /files/:fileId            stream one photo                                                         VIEW_INVOICE
//   GET  /:id                      one copy, including removed ones, with history                           VIEW_INVOICE
//   POST /:id/remove               hide a wrong upload ({ reason })        UPDATE_INVOICE, or the uploader on the same day
//
// Errors: { error, code } (+ invoices for ALREADY_ADDED). Rules and helpers: services/returnCopies.service.js.
// The payment API is not touched: the screen uploads the copy first, then saves the payment as today.

const express = require("express");
const crypto = require("crypto");
const multer = require("multer");
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const PERMISSIONS = require("../access/permissions");
const rc = require("../services/returnCopies.service");

const router = express.Router();
const { RcError } = rc;
const VIEW = PERMISSIONS.VIEW_INVOICE;

router.use(auth);

// ---------- upload parsing ----------

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: rc.MAX_FILE_BYTES, files: rc.MAX_PHOTOS, fields: 10 },
});

// multer errors -> the documented codes.
function acceptPhotos(req, res, next) {
  upload.array("photos", rc.MAX_PHOTOS)(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "Each photo must be 10 MB or less", code: "FILE_TOO_LARGE" });
    }
    if (err.code === "LIMIT_FILE_COUNT" || (err.code === "LIMIT_UNEXPECTED_FILE" && err.field === "photos")) {
      return res.status(400).json({ error: `Up to ${rc.MAX_PHOTOS} photos per return copy`, code: "TOO_MANY_PHOTOS" });
    }
    return res.status(400).json({ error: "Send the photos in the 'photos' field", code: "BAD_REQUEST" });
  });
}

// ---------- POST / (upload) ----------

router.post("/", rc.need(PERMISSIONS.CREATE_PAYMENT), acceptPhotos, async (req, res) => {
  let stored = [];
  try {
    if (!req.user.id) throw new RcError(403, "FORBIDDEN", "You do not have access to this");
    // Fields, then files.
    const invoiceIds = rc.parseInvoiceIds(req.body.invoice_ids);
    const receivedOn = rc.parseReceivedOn(req.body.received_on);
    const note = rc.parseNote(req.body.note);
    const photos = await rc.checkPhotos(req.files);

    // Invoices exist, one customer, none cancelled; branch rule; none already has a copy.
    let customerId;
    const conn = await pool.getConnection();
    try {
      const [invoices] = await conn.query(
        "SELECT id, invoice_number, customer_id, status FROM invoices WHERE id IN (?)",
        [invoiceIds]
      );
      if (invoices.length !== invoiceIds.length) throw new RcError(404, "NOT_FOUND", "One or more invoices were not found");
      const customers = new Set(invoices.map((i) => i.customer_id));
      if (customers.size > 1) throw new RcError(400, "MIXED_CUSTOMERS", "All invoices in one return copy must belong to the same customer");
      const cancelled = invoices.filter((i) => i.status === "CANCELLED");
      if (cancelled.length) {
        throw new RcError(400, "INVOICE_CANCELLED", `Cancelled invoice: ${cancelled.map((i) => i.invoice_number).join(", ")}`);
      }
      [customerId] = [...customers];
      if (!(await rc.canSeeCustomer(conn, req, customerId))) {
        throw new RcError(403, "FORBIDDEN", "You cannot add a return copy for another branch's customer");
      }
      const [taken] = await conn.query(
        `SELECT i.id, i.invoice_number FROM invoice_return_copy_invoices l
           JOIN invoices i ON i.id = l.active_invoice_id
          WHERE l.active_invoice_id IN (?)`,
        [invoiceIds]
      );
      if (taken.length) {
        throw new RcError(409, "ALREADY_ADDED", `A return copy is already added for ${taken.map((i) => i.invoice_number).join(", ")}`, {
          invoices: taken.map((i) => ({ id: i.id, invoice_number: i.invoice_number })),
        });
      }
    } finally {
      conn.release();
    }

    // Store the files, then insert every row in one transaction (files are deleted if it fails).
    stored = await rc.storePhotos(photos, customerId);
    const copyId = crypto.randomUUID();
    const now = rc.istDateTime();
    try {
      await rc.inTransaction(async (tx) => {
        await tx.query(
          `INSERT INTO invoice_return_copies (id, customer_id, received_on, note, status, uploaded_by, created_at)
           VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)`,
          [copyId, customerId, receivedOn, note, req.user.id, now]
        );
        let order = 1;
        for (const p of stored) {
          await tx.query(
            `INSERT INTO invoice_return_copy_files (id, return_copy_id, object_key, file_name, file_type, size_bytes, sort_order, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [p.id, copyId, p.key, p.fileName, p.mime, p.size, order, now]
          );
          order += 1;
        }
        await tx.query(
          "INSERT INTO invoice_return_copy_invoices (return_copy_id, invoice_id, active_invoice_id) VALUES ?",
          [invoiceIds.map((id) => [copyId, id, id])]
        );
        await rc.addHistory(tx, copyId, "UPLOADED", req.user.id);
      });
    } catch (err) {
      await rc.removeObjects(stored.map((p) => p.key));
      stored = [];
      // Another copy became active for one of the invoices meanwhile.
      if (err && err.code === "ER_DUP_ENTRY") {
        const [taken] = await pool.query(
          `SELECT i.id, i.invoice_number FROM invoice_return_copy_invoices l
             JOIN invoices i ON i.id = l.active_invoice_id
            WHERE l.active_invoice_id IN (?)`,
          [invoiceIds]
        );
        throw new RcError(409, "ALREADY_ADDED", "A return copy was just added for one of these invoices", {
          invoices: taken.map((i) => ({ id: i.id, invoice_number: i.invoice_number })),
        });
      }
      throw err;
    }

    const [copy] = await rc.loadCopies(pool, [copyId]);
    return res.status(201).json({ return_copy: copy });
  } catch (err) {
    return rc.sendError(res, err, "save the return copy");
  }
});

// ---------- GET /status ----------

router.get("/status", rc.need(VIEW), async (req, res) => {
  try {
    const ids = [...new Set(String(req.query.invoice_ids || "").split(",").map((s) => s.trim()).filter(Boolean))];
    if (ids.length > rc.MAX_STATUS_IDS) {
      throw new RcError(400, "TOO_MANY_INVOICES", `Ask for up to ${rc.MAX_STATUS_IDS} invoices at a time`);
    }
    const at = rc.parseAt(req.query.at);
    const status = {};
    for (const id of ids) status[id] = { added: false, return_copy_id: null, received_on: null, required: false };
    if (!ids.length) return res.json({ status });

    const conn = await pool.getConnection();
    try {
      const visible = await rc.visibleInvoiceSql(conn, req);
      // Now: the active copy. At a moment: the copy that was active then (uploaded by then, not yet removed).
      const when = at
        ? "rc.created_at <= ? AND (rc.removed_at IS NULL OR rc.removed_at > ?)"
        : "l.active_invoice_id IS NOT NULL";
      const [rows] = await conn.query(
        `SELECT l.invoice_id, rc.id AS return_copy_id, DATE_FORMAT(rc.received_on, '%Y-%m-%d') AS received_on
           FROM invoice_return_copy_invoices l
           JOIN invoice_return_copies rc ON rc.id = l.return_copy_id
           JOIN invoices i ON i.id = l.invoice_id
          WHERE l.invoice_id IN (?) AND ${when} AND ${visible.sql}
          ORDER BY rc.created_at`,
        [ids, ...(at ? [at, at] : []), ...visible.params]
      );
      for (const r of rows) {
        status[r.invoice_id] = { added: true, return_copy_id: r.return_copy_id, received_on: r.received_on, required: false };
      }
    } finally {
      conn.release();
    }
    return res.json({ status });
  } catch (err) {
    return rc.sendError(res, err, "load return copy status");
  }
});

// ---------- GET / (list for a customer or an invoice) ----------

router.get("/", rc.need(VIEW), async (req, res) => {
  try {
    const customerId = String(req.query.customer_id || "").trim();
    const invoiceId = String(req.query.invoice_id || "").trim();
    if (!customerId && !invoiceId) throw new RcError(400, "BAD_REQUEST", "Give customer_id or invoice_id");

    const conn = await pool.getConnection();
    try {
      let ids;
      if (invoiceId) {
        const [[inv]] = await conn.query("SELECT id, customer_id FROM invoices WHERE id = ?", [invoiceId]);
        if (!inv) throw new RcError(404, "NOT_FOUND", "Invoice not found");
        if (!(await rc.canSeeCustomer(conn, req, inv.customer_id))) throw new RcError(403, "FORBIDDEN", "You do not have access to this customer");
        const [rows] = await conn.query(
          `SELECT rc.id FROM invoice_return_copy_invoices l
             JOIN invoice_return_copies rc ON rc.id = l.return_copy_id
            WHERE l.active_invoice_id = ?`,
          [invoiceId]
        );
        ids = rows.map((r) => r.id);
      } else {
        if (!(await rc.canSeeCustomer(conn, req, customerId))) throw new RcError(403, "FORBIDDEN", "You do not have access to this customer");
        const [rows] = await conn.query(
          `SELECT id FROM invoice_return_copies WHERE customer_id = ? AND status = 'ACTIVE' ORDER BY created_at DESC, id`,
          [customerId]
        );
        ids = rows.map((r) => r.id);
      }
      const copies = await rc.loadCopies(conn, ids);
      return res.json({ return_copies: copies });
    } finally {
      conn.release();
    }
  } catch (err) {
    return rc.sendError(res, err, "load return copies");
  }
});

// ---------- GET /files/:fileId ----------

router.get("/files/:fileId", rc.need(VIEW), async (req, res) => {
  try {
    const conn = await pool.getConnection();
    let file;
    try {
      [[file]] = await conn.query(
        `SELECT f.object_key, f.file_name, f.file_type, rc.customer_id
           FROM invoice_return_copy_files f
           JOIN invoice_return_copies rc ON rc.id = f.return_copy_id
          WHERE f.id = ?`,
        [req.params.fileId]
      );
      if (!file || !(await rc.canSeeCustomer(conn, req, file.customer_id))) throw new RcError(404, "NOT_FOUND", "Photo not found");
    } finally {
      conn.release();
    }
    return await rc.streamPhoto(res, file);
  } catch (err) {
    if (res.headersSent) return undefined;
    return rc.sendError(res, err, "load the photo");
  }
});

// ---------- GET /:id ----------

router.get("/:id", rc.need(VIEW), async (req, res) => {
  try {
    const conn = await pool.getConnection();
    try {
      const [[row]] = await conn.query("SELECT id, customer_id FROM invoice_return_copies WHERE id = ?", [req.params.id]);
      if (!row || !(await rc.canSeeCustomer(conn, req, row.customer_id))) throw new RcError(404, "NOT_FOUND", "Return copy not found");
      const [copy] = await rc.loadCopies(conn, [row.id], { detail: true });
      return res.json({ return_copy: copy });
    } finally {
      conn.release();
    }
  } catch (err) {
    return rc.sendError(res, err, "load the return copy");
  }
});

// ---------- POST /:id/remove ----------

router.post("/:id/remove", async (req, res) => {
  try {
    const conn = await pool.getConnection();
    let row;
    try {
      [[row]] = await conn.query(
        `SELECT id, customer_id, status, uploaded_by, DATE_FORMAT(created_at, '%Y-%m-%d') AS created_day
           FROM invoice_return_copies WHERE id = ?`,
        [req.params.id]
      );
      const canView = rc.can(req, VIEW) || rc.can(req, PERMISSIONS.CREATE_PAYMENT);
      if (!row || !canView || !(await rc.canSeeCustomer(conn, req, row.customer_id))) {
        throw new RcError(404, "NOT_FOUND", "Return copy not found");
      }
    } finally {
      conn.release();
    }
    if (row.status === "REMOVED") throw new RcError(409, "ALREADY_REMOVED", "This return copy is already removed");
    const ownSameDay = !!req.user.id && Number(row.uploaded_by) === Number(req.user.id) && row.created_day === rc.istToday();
    if (!ownSameDay && !rc.can(req, PERMISSIONS.UPDATE_INVOICE)) {
      throw new RcError(403, "FORBIDDEN", "Only the uploader on the same day, or someone who can edit invoices, can remove this");
    }
    const reason = rc.parseReason(req.body?.reason);

    await rc.inTransaction(async (tx) => {
      const [result] = await tx.query(
        `UPDATE invoice_return_copies SET status = 'REMOVED', removed_reason = ?, removed_by = ?, removed_at = ?
          WHERE id = ? AND status = 'ACTIVE'`,
        [reason, req.user.id || null, rc.istDateTime(), row.id]
      );
      if (!result.affectedRows) throw new RcError(409, "ALREADY_REMOVED", "This return copy is already removed");
      await tx.query("UPDATE invoice_return_copy_invoices SET active_invoice_id = NULL WHERE return_copy_id = ?", [row.id]);
      await rc.addHistory(tx, row.id, "REMOVED", req.user.id, reason);
    });
    return res.json({ id: row.id, status: "REMOVED" });
  } catch (err) {
    return rc.sendError(res, err, "remove the return copy");
  }
});

module.exports = router;
