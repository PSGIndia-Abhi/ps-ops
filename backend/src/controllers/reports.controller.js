// Accountant Panel > Reports: the Collection Report and its monthly targets.
//
// The report page builds most of its numbers from the same /api/invoices and /api/payments
// lists the Dashboard uses (so both always agree, including the Pest Control / Deep Clean
// switch). This controller only adds what those lists do not carry:
//   GET  /api/reports/collection   which invoices each payment in the dates paid, invoices
//                                  added in the dates (Excel import or manual), import files
//   GET  /api/reports/executives   the Collection Executives (target owners, filter list)
//   GET  /api/reports/targets      monthly targets
//   PUT  /api/reports/targets      set / change / clear one month's target
//
// Branch rules are the same as payments.controller.js: admin sees everything; anyone else
// sees the customers of their branch plus customers with an imported invoice without a site.

const { pool } = require("../../db");
const { liveSite, liveCustomer } = require("../utils/softDeleted");
const { logAudit } = require("../services/Audit.service");

const COLLECTION_ROLE = "Collection Executive";
const BUSINESSES = ["PEST", "DEEP"];

const isYmd = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime());
const isMonth = (v) => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

async function getUserBranchId(connection, userId) {
  const [[row]] = await connection.query("SELECT branch_id FROM users WHERE id = ?", [userId]);
  return row?.branch_id || null;
}

// SQL condition (and its params) limiting rows to the customers the user may see.
// `customerCol` is the column holding the customer (companies.id).
async function customerScope(connection, user, customerCol) {
  if (user.role === "admin") return { sql: "1=1", params: [] };
  const branchId = await getUserBranchId(connection, user.id);
  if (!branchId) return null;
  return {
    sql: `(EXISTS (SELECT 1 FROM sites s WHERE s.is_active = 1 AND s.company_id = ${customerCol} AND s.branch_id = ?)
           OR EXISTS (SELECT 1 FROM invoices ni WHERE ni.customer_id = ${customerCol} AND ni.site_id IS NULL))`,
    params: [branchId],
  };
}

// The Collection Executives the user may see: all for admin, their own branch otherwise.
async function listExecutiveRows(connection, user) {
  let where = "r.name = ?";
  const params = [COLLECTION_ROLE];
  if (user.role !== "admin") {
    const branchId = await getUserBranchId(connection, user.id);
    if (!branchId) return [];
    where += " AND u.branch_id = ?";
    params.push(branchId);
  }
  const [rows] = await connection.query(
    `SELECT u.id, u.name FROM users u JOIN roles r ON r.id = u.role_id WHERE ${where} ORDER BY u.name`,
    params
  );
  return rows;
}

