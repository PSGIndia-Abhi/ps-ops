// Group Management > Companies: where a company is used, merge a duplicate into the
// correct company, and delete an unused company for good.
//
// The linked tables are read from the database itself (foreign keys + column names), so a
// table added later is counted and moved too, and a table that is missing is skipped.

const { logAudit } = require("./Audit.service");

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, extra });

// These tables call the column company_id, but it holds a SITE id.
const SITE_TABLES = new Set(["contacts", "jobs", "bookings"]);
// History only: moved on a merge, but it does not make a company "used".
const NOT_USAGE = new Set(["audit_logs"]);
const CUSTOMER_FOLLOWUP = "PAYMENT_CUSTOMER"; // work_tasks.source_module when source_id is a company

// Table -> what the "Used in" column calls it. `detail` tables count only when the label's
// main table has nothing (so contract lines do not inflate the number of contracts).
const LABELS = {
  jobs: ["Jobs"],
  bookings: ["Bookings"],
  contacts: ["Contacts"],
  crm_leads: ["Leads"],
  crm_lead_conversions: ["Leads"],
  tenders: ["Tenders"],
  audits: ["Audits"],
  invoices: ["Invoices"],
  billing_invoices: ["Generated invoices"],
  billing_invoice_lines: ["Generated invoices", "detail"],
  invoice_import_rows: ["Invoice uploads"],
  invoice_return_copies: ["Return copies"],
  payments: ["Payments"],
  tds_transactions: ["TDS"],
  customer_payment_contacts: ["Collection contacts"],
  customer_pos: ["POs"],
  billing_contracts: ["Contracts"],
  billing_contract_companies: ["Contracts", "detail"],
  billing_contract_lines: ["Contracts", "detail"],
  billing_profiles: ["Billing profile"],
  billing_outlet_settings: ["Billing profile", "detail"],
  billing_late_alerts: ["Billing profile", "detail"],
  billing_service_plans: ["Service plans"],
  billing_service_plan_lines: ["Service plans", "detail"],
  billing_service_months: ["Service plans", "detail"],
  billing_sos: ["SOS"],
  billing_sos_lines: ["SOS", "detail"],
  billing_sos_files: ["SOS", "detail"],
  service_cards: ["Service cards"],
  feedback_requests: ["Feedback"],
  feedback_tickets: ["Feedback", "detail"],
  feedback_schedules: ["Feedback", "detail"],
  feedback_number_requests: ["Feedback", "detail"],
  brigade_booking_details: ["Brigade"],
  brigade_flat_requests: ["Brigade", "detail"],
  brigade_flats: ["Brigade", "detail"],
  brigade_prices: ["Brigade", "detail"],
  brigade_import_held: ["Brigade", "detail"],
  job_tickets: ["Tickets"],
  client_documents: ["Client documents"],
  client_document_sites: ["Client documents", "detail"],
  client_service_requests: ["Service requests"],
  work_tasks: ["Payment follow-ups"],
  work_task_series: ["Payment follow-ups", "detail"],
  user_scopes: ["Client logins"],
};
const LABEL_ORDER = ["Sites", ...new Set(Object.values(LABELS).map(([label]) => label))];

// Rows that cannot exist twice under one company / one site. If both sides have the same
// one, the merge stops instead of guessing which is right.
const COMPANY_CLASHES = [
  ["invoices", "customer_id", ["invoice_number"], "invoice number"],
  ["customer_pos", "company_id", ["po_number"], "PO number"],
  ["billing_service_plans", "company_id", [], "a service plan"],
  ["billing_service_months", "company_id", ["month", "sub_service"], "service count for"],
  ["billing_sos", "company_id", ["month"], "SOS for"],
  ["brigade_flats", "company_id", ["flat_number"], "Brigade flat"],
  ["brigade_prices", "company_id", ["bhk", "sub_service", "flat_key"], "Brigade price for"],
];
const SITE_CLASHES = [
  ["feedback_requests", "site_id", ["due_date"], "feedback call due"],
  ["service_cards", "site_id", ["technician_id", "period_month"], "service card for technician / month"],
];

