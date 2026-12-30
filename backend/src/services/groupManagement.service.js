// Group Management (Groups, Companies, Sites): where a record is used, merge a duplicate into
// the correct one, and delete an unused one for good.
//
// The linked tables are read from the database itself (foreign keys + column names), so a
// table added later is counted and moved too, and a table that is missing is skipped.

const { logAudit } = require("./Audit.service");
const { BRIGADE_GROUP_NAME } = require("./brigade.service");

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, extra });

// These tables call the column company_id, but it holds a SITE id.
const SITE_TABLES = new Set(["contacts", "jobs", "bookings"]);
// History only: moved on a merge, but it does not make a company "used".
const NOT_USAGE = new Set(["audit_logs"]);
const CUSTOMER_FOLLOWUP = "PAYMENT_CUSTOMER"; // work_tasks.source_module when source_id is a company

// Table -> what the "Used in" column calls it. `detail` tables count only when the label's
// main table has nothing.
const LABELS = {
  companies: ["Companies"],
  jobs: ["Jobs"],
  bookings: ["Bookings"],
  contacts: ["Contacts"],
  crm_leads: ["Leads"],
  tenders: ["Tenders"],
  audits: ["Audits"],
  invoices: ["Invoices"],
  billing_invoices: ["Generated invoices"],
  invoice_import_rows: ["Invoice uploads"],
  invoice_return_copies: ["Return copies"],
  payments: ["Payments"],
  tds_transactions: ["TDS"],
  customer_payment_contacts: ["Collection contacts"],
  customer_pos: ["POs"],
  billing_contracts: ["Contracts"],
  ended_contracts: ["Ended contracts"], // billing_contracts with status ENDED
  billing_profiles: ["Billing profile"],
  billing_outlet_settings: ["Billing profile", "detail"],
  billing_late_alerts: ["Billing profile", "detail"],
  billing_service_plans: ["Service plans"],
  billing_service_months: ["Service plans", "detail"],
  billing_sos: ["SOS"],
  billing_sos_files: ["SOS", "detail"],
  service_cards: ["Service cards"],
  billing_group_profiles: ["Billing profile"],
  feedback_requests: ["Feedback"],
  feedback_tickets: ["Feedback", "detail"],
  feedback_schedules: ["Feedback", "detail"],
  feedback_number_requests: ["Feedback", "detail"],
  feedback_group_contacts: ["Feedback", "detail"],
  brigade_booking_details: ["Brigade"],
  brigade_flat_requests: ["Brigade", "detail"],
  brigade_flats: ["Brigade", "detail"],
  brigade_prices: ["Brigade", "detail"],
  brigade_import_held: ["Brigade", "detail"],
  job_tickets: ["Tickets"],
  client_documents: ["Client documents"],
  client_service_requests: ["Service requests"],
  work_tasks: ["Payment follow-ups"],
  work_task_series: ["Payment follow-ups", "detail"],
  user_scopes: ["Client logins"],
};
// A record can be linked in several places: a contract by itself, by its lines and by its
// companies. Table -> [the record's own table, column with the record's id]; each record counts once.
const RECORD_OF = {
  crm_leads: ["crm_leads", "id"],
  crm_lead_conversions: ["crm_leads", "lead_id"],
  billing_contracts: ["billing_contracts", "id"],
  billing_contract_companies: ["billing_contracts", "contract_id"],
  billing_contract_lines: ["billing_contracts", "contract_id"],
  billing_invoices: ["billing_invoices", "id"],
  billing_invoice_lines: ["billing_invoices", "invoice_id"],
  billing_service_plans: ["billing_service_plans", "id"],
  billing_service_plan_lines: ["billing_service_plans", "plan_id"],
  billing_sos: ["billing_sos", "id"],
  billing_sos_lines: ["billing_sos", "sos_id"],
  client_documents: ["client_documents", "id"],
  client_document_sites: ["client_documents", "document_id"],
};
const LABEL_ORDER = ["Sites", ...new Set(Object.values(LABELS).map(([label]) => label))];