// GET /api/reports/collection?from=YYYY-MM-DD&to=YYYY-MM-DD
async function getCollectionDetails(req, res) {
  const { from, to } = req.query;
  if (!isYmd(from) || !isYmd(to) || from > to) {
    return res.status(400).json({ error: "from and to must be dates (YYYY-MM-DD), from not after to" });
  }
  const connection = await pool.getConnection();
  try {
    const payScope = await customerScope(connection, req.user, "p.customer_id");
    const invScope = await customerScope(connection, req.user, "i.customer_id");
    if (!payScope || !invScope) return res.status(403).json({ error: "Branch not assigned" });

    // Every invoice each posted payment in the dates paid (cash + TDS), with the invoice's due date,
    // so the page can tell which age bucket the money came from.
    const [allocations] = await connection.query(
      `SELECT pa.payment_id, pa.invoice_id, pa.allocated_amount, pa.tds_amount,
              i.invoice_number, DATE_FORMAT(i.due_date, '%Y-%m-%d') AS due_date,
              DATE_FORMAT(p.payment_date, '%Y-%m-%d') AS payment_date
       FROM payment_allocations pa
       JOIN payments p ON p.id = pa.payment_id AND p.status = 'POSTED'
       JOIN invoices i ON i.id = pa.invoice_id
       WHERE p.payment_date BETWEEN ? AND ? AND ${payScope.sql}`,
      [from, to, ...payScope.params]
    );

    // Invoices added in the dates; import_id is set when the invoice came from an Excel/CSV file.
    const [invoicesAdded] = await connection.query(
      `SELECT i.id, DATE_FORMAT(i.created_at, '%Y-%m-%d') AS created_date, i.created_by, u.name AS created_by_name,
              (SELECT r.import_id FROM invoice_import_rows r WHERE r.created_invoice_id = i.id LIMIT 1) AS import_id
       FROM invoices i
       LEFT JOIN users u ON u.id = i.created_by
       WHERE ${liveCustomer("i.customer_id")} AND ${liveSite("i.site_id")} AND (i.created_at >= ? AND i.created_at < DATE_ADD(?, INTERVAL 1 DAY) AND ${invScope.sql})`,
      [from, to, ...invScope.params]
    );

    // Import files uploaded in the dates. Admin sees every file; anyone else the files of their branch's users.
    let importWhere = "ii.created_at >= ? AND ii.created_at < DATE_ADD(?, INTERVAL 1 DAY)";
    const importParams = [from, to];
    if (req.user.role !== "admin") {
      importWhere += " AND u.branch_id = ?";
      importParams.push(await getUserBranchId(connection, req.user.id));
    }
    const [imports] = await connection.query(
      `SELECT ii.id, ii.file_name, ii.status, ii.total_rows, ii.valid_rows, ii.error_rows,
              DATE_FORMAT(ii.created_at, '%Y-%m-%d') AS created_date, ii.created_by, u.name AS created_by_name
       FROM invoice_imports ii
       LEFT JOIN users u ON u.id = ii.created_by
       WHERE ${importWhere}
       ORDER BY ii.created_at DESC`,
      importParams
    );

    // Outstanding "as on" the To date, for a past range (e.g. January): for every invoice dated on or
    // before it, what had been paid by then -- Record Payment allocations (cash + TDS) of posted payments
    // plus Billing module payments (cash + TDS) that are not deleted, each up to its own date.
    // pending on that day = invoice amount - paid (the page caps it at 0). Cancelled invoices stay out:
    // the day an invoice was cancelled is not stored. Only sent when To is before today.
    let paidAsOf = null;
    const todayYmd = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, server time
    if (to < todayYmd) {
      const paidSql = (withBilling) => `
        SELECT i.id AS invoice_id,
               COALESCE((SELECT SUM(pa.allocated_amount + pa.tds_amount)
                           FROM payment_allocations pa
                           JOIN payments p ON p.id = pa.payment_id AND p.status = 'POSTED'
                          WHERE pa.invoice_id = i.id AND p.payment_date <= ?), 0)
               ${withBilling ? `+ COALESCE((SELECT SUM(bp.amount + bp.tds_amount)
                           FROM billing_invoice_payments bp
                           JOIN billing_invoices bi ON bi.id = bp.billing_invoice_id
                          WHERE bi.receivable_invoice_id = i.id AND bp.deleted_at IS NULL AND bp.paid_on <= ?), 0)` : ""}
               AS paid
        FROM invoices i
        WHERE i.status <> 'CANCELLED' AND i.invoice_date <= ? AND ${invScope.sql}`;
      try {
        [paidAsOf] = await connection.query(paidSql(true), [to, to, to, ...invScope.params]);
      } catch (err) {
        // A database without the Billing module: Record Payment allocations only.
        if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
        [paidAsOf] = await connection.query(paidSql(false), [to, to, ...invScope.params]);
      }
    }

    res.json({ from, to, allocations, invoices_added: invoicesAdded, imports, paid_as_of: paidAsOf });
  } catch (err) {
    console.error("Failed to load collection report details:", err);
    res.status(500).json({ error: "Failed to load the collection report" });
  } finally {
    connection.release();
  }
}

// GET /api/reports/executives
async function listExecutives(req, res) {
  const connection = await pool.getConnection();
  try {
    res.json(await listExecutiveRows(connection, req.user));
  } catch (err) {
    console.error("Failed to list collection executives:", err);
    res.status(500).json({ error: "Failed to load the collection executives" });
  } finally {
    connection.release();
  }
}

// GET /api/reports/targets?from=YYYY-MM&to=YYYY-MM
async function listTargets(req, res) {
  const { from, to } = req.query;
  if (!isMonth(from) || !isMonth(to) || from > to) {
    return res.status(400).json({ error: "from and to must be months (YYYY-MM), from not after to" });
  }
  const connection = await pool.getConnection();
  try {
    const executives = await listExecutiveRows(connection, req.user);
    if (!executives.length) return res.json([]);
    const [rows] = await connection.query(
      `SELECT t.user_id, DATE_FORMAT(t.target_month, '%Y-%m') AS month, t.business, t.amount,
              ub.name AS updated_by_name, COALESCE(t.updated_at, t.created_at) AS updated_at
       FROM collection_targets t
       LEFT JOIN users ub ON ub.id = COALESCE(t.updated_by, t.created_by)
       WHERE t.target_month BETWEEN ? AND ? AND t.user_id IN (?)
       ORDER BY t.target_month, t.user_id`,
      [`${from}-01`, `${to}-01`, executives.map((e) => e.id)]
    );
    res.json(rows);
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") {
      return res.status(500).json({ error: "Targets are not set up yet: run backend/src/data/migrations/20261201_create_collection_targets.sql" });
    }
    console.error("Failed to list collection targets:", err);
    res.status(500).json({ error: "Failed to load the targets" });
  } finally {
    connection.release();
  }
}