/* ---------------- Linked columns ---------------- */

async function readLinks(db) {
  const [columns] = await db.query(
    `SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS c
       FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES tb ON tb.TABLE_SCHEMA = c.TABLE_SCHEMA AND tb.TABLE_NAME = c.TABLE_NAME
      WHERE c.TABLE_SCHEMA = DATABASE() AND tb.TABLE_TYPE = 'BASE TABLE'
        AND c.DATA_TYPE IN ('char', 'varchar')
        AND c.COLUMN_NAME REGEXP '(company|customer|site|contact)_id$'`
  );
  const [keys] = await db.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, REFERENCED_TABLE_NAME AS ref
       FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IN ('companies', 'sites', 'contacts')`
  );
  const [stamped] = await db.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND EXTRA LIKE '%on update CURRENT_TIMESTAMP%'`
  );
  const [tableRows] = await db.query(
    "SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'"
  );

  const links = { companies: [], sites: [], contacts: [] };
  const seen = new Set();
  const add = (kind, t, c) => {
    if (seen.has(`${t}.${c}`)) return;
    seen.add(`${t}.${c}`);
    links[kind].push({ t, c });
  };
  for (const k of keys) add(k.ref, k.t, k.c);
  for (const { t, c } of columns) {
    if (t === "companies" || t.startsWith("zz_")) continue; // zz_ = helper tables of the old cleanup
    if (/contact_id$/.test(c)) add("contacts", t, c);
    else if (/site_id$/.test(c)) add("sites", t, c);
    else add(SITE_TABLES.has(t) ? "sites" : "companies", t, c);
  }

  // Keep "last updated" as it was on rows that only move to another company.
  const keepStamp = {};
  for (const { t, c } of stamped) (keepStamp[t] ||= []).push(`\`${c}\` = \`${c}\``);
  return { ...links, keepStamp, tables: new Set(tableRows.map((r) => r.t)) };
}

/* ---------------- Usage ---------------- */