// Rows that cannot exist twice under one company / site / group. If both sides have the same
// one, the merge stops instead of guessing which is right.
//   fields = what makes them the same (none = having any on both sides is enough)
//   show   = the fields named in the message (default: fields); only = extra condition on a row
const ACTIVE_SCHEDULE = {
  table: "feedback_schedules", fields: ["mode"], only: "is_active = 1",
  text: "an active feedback schedule of the same kind (switch one off in Feedback Desk):",
};
const CLASHES = {
  company: [
    { table: "invoices", column: "customer_id", fields: ["invoice_number"], text: "invoice number" },
    { table: "customer_pos", fields: ["po_number"], text: "PO number" },
    { table: "billing_service_plans", fields: [], text: "a service plan" },
    { table: "billing_service_months", fields: ["month", "sub_service"], text: "service count for" },
    { table: "billing_sos", fields: ["month"], text: "SOS for" },
    { table: "brigade_flats", fields: ["flat_number"], text: "Brigade flat" },
    { table: "brigade_prices", fields: ["bhk", "sub_service", "flat_key"], show: ["bhk", "sub_service"], text: "Brigade price for" },
    { ...ACTIVE_SCHEDULE, only: "is_active = 1 AND site_id IS NULL" }, // a site's own schedule moves with the site
  ],
  site: [
    { table: "feedback_requests", fields: ["due_date"], text: "a feedback call due on" },
    { table: "service_cards", fields: ["technician_id", "period_month"], show: ["period_month"], text: "a service card of the same technician for" },
    { table: "billing_service_plan_lines", fields: ["plan_id", "service_type", "sub_service"], show: ["service_type", "sub_service"], text: "the same service in the service plan:" },
    { table: "billing_invoices", fields: ["contract_id", "period_start"], show: ["period_start"], only: "period_key IS NOT NULL", text: "a generated invoice for the same contract period starting" },
    ACTIVE_SCHEDULE,
  ],
  group: [
    { table: "feedback_requests", fields: ["due_date"], text: "a feedback call due on" },
    ACTIVE_SCHEDULE,
  ],
};

/* ---------------- Linked columns ---------------- */

async function readLinks(db) {
  const [columns] = await db.query(
    `SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS c
       FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES tb ON tb.TABLE_SCHEMA = c.TABLE_SCHEMA AND tb.TABLE_NAME = c.TABLE_NAME
      WHERE c.TABLE_SCHEMA = DATABASE() AND tb.TABLE_TYPE = 'BASE TABLE'
        AND c.DATA_TYPE IN ('char', 'varchar')
        AND c.COLUMN_NAME REGEXP '(company|customer|site|contact)_id$|^group_id$'`
  );
  const [keys] = await db.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, REFERENCED_TABLE_NAME AS ref
       FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IN ('companies', 'sites', 'contacts', 'group_name')`
  );
  const [stamped] = await db.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND EXTRA LIKE '%on update CURRENT_TIMESTAMP%'`
  );
  const [tableRows] = await db.query(
    "SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'"
  );

  const links = { companies: [], sites: [], contacts: [], group_name: [] };
  const seen = new Set();
  const add = (kind, t, c) => {
    if (seen.has(`${t}.${c}`)) return;
    seen.add(`${t}.${c}`);
    links[kind].push({ t, c });
  };
  for (const k of keys) add(k.ref, k.t, k.c);
  add("group_name", "companies", "group_id");
  for (const { t, c } of columns) {
    if (t === "companies" || t.startsWith("zz_")) continue; // zz_ = helper tables of the old cleanup
    if (c === "group_id") add("group_name", t, c);
    else if (/contact_id$/.test(c)) add("contacts", t, c);
    else if (/site_id$/.test(c)) add("sites", t, c);
    else add(SITE_TABLES.has(t) ? "sites" : "companies", t, c);
  }

  // Keep "last updated" as it was on rows that only move to another company.
  const keepStamp = {};
  for (const { t, c } of stamped) (keepStamp[t] ||= []).push(`\`${c}\` = \`${c}\``);
  return { ...links, keepStamp, tables: new Set(tableRows.map((r) => r.t)) };
}

/* ---------------- Usage ---------------- */

// All usage functions return { id: { items: [{ label, count }], total, hidden_sites } }, only for
// ids that have something. Pass an id for one record, leave it out for all.