// PUT /api/reports/targets  { user_id, month: "YYYY-MM", business: "PEST"|"DEEP", amount }
// An empty or 0 amount clears that month's target.
async function saveTarget(req, res) {
  const { user_id: userId, month, business, amount } = req.body || {};
  if (!isMonth(month)) return res.status(400).json({ error: "month must be YYYY-MM" });
  if (!BUSINESSES.includes(business)) return res.status(400).json({ error: "business must be PEST or DEEP" });
  const clearing = amount === null || amount === "" || Number(amount) === 0;
  const value = clearing ? 0 : Math.round(Number(amount) * 100) / 100;
  if (!clearing && (!Number.isFinite(value) || value < 0 || value > 1e12)) {
    return res.status(400).json({ error: "amount must be a positive number" });
  }

  const connection = await pool.getConnection();
  try {
    const executives = await listExecutiveRows(connection, req.user);
    const exec = executives.find((e) => String(e.id) === String(userId));
    if (!exec) return res.status(403).json({ error: "You can only set targets for the Collection Executives of your branch" });

    await connection.beginTransaction();
    const [[before]] = await connection.query(
      "SELECT id, amount FROM collection_targets WHERE user_id = ? AND target_month = ? AND business = ? FOR UPDATE",
      [exec.id, `${month}-01`, business]
    );
    const oldAmount = before ? Number(before.amount) : 0;
    if (oldAmount === value) {
      await connection.commit();
      return res.json({ success: true, unchanged: true });
    }

    if (clearing) {
      if (before) await connection.query("DELETE FROM collection_targets WHERE id = ?", [before.id]);
    } else if (before) {
      await connection.query("UPDATE collection_targets SET amount = ?, updated_by = ? WHERE id = ?", [value, req.user.id, before.id]);
    } else {
      await connection.query(
        `INSERT INTO collection_targets (user_id, target_month, business, amount, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [exec.id, `${month}-01`, business, value, req.user.id, req.user.id]
      );
    }

    const label = `${exec.name} - ${month} (${business === "DEEP" ? "Deep Clean" : "Pest Control"})`;
    await logAudit(connection, req, {
      module: "TARGET",
      action: clearing ? "TARGET_CLEARED" : before ? "TARGET_UPDATED" : "TARGET_SET",
      entity_type: "TARGET",
      entity_id: `${exec.id}:${month}:${business}`,
      entity_label: label,
      summary: clearing ? `Collection target cleared for ${label}` : `Collection target for ${label} set to ${value}`,
      changes: [{ field: "target_amount", from: before ? oldAmount : null, to: clearing ? null : value }],
    });
    await connection.commit();
    res.json({ success: true });
  } catch (err) {
    await connection.rollback().catch(() => {});
    if (err?.code === "ER_NO_SUCH_TABLE") {
      return res.status(500).json({ error: "Targets are not set up yet: run backend/src/data/migrations/20261201_create_collection_targets.sql" });
    }
    console.error("Failed to save collection target:", err);
    res.status(500).json({ error: "Failed to save the target" });
  } finally {
    connection.release();
  }
}

// GET /api/reports/month-end?from=YYYY-MM&to=YYYY-MM -- month-end snapshots (collection_month_end):
// outstanding, overdue and buckets as on each month's last day, per business. All customers.
async function listMonthEnd(req, res) {
  const { from, to } = req.query;
  if (!isMonth(from) || !isMonth(to) || from > to) {
    return res.status(400).json({ error: "from and to must be months (YYYY-MM), from not after to" });
  }
  try {
    const [rows] = await pool.query(
      `SELECT DATE_FORMAT(month, '%Y-%m') AS month, business, DATE_FORMAT(as_on, '%Y-%m-%d') AS as_on,
              outstanding, overdue, open_invoices, overdue_invoices, customers_with_dues, buckets, source,
              DATE_FORMAT(saved_at, '%Y-%m-%d %H:%i') AS saved_at
       FROM collection_month_end
       WHERE month BETWEEN ? AND ?
       ORDER BY month, business`,
      [`${from}-01`, `${to}-01`]
    );
    res.json(rows.map((r) => ({
      ...r,
      outstanding: Number(r.outstanding),
      overdue: Number(r.overdue),
      buckets: typeof r.buckets === "string" ? JSON.parse(r.buckets) : r.buckets,
    })));
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return res.json([]); // not set up yet: the report simply shows no snapshots
    console.error("Failed to list month-end snapshots:", err);
    res.status(500).json({ error: "Failed to load the month-end figures" });
  }
}

module.exports = { getCollectionDetails, listExecutives, listTargets, saveTarget, listMonthEnd };