// { companyId: { items: [{ label, count }], total, hidden_sites } }; only companies that have something.
// Pass a companyId for one company, leave it out for all.
async function getUsage(db, companyId = null, links = null) {
  const L = links || (await readLinks(db));
  const parts = [];
  const params = [];
  const push = (table, idExpr, from, where = null, count = "COUNT(*)") => {
    const conditions = [`${idExpr} IS NOT NULL`, where, companyId ? `${idExpr} = ?` : null].filter(Boolean);
    parts.push(`SELECT '${table}' AS t, ${idExpr} AS id, ${count} AS n FROM ${from} WHERE ${conditions.join(" AND ")} GROUP BY ${idExpr}`);
    if (companyId) params.push(companyId);
  };

  push("sites", "x.company_id", "sites x", "x.is_active = 1");
  push("hidden_sites", "x.company_id", "sites x", "COALESCE(x.is_active, 0) = 0");

  const companyColumn = {};
  const leadParts = [];
  for (const { t, c } of L.companies) {
    companyColumn[t] ||= c;
    if (t === "sites" || NOT_USAGE.has(t)) continue;
    // A lead can be linked in two ways; count it once.
    if (t === "crm_leads") leadParts.push(`SELECT \`${c}\` AS cid, id AS lead_id FROM crm_leads WHERE \`${c}\` IS NOT NULL`);
    else if (t === "crm_lead_conversions") leadParts.push(`SELECT \`${c}\` AS cid, lead_id FROM crm_lead_conversions`);
    else push(t, `x.\`${c}\``, `\`${t}\` x`);
  }
  if (leadParts.length) push("crm_leads", "x.cid", `(${leadParts.join(" UNION ")}) x`);

  for (const { t, c } of L.sites) {
    // Tables that also hold the company are counted above; here only rows filed under another company.
    const other = companyColumn[t] ? `NOT (x.\`${companyColumn[t]}\` <=> s.company_id)` : null;
    push(t, "s.company_id", `\`${t}\` x JOIN sites s ON s.id = x.\`${c}\``, other);
  }
  for (const t of ["work_tasks", "work_task_series"]) {
    if (L.tables.has(t)) push(t, "x.source_id", `\`${t}\` x`, `x.source_module = '${CUSTOMER_FOLLOWUP}'`);
  }
  if (L.tables.has("user_scopes")) {
    push("user_scopes", "x.scope_id", "user_scopes x", "x.scope_type = 'company'");
    push("user_scopes", "s.company_id", "user_scopes x JOIN sites s ON s.id = x.scope_id", "x.scope_type = 'site'");
  }

  const [rows] = await db.query(parts.join("\nUNION ALL\n"), params);

  const byCompany = {};
  for (const { t, id, n } of rows) {
    const entry = (byCompany[id] ||= { main: {}, detail: {}, hidden_sites: 0 });
    const count = Number(n) || 0;
    if (t === "hidden_sites") {
      entry.hidden_sites = count;
      continue;
    }
    const [label, detail] = t === "sites" ? ["Sites"] : LABELS[t] || ["Other records"];
    const bucket = detail ? entry.detail : entry.main;
    bucket[label] = (bucket[label] || 0) + count;
  }

  const usage = {};
  for (const [id, entry] of Object.entries(byCompany)) {
    const items = [...new Set([...Object.keys(entry.main), ...Object.keys(entry.detail)])]
      .map((label) => ({ label, count: entry.main[label] || entry.detail[label] }))
      .filter((item) => item.count > 0)
      .sort((a, b) => ((LABEL_ORDER.indexOf(a.label) + 1) || 999) - ((LABEL_ORDER.indexOf(b.label) + 1) || 999));
    usage[id] = { items, total: items.reduce((sum, item) => sum + item.count, 0), hidden_sites: entry.hidden_sites };
  }
  return usage;
}

const usageText = (items) => items.map((i) => `${i.label} ${i.count}`).join(", ");

/* ---------------- Merge ---------------- */

// Rows of `table` that both sides have. Returns readable texts.
async function findClashes(db, L, rules, keepId, dupId, where = "") {
  const out = [];
  for (const [table, column, fields, text] of rules) {
    if (!L.tables.has(table)) continue;
    if (!fields.length) {
      const [[row]] = await db.query(
        `SELECT EXISTS (SELECT 1 FROM \`${table}\` WHERE \`${column}\` = ?) AND EXISTS (SELECT 1 FROM \`${table}\` WHERE \`${column}\` = ?) AS both_have`,
        [keepId, dupId]
      );
      if (Number(row.both_have)) out.push(`Both have ${text}${where}`);
      continue;
    }
    // CAST keeps DATE columns as YYYY-MM-DD.
    const [rows] = await db.query(
      `SELECT DISTINCT CONCAT_WS(' / ', ${fields.map((f) => `NULLIF(CAST(d.\`${f}\` AS CHAR), '')`).join(", ")}) AS v
         FROM \`${table}\` d JOIN \`${table}\` k ON k.\`${column}\` = ? AND ${fields.map((f) => `k.\`${f}\` = d.\`${f}\``).join(" AND ")}
        WHERE d.\`${column}\` = ? LIMIT 10`,
      [keepId, dupId]
    );
    for (const row of rows) out.push(`Both have ${text} ${row.v}${where}`);
  }
  return out;
}

async function loadPair(db, dupId, keepId, lock = false) {
  if (!keepId || dupId === keepId) throw fail(400, "Choose a different company to keep");
  const [rows] = await db.query(
    `SELECT c.*, g.name AS group_name FROM companies c LEFT JOIN group_name g ON g.id = c.group_id
      WHERE c.id IN (?, ?) ORDER BY c.id ${lock ? "FOR UPDATE OF c" : ""}`,
    [dupId, keepId]
  );
  const dup = rows.find((r) => r.id === dupId);
  const keep = rows.find((r) => r.id === keepId);
  if (!dup || !keep) throw fail(404, "Company not found. It may already be merged or deleted.");
  if (!keep.is_active) throw fail(400, "The company to keep is deleted. Choose an active company.");
  return { dup, keep };
}