// Collects one COUNT per linked table (the table is always `x`) and runs them as a single query.
function usageQuery(db, onlyId) {
  const parts = [];
  const records = {}; // record table -> SELECTs of (id, record id), counted without repeats
  const params = []; // always the same id, so the order of the parts does not matter
  return {
    push(table, idExpr, from, where = null) {
      const conditions = [`${idExpr} IS NOT NULL`, where, onlyId ? `${idExpr} = ?` : null].filter(Boolean);
      if (onlyId) params.push(onlyId);
      if (RECORD_OF[table]) {
        const [record, key] = RECORD_OF[table];
        (records[record] ||= []).push(`SELECT ${idExpr} AS id, x.\`${key}\` AS record_id FROM ${from} WHERE ${conditions.join(" AND ")}`);
        return;
      }
      parts.push(`SELECT '${table}' AS t, ${idExpr} AS id, COUNT(*) AS n FROM ${from} WHERE ${conditions.join(" AND ")} GROUP BY ${idExpr}`);
    },
    async run(labels) {
      const recordParts = Object.entries(records).map(
        ([record, selects]) => {
          const rows = `(${selects.join(" UNION ALL ")}) r`;
          if (record !== "billing_contracts") return `SELECT '${record}' AS t, r.id AS id, COUNT(DISTINCT r.record_id) AS n FROM ${rows} GROUP BY r.id`;
          // An ended contract is history: shown apart from the running one, but still "used".
          return `SELECT IF(bc.status = 'ENDED', 'ended_contracts', 'billing_contracts') AS t, r.id AS id, COUNT(DISTINCT r.record_id) AS n
                    FROM ${rows} LEFT JOIN billing_contracts bc ON bc.id = r.record_id GROUP BY 1, 2`;
        }
      );
      const [rows] = await db.query([...parts, ...recordParts].join("\nUNION ALL\n"), params);
      return summarize(rows, labels);
    },
  };
}

function summarize(rows, labels) {
  const byId = {};
  for (const { t, id, n } of rows) {
    const entry = (byId[id] ||= { main: {}, detail: {}, hidden_sites: 0 });
    const count = Number(n) || 0;
    if (t === "hidden_sites") {
      entry.hidden_sites = count;
      continue;
    }
    const [label, detail] = labels[t] || LABELS[t] || ["Other records"];
    const bucket = detail ? entry.detail : entry.main;
    bucket[label] = (bucket[label] || 0) + count;
  }
  const position = (label) => LABEL_ORDER.indexOf(label) + 1 || 999;
  const usage = {};
  for (const [id, entry] of Object.entries(byId)) {
    const items = [...new Set([...Object.keys(entry.main), ...Object.keys(entry.detail)])]
      .map((label) => ({ label, count: entry.main[label] || entry.detail[label] }))
      .filter((item) => item.count > 0)
      .sort((a, b) => position(a.label) - position(b.label));
    usage[id] = { items, total: items.reduce((sum, item) => sum + item.count, 0), hidden_sites: entry.hidden_sites };
  }
  return usage;
}

async function getCompanyUsage(db, companyId = null, links = null) {
  const L = links || (await readLinks(db));
  const { push, run } = usageQuery(db, companyId);

  push("sites", "x.company_id", "sites x", "x.is_active = 1");
  push("hidden_sites", "x.company_id", "sites x", "COALESCE(x.is_active, 0) = 0");

  const companyColumn = {};
  for (const { t, c } of L.companies) {
    companyColumn[t] ||= c;
    if (t === "sites" || NOT_USAGE.has(t)) continue;
    push(t, `x.\`${c}\``, `\`${t}\` x`);
  }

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

  return run({ sites: ["Sites"] });
}

async function getSiteUsage(db, siteId = null, links = null) {
  const L = links || (await readLinks(db));
  const { push, run } = usageQuery(db, siteId);
  const first = {};
  for (const { t, c } of L.sites) {
    // A row that names the same site twice (bill to / ship to) counts once.
    push(t, `x.\`${c}\``, `\`${t}\` x`, first[t] ? `NOT (x.\`${c}\` <=> x.\`${first[t]}\`)` : null);
    first[t] ||= c;
  }
  if (L.tables.has("user_scopes")) push("user_scopes", "x.scope_id", "user_scopes x", "x.scope_type = 'site'");
  return run({ billing_outlet_settings: ["Billing settings"] });
}

async function getGroupUsage(db, groupId = null, links = null) {
  const L = links || (await readLinks(db));
  const { push, run } = usageQuery(db, groupId);
  push("companies", "x.group_id", "companies x", "x.is_active = 1");
  push("deleted_companies", "x.group_id", "companies x", "COALESCE(x.is_active, 0) = 0");
  for (const { t, c } of L.group_name) {
    if (t !== "companies") push(t, `x.\`${c}\``, `\`${t}\` x`);
  }
  return run({ deleted_companies: ["Deleted companies"] });
}

const usageText = (items) => items.map((i) => `${i.label} ${i.count}`).join(", ");

/* ---------------- Merge ---------------- */

