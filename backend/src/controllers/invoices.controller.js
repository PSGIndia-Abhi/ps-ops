const { pool } = require("../../db");
const { v4: uuid } = require("uuid");
const { liveSite } = require("../utils/softDeleted");
const { insertInvoiceTds } = require("../services/Tds.service");
const { syncInvoiceStatusesSafely } = require("../services/InvoiceStatus.service");
const { logAudit, diff } = require("../services/Audit.service");

function withStatus(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// An invoice issued from Billing (Invoice Generation) has its amount and date printed on the issued
// invoice, so they are changed there (cancel + issue again), not here. Returns the billing invoice
// behind this receivable, or null. Before the Billing tables exist (migration not run) it is null.
async function issuedFromBilling(connection, invoiceId) {
  try {
    const [[row]] = await connection.query(
      "SELECT invoice_number FROM billing_invoices WHERE receivable_invoice_id = ? AND status = 'ISSUED'",
      [invoiceId]
    );
    return row || null;
  } catch (err) {
    if (err.code === "ER_NO_SUCH_TABLE" || err.code === "ER_BAD_FIELD_ERROR") return null;
    throw err;
  }
}

/** A DATE value (Date or string) as "YYYY-MM-DD" for comparing. */
function dateKey(value) {
  if (!value) return "";
  if (value instanceof Date) {
    const p = (n) => String(n).padStart(2, "0");
    return `${value.getFullYear()}-${p(value.getMonth() + 1)}-${p(value.getDate())}`;
  }
  return String(value).slice(0, 10);
}

async function getUserBranchId(connection, userId) {
  const [[row]] = await connection.query("SELECT branch_id FROM users WHERE id = ?", [userId]);
  return row?.branch_id || null;
}

// contacts.company_id actually stores a sites.id (legacy naming) — bridge through
// sites to reach the real companies.id that invoices.customer_id references.
async function getClientCompanyId(connection, userId) {
  const [[row]] = await connection.query(
    `SELECT s.company_id AS company_id
     FROM users u
     JOIN contacts c ON c.id = u.contact_id
     JOIN sites s ON s.is_active = 1 AND s.id = c.company_id
     WHERE u.id = ?`,
    [userId]
  );
  return row?.company_id || null;
}

// Whether an invoice belongs to the given branch: through its site. An invoice without a
// site (imported files no longer carry one) belongs to no branch, so every branch sees it.
async function invoiceInBranch(connection, invoice, branchId) {
  if (!branchId) return false;
  if (!invoice.site_id) return true;
  const [[site]] = await connection.query("SELECT branch_id FROM sites WHERE id = ?", [invoice.site_id]);
  return Boolean(site && site.branch_id === branchId);
}

function computeInvoiceView(row) {
  const isOverdue =
    row.status !== "PAID" &&
    row.status !== "CANCELLED" &&
    Number(row.pending_amount) > 0 && // a ₹0 invoice has nothing to be late with
    row.due_date &&
    new Date(row.due_date) < new Date(new Date().toDateString());
  return { ...row, display_status: isOverdue ? "OVERDUE" : row.status };
}

async function listInvoices(req, res) {
  const { role, id: userId } = req.user;
  const connection = await pool.getConnection();
  try {
    let where = "";
    let params = [];

    if (role === "client") {
      const companyId = await getClientCompanyId(connection, userId);
      if (!companyId) return res.status(403).json({ error: "Client company not found" });
      where = "WHERE i.customer_id = ?";
      params = [companyId];
    } else if (role !== "admin") {
      const branchId = await getUserBranchId(connection, userId);
      if (!branchId) return res.status(403).json({ error: "Branch not assigned" });
      // An invoice with a site: only that site's branch. Without a site (imported): everyone.
      where = "WHERE (s.branch_id = ? OR i.site_id IS NULL)";
      params = [branchId];
    }
    // Invoices of a deleted outlet are hidden (deleted customers: the JOIN below).
    where = `${where ? `${where} AND` : "WHERE"} ${liveSite("i.site_id")}`;

    const [rows] = await connection.query(
      `SELECT i.*, COALESCE(co.display_name, co.name) AS customer_name, co.code AS customer_code, s.name AS site_name,
              (SELECT MAX(p.payment_date) FROM payment_allocations pa
                 JOIN payments p ON p.id = pa.payment_id AND p.status = 'POSTED'
                WHERE pa.invoice_id = i.id) AS last_payment_date,
              t.tds_applicable, t.tds_rate, t.tds_basis, t.expected_tds, t.deducted_tds, t.pending_tds, t.status AS tds_status,
              -- Group: the customer's own group, else the group of the company the site belongs to.
              COALESCE(g.name, sg.name) AS group_name
       FROM invoices i
       JOIN companies co ON co.is_active = 1 AND co.id = i.customer_id
       LEFT JOIN sites s ON s.id = i.site_id
       LEFT JOIN invoice_tds t ON t.invoice_id = i.id
       LEFT JOIN group_name g ON g.id = co.group_id
       LEFT JOIN companies sco ON sco.id = s.company_id
       LEFT JOIN group_name sg ON sg.id = sco.group_id
       ${where}
       ORDER BY i.invoice_date DESC, i.created_at DESC`,
      params
    );

    res.json(rows.map(computeInvoiceView));
  } catch (err) {
    console.error("Failed to list invoices:", err);
    res.status(500).json({ error: "Failed to load invoices" });
  } finally {
    connection.release();
  }
}

async function getInvoice(req, res) {
  const { role, id: userId } = req.user;
  const { id } = req.params;
  const connection = await pool.getConnection();
  try {
    const [[invoice]] = await connection.query(
      `SELECT i.*, COALESCE(co.display_name, co.name) AS customer_name, co.code AS customer_code, s.name AS site_name
       FROM invoices i
       JOIN companies co ON co.is_active = 1 AND co.id = i.customer_id
       LEFT JOIN sites s ON s.id = i.site_id
       WHERE i.id = ? AND ${liveSite("i.site_id")}`,
      [id]
    );
    if (!invoice) return res.status(404).json({ error: "Invoice not found" });

    if (role === "client") {
      const companyId = await getClientCompanyId(connection, userId);
      if (!companyId || invoice.customer_id !== companyId) {
        return res.status(404).json({ error: "Invoice not found" });
      }
    } else if (role !== "admin") {
      const branchId = await getUserBranchId(connection, userId);
      if (!(await invoiceInBranch(connection, invoice, branchId))) return res.status(404).json({ error: "Invoice not found" });
    }

    const [allocations] = await connection.query(
      `SELECT pa.*, p.payment_number, p.payment_date, p.payment_mode, p.reference_number, u.name AS received_by
       FROM payment_allocations pa
       JOIN payments p ON p.id = pa.payment_id
       LEFT JOIN users u ON u.id = p.created_by
       WHERE pa.invoice_id = ?
       ORDER BY p.payment_date DESC`,
      [id]
    );

    const [[tds]] = await connection.query("SELECT * FROM invoice_tds WHERE invoice_id = ?", [id]);
    const [tdsHistory] = await connection.query(
      `SELECT tt.id, tt.tds_type, tt.tds_rate, tt.tds_amount, tt.remarks, p.payment_number, p.payment_date
       FROM tds_transactions tt
       JOIN payments p ON p.id = tt.payment_id
       WHERE tt.invoice_id = ?
       ORDER BY p.payment_date DESC, tt.created_at DESC`,
      [id]
    );

    res.json({ ...computeInvoiceView(invoice), allocations, tds: tds || null, tds_history: tdsHistory });
  } catch (err) {
    console.error("Failed to get invoice:", err);
    res.status(500).json({ error: "Failed to load invoice" });
  } finally {
    connection.release();
  }
}

async function createInvoice(req, res) {
  const { role, id: userId } = req.user;
  const { customer_id, site_id, invoice_number, invoice_date, due_date, invoice_amount, remarks } = req.body;
  // Optional: the amount before GST, used when the customer's TDS is on the taxable value.
  const taxable_amount = req.body.taxable_amount == null || req.body.taxable_amount === "" ? null : Number(req.body.taxable_amount);

  if (!customer_id || !invoice_number || !invoice_date || !invoice_amount) {
    return res.status(400).json({ error: "customer_id, invoice_number, invoice_date and invoice_amount are required" });
  }
  if (Number(invoice_amount) <= 0) {
    return res.status(400).json({ error: "invoice_amount must be greater than 0" });
  }
  if (taxable_amount !== null && !(taxable_amount > 0 && taxable_amount <= Number(invoice_amount))) {
    return res.status(400).json({ error: "taxable_amount must be greater than 0 and not more than invoice_amount" });
  }

  const connection = await pool.getConnection();
  try {
    const [[customer]] = await connection.query("SELECT id, tds_applicable, tds_rate, tds_basis FROM companies WHERE id = ?", [customer_id]);
    if (!customer) throw withStatus("Invalid customer", 400);

    let resolvedSiteId = site_id || null;
    if (resolvedSiteId) {
      const [[site]] = await connection.query(
        "SELECT id, company_id, branch_id FROM sites WHERE id = ?",
        [resolvedSiteId]
      );
      if (!site || site.company_id !== customer_id) throw withStatus("Site does not belong to this customer", 400);
      if (role !== "admin") {
        const branchId = await getUserBranchId(connection, userId);
        if (!branchId || site.branch_id !== branchId) throw withStatus("Cannot create an invoice for another branch", 403);
      }
    } else if (role !== "admin") {
      throw withStatus("site_id is required", 400);
    }

    const id = uuid();
    await connection.beginTransaction();
    await connection.query(
      `INSERT INTO invoices
       (id, invoice_number, customer_id, site_id, invoice_date, due_date, invoice_amount, taxable_amount, pending_amount, status, remarks, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
      [id, invoice_number, customer_id, resolvedSiteId, invoice_date, due_date || null, invoice_amount, taxable_amount, invoice_amount, remarks || null, userId]
    );
    await insertInvoiceTds(connection, id, customer, invoice_amount, taxable_amount);
    await logAudit(connection, req, {
      module: "INVOICE",
      action: "INVOICE_CREATED",
      entity_type: "INVOICE",
      entity_id: id,
      entity_label: invoice_number,
      customer_id,
      summary: `Invoice ${invoice_number} created for ₹${Number(invoice_amount).toFixed(2)}`,
      details: {
        invoice_date,
        due_date: due_date || null,
        invoice_amount: Number(invoice_amount),
        site_id: resolvedSiteId,
        tds_rate: customer.tds_applicable ? Number(customer.tds_rate) : null,
        tds_basis: customer.tds_applicable ? customer.tds_basis : null,
        taxable_amount,
      },
    });
    await connection.commit();
    await syncInvoiceStatusesSafely();

    res.json({ success: true, id });
  } catch (err) {
    await connection.rollback().catch(() => {});
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "An invoice with this number already exists for this customer" });
    }
    console.error("Failed to create invoice:", err);
    res.status(err.status || 500).json({ error: err.message || "Failed to create invoice" });
  } finally {
    connection.release();
  }
}

async function updateInvoice(req, res) {
  const { role, id: userId } = req.user;
  const { id } = req.params;
  const { invoice_date, due_date, invoice_amount, remarks } = req.body;

  const connection = await pool.getConnection();
  try {
    const [[invoice]] = await connection.query("SELECT * FROM invoices WHERE id = ?", [id]);
    if (!invoice) return res.status(404).json({ error: "Invoice not found" });
    if (invoice.status === "CANCELLED") return res.status(400).json({ error: "Cannot edit a cancelled invoice" });

    if (role !== "admin") {
      const branchId = await getUserBranchId(connection, userId);
      if (!(await invoiceInBranch(connection, invoice, branchId))) return res.status(403).json({ error: "Forbidden" });
    }

    const billing = await issuedFromBilling(connection, id);
    if (billing) {
      const amountChanged = invoice_amount !== undefined && Number(invoice_amount) !== Number(invoice.invoice_amount);
      const dateChanged = Boolean(invoice_date) && dateKey(invoice_date) !== dateKey(invoice.invoice_date);
      if (amountChanged || dateChanged) {
        return res.status(400).json({
          error: `${invoice.invoice_number} was issued from Billing, so its amount and invoice date cannot be changed here. ` +
            "Cancel it in Billing > Issued Invoices and issue a corrected one. The due date and remarks can still be changed here.",
        });
      }
    }

    const newAmount = invoice_amount !== undefined ? Number(invoice_amount) : Number(invoice.invoice_amount);
    if (newAmount <= 0) return res.status(400).json({ error: "invoice_amount must be greater than 0" });
    if (newAmount < Number(invoice.paid_amount)) {
      return res.status(400).json({ error: "invoice_amount cannot be less than the amount already paid" });
    }
    const newPending = newAmount - Number(invoice.paid_amount);
    const newStatus = newPending <= 0 ? "PAID" : Number(invoice.paid_amount) > 0 ? "PARTIAL" : "PENDING";

    const after = {
      invoice_date: invoice_date || invoice.invoice_date,
      due_date: due_date !== undefined ? due_date : invoice.due_date,
      invoice_amount: newAmount,
      pending_amount: newPending,
      status: newStatus,
      remarks: remarks !== undefined ? remarks : invoice.remarks,
    };

    await connection.beginTransaction();
    await connection.query(
      `UPDATE invoices
       SET invoice_date = ?, due_date = ?, invoice_amount = ?, pending_amount = ?, status = ?, remarks = ?, updated_by = ?
       WHERE id = ?`,
      [after.invoice_date, after.due_date, after.invoice_amount, after.pending_amount, after.status, after.remarks, userId, id]
    );
    const changes = diff(invoice, after, ["invoice_date", "due_date", "invoice_amount", "pending_amount", "status", "remarks"]);
    if (changes.length) {
      await logAudit(connection, req, {
        module: "INVOICE",
        action: "INVOICE_EDITED",
        entity_type: "INVOICE",
        entity_id: id,
        entity_label: invoice.invoice_number,
        customer_id: invoice.customer_id,
        summary: `Invoice ${invoice.invoice_number} edited: ${changes.map((c) => c.field.replace(/_/g, " ")).join(", ")}`,
        changes,
      });
    }
    await connection.commit();
    await syncInvoiceStatusesSafely(); // the due date may have moved, so re-check the stored status

    res.json({ success: true });
  } catch (err) {
    await connection.rollback().catch(() => {});
    console.error("Failed to update invoice:", err);
    res.status(500).json({ error: "Failed to update invoice" });
  } finally {
    connection.release();
  }
}

async function cancelInvoice(req, res) {
  const { role, id: userId } = req.user;
  const { id } = req.params;

  const connection = await pool.getConnection();
  try {
    const [[invoice]] = await connection.query("SELECT * FROM invoices WHERE id = ?", [id]);
    if (!invoice) return res.status(404).json({ error: "Invoice not found" });
    if (invoice.status === "CANCELLED") return res.status(400).json({ error: "Invoice is already cancelled" });
    if (Number(invoice.paid_amount) > 0) {
      return res.status(400).json({ error: "Cannot cancel an invoice that already has payments allocated to it" });
    }

    if (role !== "admin") {
      const branchId = await getUserBranchId(connection, userId);
      if (!(await invoiceInBranch(connection, invoice, branchId))) return res.status(403).json({ error: "Forbidden" });
    }

    if (await issuedFromBilling(connection, id)) {
      return res.status(400).json({
        error: `${invoice.invoice_number} was issued from Billing. Cancel it in Billing > Issued Invoices - that also cancels it here.`,
      });
    }

    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    await connection.beginTransaction();
    await connection.query("UPDATE invoices SET status = 'CANCELLED', updated_by = ? WHERE id = ?", [userId, id]);
    await logAudit(connection, req, {
      module: "INVOICE",
      action: "INVOICE_CANCELLED",
      entity_type: "INVOICE",
      entity_id: id,
      entity_label: invoice.invoice_number,
      customer_id: invoice.customer_id,
      summary: `Invoice ${invoice.invoice_number} cancelled (₹${Number(invoice.invoice_amount).toFixed(2)})`,
      changes: [{ field: "status", from: invoice.status, to: "CANCELLED" }],
      reason: reason || null,
    });
    await connection.commit();

    res.json({ success: true });
  } catch (err) {
    await connection.rollback().catch(() => {});
    console.error("Failed to cancel invoice:", err);
    res.status(500).json({ error: "Failed to cancel invoice" });
  } finally {
    connection.release();
  }
}

module.exports = { listInvoices, getInvoice, createInvoice, updateInvoice, cancelInvoice };