// What a merge would do: sites to combine / rename, things to know, and what blocks it.
async function planMerge(db, L, dup, keep) {
  const [pairs] = await db.query(
    `SELECT d.id AS from_id, k.id AS to_id, d.name,
            (d.branch_id IS NOT NULL AND k.branch_id IS NOT NULL AND d.branch_id <> k.branch_id) AS other_branch
       FROM sites d JOIN sites k ON k.company_id = ? AND k.name = d.name
      WHERE d.company_id = ?`,
    [keep.id, dup.id]
  );
  const combine = pairs.filter((p) => !Number(p.other_branch));
  const rename = pairs.filter((p) => Number(p.other_branch));

  const clashes = await findClashes(db, L, COMPANY_CLASHES, keep.id, dup.id);
  for (const p of combine) {
    clashes.push(...(await findClashes(db, L, SITE_CLASHES, p.to_id, p.from_id, ` (site ${p.name})`)));
  }

  const notes = [];
  for (const p of combine) notes.push(`Site "${p.name}" is in both. They become one site.`);
  for (const p of rename) notes.push(`Site "${p.name}" is in both but in different branches. Both stay; the moved one is renamed "${p.name} (${p.from_id})".`);
  let bothProfiles = false;
  if (L.tables.has("billing_profiles")) {
    const [[row]] = await db.query("SELECT COUNT(*) AS n FROM billing_profiles WHERE company_id IN (?, ?)", [keep.id, dup.id]);
    bothProfiles = Number(row.n) === 2;
    if (bothProfiles) notes.push(`Both have a billing profile. The one of "${keep.name}" stays.`);
  }
  if (dup.group_id && keep.group_id && dup.group_id !== keep.group_id) {
    notes.push(`They are in different groups (${dup.group_name || "-"} / ${keep.group_name || "-"}). Everything goes to ${keep.group_name || "the kept company's group"}.`);
  }
  if (dup.gst_number && keep.gst_number && dup.gst_number.trim().toUpperCase() !== keep.gst_number.trim().toUpperCase()) {
    notes.push(`GST numbers are different: ${dup.gst_number} / ${keep.gst_number}. ${keep.gst_number} stays. Check that these really are the same company.`);
  }
  if (Number(dup.tds_applicable) && !Number(keep.tds_applicable)) {
    notes.push("TDS is on for the duplicate but off for the kept company. It stays off; change it after the merge if needed.");
  }
  return { combine, rename, clashes, notes, bothProfiles };
}

async function previewMerge(db, dupId, keepId) {
  const { dup, keep } = await loadPair(db, dupId, keepId);
  const L = await readLinks(db);
  const [plan, usage] = await Promise.all([planMerge(db, L, dup, keep), getUsage(db, dupId, L)]);
  return { moves: usage[dupId]?.items || [], notes: plan.notes, clashes: plan.clashes, can_merge: plan.clashes.length === 0 };
}

// Point one column from one id to another. `unique` = the table allows one row per
// (other key, id): rows the target already has are dropped instead of repeated.
async function repoint(db, L, t, c, fromId, toId, { where = "", unique = false } = {}) {
  const set = [`\`${c}\` = ?`, ...(L.keepStamp[t] || [])].join(", ");
  const [result] = await db.query(`UPDATE ${unique ? "IGNORE " : ""}\`${t}\` SET ${set} WHERE \`${c}\` = ? ${where}`, [toId, fromId]);
  if (unique) await db.query(`DELETE FROM \`${t}\` WHERE \`${c}\` = ? ${where}`, [fromId]);
  return result.affectedRows;
}