// Records both sides have, as readable texts.
async function findClashes(db, L, kind, keepId, dupId, where = "") {
  const out = [];
  for (const { table, column = `${kind}_id`, fields, show = fields, only, text } of CLASHES[kind]) {
    if (!L.tables.has(table)) continue;
    if (!fields.length) {
      const [[row]] = await db.query(
        `SELECT EXISTS (SELECT 1 FROM \`${table}\` WHERE \`${column}\` = ?) AND EXISTS (SELECT 1 FROM \`${table}\` WHERE \`${column}\` = ?) AS both_have`,
        [keepId, dupId]
      );
      if (Number(row.both_have)) out.push(`Both have ${text}${where}`);
      continue;
    }
    const rowsOf = `(SELECT * FROM \`${table}\` WHERE \`${column}\` = ?${only ? ` AND ${only}` : ""})`;
    // CAST keeps DATE columns as YYYY-MM-DD.
    const [rows] = await db.query(
      `SELECT DISTINCT CONCAT_WS(' / ', ${show.map((f) => `NULLIF(CAST(d.\`${f}\` AS CHAR), '')`).join(", ")}) AS v
         FROM ${rowsOf} d JOIN ${rowsOf} k ON ${fields.map((f) => `k.\`${f}\` = d.\`${f}\``).join(" AND ")} LIMIT 10`,
      [dupId, keepId]
    );
    for (const row of rows) out.push(`Both have ${text} ${SCHEDULE_KIND[row.v] || row.v}${where}`);
  }
  return out;
}
const SCHEDULE_KIND = { EVERY_N_DAYS: "every few days", MONTH_DAYS: "dates of the month", AFTER_EACH_SERVICE: "after each service" };

// Contract services both sides are billed for today. A merge keeps every contract line, so the
// same service could be charged twice: the admin must see it before merging.
async function contractNotes(db, L, kind, dup, keep) {
  if (!L.tables.has("billing_contract_lines")) return [];
  const side = kind === "site" ? "l.site_id" : "COALESCE(s.company_id, l.company_id, bc.company_id)";
  const [lines] = await db.query(
    `SELECT bc.contract_code, ${side} AS side, l.item_name, l.unit, l.rate + 0 AS rate, s.name AS site
       FROM billing_contract_lines l JOIN billing_contracts bc ON bc.id = l.contract_id LEFT JOIN sites s ON s.id = l.site_id
      WHERE ${side} IN (?, ?) AND bc.status <> 'ENDED' AND l.is_active = 1
        AND (l.effective_to IS NULL OR l.effective_to >= CURDATE())
      ORDER BY bc.contract_code, l.item_name, l.sort_order`,
    [dup.id, keep.id]
  );
  const codes = (id) => [...new Set(lines.filter((l) => l.side === id).map((l) => l.contract_code))];
  const both = codes(dup.id).filter((code) => codes(keep.id).includes(code));
  const notes = both.map((code) => {
    const services = lines
      .filter((l) => l.contract_code === code)
      .map((l) => `${l.item_name} at ${Number(l.rate).toLocaleString("en-IN")} (${l.site || "all sites"})`);
    return `Contract ${code} has services for both: ${services.join("; ")}. All of them stay in the contract. If it is the same service, remove one from the contract, or it will be charged twice.`;
  });
  // Two companies normally have their own contracts; two entries of one site should not.
  if (kind === "site") {
    const own = (id) => codes(id).filter((code) => !both.includes(code));
    if (codes(dup.id).length && codes(keep.id).length && (own(dup.id).length || own(keep.id).length)) {
      notes.push(`They are billed by different contracts: ${codes(dup.id).join(", ")} / ${codes(keep.id).join(", ")}. All of them stay and will bill the kept site. Check that the same service is not in both.`);
    }
  }
  return notes;
}

// Billing allows one contract per customer that is not ended (assertNoOtherContract in
// billing/masters.controller.js). A merge must not leave the kept company with two.
// One group contract that covers both companies is fine.
async function contractClash(db, L, dup, keep) {
  if (!L.tables.has("billing_contracts")) return [];
  const covered = L.tables.has("billing_contract_companies")
    ? " OR EXISTS (SELECT 1 FROM billing_contract_companies cc WHERE cc.contract_id = bc.id AND cc.company_id = c.id)"
    : "";
  const [rows] = await db.query(
    `SELECT c.id AS company_id, bc.contract_code FROM companies c JOIN billing_contracts bc ON bc.status <> 'ENDED' AND (bc.company_id = c.id${covered})
      WHERE c.id IN (?, ?) ORDER BY bc.contract_code`,
    [dup.id, keep.id]
  );
  const codes = (id) => rows.filter((r) => r.company_id === id).map((r) => r.contract_code);
  const kept = codes(keep.id);
  const extra = codes(dup.id).filter((code) => !kept.includes(code));
  if (!kept.length || !extra.length) return [];
  return [
    `Both have a running contract: ${extra.join(", ")} (${dup.name}, ${dup.id}) and ${kept.join(", ")} (${keep.name}, ${keep.id}). A customer can have only one. End the wrong one in Billing first, then merge.`,
  ];
}

// An SOS is filled per contract line. If its contract has ended, the contract that stays cannot use
// it: the Bill Run shows 0 done until the SOS is sent back and entered again. Months already billed
// on the running contract are left out.
async function sosNotes(db, L, dup, keep) {
  if (!["billing_sos", "billing_sos_lines", "billing_contracts"].every((t) => L.tables.has(t))) return [];
  const [rows] = await db.query(
    `SELECT DATE_FORMAT(so.month, '%b %Y') AS month, so.status, c.name, c.id AS company_id,
            GROUP_CONCAT(DISTINCT ended.contract_code ORDER BY ended.contract_code SEPARATOR ', ') AS ended_codes,
            GROUP_CONCAT(DISTINCT live.contract_code ORDER BY live.contract_code SEPARATOR ', ') AS live_codes
       FROM billing_sos so
       JOIN companies c ON c.id = so.company_id
       JOIN billing_sos_lines l ON l.sos_id = so.id AND (l.completed IS NOT NULL OR l.area IS NOT NULL)
       JOIN billing_contracts ended ON ended.id = l.contract_id AND ended.status = 'ENDED'
       JOIN billing_contracts live ON live.company_id IN (?, ?) AND live.status <> 'ENDED' AND live.next_period_start <= LAST_DAY(so.month)
      WHERE so.company_id IN (?, ?)
      GROUP BY so.id, so.month, so.status, c.name, c.id
      ORDER BY so.month`,
    [dup.id, keep.id, dup.id, keep.id]
  );
  return rows.map((r) => {
    const again = r.status === "SUBMITTED" ? "After merging, send this SOS back, enter it again and submit it" : "After merging, enter this SOS again and submit it";
    return `The ${r.month} SOS of "${r.name}" (${r.company_id}) was filled on the ended contract ${r.ended_codes}. ${r.live_codes} cannot use it, so the Bill Run will show 0 services done. ${again} before making the bill.`;
  });
}

async function loadCompanyPair(db, dupId, keepId, lock = false) {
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
async function planCompanyMerge(db, L, dup, keep) {
  const [pairs] = await db.query(
    `SELECT d.id AS from_id, k.id AS to_id, d.name,
            (d.branch_id IS NOT NULL AND k.branch_id IS NOT NULL AND d.branch_id <> k.branch_id) AS other_branch
       FROM sites d JOIN sites k ON k.company_id = ? AND k.name = d.name
      WHERE d.company_id = ?`,
    [keep.id, dup.id]
  );
  const combine = pairs.filter((p) => !Number(p.other_branch));
  const rename = pairs.filter((p) => Number(p.other_branch));

  const clashes = [...(await contractClash(db, L, dup, keep)), ...(await findClashes(db, L, "company", keep.id, dup.id))];
  for (const p of combine) {
    clashes.push(...(await findClashes(db, L, "site", p.to_id, p.from_id, ` (site ${p.name})`)));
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
  notes.push(...(await contractNotes(db, L, "company", dup, keep)));
  notes.push(...(await sosNotes(db, L, dup, keep)));
  return { combine, rename, clashes, notes, bothProfiles };
}

async function previewCompanyMerge(db, dupId, keepId) {
  const { dup, keep } = await loadCompanyPair(db, dupId, keepId);
  const L = await readLinks(db);
  const [plan, usage] = await Promise.all([planCompanyMerge(db, L, dup, keep), getCompanyUsage(db, dupId, L)]);
  return { moves: usage[dupId]?.items || [], notes: plan.notes, clashes: plan.clashes };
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

// Move everything of one site to another and remove the emptied site.
async function absorbSite(db, L, fromId, toId) {
  await combineContacts(db, L, fromId, toId);
  for (const { t, c } of L.sites) {
    if (t === "billing_outlet_settings") {
      // One row per site: the kept site's own settings stay.
      const [[own]] = await db.query("SELECT COUNT(*) AS n FROM billing_outlet_settings WHERE site_id = ?", [toId]);
      if (Number(own.n)) await db.query("DELETE FROM billing_outlet_settings WHERE site_id = ?", [fromId]);
    }
    await repoint(db, L, t, c, fromId, toId, { unique: t === "client_document_sites" });
  }
  await repointScopes(db, L, "site", fromId, toId);
  // The kept site takes over details it does not have.
  await db.query(
    `UPDATE sites k JOIN sites d ON d.id = ?
        SET k.address = COALESCE(NULLIF(k.address, ''), d.address), k.city = COALESCE(NULLIF(k.city, ''), d.city),
            k.state = COALESCE(NULLIF(k.state, ''), d.state), k.branch_id = COALESCE(k.branch_id, d.branch_id),
            k.location_id = COALESCE(k.location_id, d.location_id), k.is_active = GREATEST(COALESCE(k.is_active, 0), COALESCE(d.is_active, 0))
      WHERE k.id = ?`,
    [fromId, toId]
  );
  const left = (await getSiteUsage(db, fromId, L))[fromId];
  if (left?.total) throw fail(500, `Merge stopped, nothing was changed. Could not move: ${usageText(left.items)}`);
  await db.query("DELETE FROM sites WHERE id = ?", [fromId]);
}

// Everything in `work` is saved together, or nothing is.
async function inTransaction(pool, work) {
  const conn = await pool.getConnection();
  try {
    // Lock only the rows that move, not every row scanned: other people keep working meanwhile.
    await conn.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    if (err.code === "ER_DUP_ENTRY") throw fail(409, "Both have the same record, so nothing was changed", { clashes: [err.sqlMessage] });
    if (err.code === "ER_LOCK_DEADLOCK" || err.code === "ER_LOCK_WAIT_TIMEOUT") {
      throw fail(409, "Someone else is changing these records right now, so nothing was changed. Please try again.");
    }
    if (err.code === "ER_ROW_IS_REFERENCED_2") throw fail(409, "It is still used somewhere, so nothing was changed. Merge it instead.");
    throw err;
  } finally {
    conn.release();
  }
}

async function mergeCompany(pool, req, dupId, keepId) {
  return inTransaction(pool, async (conn) => {
    const { dup, keep } = await loadCompanyPair(conn, dupId, keepId, true);
    const L = await readLinks(conn);
    const plan = await planCompanyMerge(conn, L, dup, keep);
    if (plan.clashes.length) throw fail(409, "These companies cannot be merged yet", { clashes: plan.clashes });
    const moved = (await getCompanyUsage(conn, dupId, L))[dupId]?.items || [];

    // 1. Sites
    for (const p of plan.rename) {
      await conn.query("UPDATE sites SET name = CONCAT(LEFT(name, 230), ' (', id, ')') WHERE id = ?", [p.from_id]);
    }
    for (const p of plan.combine) await absorbSite(conn, L, p.from_id, p.to_id);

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
    const hasPhone = "phone" in keep; // not every database has companies.phone
    await conn.query(
      `UPDATE companies SET group_id = COALESCE(group_id, ?), gst_number = COALESCE(NULLIF(gst_number, ''), ?)${
        hasPhone ? ", phone = COALESCE(NULLIF(phone, ''), ?)" : ""
      } WHERE id = ?`,
      [dup.group_id, dup.gst_number, ...(hasPhone ? [dup.phone] : []), keepId]
    );

    // 4. Nothing may be left behind; then the duplicate goes
    const left = (await getCompanyUsage(conn, dupId, L))[dupId];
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
    return { success: true, kept: { id: keepId, name: keep.name }, removed: { id: dupId, name: dup.name }, moved };
  });
}

/* ---------------- Merge: sites ---------------- */

async function loadSitePair(db, dupId, keepId, lock = false) {
  if (!keepId || dupId === keepId) throw fail(400, "Choose a different site to keep");
  const [rows] = await db.query(
    `SELECT s.*, b.name AS branch_name FROM sites s LEFT JOIN branches b ON b.id = s.branch_id
      WHERE s.id IN (?, ?) ORDER BY s.id ${lock ? "FOR UPDATE OF s" : ""}`,
    [dupId, keepId]
  );
  const dup = rows.find((r) => r.id === dupId);
  const keep = rows.find((r) => r.id === keepId);
  if (!dup || !keep) throw fail(404, "Site not found. It may already be merged or deleted.");
  if (!keep.is_active) throw fail(400, "The site to keep is deleted. Choose an active site.");
  if (!dup.company_id || dup.company_id !== keep.company_id) {
    throw fail(400, "These sites belong to different companies. If the companies are duplicates, merge the companies first.");
  }
  return { dup, keep };
}

async function planSiteMerge(db, L, dup, keep) {
  const notes = [];
  if (dup.branch_id && keep.branch_id && dup.branch_id !== keep.branch_id) {
    notes.push(`They are in different branches (${dup.branch_name || "-"} / ${keep.branch_name || "-"}). The site stays in ${keep.branch_name || "the kept site's branch"}.`);
  }
  const [people] = await db.query(
    "SELECT k.name, k.phone FROM contacts d JOIN contacts k ON k.company_id = ? AND k.phone = d.phone WHERE d.company_id = ?",
    [keep.id, dup.id]
  );
  for (const person of people) notes.push(`Contact ${person.name} (${person.phone}) is in both. They become one contact.`);
  if (L.tables.has("billing_outlet_settings")) {
    const [[row]] = await db.query("SELECT COUNT(DISTINCT site_id) AS n FROM billing_outlet_settings WHERE site_id IN (?, ?)", [keep.id, dup.id]);
    if (Number(row.n) === 2) notes.push(`Both have billing settings (prints, emails). Those of "${keep.name}" stay.`);
  }
  notes.push(...(await contractNotes(db, L, "site", dup, keep)));
  return { notes, clashes: await findClashes(db, L, "site", keep.id, dup.id) };
}

async function previewSiteMerge(db, dupId, keepId) {
  const { dup, keep } = await loadSitePair(db, dupId, keepId);
  const L = await readLinks(db);
  const [plan, usage] = await Promise.all([planSiteMerge(db, L, dup, keep), getSiteUsage(db, dupId, L)]);
  return { moves: usage[dupId]?.items || [], notes: plan.notes, clashes: plan.clashes };
}

async function mergeSite(pool, req, dupId, keepId) {
  return inTransaction(pool, async (conn) => {
    const { dup, keep } = await loadSitePair(conn, dupId, keepId, true);
    const L = await readLinks(conn);
    const { clashes } = await planSiteMerge(conn, L, dup, keep);
    if (clashes.length) throw fail(409, "These sites cannot be merged yet", { clashes });
    const moved = (await getSiteUsage(conn, dupId, L))[dupId]?.items || [];
    await absorbSite(conn, L, dupId, keepId);
    await logAudit(conn, req, {
      module: "SITE",
      action: "SITE_MERGED",
      entity_type: "SITE",
      entity_id: keepId,
      entity_label: keep.name,
      customer_id: keep.company_id,
      summary: `Site "${dup.name}" (${dupId}) merged into "${keep.name}" (${keepId})`,
      details: { removed_site: dup, moved },
    });
    return { success: true, kept: { id: keepId, name: keep.name }, removed: { id: dupId, name: dup.name }, moved };
  });
}

/* ---------------- Merge: groups ---------------- */

// The Brigade module finds its group by this name, so it must always stay.
const isBrigadeGroup = (group) => group.name === BRIGADE_GROUP_NAME;
const BRIGADE_PROTECTED = `"${BRIGADE_GROUP_NAME}" is used by the Brigade panel and cannot be merged away or deleted`;

async function loadGroupPair(db, dupId, keepId, lock = false) {
  if (!keepId || dupId === keepId) throw fail(400, "Choose a different group to keep");
  const [rows] = await db.query(`SELECT * FROM group_name WHERE id IN (?, ?) ORDER BY id ${lock ? "FOR UPDATE" : ""}`, [dupId, keepId]);
  const dup = rows.find((r) => r.id === dupId);
  const keep = rows.find((r) => r.id === keepId);
  if (!dup || !keep) throw fail(404, "Group not found. It may already be merged or deleted.");
  if (isBrigadeGroup(dup)) throw fail(400, BRIGADE_PROTECTED);
  if (!keep.is_active) throw fail(400, "The group to keep is deleted. Choose an active group.");
  return { dup, keep };
}

async function planGroupMerge(db, L, dup, keep) {
  const notes = [];
  if (isBrigadeGroup(keep)) {
    notes.push("These companies will become Brigade properties: they will show in the Brigade panel and follow the Brigade rules.");
  }
  const [same] = await db.query(
    `SELECT DISTINCT d.name FROM companies d JOIN companies k ON k.group_id = ? AND k.is_active = 1 AND k.name = d.name
      WHERE d.group_id = ? AND d.is_active = 1`,
    [keep.id, dup.id]
  );
  for (const company of same) notes.push(`Company "${company.name}" is in both groups. Both stay; merge them in the Companies tab afterwards.`);
  let bothProfiles = false;
  if (L.tables.has("billing_group_profiles")) {
    const [[row]] = await db.query("SELECT COUNT(*) AS n FROM billing_group_profiles WHERE group_id IN (?, ?)", [keep.id, dup.id]);
    bothProfiles = Number(row.n) === 2;
    if (bothProfiles) notes.push(`Both have a billing profile. The one of "${keep.name.trim()}" stays.`);
  }
  return { notes, bothProfiles, clashes: await findClashes(db, L, "group", keep.id, dup.id) };
}

async function previewGroupMerge(db, dupId, keepId) {
  const { dup, keep } = await loadGroupPair(db, dupId, keepId);
  const L = await readLinks(db);
  const [plan, usage] = await Promise.all([planGroupMerge(db, L, dup, keep), getGroupUsage(db, dupId, L)]);
  return { moves: usage[dupId]?.items || [], notes: plan.notes, clashes: plan.clashes };
}

async function mergeGroup(pool, req, dupId, keepId) {
  return inTransaction(pool, async (conn) => {
    const { dup, keep } = await loadGroupPair(conn, dupId, keepId, true);
    const L = await readLinks(conn);
    const plan = await planGroupMerge(conn, L, dup, keep);
    if (plan.clashes.length) throw fail(409, "These groups cannot be merged yet", { clashes: plan.clashes });
    const moved = (await getGroupUsage(conn, dupId, L))[dupId]?.items || [];

    let droppedProfile = null;
    if (plan.bothProfiles) {
      [[droppedProfile]] = await conn.query("SELECT * FROM billing_group_profiles WHERE group_id = ?", [dupId]);
      await conn.query("DELETE FROM billing_group_profiles WHERE group_id = ?", [dupId]);
    }
    for (const { t, c } of L.group_name) {
      await repoint(conn, L, t, c, dupId, keepId, { unique: t === "feedback_group_contacts" });
    }
    const left = (await getGroupUsage(conn, dupId, L))[dupId];
    if (left?.total) throw fail(500, `Merge stopped, nothing was changed. Could not move: ${usageText(left.items)}`);
    await conn.query("DELETE FROM group_name WHERE id = ?", [dupId]);
    await logAudit(conn, req, {
      module: "GROUP",
      action: "GROUP_MERGED",
      entity_type: "GROUP",
      entity_id: keepId,
      entity_label: keep.name,
      summary: `Group "${dup.name.trim()}" merged into "${keep.name.trim()}"`,
      details: { removed_group: dup, moved, dropped_billing_profile: droppedProfile },
    });
    return { success: true, kept: { id: keepId, name: keep.name }, removed: { id: dupId, name: dup.name }, moved };
  });
}

/* ---------------- Permanent delete ---------------- */

const DELETE_KINDS = {
  company: { table: "companies", label: "Company", entity: "CUSTOMER", usage: getCompanyUsage, hint: "If it is a duplicate, merge it into the correct company." },
  site: { table: "sites", label: "Site", entity: "SITE", usage: getSiteUsage, hint: "If it is a duplicate, merge it into the correct site." },
  group: { table: "group_name", label: "Group", entity: "GROUP", usage: getGroupUsage, hint: "If it is a duplicate, merge it into the correct group." },
};

// Deletes a company, site or group for good, only when nothing uses it.
async function deleteUnused(pool, req, kind, id) {
  const { table, label, entity, usage: usageOf, hint } = DELETE_KINDS[kind];
  return inTransaction(pool, async (conn) => {
    const [[row]] = await conn.query(`SELECT * FROM ${table} WHERE id = ? FOR UPDATE`, [id]);
    if (!row) throw fail(404, `${label} not found`);
    if (kind === "group" && isBrigadeGroup(row)) throw fail(400, BRIGADE_PROTECTED);
    const usage = (await usageOf(conn, id))[id];
    if (usage?.total) throw fail(409, `"${row.name}" is used in ${usageText(usage.items)}. ${hint}`, { usage });
    // Only sites already deleted from the Sites tab, with nothing in them, can be left here.
    if (kind === "company") await conn.query("DELETE FROM sites WHERE company_id = ?", [id]);
    await conn.query(`DELETE FROM ${table} WHERE id = ?`, [id]);
    await logAudit(conn, req, {
      module: label.toUpperCase(),
      action: `${label.toUpperCase()}_DELETED`,
      entity_type: entity,
      entity_id: id,
      entity_label: row.name,
      customer_id: kind === "site" ? row.company_id : null,
      summary: `${label} "${row.name}" (${id}) deleted permanently (it was not used anywhere)`,
      details: { removed: row },
    });
    return { success: true, deleted: true };
  });
}

module.exports = {
  getCompanyUsage, previewCompanyMerge, mergeCompany,
  getSiteUsage, previewSiteMerge, mergeSite,
  getGroupUsage, previewGroupMerge, mergeGroup,
  deleteUnused,
};