async function repointScopes(db, L, type, fromId, toId) {
  if (!L.tables.has("user_scopes")) return;
  // A login that already has the target must not get it twice.
  await db.query(
    `DELETE d FROM user_scopes d JOIN user_scopes k ON k.user_id = d.user_id AND k.scope_type = d.scope_type AND k.scope_id = ?
      WHERE d.scope_type = ? AND d.scope_id = ?`,
    [toId, type, fromId]
  );
  await repoint(db, L, "user_scopes", "scope_id", fromId, toId, { where: `AND scope_type = '${type}'` });
}

// Same person (phone) on both sites: keep the target's contact, move everything of the other to it.
async function combineContacts(db, L, fromSite, toSite) {
  const [pairs] = await db.query(
    `SELECT d.id AS from_id, k.id AS to_id, d.is_active FROM contacts d
       JOIN contacts k ON k.company_id = ? AND k.phone = d.phone WHERE d.company_id = ?`,
    [toSite, fromSite]
  );
  for (const p of pairs) {
    for (const { t, c } of L.contacts) {
      await repoint(db, L, t, c, p.from_id, p.to_id, { unique: t === "feedback_group_contacts" });
    }
    if (p.is_active) await db.query("UPDATE contacts SET is_active = 1 WHERE id = ?", [p.to_id]);
    await db.query("DELETE FROM contacts WHERE id = ?", [p.from_id]);
  }
}

async function combineSite(db, L, fromId, toId) {
  await combineContacts(db, L, fromId, toId);
  for (const { t, c } of L.sites) {
    if (t === "billing_outlet_settings") continue; // needs the company too, see mergeCompany
    await repoint(db, L, t, c, fromId, toId, { unique: t === "client_document_sites" });
  }
  await repointScopes(db, L, "site", fromId, toId);
}

async function mergeCompany(pool, req, dupId, keepId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const { dup, keep } = await loadPair(conn, dupId, keepId, true);
    const L = await readLinks(conn);
    const plan = await planMerge(conn, L, dup, keep);
    if (plan.clashes.length) throw fail(409, "These companies cannot be merged yet", { clashes: plan.clashes });
    const moved = (await getUsage(conn, dupId, L))[dupId]?.items || [];

    // 1. Sites
    for (const p of plan.rename) {
      await conn.query("UPDATE sites SET name = CONCAT(LEFT(name, 230), ' (', id, ')') WHERE id = ?", [p.from_id]);
    }
    for (const p of plan.combine) {
      await combineSite(conn, L, p.from_id, p.to_id);
      if (L.tables.has("billing_outlet_settings")) {
        await conn.query("DELETE FROM billing_outlet_settings WHERE site_id = ? AND EXISTS (SELECT 1 FROM (SELECT 1 FROM billing_outlet_settings WHERE site_id = ?) k)", [p.from_id, p.to_id]);
        await repoint(conn, L, "billing_outlet_settings", "site_id", p.from_id, p.to_id);
      }
      // The kept site takes over details it does not have.
      await conn.query(
        `UPDATE sites k JOIN sites d ON d.id = ?
            SET k.address = COALESCE(NULLIF(k.address, ''), d.address), k.city = COALESCE(NULLIF(k.city, ''), d.city),
                k.state = COALESCE(NULLIF(k.state, ''), d.state), k.branch_id = COALESCE(k.branch_id, d.branch_id),
                k.location_id = COALESCE(k.location_id, d.location_id), k.is_active = GREATEST(COALESCE(k.is_active, 0), COALESCE(d.is_active, 0))
          WHERE k.id = ?`,
        [p.from_id, p.to_id]
      );
      await conn.query("DELETE FROM sites WHERE id = ?", [p.from_id]);
    }

    // 2. Everything filed under the company itself
    let droppedProfile = null;
    if (plan.bothProfiles) {
      [[droppedProfile]] = await conn.query("SELECT * FROM billing_profiles WHERE company_id = ?", [dupId]);
      await conn.query("DELETE FROM billing_profiles WHERE company_id = ?", [dupId]);
    }
    const oneRowPerCompany = new Set(["billing_late_alerts", "billing_contract_companies"]);
    for (const { t, c } of L.companies) {
      await repoint(conn, L, t, c, dupId, keepId, { unique: oneRowPerCompany.has(t) });
    }
    for (const t of ["work_tasks", "work_task_series"]) {
      if (L.tables.has(t)) await repoint(conn, L, t, "source_id", dupId, keepId, { where: `AND source_module = '${CUSTOMER_FOLLOWUP}'` });
    }
    await repointScopes(conn, L, "company", dupId, keepId);
    if (L.tables.has("audit_log_refs")) {
      await repoint(conn, L, "audit_log_refs", "entity_id", dupId, keepId, { where: "AND entity_type = 'CUSTOMER'", unique: true });
    }

    // 3. The kept company takes over what it does not have
    await conn.query(
      `UPDATE companies SET group_id = COALESCE(group_id, ?), gst_number = COALESCE(NULLIF(gst_number, ''), ?), phone = COALESCE(NULLIF(phone, ''), ?) WHERE id = ?`,
      [dup.group_id, dup.gst_number, dup.phone, keepId]
    );

    // 4. Nothing may be left behind; then the duplicate goes
    const left = (await getUsage(conn, dupId, L))[dupId];
    if (left && (left.total || left.hidden_sites)) {
      throw fail(500, `Merge stopped, nothing was changed. Could not move: ${usageText(left.items) || "sites"}`);
    }
    await conn.query("DELETE FROM companies WHERE id = ?", [dupId]);

    await logAudit(conn, req, {
      module: "COMPANY",
      action: "COMPANY_MERGED",
      entity_type: "CUSTOMER",
      entity_id: keepId,
      entity_label: keep.name,
      customer_id: keepId,
      summary: `Company "${dup.name}" (${dupId}) merged into "${keep.name}" (${keepId})`,
      details: { removed_company: dup, moved, sites_combined: plan.combine, sites_renamed: plan.rename, dropped_billing_profile: droppedProfile },
    });
    await conn.commit();
    return { success: true, kept: { id: keepId, name: keep.name }, removed: { id: dupId, name: dup.name }, moved };
  } catch (err) {
    await conn.rollback();
    if (err.code === "ER_DUP_ENTRY") throw fail(409, "Both companies have the same record, so nothing was changed", { clashes: [err.sqlMessage] });
    throw err;
  } finally {
    conn.release();
  }
}

/* ---------------- Permanent delete ---------------- */

async function deleteUnusedCompany(pool, req, id) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[company]] = await conn.query("SELECT * FROM companies WHERE id = ? FOR UPDATE", [id]);
    if (!company) throw fail(404, "Company not found");
    const usage = (await getUsage(conn, id))[id];
    if (usage?.total) {
      throw fail(409, `"${company.name}" is used in ${usageText(usage.items)}. Merge it into the correct company first.`, { usage });
    }
    // Only sites that were already deleted from the Sites tab and have nothing in them can be left here.
    await conn.query("DELETE FROM sites WHERE company_id = ?", [id]);
    await conn.query("DELETE FROM companies WHERE id = ?", [id]);
    await logAudit(conn, req, {
      module: "COMPANY",
      action: "COMPANY_DELETED",
      entity_type: "CUSTOMER",
      entity_id: id,
      entity_label: company.name,
      summary: `Company "${company.name}" (${id}) deleted permanently (it was not used anywhere)`,
      details: { removed_company: company },
    });
    await conn.commit();
    return { success: true, deleted: true };
  } catch (err) {
    await conn.rollback();
    if (err.code === "ER_ROW_IS_REFERENCED_2") throw fail(409, "This company is still used somewhere, so it was not deleted. Merge it first.");
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { getUsage, previewMerge, mergeCompany, deleteUnusedCompany };
