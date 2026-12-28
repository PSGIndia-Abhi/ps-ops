// Brigade Executive module: masters (flats, prices), price quote, Brigade
// booking creation, Brigade bookings list, the before/after
// visit photo steps used by the Android technician app, and billing (client PO
// -> services + billed amounts).
//
// Bookings are still created by the existing createBooking controller (same
// jobs, visits, recurrence and notifications as every other booking); this
// module validates the Brigade fields first and then stores them in
// brigade_booking_details.

const { pool } = require("../../db");
const { v4: uuid } = require("uuid");
const { createBooking } = require("./bookings.controller");
const { buildFlatsReport } = require("../services/brigadeFlatsReport.service");
const {
  BRIGADE_GROUP_NAME,
  BRIGADE_SUB_SERVICES,
  BRIGADE_SERVICE_TYPE,
  FLAT_NUMBER_PATTERN,
  MIN_VISIT_PHOTOS,
  PHOTO_PHASES,
  isBrigadeExecutive,
  isValidFlatNumber,
  withStatus,
  getBrigadeGroupId,
  isBrigadeCompany,
  isBrigadeContact,
  isBrigadeJob,
  resolvePrice,
  getVisitPhotoCounts,
  canOverrideVisit,
} = require("../services/brigade.service");
const PERMISSIONS = require("../access/permissions");
const { brigadeDashboard, dashboardOptions } = require("../services/brigadeDashboard.service");

const FLAT_FORMAT_MESSAGE =
  "Flat number must be one capital letter, a hyphen and 4 digits (e.g. L-0123), or 3 digits and a capital letter (e.g. L-012P)";

function sendError(res, err, fallback) {
  if (err?.status) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  console.error(fallback, err);
  return res.status(500).json({ error: fallback });
}

function trimString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeBhk(value) {
  return trimString(value).replace(/\s+/g, " ");
}

function parsePrice(value) {
  const num = Number(value);
  if (value === "" || value === null || value === undefined || !Number.isFinite(num) || num < 0) {
    return null;
  }
  return Math.round(num * 100) / 100;
}

async function assertBrigadeCompany(db, companyId) {
  if (!companyId || !(await isBrigadeCompany(db, companyId))) {
    throw withStatus("Please choose a Brigade Group property", 400);
  }
}

/* ------------------------------------------------------------------ */
/* Meta + properties                                                   */
/* ------------------------------------------------------------------ */

// GET /api/brigade/meta
async function getMeta(req, res) {
  try {
    const groupId = await getBrigadeGroupId(pool);
    res.json({
      group_id: groupId,
      group_name: BRIGADE_GROUP_NAME,
      service_type: BRIGADE_SERVICE_TYPE,
      sub_services: BRIGADE_SUB_SERVICES,
      flat_number_pattern: FLAT_NUMBER_PATTERN.source,
      min_visit_photos: MIN_VISIT_PHOTOS,
      bhk_types: (await listActiveBhkTypes(pool)).map((t) => t.name),
    });
  } catch (err) {
    sendError(res, err, "Failed to load Brigade settings");
  }
}

// GET /api/brigade/properties — Brigade Group companies with their active sites.
async function listProperties(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT
         co.id AS company_id,
         co.name AS company_name,
         co.display_name,
         s.id AS site_id,
         s.name AS site_name,
         s.address,
         s.city,
         s.state,
         s.branch_id,
         (SELECT COUNT(*) FROM brigade_flats f WHERE f.company_id = co.id AND f.is_active = 1) AS flat_count
       FROM companies co
       JOIN group_name g ON g.id = co.group_id
       LEFT JOIN sites s ON s.company_id = co.id AND s.is_active = 1
       WHERE g.name = ? AND co.is_active = 1
       ORDER BY co.name ASC, s.name ASC`,
      [BRIGADE_GROUP_NAME]
    );

    const byCompany = new Map();
    for (const row of rows) {
      if (!byCompany.has(row.company_id)) {
        byCompany.set(row.company_id, {
          id: row.company_id,
          name: row.company_name,
          display_name: row.display_name || row.company_name,
          flat_count: Number(row.flat_count) || 0,
          sites: [],
        });
      }
      if (row.site_id) {
        byCompany.get(row.company_id).sites.push({
          id: row.site_id,
          name: row.site_name,
          address: row.address,
          city: row.city,
          state: row.state,
          branch_id: row.branch_id,
        });
      }
    }

    res.json(Array.from(byCompany.values()));
  } catch (err) {
    sendError(res, err, "Failed to load properties");
  }
}

/* ------------------------------------------------------------------ */
/* BHK types master                                                    */
/* ------------------------------------------------------------------ */

const BHK_NAME_MAX = 20; // brigade_bhk_types.name / brigade_flats.bhk are VARCHAR(20)

async function listActiveBhkTypes(db) {
  try {
    const [rows] = await db.query(
      "SELECT id, name, sort_order FROM brigade_bhk_types WHERE is_active = 1 ORDER BY sort_order ASC, name ASC"
    );
    return rows;
  } catch (err) {
    // database/brigade/01_brigade_masters.sql not run yet: the rest of the module keeps working.
    if (err?.code === "ER_NO_SUCH_TABLE") return [];
    throw err;
  }
}

// A flat or price may only use a BHK type that exists in the master.
async function assertBhkType(db, bhk) {
  const [[row]] = await db.query(
    "SELECT id FROM brigade_bhk_types WHERE name = ? AND is_active = 1",
    [bhk]
  );
  if (!row) throw withStatus(`"${bhk}" is not in the BHK types master`, 400);
}

function readBhkName(body) {
  const name = normalizeBhk(body?.name);
  if (!name) throw withStatus("BHK type name is required", 400);
  if (name.length > BHK_NAME_MAX) throw withStatus(`BHK type name can be at most ${BHK_NAME_MAX} characters`, 400);
  return name;
}

// GET /api/brigade/bhk-types — active types, with how many flats/prices use each.
async function listBhkTypes(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT t.id, t.name, t.sort_order,
              (SELECT COUNT(*) FROM brigade_flats f WHERE f.bhk = t.name AND f.is_active = 1) AS flat_count,
              (SELECT COUNT(*) FROM brigade_prices p WHERE p.bhk = t.name) AS price_count
       FROM brigade_bhk_types t
       WHERE t.is_active = 1
       ORDER BY t.sort_order ASC, t.name ASC`
    );
    res.json(rows.map((r) => ({ ...r, flat_count: Number(r.flat_count), price_count: Number(r.price_count) })));
  } catch (err) {
    sendError(res, err, "Failed to load BHK types");
  }
}

// POST /api/brigade/bhk-types — add at the end (a removed type with the same name comes back).
async function createBhkType(req, res) {
  try {
    const name = readBhkName(req.body);
    const [[existing]] = await pool.query("SELECT id, is_active FROM brigade_bhk_types WHERE name = ?", [name]);
    if (existing?.is_active) throw withStatus(`"${name}" already exists`, 409);

    const [[{ next }]] = await pool.query(
      "SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM brigade_bhk_types WHERE is_active = 1"
    );
    let id = existing?.id;
    if (id) {
      await pool.query("UPDATE brigade_bhk_types SET is_active = 1, sort_order = ? WHERE id = ?", [next, id]);
    } else {
      id = uuid();
      await pool.query(
        "INSERT INTO brigade_bhk_types (id, name, sort_order, created_by_user_id) VALUES (?, ?, ?, ?)",
        [id, name, next, req.user.id]
      );
    }
    res.status(201).json({ id, name, sort_order: next });
  } catch (err) {
    sendError(res, err, "Failed to add BHK type");
  }
}

// PUT /api/brigade/bhk-types/:id — rename and/or move. A rename also renames
// the BHK on existing flats and prices (bookings keep their own snapshot).
async function updateBhkType(req, res) {
  const connection = await pool.getConnection();
  try {
    const [[type]] = await connection.query(
      "SELECT id, name, sort_order FROM brigade_bhk_types WHERE id = ? AND is_active = 1",
      [req.params.id]
    );
    if (!type) throw withStatus("BHK type not found", 404);

    const hasName = req.body?.name !== undefined;
    const name = hasName ? readBhkName(req.body) : type.name;
    const hasOrder = req.body?.sort_order !== undefined;
    const sortOrder = hasOrder ? Number(req.body.sort_order) : type.sort_order;
    if (hasOrder && !Number.isInteger(sortOrder)) throw withStatus("Invalid order", 400);

    if (name !== type.name) {
      const [[dup]] = await connection.query("SELECT id FROM brigade_bhk_types WHERE name = ? AND id != ?", [name, type.id]);
      if (dup) throw withStatus(`"${name}" already exists`, 409);
    }

    await connection.beginTransaction();
    await connection.query("UPDATE brigade_bhk_types SET name = ?, sort_order = ? WHERE id = ?", [name, sortOrder, type.id]);
    if (name !== type.name) {
      await connection.query("UPDATE brigade_flats SET bhk = ? WHERE bhk = ?", [name, type.name]);
      await connection.query("UPDATE brigade_prices SET bhk = ? WHERE bhk = ?", [name, type.name]);
    }
    await connection.commit();
    res.json({ id: type.id, name, sort_order: sortOrder });
  } catch (err) {
    await connection.rollback().catch(() => {});
    if (err?.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "A price for that BHK already exists on a property; remove one of them first" });
    }
    sendError(res, err, "Failed to update BHK type");
  } finally {
    connection.release();
  }
}

// DELETE /api/brigade/bhk-types/:id — only when no flat or price uses it.
async function deleteBhkType(req, res) {
  try {
    const [[type]] = await pool.query(
      "SELECT id, name FROM brigade_bhk_types WHERE id = ? AND is_active = 1",
      [req.params.id]
    );
    if (!type) throw withStatus("BHK type not found", 404);
    const [[{ flats }]] = await pool.query(
      "SELECT COUNT(*) AS flats FROM brigade_flats WHERE bhk = ? AND is_active = 1",
      [type.name]
    );
    const [[{ prices }]] = await pool.query("SELECT COUNT(*) AS prices FROM brigade_prices WHERE bhk = ?", [type.name]);
    if (Number(flats) || Number(prices)) {
      throw withStatus(
        `"${type.name}" is used by ${Number(flats)} flat${Number(flats) === 1 ? "" : "s"} and ${Number(prices)} price${Number(prices) === 1 ? "" : "s"}. Change or delete those first.`,
        400
      );
    }
    await pool.query("UPDATE brigade_bhk_types SET is_active = 0 WHERE id = ?", [type.id]);
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, "Failed to remove BHK type");
  }
}

/* ------------------------------------------------------------------ */
/* Flats master                                                        */
/* ------------------------------------------------------------------ */

// GET /api/brigade/flats?company_id=
async function listFlats(req, res) {
  const companyId = trimString(req.query.company_id);
  try {
    await assertBrigadeCompany(pool, companyId);
    const [rows] = await pool.query(
      `SELECT id, company_id, flat_number, bhk, created_at, updated_at
       FROM brigade_flats
       WHERE company_id = ? AND is_active = 1
       ORDER BY flat_number ASC`,
      [companyId]
    );
    res.json(rows);
  } catch (err) {
    sendError(res, err, "Failed to load flats");
  }
}

function readFlatInput(body) {
  const flatNumber = trimString(body?.flat_number);
  const bhk = normalizeBhk(body?.bhk);
  if (!isValidFlatNumber(flatNumber)) throw withStatus(FLAT_FORMAT_MESSAGE, 400);
  if (!bhk) throw withStatus("BHK is required", 400);
  return { flatNumber, bhk };
}

// POST /api/brigade/flats
async function createFlat(req, res) {
  const companyId = trimString(req.body?.company_id);
  try {
    await assertBrigadeCompany(pool, companyId);
    const { flatNumber, bhk } = readFlatInput(req.body);
    await assertBhkType(pool, bhk);

    // A previously deleted flat with the same number is brought back.
    const [[existing]] = await pool.query(
      "SELECT id, is_active FROM brigade_flats WHERE company_id = ? AND flat_number = ?",
      [companyId, flatNumber]
    );
    if (existing?.is_active) {
      throw withStatus(`Flat ${flatNumber} already exists for this property`, 409);
    }

    let id = existing?.id;
    if (id) {
      await pool.query(
        "UPDATE brigade_flats SET bhk = ?, is_active = 1 WHERE id = ?",
        [bhk, id]
      );
    } else {
      id = uuid();
      await pool.query(
        `INSERT INTO brigade_flats (id, company_id, flat_number, bhk, created_by_user_id)
         VALUES (?, ?, ?, ?, ?)`,
        [id, companyId, flatNumber, bhk, req.user.id]
      );
    }

    res.status(201).json({ id, company_id: companyId, flat_number: flatNumber, bhk });
  } catch (err) {
    sendError(res, err, "Failed to add flat");
  }
}

async function loadFlat(db, flatId) {
  const [[flat]] = await db.query(
    "SELECT id, company_id, flat_number, bhk, is_active FROM brigade_flats WHERE id = ?",
    [flatId]
  );
  if (!flat || !flat.is_active) throw withStatus("Flat not found", 404);
  return flat;
}

// PUT /api/brigade/flats/:id
async function updateFlat(req, res) {
  try {
    const flat = await loadFlat(pool, req.params.id);
    const { flatNumber, bhk } = readFlatInput(req.body);
    await assertBhkType(pool, bhk);

    const [[duplicate]] = await pool.query(
      "SELECT id FROM brigade_flats WHERE company_id = ? AND flat_number = ? AND id != ?",
      [flat.company_id, flatNumber, flat.id]
    );
    if (duplicate) {
      throw withStatus(`Flat ${flatNumber} already exists for this property`, 409);
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        "UPDATE brigade_flats SET flat_number = ?, bhk = ? WHERE id = ?",
        [flatNumber, bhk, flat.id]
      );
      // Flat-specific prices follow the flat's BHK.
      if (bhk !== flat.bhk) {
        await connection.query(
          "UPDATE IGNORE brigade_prices SET bhk = ? WHERE flat_id = ?",
          [bhk, flat.id]
        );
      }
      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }

    res.json({ id: flat.id, company_id: flat.company_id, flat_number: flatNumber, bhk });
  } catch (err) {
    sendError(res, err, "Failed to update flat");
  }
}

// DELETE /api/brigade/flats/:id — soft delete; its flat-specific prices are removed.
async function deleteFlat(req, res) {
  try {
    const flat = await loadFlat(pool, req.params.id);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query("DELETE FROM brigade_prices WHERE flat_id = ?", [flat.id]);
      await connection.query("UPDATE brigade_flats SET is_active = 0 WHERE id = ?", [flat.id]);
      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, "Failed to delete flat");
  }
}

/* ------------------------------------------------------------------ */
/* Prices master                                                       */
/* ------------------------------------------------------------------ */

// GET /api/brigade/prices?company_id=
async function listPrices(req, res) {
  const companyId = trimString(req.query.company_id);
  try {
    await assertBrigadeCompany(pool, companyId);
    const [rows] = await pool.query(
      `SELECT p.id, p.company_id, p.bhk, p.sub_service, p.flat_id, f.flat_number,
              p.price, p.updated_at
       FROM brigade_prices p
       LEFT JOIN brigade_flats f ON f.id = p.flat_id
       WHERE p.company_id = ?
       ORDER BY p.bhk ASC, p.sub_service ASC, (p.flat_id IS NULL) DESC, f.flat_number ASC`,
      [companyId]
    );
    res.json(rows.map((row) => ({ ...row, price: Number(row.price) })));
  } catch (err) {
    sendError(res, err, "Failed to load prices");
  }
}

async function readPriceInput(db, body) {
  const companyId = trimString(body?.company_id);
  await assertBrigadeCompany(db, companyId);

  const subService = trimString(body?.sub_service);
  if (!BRIGADE_SUB_SERVICES.includes(subService)) {
    throw withStatus("Please choose a Deep Cleaning service", 400);
  }

  const price = parsePrice(body?.price);
  if (price === null) throw withStatus("Price must be a number of 0 or more", 400);

  let flatId = trimString(body?.flat_id) || null;
  let bhk = normalizeBhk(body?.bhk);
  if (flatId) {
    const flat = await loadFlat(db, flatId);
    if (flat.company_id !== companyId) throw withStatus("Flat does not belong to this property", 400);
    bhk = flat.bhk; // a flat-specific price always uses the flat's own BHK
  }
  if (!bhk) throw withStatus("BHK is required", 400);
  if (!flatId) await assertBhkType(db, bhk);

  return { companyId, subService, price, flatId, bhk };
}

// POST /api/brigade/prices — create, or update the existing price for the same
// property + BHK + service (+ flat).
async function savePrice(req, res) {
  try {
    const input = await readPriceInput(pool, req.body);
    const [[existing]] = await pool.query(
      `SELECT id FROM brigade_prices
       WHERE company_id = ? AND bhk = ? AND sub_service = ? AND flat_key = ?`,
      [input.companyId, input.bhk, input.subService, input.flatId || ""]
    );

    let id = existing?.id;
    if (id) {
      await pool.query("UPDATE brigade_prices SET price = ? WHERE id = ?", [input.price, id]);
    } else {
      id = uuid();
      await pool.query(
        `INSERT INTO brigade_prices (id, company_id, bhk, sub_service, flat_id, price, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, input.companyId, input.bhk, input.subService, input.flatId, input.price, req.user.id]
      );
    }

    res.status(existing ? 200 : 201).json({
      id,
      company_id: input.companyId,
      bhk: input.bhk,
      sub_service: input.subService,
      flat_id: input.flatId,
      price: input.price,
      updated: Boolean(existing),
    });
  } catch (err) {
    sendError(res, err, "Failed to save price");
  }
}

// PUT /api/brigade/prices/:id — change the amount only.
async function updatePrice(req, res) {
  try {
    const price = parsePrice(req.body?.price);
    if (price === null) throw withStatus("Price must be a number of 0 or more", 400);
    const [[row]] = await pool.query("SELECT id, company_id FROM brigade_prices WHERE id = ?", [req.params.id]);
    if (!row) throw withStatus("Price not found", 404);
    await assertBrigadeCompany(pool, row.company_id);
    await pool.query("UPDATE brigade_prices SET price = ? WHERE id = ?", [price, row.id]);
    res.json({ id: row.id, price });
  } catch (err) {
    sendError(res, err, "Failed to update price");
  }
}

// DELETE /api/brigade/prices/:id
async function deletePrice(req, res) {
  try {
    const [[row]] = await pool.query("SELECT id, company_id FROM brigade_prices WHERE id = ?", [req.params.id]);
    if (!row) throw withStatus("Price not found", 404);
    await assertBrigadeCompany(pool, row.company_id);
    await pool.query("DELETE FROM brigade_prices WHERE id = ?", [row.id]);
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, "Failed to delete price");
  }
}

/* ------------------------------------------------------------------ */
/* Price quote (booking form)                                          */
/* ------------------------------------------------------------------ */

function readFlatNumber(value) {
  const flatNumber = trimString(value).toUpperCase();
  if (!isValidFlatNumber(flatNumber)) throw withStatus(FLAT_FORMAT_MESSAGE, 400);
  return flatNumber;
}

// The flat number is typed in the booking form and the BHK is picked from the
// BHK types master. A matching row of the old flat master, if any, is only
// linked for reference; prices come from Property + BHK + service.
async function readFlatAndBhk(db, companyId, flatNumberValue, bhkValue) {
  const flatNumber = readFlatNumber(flatNumberValue);
  const bhk = normalizeBhk(bhkValue);
  if (!bhk) throw withStatus("Please choose the BHK", 400);
  await assertBhkType(db, bhk);
  const [[master]] = await db.query(
    "SELECT id FROM brigade_flats WHERE company_id = ? AND flat_number = ? AND is_active = 1",
    [companyId, flatNumber]
  );
  return { id: master?.id || null, company_id: companyId, flat_number: flatNumber, bhk };
}

// Services of a Brigade job that are still open (not completed / canceled).
const OPEN_JOB_STATUSES = ["CREATED", "NOT_STARTED", "IN_PROGRESS", "PAUSED"];

function serviceDate(job) {
  return job.status === "COMPLETED" ? job.completed_at || job.start_date : job.start_date;
}

// Every service ever booked for one flat (canceled jobs left out), summarised
// per sub-service: an open job wins ("booked"), else the latest completed one.
function summariseFlatJobs(jobs) {
  const bySub = new Map();
  for (const job of jobs) {
    if (!bySub.has(job.sub_service)) {
      bySub.set(job.sub_service, { sub_service: job.sub_service, state: "none", job: null, last_completed: null, times_booked: 0 });
    }
    const entry = bySub.get(job.sub_service);
    entry.times_booked += 1;
    const brief = { id: job.id, code: job.code, status: job.status, date: serviceDate(job) };
    if (OPEN_JOB_STATUSES.includes(job.status) && entry.state !== "booked") {
      entry.state = "booked";
      entry.job = brief;
    }
    if (job.status === "COMPLETED" && !entry.last_completed) {
      entry.last_completed = brief;
      if (entry.state === "none") {
        entry.state = "completed";
        entry.job = brief;
      }
    }
  }
  return [...bySub.values()];
}

const FLAT_JOBS_SELECT = `
  SELECT j.id, j.code, j.sub_service, j.status, j.start_date, j.completed_at, j.created_at,
         bd.company_id, co.name AS property, bd.flat_number, bd.bhk, bd.site_id, b.contact_id
  FROM jobs j
  JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
  JOIN bookings b ON b.id = j.booking_id
  LEFT JOIN companies co ON co.id = bd.company_id
  WHERE j.status <> 'CANCELED'
`;

async function loadFlatJobs(db, companyId, flatNumber) {
  const [rows] = await db.query(
    `${FLAT_JOBS_SELECT} AND bd.company_id = ? AND bd.flat_number = ? ORDER BY j.created_at DESC`,
    [companyId, flatNumber]
  );
  return rows;
}

async function quoteServices(db, flat, subServices) {
  const lines = [];
  for (const subService of subServices) {
    const resolved = await resolvePrice(db, {
      companyId: flat.company_id,
      flatId: flat.id,
      bhk: flat.bhk,
      subService,
    });
    lines.push({
      sub_service: subService,
      price: resolved ? resolved.price : null,
      source: resolved ? resolved.source : null,
    });
  }
  const missing = lines.filter((l) => l.price === null).map((l) => l.sub_service);
  const total = lines.reduce((sum, l) => sum + (l.price || 0), 0);
  return { lines, missing, total: Math.round(total * 100) / 100 };
}

function readSubServices(value) {
  const list = Array.isArray(value)
    ? value
    : typeof value === "string" && value
      ? value.split(",")
      : [];
  const unique = [...new Set(list.map(trimString).filter(Boolean))];
  const invalid = unique.filter((s) => !BRIGADE_SUB_SERVICES.includes(s));
  if (invalid.length) throw withStatus(`Not a Brigade service: ${invalid.join(", ")}`, 400);
  return unique;
}

// GET /api/brigade/quote?company_id=&flat_number=&bhk=&sub_services=a,b
// Returns the flat (number + BHK) and, when services are given, their prices.
async function getQuote(req, res) {
  try {
    const companyId = trimString(req.query.company_id);
    await assertBrigadeCompany(pool, companyId);
    const flat = await readFlatAndBhk(pool, companyId, req.query.flat_number, req.query.bhk);
    const subServices = readSubServices(req.query.sub_services);
    const quote = await quoteServices(pool, flat, subServices);
    res.json({ flat, ...quote });
  } catch (err) {
    sendError(res, err, "Failed to load price");
  }
}

/* ------------------------------------------------------------------ */
/* Brigade booking                                                     */
/* ------------------------------------------------------------------ */

// Runs the existing createBooking controller and hands back what it sent.
function runCreateBooking(req, body) {
  return new Promise((resolve, reject) => {
    const captureRes = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        resolve({ status: this.statusCode, payload });
        return this;
      },
    };
    createBooking({ body, user: req.user }, captureRes).catch(reject);
  });
}

// strict: a PO number needs its source, date and amount (new bookings). Scheduling a pending
// flat passes strict: false, so a flat saved before that rule can still be scheduled.
function readPo(body, { strict = true } = {}) {
  const po = body?.client_po || {};
  const number = trimString(po.number);
  const source = trimString(po.source);
  const date = trimString(po.date);
  const amountRaw = po.amount;

  if (number.length > 100) throw withStatus("Client PO number is too long", 400);
  if (source.length > 255) throw withStatus("PO source is too long", 400);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw withStatus("PO date is invalid", 400);

  let amount = null;
  if (amountRaw !== undefined && amountRaw !== null && amountRaw !== "") {
    amount = parsePrice(amountRaw);
    if (amount === null) throw withStatus("PO amount must be a number of 0 or more", 400);
  }

  // The PO is optional, but once a PO number is given its details are required.
  if (number && strict) {
    if (!source) throw withStatus("Enter where the PO comes from", 400);
    if (!date) throw withStatus("Enter the PO date", 400);
    if (amount === null) throw withStatus("Enter the PO amount", 400);
  }

  return { number: number || null, source: source || null, date: date || null, amount };
}

// POST /api/brigade/bookings
async function createBrigadeBooking(req, res) {
  try {
    const requestId = trimString(req.body?.request_id);
    const body = requestId ? await bookingBodyFromRequest(requestId, req.body || {}) : req.body || {};
    const companyId = trimString(body.company_id);
    const siteId = trimString(body.site_id);
    const contactId = trimString(body.contact_id);

    await assertBrigadeCompany(pool, companyId);

    const [[site]] = await pool.query(
      `SELECT id, address, city, state
       FROM sites WHERE id = ? AND company_id = ? AND is_active = 1`,
      [siteId, companyId]
    );
    if (!site) throw withStatus("Please choose the property site", 400);

    const flat = await readFlatAndBhk(pool, companyId, body.flat_number, body.bhk);

    const subServices = readSubServices(body.subServices);
    if (!subServices.length) throw withStatus("Please select at least one service", 400);

    // A service that is already booked (not yet completed) for this flat
    // cannot be booked again. Completed ones can be booked for a repeat clean.
    const openForFlat = summariseFlatJobs(await loadFlatJobs(pool, companyId, flat.flat_number))
      .filter((s) => s.state === "booked" && subServices.includes(s.sub_service));
    if (openForFlat.length) {
      throw withStatus(
        `Already booked for ${flat.flat_number}: ${openForFlat.map((s) => `${s.sub_service} (${s.job.code})`).join(", ")}`,
        409
      );
    }

    const quote = await quoteServices(pool, flat, subServices);
    // A price typed on the form (this booking only) wins; the price master is not changed.
    const typed = readCustomPrices(body.custom_prices, subServices);
    const unpriced = quote.missing.filter((s) => typed[s] === undefined);
    if (unpriced.length) {
      throw withStatus(
        `No price set for ${flat.flat_number} (${flat.bhk}): ${unpriced.join(", ")}`,
        400
      );
    }
    // Prices come from the price master. Scheduling a pending flat keeps the prices saved when
    // it was booked (Brigade's order), even if the master changed since. A typed price wins.
    const requestPrices = body._request_prices || {};
    for (const line of quote.lines) {
      if (typed[line.sub_service] !== undefined) {
        line.price = typed[line.sub_service];
      } else if (requestPrices[line.sub_service] !== undefined && requestPrices[line.sub_service] !== null) {
        line.price = Number(requestPrices[line.sub_service]);
      }
    }
    quote.total = round2(quote.lines.reduce((sum, l) => sum + (l.price || 0), 0));

    // The job's site (and so the technician's location check) comes from the
    // requested-by contact, so it must belong to the chosen property site.
    if (!contactId || !(await isBrigadeContact(pool, contactId))) {
      throw withStatus("Please select who is requesting this booking", 400);
    }
    const [[contact]] = await pool.query("SELECT company_id FROM contacts WHERE id = ?", [contactId]);
    if (String(contact?.company_id) !== String(site.id)) {
      throw withStatus("The requested-by contact must belong to the selected property site", 400);
    }

    const po = readPo(body, { strict: !requestId });

    const siteAddress = [site.address, site.city, site.state]
      .map(trimString)
      .filter(Boolean)
      .join(", ");
    const address = trimString(body.address) || siteAddress || null;

    const { status, payload } = await runCreateBooking(req, {
      client: {
        contact_id: contactId,
        serviceType: BRIGADE_SERVICE_TYPE,
        notes: body.notes || null,
      },
      subServices,
      address,
      start_date: body.start_date,
      end_date: body.end_date,
      notes: body.notes,
      recurrence: body.recurrence || null,
      serviceSchedules: body.serviceSchedules,
      supervisor_id: body.supervisor_id ?? null,
      technician_ids: body.technician_ids ?? [],
    });

    if (status >= 400 || !payload?.success) {
      return res.status(status >= 400 ? status : 500).json(payload || { error: "Failed to create booking" });
    }

    const bookingId = payload.jobs?.[0]?.booking_id;
    const prices = Object.fromEntries(quote.lines.map((l) => [l.sub_service, l.price]));

    await pool.query(
      `INSERT INTO brigade_booking_details
       (booking_id, company_id, site_id, flat_id, flat_number, bhk, prices, total_price,
        client_po_number, po_source, po_date, po_amount, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        bookingId,
        companyId,
        site.id,
        flat.id,
        flat.flat_number,
        flat.bhk,
        JSON.stringify(prices),
        quote.total,
        po.number,
        po.source,
        po.date,
        po.amount,
        req.user.id,
      ]
    );

    if (requestId) {
      await pool.query(
        `UPDATE brigade_flat_requests
         SET status = 'BOOKED', booking_id = ?, booked_at = NOW(), booked_by_user_id = ?
         WHERE id = ? AND status = 'PENDING'`,
        [bookingId, req.user.id, requestId]
      );
    } else {
      // Booked straight from the form: the same flat waiting in Pending is done too.
      await pool
        .query(
          `UPDATE brigade_flat_requests
           SET status = 'BOOKED', booking_id = ?, booked_at = NOW(), booked_by_user_id = ?
           WHERE company_id = ? AND flat_number = ? AND status = 'PENDING'`,
          [bookingId, req.user.id, companyId, flat.flat_number]
        )
        .catch((err) => {
          if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
        });
    }

    res.json({
      ...payload,
      booking_id: bookingId,
      request_id: requestId || null,
      brigade: {
        flat_number: flat.flat_number,
        bhk: flat.bhk,
        prices,
        total_price: quote.total,
      },
    });
  } catch (err) {
    sendRequestError(res, err, "Failed to create Brigade booking");
  }
}

/* ------------------------------------------------------------------ */
/* Edit a Brigade booking (BHK + prices, client PO)                    */
/* ------------------------------------------------------------------ */
//
// GET  /api/brigade/bookings/:bookingId/edit          the booking as it stands (form + services)
// POST /api/brigade/bookings/:bookingId/edit/preview  what saving { bhk, client_po } would do
// PUT  /api/brigade/bookings/:bookingId               save it
//
// Every page and report reads the BHK, prices and booking PO from brigade_booking_details, so
// changing that row updates them all (Flats, Dashboard, PO pages, reports). Saving also:
//   - re-prices each service from the price master for the new BHK. A service already on an
//     ISSUED invoice, or canceled, keeps its price.
//   - updates a Billing-page PO line amount only while it still equals the old price (an amount
//     typed by hand on the Billing page is left alone).
//   - updates the flat in Brigade > Masters > Flats (and its flat-specific prices, as editing the
//     flat there does) only when it still shows the old BHK.
//   - writes a BOOKING_EDITED line in each job's history.
// The team and visit date of each service are changed with the existing Reassign / Reschedule.
// The preview runs the same steps inside a transaction and rolls it back, so it always matches.

function canEditBrigadeBooking(user) {
  return user?.role === "admin" || isBrigadeExecutive(user);
}

function parsePriceMap(value) {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      return JSON.parse(value) || {};
    } catch {
      return {};
    }
  }
  return value;
}

const samePrice = (a, b) => a !== null && a !== undefined && b !== null && b !== undefined && Math.abs(Number(a) - Number(b)) < 0.005;
const rupeeText = (n) => (n === null || n === undefined ? "-" : `Rs. ${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);

async function loadInvoicesByJob(db, jobIds) {
  if (!jobIds.length) return {};
  try {
    const [rows] = await db.query(
      `SELECT l.job_id, i.invoice_number
         FROM billing_invoice_lines l
         JOIN billing_invoices i ON i.id = l.invoice_id AND i.source = 'BRIGADE' AND i.status = 'ISSUED'
        WHERE l.job_id IN (?)
        ORDER BY i.created_at ASC`,
      [jobIds]
    );
    const map = {};
    for (const r of rows) (map[r.job_id] ||= []).push(r.invoice_number);
    return map;
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return {};
    throw err;
  }
}

async function loadPoLinesByJob(db, jobIds) {
  if (!jobIds.length) return {};
  try {
    const [rows] = await db.query(
      `SELECT l.id, l.job_id, l.amount, p.po_number
         FROM brigade_po_lines l
         LEFT JOIN customer_pos p ON p.id = l.po_id
        WHERE l.job_id IN (?)`,
      [jobIds]
    );
    return Object.fromEntries(rows.map((r) => [r.job_id, { id: r.id, amount: toAmount(r.amount), po_number: r.po_number || null }]));
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return {};
    throw err;
  }
}

/**
 * Loads the booking and, when `input` is given, applies { bhk, client_po } to it on `conn`.
 * Returns the booking as it stands afterwards plus a summary of what changed. The caller owns
 * the transaction (commit to save, roll back for a preview).
 */
async function applyBookingEdit(conn, bookingId, input, user) {
  const [[bd]] = await conn.query(
    `SELECT bd.booking_id, bd.company_id, bd.site_id, bd.flat_id, bd.flat_number, bd.bhk, bd.prices, bd.total_price,
            bd.client_po_number, bd.po_source, DATE_FORMAT(bd.po_date, '%Y-%m-%d') AS po_date, bd.po_amount
       FROM brigade_booking_details bd
      WHERE bd.booking_id = ?
      ${input ? "FOR UPDATE" : ""}`,
    [bookingId]
  );
  if (!bd) throw withStatus("Brigade booking not found", 404);

  const [[names]] = await conn.query(
    `SELECT b.code AS booking_code, co.name AS property, s.name AS site_name
       FROM bookings b
       LEFT JOIN companies co ON co.id = ?
       LEFT JOIN sites s ON s.id = ?
      WHERE b.id = ?`,
    [bd.company_id, bd.site_id, bookingId]
  );
  const [jobs] = await conn.query(
    `SELECT id, code, sub_service, status, start_date, completed_at
       FROM jobs WHERE booking_id = ? ORDER BY created_at ASC`,
    [bookingId]
  );
  const jobIds = jobs.map((j) => j.id);
  const invoices = await loadInvoicesByJob(conn, jobIds);
  const lines = await loadPoLinesByJob(conn, jobIds);

  const oldBhk = bd.bhk;
  const oldPrices = parsePriceMap(bd.prices);
  const oldTotal = toAmount(bd.total_price);
  const oldPo = { number: bd.client_po_number || null, source: bd.po_source || null, date: bd.po_date || null, amount: toAmount(bd.po_amount) };

  // A sub-service keeps its price when any of its jobs is invoiced or every one of them is canceled.
  const lockOf = (sub) => {
    const ofSub = jobs.filter((j) => j.sub_service === sub);
    const invoicedIn = ofSub.flatMap((j) => invoices[j.id] || []);
    if (invoicedIn.length) return `Invoiced (${invoicedIn.join(", ")})`;
    if (ofSub.length && ofSub.every((j) => j.status === "CANCELED")) return "Canceled";
    return null;
  };
  const subServices = [...new Set([...Object.keys(oldPrices), ...jobs.map((j) => j.sub_service)])];
  const anyInvoiced = jobIds.some((id) => (invoices[id] || []).length);
  const linkedLines = jobs.filter((j) => lines[j.id]?.po_number);

  let newBhk = oldBhk;
  let newPrices = { ...oldPrices };
  let newPo = oldPo;
  let masterUpdated = false;
  let masterNote = null;
  let linesUpdated = 0;
  const handEdited = new Set(); // services whose price was typed in this save

  if (input) {
    // Prices typed for this booking only (the price master is not changed). A locked service's
    // price cannot be typed.
    const typed = readCustomPrices(input.prices, subServices);
    for (const [sub, price] of Object.entries(typed)) {
      if (lockOf(sub) && !samePrice(price, oldPrices[sub])) throw withStatus(`${sub}: ${lockOf(sub).toLowerCase()} - its price cannot change`, 400);
    }

    // ---- BHK: re-price every service that is not locked ----
    const askedBhk = normalizeBhk(input.bhk);
    if (askedBhk && askedBhk !== oldBhk) {
      await assertBhkType(conn, askedBhk);
      const open = subServices.filter((s) => !lockOf(s));
      if (!open.length) throw withStatus("Every service of this booking is invoiced or canceled, so its BHK and prices cannot change", 400);
      newBhk = askedBhk;

      // The flat in Masters > Flats follows only while it still shows the old BHK.
      const [[master]] = await conn.query(
        "SELECT id, bhk FROM brigade_flats WHERE company_id = ? AND flat_number = ? AND is_active = 1 FOR UPDATE",
        [bd.company_id, bd.flat_number]
      );
      if (master && master.bhk === oldBhk) {
        await conn.query("UPDATE brigade_flats SET bhk = ? WHERE id = ?", [newBhk, master.id]);
        await conn.query("UPDATE IGNORE brigade_prices SET bhk = ? WHERE flat_id = ?", [newBhk, master.id]); // as Masters does
        masterUpdated = true;
      } else if (master) {
        masterNote = `Masters > Flats shows ${master.bhk} for this flat - left as it is`;
      }

      const quote = await quoteServices(
        conn,
        { id: master?.id || bd.flat_id || null, company_id: bd.company_id, flat_number: bd.flat_number, bhk: newBhk },
        open
      );
      const unpriced = quote.missing.filter((s) => typed[s] === undefined);
      if (unpriced.length) {
        throw withStatus(`No price set for ${newBhk}: ${unpriced.join(", ")}. Add it in Masters > Prices first, or type the price for this booking.`, 400);
      }
      for (const l of quote.lines) if (l.price !== null) newPrices[l.sub_service] = l.price;
    }

    // A typed price wins over the master price.
    for (const [sub, price] of Object.entries(typed)) {
      if (lockOf(sub)) continue;
      if (!samePrice(newPrices[sub], price)) handEdited.add(sub);
      newPrices[sub] = price;
    }

    // Billing-page PO lines that still carry the old price follow the new one.
    for (const j of jobs) {
      const line = lines[j.id];
      if (!line || lockOf(j.sub_service)) continue;
      const was = oldPrices[j.sub_service];
      const now = newPrices[j.sub_service];
      if (samePrice(line.amount, was) && !samePrice(was, now)) {
        await conn.query("UPDATE brigade_po_lines SET amount = ?, updated_by_user_id = ? WHERE id = ?", [now, user.id, line.id]);
        line.amount = now;
        linesUpdated += 1;
      }
    }

    // ---- Client PO typed at booking ----
    if (input.client_po) {
      const po = readPo({ client_po: input.client_po }, { strict: true });
      const changedNumber = (po.number || "").toLowerCase() !== (oldPo.number || "").toLowerCase();
      if (changedNumber && anyInvoiced) {
        throw withStatus("A service of this booking is already invoiced, so its PO number cannot change", 400);
      }
      if (changedNumber && linkedLines.length) {
        throw withStatus(
          `${linkedLines.map((j) => j.code).join(", ")} ${linkedLines.length === 1 ? "is" : "are"} on PO ${linkedLines[0] && lines[linkedLines[0].id].po_number} - to correct the PO number, use the pencil next to it on the PO page`,
          400
        );
      }
      newPo = po;
    }

    const newTotal = round2(Object.values(newPrices).reduce((sum, p) => sum + (Number(p) || 0), 0));
    await conn.query(
      `UPDATE brigade_booking_details
          SET bhk = ?, prices = ?, total_price = ?, client_po_number = ?, po_source = ?, po_date = ?, po_amount = ?
        WHERE booking_id = ?`,
      [newBhk, JSON.stringify(newPrices), newTotal, newPo.number, newPo.source, newPo.date, newPo.amount, bookingId]
    );

    // ---- History on every job of the booking ----
    const poChanged = JSON.stringify(newPo) !== JSON.stringify(oldPo);
    for (const j of jobs) {
      const parts = [];
      if (newBhk !== oldBhk) parts.push(`BHK ${oldBhk} -> ${newBhk}`);
      const was = oldPrices[j.sub_service];
      const now = newPrices[j.sub_service];
      if (!samePrice(was, now)) parts.push(`price ${rupeeText(was)} -> ${rupeeText(now)}${handEdited.has(j.sub_service) ? " (typed for this booking)" : ""}`);
      else if (newBhk !== oldBhk && lockOf(j.sub_service)) parts.push(`price kept at ${rupeeText(was)} (${lockOf(j.sub_service).toLowerCase()})`);
      if (poChanged) {
        parts.push(
          (newPo.number || "") !== (oldPo.number || "")
            ? `PO ${oldPo.number || "none"} -> ${newPo.number || "none"}`
            : "PO details updated"
        );
      }
      if (!parts.length) continue;
      await conn.query(
        `INSERT INTO job_history (id, job_id, action, message, metadata, visible_to_client, created_by_user_id, created_at)
         VALUES (?, ?, 'BOOKING_EDITED', ?, ?, 0, ?, NOW())`,
        [uuid(), j.id, `Booking edited: ${parts.join(" · ")}`.slice(0, 1000), JSON.stringify({ booking_id: bookingId, from: { bhk: oldBhk, price: was ?? null, po: oldPo }, to: { bhk: newBhk, price: now ?? null, po: newPo } }), user.id]
      );
    }
  }

  const newTotal = round2(Object.values(newPrices).reduce((sum, p) => sum + (Number(p) || 0), 0));
  const [bhkTypes] = await conn.query("SELECT name FROM brigade_bhk_types WHERE is_active = 1 ORDER BY sort_order ASC, name ASC");

  return {
    booking_id: bookingId,
    booking_code: names?.booking_code || null,
    company_id: bd.company_id,
    property: names?.property || null,
    site_name: names?.site_name || null,
    flat_number: bd.flat_number,
    bhk: newBhk,
    total_price: newTotal,
    client_po: newPo,
    bhk_types: bhkTypes.map((t) => t.name),
    services: jobs.map((j) => ({
      job_id: j.id,
      code: j.code,
      sub_service: j.sub_service,
      status: j.status,
      date: serviceDate(j),
      price: newPrices[j.sub_service] ?? null,
      old_price: oldPrices[j.sub_service] ?? null,
      locked: lockOf(j.sub_service),
      invoiced_in: invoices[j.id] || [],
      po_line: lines[j.id] ? { po_number: lines[j.id].po_number, amount: lines[j.id].amount } : null,
    })),
    can_change_bhk: subServices.some((s) => !lockOf(s)),
    po_number_lock:
      anyInvoiced
        ? "A service is already invoiced, so the PO number cannot change"
        : linkedLines.length
          ? `Services are on PO ${lines[linkedLines[0].id].po_number} - to correct the PO number, use the pencil next to it on the PO page`
          : null,
    changes: {
      bhk: newBhk !== oldBhk ? { from: oldBhk, to: newBhk } : null,
      total: !samePrice(oldTotal, newTotal) ? { from: oldTotal, to: newTotal } : null,
      po: JSON.stringify(newPo) !== JSON.stringify(oldPo),
      prices_typed: [...handEdited],
      master_updated: masterUpdated,
      master_note: masterNote,
      po_lines_updated: linesUpdated,
    },
  };
}

async function runBookingEdit(req, res, { input, save }) {
  let conn;
  try {
    if (!canEditBrigadeBooking(req.user)) throw withStatus("Only the Brigade Executive can edit a Brigade booking", 403);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const result = await applyBookingEdit(conn, String(req.params.bookingId), input, req.user);
    if (save) await conn.commit();
    else await conn.rollback();
    res.json(result);
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    sendError(res, err, save ? "Failed to save the booking" : "Failed to load the booking");
  } finally {
    if (conn) conn.release();
  }
}

// GET /api/brigade/bookings/:bookingId/edit
const getBookingForEdit = (req, res) => runBookingEdit(req, res, { input: null, save: false });
// POST /api/brigade/bookings/:bookingId/edit/preview { bhk, client_po }
const previewBookingEdit = (req, res) => runBookingEdit(req, res, { input: req.body || {}, save: false });
// PUT /api/brigade/bookings/:bookingId { bhk, client_po }
const saveBookingEdit = (req, res) => runBookingEdit(req, res, { input: req.body || {}, save: true });

/* ------------------------------------------------------------------ */
/* Flat requests: step 1 of a Brigade booking (flat only, no job yet)  */
/* ------------------------------------------------------------------ */

function sendRequestError(res, err, fallback) {
  if (err?.code === "ER_NO_SUCH_TABLE") {
    return res.status(500).json({ error: "Flat requests are not set up yet. Run database/brigade/03_brigade_flat_requests.sql on the database." });
  }
  return sendError(res, err, fallback);
}

const FLAT_REQUEST_SELECT = `
  SELECT r.id, r.company_id, co.name AS property, r.site_id, s.name AS site_name,
         r.flat_number, r.bhk, r.contact_id, c.name AS contact_name, c.phone AS contact_phone,
         r.address, r.client_po_number, r.po_source, DATE_FORMAT(r.po_date, '%Y-%m-%d') AS po_date,
         r.po_amount, r.notes, r.status, r.booking_id, r.created_at, r.booked_at,
         u.name AS created_by
  FROM brigade_flat_requests r
  LEFT JOIN companies co ON co.id = r.company_id
  LEFT JOIN sites s ON s.id = r.site_id
  LEFT JOIN contacts c ON c.id = r.contact_id
  LEFT JOIN users u ON u.id = r.created_by_user_id
`;

function toFlatRequest(row) {
  return { ...row, po_amount: row.po_amount === null ? null : Number(row.po_amount) };
}

// Property site + requested-by contact checks shared by requests and bookings.
async function readBrigadeSiteAndContact(db, companyId, siteId, contactId) {
  await assertBrigadeCompany(db, companyId);
  const [[site]] = await db.query(
    `SELECT id, name, address, city, state
     FROM sites WHERE id = ? AND company_id = ? AND is_active = 1`,
    [siteId, companyId]
  );
  if (!site) throw withStatus("Please choose the property site", 400);
  if (!contactId || !(await isBrigadeContact(db, contactId))) {
    throw withStatus("Please select who is requesting this booking", 400);
  }
  const [[contact]] = await db.query("SELECT company_id FROM contacts WHERE id = ?", [contactId]);
  if (String(contact?.company_id) !== String(site.id)) {
    throw withStatus("The requested-by contact must belong to the selected property site", 400);
  }
  return site;
}

// The services saved with pending flats: { [request_id]: [{ sub_service, price }] }.
async function loadRequestServices(db, requestIds) {
  if (!requestIds.length) return {};
  try {
    const [rows] = await db.query(
      `SELECT request_id, sub_service, price FROM brigade_flat_request_services
       WHERE request_id IN (?) ORDER BY sort_order ASC, sub_service ASC`,
      [requestIds]
    );
    const map = {};
    for (const r of rows) {
      (map[r.request_id] ||= []).push({ sub_service: r.sub_service, price: r.price === null ? null : Number(r.price) });
    }
    return map;
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return {}; // 06_brigade_flat_request_services.sql not run yet
    throw err;
  }
}

// POST /api/brigade/flat-requests
// { company_id, site_id, flat_number, bhk, contact_id, subServices?, address?, client_po?, notes? }
// A Brigade booking: the flat and the services Brigade asked for, saved to Pending at the
// price-master prices. Visit dates and team are set later ("Schedule & assign").
async function createFlatRequest(req, res) {
  let conn;
  try {
    const body = req.body || {};
    const companyId = trimString(body.company_id);
    const site = await readBrigadeSiteAndContact(pool, companyId, trimString(body.site_id), trimString(body.contact_id));
    const flat = await readFlatAndBhk(pool, companyId, body.flat_number, body.bhk);
    const subServices = readSubServices(body.subServices);
    let lines = [];
    if (subServices.length) {
      // Same rules as a booking: not already booked for the flat, and priced for its BHK.
      const open = summariseFlatJobs(await loadFlatJobs(pool, companyId, flat.flat_number))
        .filter((x) => x.state === "booked" && subServices.includes(x.sub_service));
      if (open.length) {
        throw withStatus(
          `Already booked for ${flat.flat_number}: ${open.map((x) => `${x.sub_service} (${x.job.code})`).join(", ")}`,
          409
        );
      }
      const quote = await quoteServices(pool, flat, subServices);
      // A price typed on the form is saved with the pending flat (this booking only).
      const typed = readCustomPrices(body.custom_prices, subServices);
      const unpriced = quote.missing.filter((s) => typed[s] === undefined);
      if (unpriced.length) {
        throw withStatus(`No price set for ${flat.flat_number} (${flat.bhk}): ${unpriced.join(", ")}`, 400);
      }
      lines = quote.lines.map((l) => (typed[l.sub_service] !== undefined ? { ...l, price: typed[l.sub_service] } : l));
    }
    const po = readPo(body);
    const notes = trimString(body.notes) || null;
    const siteAddress = [site.address, site.city, site.state].map(trimString).filter(Boolean).join(", ");
    const address = trimString(body.address) || siteAddress || null;

    const [[pending]] = await pool.query(
      "SELECT id FROM brigade_flat_requests WHERE company_id = ? AND flat_number = ? AND status = 'PENDING'",
      [companyId, flat.flat_number]
    );
    if (pending) throw withStatus(`${flat.flat_number} is already waiting for services in Pending`, 409);

    const id = uuid();
    conn = await pool.getConnection();
    await conn.beginTransaction();
    await conn.query(
      `INSERT INTO brigade_flat_requests
       (id, company_id, site_id, flat_number, bhk, contact_id, address,
        client_po_number, po_source, po_date, po_amount, notes, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, companyId, site.id, flat.flat_number, flat.bhk, trimString(body.contact_id), address,
        po.number, po.source, po.date, po.amount, notes, req.user.id]
    );
    for (const [i, line] of lines.entries()) {
      await conn.query(
        `INSERT INTO brigade_flat_request_services (id, request_id, sub_service, price, sort_order)
         VALUES (?, ?, ?, ?, ?)`,
        [uuid(), id, line.sub_service, line.price, i]
      );
    }
    await conn.commit();
    const [[row]] = await pool.query(`${FLAT_REQUEST_SELECT} WHERE r.id = ?`, [id]);
    const services = (await loadRequestServices(pool, [id]))[id] || [];
    res.status(201).json({ ...toFlatRequest(row), services, services_total: round2(services.reduce((t, x) => t + (x.price || 0), 0)) });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err?.code === "ER_NO_SUCH_TABLE") {
      return res.status(500).json({ error: "Pending services are not set up yet. Run database/brigade/06_brigade_flat_request_services.sql on the database." });
    }
    sendRequestError(res, err, "Failed to save the flat");
  } finally {
    if (conn) conn.release();
  }
}

// GET /api/brigade/flat-requests?status=PENDING|BOOKED|CANCELED
async function listFlatRequests(req, res) {
  try {
    const status = ["PENDING", "BOOKED", "CANCELED"].includes(req.query.status) ? req.query.status : "PENDING";
    const [rows] = await pool.query(
      `${FLAT_REQUEST_SELECT} WHERE r.status = ? ORDER BY r.created_at DESC`,
      [status]
    );
    const servicesBy = await loadRequestServices(pool, rows.map((r) => r.id));
    res.json(
      rows.map((r) => {
        const services = servicesBy[r.id] || [];
        return { ...toFlatRequest(r), services, services_total: round2(services.reduce((t, x) => t + (x.price || 0), 0)) };
      })
    );
  } catch (err) {
    sendRequestError(res, err, "Failed to load pending flats");
  }
}

// POST /api/brigade/flat-requests/:id/cancel
async function cancelFlatRequest(req, res) {
  try {
    const [result] = await pool.query(
      "UPDATE brigade_flat_requests SET status = 'CANCELED', canceled_at = NOW() WHERE id = ? AND status = 'PENDING'",
      [req.params.id]
    );
    if (!result.affectedRows) throw withStatus("This flat is not pending any more", 409);
    res.json({ success: true });
  } catch (err) {
    sendRequestError(res, err, "Failed to cancel");
  }
}

// Step 2: the booking body for a pending request — property, flat, BHK,
// requested by, address and PO always come from the request.
async function bookingBodyFromRequest(requestId, body) {
  const [[request]] = await pool.query(
    `SELECT id, company_id, site_id, flat_number, bhk, contact_id, address, notes,
            client_po_number, po_source, DATE_FORMAT(po_date, '%Y-%m-%d') AS po_date, po_amount, status
     FROM brigade_flat_requests WHERE id = ?`,
    [requestId]
  );
  if (!request) throw withStatus("Pending flat not found", 404);
  if (request.status !== "PENDING") throw withStatus("This flat is not pending any more", 409);
  const saved = (await loadRequestServices(pool, [requestId]))[requestId] || [];
  const picked = Array.isArray(body.subServices) && body.subServices.length ? body.subServices : saved.map((x) => x.sub_service);
  return {
    ...body,
    subServices: picked,
    // The prices saved when the flat was booked (Brigade's order).
    _request_prices: Object.fromEntries(saved.filter((x) => x.price !== null).map((x) => [x.sub_service, x.price])),
    company_id: request.company_id,
    site_id: request.site_id,
    contact_id: request.contact_id,
    flat_number: request.flat_number,
    bhk: request.bhk,
    address: request.address || body.address,
    notes: trimString(body.notes) || request.notes || null,
    client_po: {
      number: request.client_po_number || "",
      source: request.po_source || "",
      date: request.po_date || "",
      amount: request.po_amount,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Bookings list                                                       */
/* ------------------------------------------------------------------ */

// Shared filter: bookings whose site belongs to Brigade Group.
const BRIGADE_BOOKING_FROM = `
  FROM bookings b
  JOIN sites s ON s.is_active = 1 AND s.id = b.company_id
  JOIN companies co ON co.is_active = 1 AND co.id = s.company_id
  JOIN group_name g ON g.id = co.group_id AND g.name = ?
  LEFT JOIN contacts c ON c.id = b.contact_id
  LEFT JOIN brigade_booking_details bd ON bd.booking_id = b.id
`;

// GET /api/brigade/bookings — same shape as GET /api/bookings, plus Brigade details.
async function listBrigadeBookings(req, res) {
  try {
    const [bookings] = await pool.query(
      `SELECT
         b.id, b.code, b.contact_id, b.created_at, b.service_type,
         c.name AS contact_name, c.phone AS contact_phone, c.email AS contact_email,
         s.id AS company_id, co.name AS company_name, co.code AS company_code,
         co.type AS company_type, s.name AS company_site,
         bd.flat_number, bd.bhk, bd.prices, bd.total_price,
         bd.client_po_number, bd.po_source, bd.po_date, bd.po_amount
       ${BRIGADE_BOOKING_FROM}
       ORDER BY b.created_at DESC`,
      [BRIGADE_GROUP_NAME]
    );

    if (bookings.length) {
      const [jobs] = await pool.query(
        `SELECT j.id, j.booking_id, j.code, j.sub_service, j.status,
                COALESCE(j.is_archived, 0) AS is_archived, j.start_date
         FROM jobs j
         WHERE j.booking_id IN (?)
         ORDER BY j.created_at DESC`,
        [bookings.map((b) => b.id)]
      );
      const jobsByBooking = new Map();
      for (const job of jobs) {
        if (!jobsByBooking.has(job.booking_id)) jobsByBooking.set(job.booking_id, []);
        jobsByBooking.get(job.booking_id).push({ ...job, is_archived: Boolean(job.is_archived) });
      }
      for (const booking of bookings) {
        booking.jobs = jobsByBooking.get(booking.id) || [];
        booking.total_price = booking.total_price === null ? null : Number(booking.total_price);
        booking.po_amount = booking.po_amount === null ? null : Number(booking.po_amount);
      }
    }

    res.json(bookings);
  } catch (err) {
    sendError(res, err, "Failed to load bookings");
  }
}

/* ------------------------------------------------------------------ */
/* Job details + visit photos                                          */
/* ------------------------------------------------------------------ */

// Who may see a job's Brigade details / a visit's photo steps:
// admin, Brigade Executive, the job's supervisor, or a technician on the job.
async function canSeeJob(user, jobId) {
  if (user.role === "admin") return true;
  if (isBrigadeExecutive(user)) return isBrigadeJob(pool, jobId);
  const [[row]] = await pool.query(
    `SELECT 1 AS ok
     FROM jobs j
     WHERE j.id = ?
       AND (
         j.supervisor_id = ?
         OR JSON_CONTAINS(COALESCE(j.team, JSON_ARRAY()), CAST(? AS JSON))
         OR JSON_CONTAINS(COALESCE(j.team, JSON_ARRAY()), JSON_QUOTE(?))
         OR EXISTS (
           SELECT 1 FROM job_visits v
           JOIN visit_technicians vt ON vt.visit_id = v.id
           WHERE v.job_id = j.id AND vt.technician_id = ?
         )
         OR (? = 'branch_admin' AND j.branch_id = (SELECT branch_id FROM users WHERE id = ?))
       )`,
    [jobId, user.id, String(user.id), String(user.id), user.id, user.role, user.id]
  );
  return !!row;
}

// GET /api/brigade/jobs/:jobId — Brigade details of a job ({ is_brigade: false } otherwise).
async function getJobDetails(req, res) {
  try {
    const { jobId } = req.params;
    if (!(await canSeeJob(req.user, jobId))) throw withStatus("Job not found", 404);

    const [[row]] = await pool.query(
      `SELECT j.sub_service, j.booking_id, bd.flat_number, bd.bhk, bd.prices, bd.total_price,
              bd.client_po_number, bd.po_source, bd.po_date, bd.po_amount,
              co.name AS property, s.name AS site_name
       FROM jobs j
       JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
       LEFT JOIN companies co ON co.id = bd.company_id
       LEFT JOIN sites s ON s.id = bd.site_id
       WHERE j.id = ?`,
      [jobId]
    );
    if (!row) return res.json({ is_brigade: false });

    let prices = row.prices;
    if (typeof prices === "string") {
      try { prices = JSON.parse(prices); } catch { prices = {}; }
    }
    const servicePrice = prices?.[row.sub_service];

    res.json({
      is_brigade: true,
      booking_id: row.booking_id, // for Edit booking
      property: row.property,
      site_name: row.site_name,
      flat_number: row.flat_number,
      bhk: row.bhk,
      price: servicePrice === undefined ? null : Number(servicePrice),
      booking_total_price: Number(row.total_price),
      client_po_number: row.client_po_number,
      po_source: row.po_source,
      po_date: row.po_date,
      po_amount: row.po_amount === null ? null : Number(row.po_amount),
      min_visit_photos: MIN_VISIT_PHOTOS,
    });
  } catch (err) {
    sendError(res, err, "Failed to load job details");
  }
}

async function loadVisitForPhotos(user, visitId) {
  const [[visit]] = await pool.query(
    "SELECT id, job_id, status FROM job_visits WHERE id = ?",
    [visitId]
  );
  if (!visit || !(await canSeeJob(user, visit.job_id))) throw withStatus("Visit not found", 404);
  return visit;
}

// optional: this user may end the visit without photos (END_VISIT_WITHOUT_PHOTOS / admin), so
// the app doesn't hold End Visit back for them; they can still upload photos.
function photoStatus(visit, isBrigade, counts, optional = false) {
  const needed = isBrigade && !optional;
  return {
    visit_id: visit.id,
    job_id: visit.job_id,
    visit_status: visit.status,
    is_brigade: isBrigade,
    photos_optional: isBrigade && optional,
    required: needed ? MIN_VISIT_PHOTOS : 0,
    before: counts.before,
    after: counts.after,
    before_done: !needed || counts.before >= MIN_VISIT_PHOTOS,
    after_done: !needed || counts.after >= MIN_VISIT_PHOTOS,
  };
}

// GET /api/brigade/visits/:visitId/photos
async function getVisitPhotos(req, res) {
  try {
    const visit = await loadVisitForPhotos(req.user, req.params.visitId);
    const isBrigade = await isBrigadeJob(pool, visit.job_id);
    const counts = isBrigade ? await getVisitPhotoCounts(pool, visit.id) : { before: 0, after: 0 };
    res.json(photoStatus(visit, isBrigade, counts, canOverrideVisit(req.user, PERMISSIONS.END_VISIT_WITHOUT_PHOTOS)));
  } catch (err) {
    sendError(res, err, "Failed to load visit photos");
  }
}

// POST /api/brigade/visits/:visitId/photos/:phase  (phase = before | after)
// Opens a job update for the photos and returns its history_id; the app then
// uploads each photo with the existing POST /api/jobs/:jobId/attachments/upload.
async function startPhotoUpload(req, res) {
  try {
    const phase = trimString(req.params.phase).toLowerCase();
    if (phase !== "before" && phase !== "after") throw withStatus("Phase must be before or after", 400);

    const visit = await loadVisitForPhotos(req.user, req.params.visitId);
    if (!(await isBrigadeJob(pool, visit.job_id))) {
      throw withStatus("Before/after photos are only for Brigade jobs", 400);
    }
    if (visit.status !== "IN_PROGRESS") {
      throw withStatus("Start the visit before uploading photos", 400);
    }
    if (phase === "after") {
      const counts = await getVisitPhotoCounts(pool, visit.id);
      if (counts.before < MIN_VISIT_PHOTOS) {
        throw withStatus(
          `Upload at least ${MIN_VISIT_PHOTOS} before-work photo${MIN_VISIT_PHOTOS === 1 ? "" : "s"} first`,
          400
        );
      }
    }

    const historyId = uuid();
    const action = phase === "before" ? PHOTO_PHASES.BEFORE : PHOTO_PHASES.AFTER;
    const message = phase === "before" ? "Before work photos" : "After work photos";
    await pool.query(
      `INSERT INTO job_history
       (id, job_id, action, message, metadata, visible_to_client, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, NOW())`,
      [historyId, visit.job_id, action, message, JSON.stringify({ visit_id: visit.id }), req.user.id]
    );

    res.json({ history_id: historyId, job_id: visit.job_id, action });
  } catch (err) {
    sendError(res, err, "Failed to start photo upload");
  }
}

/* ------------------------------------------------------------------ */
/* Billing: client PO -> services + billed amounts                     */
/* ------------------------------------------------------------------ */

// A service is one job of a Brigade booking. Its PO is the one it was linked
// to on the Billing page (brigade_po_lines -> customer_pos, source BRIGADE), else the PO typed
// during booking (brigade_booking_details, read only). Canceled jobs are left out.
const BILLING_PO_OF_JOB = "COALESCE(p.po_number, NULLIF(TRIM(bd.client_po_number), ''))";
const BILLING_SERVICE_SELECT = `
  SELECT j.id AS job_id, j.code, j.sub_service, j.status, j.start_date, j.booking_id, j.address AS service_address,
         bd.company_id, co.name AS property, bd.flat_number, bd.bhk, bd.prices,
         NULLIF(TRIM(bd.client_po_number), '') AS booking_po,
         l.id AS line_id, l.amount AS line_amount,
         ${BILLING_PO_OF_JOB} AS po_number
  FROM jobs j
  JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
  LEFT JOIN companies co ON co.id = bd.company_id
  LEFT JOIN brigade_po_lines l ON l.job_id = j.id
  LEFT JOIN customer_pos p ON p.id = l.po_id
  WHERE j.status <> 'CANCELED'
`;
const BILLING_SERVICE_ORDER = "ORDER BY co.name ASC, bd.flat_number ASC, j.created_at ASC";
// Billing (PO pages, the PO list, Add services, invoices) shows a service only once it is
// completed; one not started or in progress appears there when it is done.
const BILLING_COMPLETED_ONLY = "AND j.status = 'COMPLETED'";

function readPoNumber(value) {
  const number = trimString(value);
  if (!number) throw withStatus("Enter a PO number", 400);
  if (number.length > 100) throw withStatus("PO number is too long", 400);
  return number;
}

// PO numbers match like the database does (case-insensitive).
function samePo(a, b) {
  return String(a || "").toLowerCase() === String(b || "").toLowerCase();
}

function toAmount(value) {
  return value === null || value === undefined ? null : Number(value);
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

// Prices typed on the form for this booking only - { sub_service: price }. The price master is never
// changed. Only the booked services are read; an empty value means "use the master price".
const MAX_TYPED_PRICE = 10000000;
function readCustomPrices(value, subServices) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [sub, raw] of Object.entries(value)) {
    if (!subServices.includes(sub)) continue;
    if (raw === "" || raw === null || raw === undefined) continue;
    const price = parsePrice(raw);
    if (price === null) throw withStatus(`Enter a valid price for ${sub}`, 400);
    if (price > MAX_TYPED_PRICE) throw withStatus(`The price for ${sub} is too high`, 400);
    out[sub] = price;
  }
  return out;
}

function toBillingService(row) {
  let prices = row.prices;
  if (typeof prices === "string") {
    try { prices = JSON.parse(prices); } catch { prices = {}; }
  }
  const bookedPrice = toAmount(prices?.[row.sub_service]);
  const saved = Boolean(row.line_id);
  return {
    job_id: row.job_id,
    code: row.code,
    sub_service: row.sub_service,
    status: row.status,
    start_date: row.start_date,
    booking_id: row.booking_id,
    company_id: row.company_id,
    property: row.property,
    flat_number: row.flat_number,
    bhk: row.bhk,
    // The service address typed in the booking form (Ship To on the invoice).
    service_address: row.service_address || "",
    po_number: row.po_number,
    booked_price: bookedPrice,
    // Until an amount is saved it starts at the price booked for the service.
    amount: saved ? Number(row.line_amount) : bookedPrice,
    amount_saved: saved,
    // Came with the PO typed during booking (cannot be moved off this PO).
    from_booking: Boolean(row.booking_po) && samePo(row.booking_po, row.po_number),
  };
}

// GST is fixed at 18%: CGST 9% + SGST 9% on the service value (prices exclude GST).
// The client PO amount INCLUDES GST, so it is compared with service value + GST.
const GST_HALF_RATE = 0.09;
function gstOn(value) {
  const base = round2(value);
  const half = round2(base * GST_HALF_RATE);
  return { base, cgst: half, sgst: half, gst: round2(half * 2), total: round2(base + half * 2) };
}

/**
 * Totals of a PO. The PO amount (incl. GST) is used up only by tax invoices generated on it:
 * balance = PO amount - invoiced (incl. GST). Services on the PO (assigned / completed) and pending
 * flats are shown as what is still to come, not taken off the balance.
 */
function billingTotals(poAmount, services, pendingValue = 0, invoicedTotal = 0) {
  const billed = round2(services.reduce((sum, s) => sum + (s.amount || 0), 0));
  const booked = round2(services.reduce((sum, s) => sum + (s.booked_price || 0), 0));
  const tax = gstOn(billed);
  const pending = gstOn(pendingValue);
  const invoiced = round2(invoicedTotal);
  return {
    po_amount: poAmount, // incl. GST
    booked,
    billed, // service value, excl. GST
    cgst: tax.cgst,
    sgst: tax.sgst,
    gst: tax.gst,
    billed_incl: tax.total,
    // Pending flats on this PO, not scheduled yet (PO tab / booking form check).
    pending_value: pending.base,
    pending_incl: pending.total,
    invoiced, // tax invoices generated on this PO, incl. GST
    balance: poAmount === null ? null : round2(poAmount - invoiced),
    services: services.length,
  };
}

// Pending flats that carry a PO number: { [po lower-case]: { header, value, flats: [...] } }.
async function loadPendingByPo(db, number = null) {
  try {
    const [rows] = await db.query(
      `SELECT r.id, TRIM(r.client_po_number) AS po_number, r.po_source,
              DATE_FORMAT(r.po_date, '%Y-%m-%d') AS po_date, r.po_amount, r.created_at,
              r.flat_number, r.bhk, co.name AS property,
              (SELECT COALESCE(SUM(rs.price), 0) FROM brigade_flat_request_services rs WHERE rs.request_id = r.id) AS value
       FROM brigade_flat_requests r
       LEFT JOIN companies co ON co.id = r.company_id
       WHERE r.status = 'PENDING' AND NULLIF(TRIM(r.client_po_number), '') IS NOT NULL
         ${number ? "AND TRIM(r.client_po_number) = ?" : ""}
       ORDER BY r.created_at DESC`,
      number ? [number] : []
    );
    const services = await loadRequestServices(db, rows.map((r) => r.id));
    const map = {};
    for (const r of rows) {
      const key = r.po_number.toLowerCase();
      const e = (map[key] ||= {
        header: { po_number: r.po_number, po_source: r.po_source, po_date: r.po_date, po_amount: r.po_amount, updated_at: r.created_at },
        value: 0,
        flats: [],
      });
      for (const k of ["po_source", "po_date", "po_amount"]) {
        if ((e.header[k] === null || e.header[k] === undefined || e.header[k] === "") && r[k] !== null && r[k] !== undefined && r[k] !== "") e.header[k] = r[k];
      }
      e.value = round2(e.value + Number(r.value || 0));
      e.flats.push({ request_id: r.id, property: r.property, flat_number: r.flat_number, bhk: r.bhk, value: Number(r.value || 0), po_amount: r.po_amount === null ? null : Number(r.po_amount), services: services[r.id] || [] });
    }
    return map;
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return {};
    throw err;
  }
}

// Invoices each service of a PO is already on: { [job_id]: ["BSPMPL26-27/5000", ...] }.
async function loadInvoicedJobs(db, number) {
  try {
    const [rows] = await db.query(
      `SELECT l.job_id, i.invoice_number
       FROM billing_invoice_lines l
       JOIN billing_invoices i ON i.id = l.invoice_id AND i.source = 'BRIGADE' AND i.status = 'ISSUED'
       JOIN billing_invoice_pos ip ON ip.invoice_id = i.id
       JOIN customer_pos p ON p.id = ip.po_id AND p.source = 'BRIGADE'
       WHERE p.brigade_po_key = LOWER(TRIM(?)) AND l.job_id IS NOT NULL
       ORDER BY i.created_at ASC`,
      [number]
    );
    const map = {};
    for (const r of rows) (map[r.job_id] ||= []).push(r.invoice_number);
    return map;
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return {};
    throw err;
  }
}

const PO_HEADER_COLUMNS = "po_source, DATE_FORMAT(po_date, '%Y-%m-%d') AS po_date, po_amount";

// PO details: saved on the Billing page, else from the latest booking with that PO.
async function loadPoHeader(db, number) {
  const [[saved]] = await db.query(
    `SELECT id, po_number, ${PO_HEADER_COLUMNS} FROM customer_pos WHERE source = 'BRIGADE' AND brigade_po_key = LOWER(TRIM(?))`,
    [number]
  );
  if (saved) return { ...saved, header_from: "billing" };
  const [[booked]] = await db.query(
    `SELECT TRIM(client_po_number) AS po_number, ${PO_HEADER_COLUMNS}
     FROM brigade_booking_details
     WHERE TRIM(client_po_number) = ?
     ORDER BY created_at DESC
     LIMIT 1`,
    [number]
  );
  return booked ? { ...booked, id: null, header_from: "booking" } : null;
}

// One PO: its details, services and totals. Billing sees completed services only; the PO tab
// passes { allStatuses: true } to see every service assigned to the PO (not canceled).
/** Invoiced total (incl. GST) per PO number (lower case): Map. Empty before the invoice tables exist. */
async function loadInvoicedTotals(db, number = null) {
  try {
    const [rows] = await db.query(
      `SELECT p.brigade_po_key AS po, COALESCE(SUM(i.total), 0) AS total
         FROM billing_invoices i
         JOIN billing_invoice_pos ip ON ip.invoice_id = i.id
         JOIN customer_pos p ON p.id = ip.po_id AND p.source = 'BRIGADE'
        WHERE i.source = 'BRIGADE' AND i.status = 'ISSUED' ${number ? "AND p.brigade_po_key = LOWER(TRIM(?))" : ""}
        GROUP BY p.brigade_po_key`,
      number ? [number] : []
    );
    return new Map(rows.map((r) => [r.po, Number(r.total) || 0]));
  } catch (err) {
    if (err.code === "ER_NO_SUCH_TABLE") return new Map();
    throw err;
  }
}

async function loadBillingPo(db, number, { allStatuses = false } = {}) {
  const header = await loadPoHeader(db, number);
  const [rows] = await db.query(
    `${BILLING_SERVICE_SELECT} ${allStatuses ? "" : BILLING_COMPLETED_ONLY} AND ${BILLING_PO_OF_JOB} = ? ${BILLING_SERVICE_ORDER}`,
    [number]
  );
  const invoiced = await loadInvoicedJobs(db, header?.po_number || rows[0]?.po_number || number);
  const services = rows.map((row) => ({ ...toBillingService(row), invoiced_in: invoiced[row.job_id] || [] }));
  const pending = (await loadPendingByPo(db, number))[String(number).toLowerCase()] || null;
  const head = header || (pending ? { ...pending.header, header_from: "pending" } : null);
  const poAmount = toAmount(head?.po_amount);
  const poNo = head?.po_number || rows[0]?.po_number || number;
  const invoicedTotal = (await loadInvoicedTotals(db, poNo)).get(String(poNo).trim().toLowerCase()) || 0;
  return {
    po_number: poNo,
    is_new: !head && !services.length,
    header_from: head?.header_from || null, // "billing" | "booking" | "pending" | null
    po_source: head?.po_source ?? null,
    po_date: head?.po_date ?? null,
    po_amount: poAmount,
    services,
    pending_flats: pending?.flats || [],
    totals: billingTotals(poAmount, services, pending?.value || 0, invoicedTotal),
  };
}

function sendBillingError(res, err, fallback) {
  if (err?.code === "ER_NO_SUCH_TABLE") {
    return res.status(500).json({ error: "Billing is not set up yet. Run database/brigade/02_brigade_billing.sql on the database." });
  }
  return sendError(res, err, fallback);
}

// Every PO with its totals: saved Brigade POs (customer_pos, source BRIGADE) and bookings that typed a PO.
// Billing counts completed services only; the PO tab counts every assigned service.
async function listPos({ allStatuses = false } = {}) {
  const [saved] = await pool.query(
    `SELECT po_number, ${PO_HEADER_COLUMNS}, updated_at FROM customer_pos WHERE source = 'BRIGADE'`
  );
  const [booked] = await pool.query(
    `SELECT TRIM(client_po_number) AS po_number, ${PO_HEADER_COLUMNS}, created_at AS updated_at
     FROM brigade_booking_details
     WHERE NULLIF(TRIM(client_po_number), '') IS NOT NULL
     ORDER BY created_at DESC`
  );
  const [rows] = await pool.query(
    `${BILLING_SERVICE_SELECT} ${allStatuses ? "" : BILLING_COMPLETED_ONLY} AND ${BILLING_PO_OF_JOB} IS NOT NULL ${BILLING_SERVICE_ORDER}`
  );

  const byPo = new Map();
  const entry = (number) => {
    const key = String(number).toLowerCase();
    if (!byPo.has(key)) byPo.set(key, { header: null, services: [] });
    return byPo.get(key);
  };
  for (const po of saved) entry(po.po_number).header = { ...po, header_from: "billing" };
  for (const po of booked) {
    const e = entry(po.po_number);
    if (!e.header) e.header = { ...po, header_from: "booking" }; // latest booking first
  }
  for (const row of rows) entry(row.po_number).services.push(toBillingService(row));
  // POs typed on pending flats (booked, not scheduled yet) are POs too.
  const pendingBy = await loadPendingByPo(pool);
  for (const [key, p] of Object.entries(pendingBy)) {
    const e = entry(key);
    if (!e.header) e.header = { ...p.header, header_from: "pending" };
    e.pending = p;
  }

  const invoicedBy = await loadInvoicedTotals(pool);
  // Services already on an issued invoice: what is left to invoice is counted per service, not as
  // "work value - invoiced amount" (an invoice can be for a different amount than the services).
  const [onInvoice] = await pool.query(
    `SELECT DISTINCT l.job_id FROM billing_invoice_lines l
       JOIN billing_invoices i ON i.id = l.invoice_id AND i.source = 'BRIGADE' AND i.status = 'ISSUED'
      WHERE l.job_id IS NOT NULL`
  ).catch((err) => (err.code === "ER_NO_SUCH_TABLE" ? [[]] : Promise.reject(err)));
  const invoicedJobs = new Set(onInvoice.map((r) => r.job_id));
  // POs with a generated invoice (draft or issued): their number can't be changed (renameBillingPo).
  const [withInvoice] = await pool.query(
    `SELECT DISTINCT p.brigade_po_key AS po_key FROM billing_invoice_pos ip
       JOIN billing_invoices i ON i.id = ip.invoice_id AND i.status <> 'CANCELLED'
       JOIN customer_pos p ON p.id = ip.po_id AND p.source = 'BRIGADE'`
  ).catch((err) => (err.code === "ER_NO_SUCH_TABLE" ? [[]] : Promise.reject(err)));
  const invoicedPos = new Set(withInvoice.map((r) => r.po_key));
  const list = [...byPo.values()].map(({ header, services, pending }) => {
    const poAmount = toAmount(header?.po_amount);
    const poNo = header?.po_number || services[0]?.po_number;
    const notOnInvoice = services.filter((s) => !invoicedJobs.has(s.job_id));
    const value = (list) => round2(list.reduce((t, s) => t + (s.amount || 0), 0));
    const totals = billingTotals(poAmount, services, pending?.value || 0, invoicedBy.get(String(poNo || "").trim().toLowerCase()) || 0);
    // incl. GST: services not on an invoice yet / of those, the completed ones (ready to invoice)
    totals.uninvoiced_incl = gstOn(value(notOnInvoice)).total;
    totals.ready_incl = gstOn(value(notOnInvoice.filter((s) => s.status === "COMPLETED"))).total;
    totals.ready_services = notOnInvoice.filter((s) => s.status === "COMPLETED").length;
    return {
      po_number: header?.po_number || services[0]?.po_number,
      header_from: header?.header_from || null,
      po_source: header?.po_source ?? null,
      po_date: header?.po_date ?? null,
      properties: [...new Set([...services, ...(pending?.flats || [])].map((s) => s.property).filter(Boolean))],
      flats: [...new Set([...services, ...(pending?.flats || [])].map((s) => s.flat_number).filter(Boolean))],
      updated_at: header?.updated_at ?? null,
      totals,
      has_invoice: invoicedPos.has(String(poNo || "").trim().toLowerCase()),
      pending_flats: pending?.flats.length || 0,
      // How far the work has got: services done vs assigned (PO tab).
      completed: services.filter((s) => s.status === "COMPLETED").length,
    };
  });
  list.sort((a, b) =>
    String(b.po_date || "").localeCompare(String(a.po_date || "")) ||
    String(a.po_number).localeCompare(String(b.po_number))
  );
  return list;
}

// GET /api/brigade/billing/pos — every PO with its totals (completed services).
async function listBillingPos(req, res) {
  try {
    res.json(await listPos());
  } catch (err) {
    sendBillingError(res, err, "Failed to load POs");
  }
}

// GET /api/brigade/pos — the PO tab: every PO with every service assigned to it, any status.
async function listAllPos(req, res) {
  try {
    res.json(await listPos({ allStatuses: true }));
  } catch (err) {
    sendBillingError(res, err, "Failed to load POs");
  }
}

// GET /api/brigade/dashboard?month=YYYY-MM - per property booked -> completed -> on PO -> invoiced -> paid,
// the totals, and the POs that need attention (used up / over, nearly used up, no amount).
/** The dashboard filters from the query string (shared by the dashboard and its flat lists). */
function readDashboardFilters(q = {}) {
  const month = trimString(q.month);
  if (month && !/^\d{4}-\d{2}$/.test(month)) throw withStatus("month must be YYYY-MM", 400);
  const day = (v, name) => {
    const s = trimString(v);
    if (s && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw withStatus(`${name} must be YYYY-MM-DD`, 400);
    return s || null;
  };
  const list = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 100);
  return {
    month: month || null, from: day(q.from, "from"), to: day(q.to, "to"),
    companyIds: list(q.company_ids), services: list(q.services),
    po: ["with", "without"].includes(q.po) ? q.po : null,
    status: ["done", "open"].includes(q.status) ? q.status : null,
  };
}

/**
 * POs that need revision - the work on them (services + pending flats, incl. GST) is more than the PO
 * amount. Same rule as the PO page's "Needs revision" tab. Returns lower-case PO numbers.
 */
function revisionPoSet(pos) {
  const out = new Set();
  for (const p of pos) {
    const amount = p.totals.po_amount;
    if (amount === null || amount === undefined) continue;
    const assigned = (p.totals.billed_incl ?? p.totals.billed ?? 0) + (p.totals.pending_incl || 0);
    if (assigned > Number(amount) + 0.5) out.add(String(p.po_number).trim().toLowerCase());
  }
  return out;
}

async function getDashboard(req, res) {
  try {
    const filters = readDashboardFilters(req.query || {});
    const { companyIds } = filters;
    // POs to watch: those with services of the chosen properties (all POs when no property is chosen)
    let pos = await listPos({ allStatuses: true });
    const revisionPos = revisionPoSet(pos);
    const data = await brigadeDashboard({ ...filters, revisionPos });
    if (companyIds.length) {
      const names = new Set(data.properties.map((p) => p.property));
      pos = pos.filter((p) => (p.properties || []).some((n) => names.has(n)));
    }
    // A chosen period takes the POs dated in it: the PO date (YYYY-MM-DD), else the day it was entered.
    const { from: poFrom, to: poTo } = data.filters;
    const dayOf = (p) => {
      if (p.po_date) return String(p.po_date).slice(0, 10);
      const d = p.updated_at ? new Date(p.updated_at) : null;
      return d && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : null;
    };
    if (poFrom || poTo) {
      pos = pos.filter((p) => { const d = dayOf(p); return d && (!poFrom || d >= poFrom) && (!poTo || d <= poTo); });
    }
    const alerts = [];
    for (const p of pos) {
      const amount = p.totals.po_amount;
      if (amount === null || amount === undefined) {
        if (p.totals.services) alerts.push({ po_number: p.po_number, kind: "NO_AMOUNT", properties: p.properties, po_amount: null, invoiced: p.totals.invoiced, balance: null });
        continue;
      }
      const balance = p.totals.balance;
      if (balance <= 0.5) alerts.push({ po_number: p.po_number, kind: balance < -0.5 ? "OVER" : "USED_UP", properties: p.properties, po_amount: amount, invoiced: p.totals.invoiced, balance });
      else if (balance < amount * 0.1) alerts.push({ po_number: p.po_number, kind: "NEARLY_USED", properties: p.properties, po_amount: amount, invoiced: p.totals.invoiced, balance });
    }
    const order = { OVER: 0, USED_UP: 1, NEARLY_USED: 2, NO_AMOUNT: 3 };
    alerts.sort((a, b) => order[a.kind] - order[b.kind] || String(a.po_number).localeCompare(String(b.po_number)));
    // Every PO with its money (all incl. GST): amount, invoiced, on the PO but not invoiced yet
    // (its services not on an invoice + pending flats, with GST), balance (amount - invoiced)
    // and what is free after the work already on it.
    const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
    const state = (amount, balance, free) =>
      amount === null || amount === undefined ? "NO_AMOUNT"
        : balance < -0.5 ? "OVER" : balance <= 0.5 ? "USED_UP" : balance < amount * 0.1 ? "NEARLY_USED" : free < -0.5 ? "OVER_COMMITTED" : "OK";
    const poList = pos.map((p) => {
      const amount = p.totals.po_amount;
      const invoiced = r2(p.totals.invoiced);
      // Work on the PO not invoiced yet: its services not on an invoice + its pending flats (incl. GST).
      const notInvoiced = r2((p.totals.uninvoiced_incl ?? 0) + (p.totals.pending_incl || 0));
      const balance = amount === null || amount === undefined ? null : r2(amount - invoiced);
      const free = balance === null ? null : r2(balance - notInvoiced);
      return {
        po_number: p.po_number, po_date: p.po_date, properties: p.properties || [], services: p.totals.services,
        po_amount: amount, invoiced, not_invoiced: notInvoiced, balance, free,
        used_pct: amount ? Math.round((invoiced / amount) * 100) : null, state: state(amount, balance, free),
      };
    });
    const withAmount = poList.filter((p) => p.po_amount !== null && p.po_amount !== undefined);
    const sumOf = (rows, k) => r2(rows.reduce((t, p) => t + (Number(p[k]) || 0), 0));
    const summary = {
      count: poList.length,
      with_amount: withAmount.length,
      no_amount: poList.length - withAmount.length,
      po_amount: sumOf(withAmount, "po_amount"),
      invoiced: sumOf(withAmount, "invoiced"),
      not_invoiced: sumOf(withAmount, "not_invoiced"),
      balance: sumOf(withAmount, "balance"),
      free: r2(withAmount.reduce((t, p) => t + Math.max(p.free, 0), 0)),
      over: poList.filter((p) => ["OVER", "USED_UP"].includes(p.state)).length,
      nearly: poList.filter((p) => p.state === "NEARLY_USED").length,
      over_committed: poList.filter((p) => p.state === "OVER_COMMITTED").length,
      // POs whose work is more than their amount (PO page "Needs revision")
      revision: pos.filter((p) => revisionPos.has(String(p.po_number).trim().toLowerCase())).length,
    };
    res.json({ ...data, pos: { count: pos.length, value: summary.po_amount, by_po_date: Boolean(poFrom || poTo), alerts, summary, list: poList } });
  } catch (err) {
    sendBillingError(res, err, "Failed to load the dashboard");
  }
}

// GET /api/brigade/dashboard/options - the properties and service names the dashboard filters offer.
// GET /api/brigade/dashboard/flats?card=&<dashboard filters> - the flats (projects) behind a dashboard
// card, worked out exactly as the card counts them, so the list always matches the number.
const FLAT_CARDS = {
  all: () => true,
  completed: (f) => f.state === "COMPLETED",
  partly: (f) => f.state === "PARTLY_DONE",
  not_started: (f) => f.state === "NOT_STARTED",
  no_po: (f) => f.no_po,
  invoiced: (f) => f.invoiced_services > 0,
  ready: (f) => f.ready_services > 0,
  revision: (f) => f.revision_services > 0,
  todo: (f) => f.waiting_services.length > 0 || f.open_services.length > 0,
};
async function getDashboardFlats(req, res) {
  try {
    const card = Object.hasOwn(FLAT_CARDS, req.query?.card) ? req.query.card : "all";
    const revisionPos = revisionPoSet(await listPos({ allStatuses: true }));
    const data = await brigadeDashboard({ ...readDashboardFilters(req.query || {}), withFlats: true, revisionPos });
    const flats = data.flats
      .filter(FLAT_CARDS[card])
      .sort((a, b) => String(a.property).localeCompare(String(b.property)) || a.flat.localeCompare(b.flat));
    res.json({ card, filters: data.filters, count: flats.length, flats });
  } catch (err) {
    sendBillingError(res, err, "Failed to load the flats");
  }
}

async function getDashboardOptions(req, res) {
  try {
    res.json(await dashboardOptions());
  } catch (err) {
    sendBillingError(res, err, "Failed to load the filters");
  }
}

// GET /api/brigade/pos/detail?number= — one PO with all its services (any status) and amounts.
async function getPoDetail(req, res) {
  try {
    const number = readPoNumber(req.query.number);
    // A number that is not a PO yet opens as a new PO (created when it is first saved).
    res.json(await loadBillingPo(pool, number, { allStatuses: true }));
  } catch (err) {
    sendBillingError(res, err, "Failed to load PO");
  }
}

// GET /api/brigade/billing/po?number= — one PO: details, services, amounts.
async function getBillingPo(req, res) {
  try {
    const number = readPoNumber(req.query.number);
    res.json(await loadBillingPo(pool, number));
  } catch (err) {
    sendBillingError(res, err, "Failed to load PO");
  }
}

// GET /api/brigade/billing/unassigned-services?company_id=&flat_number=
// Brigade services that are not under any PO yet.
async function listUnassignedServices(req, res) {
  try {
    const params = [];
    let filter = ` AND l.id IS NULL AND NULLIF(TRIM(bd.client_po_number), '') IS NULL`;
    const companyId = trimString(req.query.company_id);
    const flatNumber = trimString(req.query.flat_number);
    if (companyId) {
      filter += " AND bd.company_id = ?";
      params.push(companyId);
    }
    if (flatNumber) {
      filter += " AND bd.flat_number LIKE ?";
      params.push(`%${flatNumber}%`);
    }
    const [rows] = await pool.query(
      `${BILLING_SERVICE_SELECT} ${filter} ${BILLING_SERVICE_ORDER} LIMIT 5000`,
      params
    );
    res.json(rows.map(toBillingService));
  } catch (err) {
    sendBillingError(res, err, "Failed to load services");
  }
}

function readBillingLines(body) {
  const lines = (Array.isArray(body?.lines) ? body.lines : []).map((line) => {
    const jobId = trimString(String(line?.job_id ?? ""));
    if (!jobId) throw withStatus("Each service needs a job id", 400);
    const amount = parsePrice(line?.amount);
    if (amount === null) throw withStatus("Enter an amount of 0 or more for every service", 400);
    return { jobId, amount };
  });
  const ids = lines.map((l) => l.jobId);
  if (new Set(ids).size !== ids.length) throw withStatus("A service is listed twice", 400);

  const removeIds = [...new Set(
    (Array.isArray(body?.remove_job_ids) ? body.remove_job_ids : [])
      .map((id) => trimString(String(id ?? "")))
      .filter(Boolean)
  )];
  if (removeIds.some((id) => ids.includes(id))) {
    throw withStatus("A service cannot be both saved and removed", 400);
  }
  return { lines, removeIds };
}

// PUT /api/brigade/billing/po
// { po_number, po_source, po_date, po_amount, lines: [{ job_id, amount }], remove_job_ids: [] }
/**
 * The id of the Brigade PO with this number, creating the PO (customer_pos, source BRIGADE) when the
 * number was only typed on a booking / pending flat - with that booking's PO details. In the caller's
 * transaction.
 */
async function ensureBrigadePo(conn, number, userId) {
  const [[existing]] = await conn.query(
    "SELECT id, po_number FROM customer_pos WHERE source = 'BRIGADE' AND brigade_po_key = LOWER(TRIM(?)) FOR UPDATE",
    [number]
  );
  if (existing) return existing;
  const header = await loadPoHeader(conn, number);
  const id = uuid();
  const poNumber = header?.po_number || String(number).trim();
  await conn.query(
    `INSERT INTO customer_pos (id, source, company_id, po_number, po_source, po_date, po_amount, po_kind, status, created_by, updated_by)
     VALUES (?, 'BRIGADE', NULL, ?, ?, ?, ?, 'STANDARD', 'ACTIVE', ?, ?)`,
    [id, poNumber, header?.po_source ?? null, header?.po_date ?? null, header?.po_amount ?? null, userId, userId]
  );
  return { id, po_number: poNumber };
}

async function saveBillingPo(req, res) {
  let conn;
  try {
    const body = req.body || {};
    const number = readPoNumber(body.po_number);
    const header = readPo({
      client_po: { number, source: body.po_source, date: body.po_date, amount: body.po_amount },
    });
    const { lines, removeIds } = readBillingLines(body);

    conn = await pool.getConnection();
    await conn.beginTransaction();

    // Upsert the PO. A new one keeps the spelling typed during booking, if any.
    const [[existing]] = await conn.query(
      "SELECT id, po_number FROM customer_pos WHERE source = 'BRIGADE' AND brigade_po_key = LOWER(TRIM(?)) FOR UPDATE",
      [number]
    );
    let poId = existing?.id;
    let poNumber = existing?.po_number || number;
    if (poId) {
      await conn.query(
        `UPDATE customer_pos SET po_source = ?, po_date = ?, po_amount = ?, updated_by = ?
         WHERE id = ? AND source = 'BRIGADE'`,
        [header.source, header.date, header.amount, req.user.id, poId]
      );
    } else {
      const [[booked]] = await conn.query(
        `SELECT TRIM(client_po_number) AS po_number FROM brigade_booking_details
         WHERE TRIM(client_po_number) = ? LIMIT 1`,
        [number]
      );
      poNumber = booked?.po_number || number;
      poId = uuid();
      await conn.query(
        `INSERT INTO customer_pos
         (id, source, company_id, po_number, po_source, po_date, po_amount, po_kind, status, created_by, updated_by)
         VALUES (?, 'BRIGADE', NULL, ?, ?, ?, ?, 'STANDARD', 'ACTIVE', ?, ?)`,
        [poId, poNumber, header.source, header.date, header.amount, req.user.id, req.user.id]
      );
    }

    await upsertPoLines(conn, poId, poNumber, lines, req.user.id);

    if (removeIds.length) {
      await conn.query("DELETE FROM brigade_po_lines WHERE po_id = ? AND job_id IN (?)", [poId, removeIds]);
    }

    await conn.commit();
    res.json(await loadBillingPo(pool, poNumber));
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err?.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "This PO or service was just changed by someone else. Please reload." });
    }
    sendBillingError(res, err, "Failed to save PO");
  } finally {
    if (conn) conn.release();
  }
}

// PUT /api/brigade/pos/rename { from, to } - corrects a PO's number (admin + Brigade Executive).
// The PO keeps its id, so its services (brigade_po_lines), files and invoices (billing_invoice_pos)
// follow it; the bookings and pending flat requests that typed the old number get the new one.
// Refused once an invoice (draft or issued; a cancelled one doesn't count) is generated on the PO -
// that invoice carries the number - and when another PO already has the new number (POs are never
// merged by a rename). Each job on the PO gets a BOOKING_EDITED line.
async function renameBillingPo(req, res) {
  let conn;
  try {
    if (!canEditBrigadeBooking(req.user)) throw withStatus("Only the Brigade Executive can change a PO number", 403);
    const from = readPoNumber(req.body?.from);
    const to = readPoNumber(req.body?.to);

    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[po]] = await conn.query(
      "SELECT id, po_number FROM customer_pos WHERE source = 'BRIGADE' AND brigade_po_key = LOWER(TRIM(?)) FOR UPDATE",
      [from]
    );
    if (!po) throw withStatus(`PO ${from} was not found`, 404);
    if (po.po_number === to) throw withStatus("That is already the PO number", 400);
    const [[invoice]] = await conn.query(
      `SELECT i.invoice_number, i.status FROM billing_invoice_pos ip JOIN billing_invoices i ON i.id = ip.invoice_id
       WHERE ip.po_id = ? AND i.status <> 'CANCELLED' ORDER BY i.status = 'ISSUED' DESC LIMIT 1`,
      [po.id]
    );
    if (invoice) {
      throw withStatus(
        `An invoice is already generated on PO ${po.po_number}${invoice.invoice_number ? ` (${invoice.invoice_number})` : ""}, so its number can't change`,
        409
      );
    }
    if (!samePo(po.po_number, to)) {
      const [[taken]] = await conn.query(
        "SELECT po_number FROM customer_pos WHERE source = 'BRIGADE' AND brigade_po_key = LOWER(TRIM(?)) AND id <> ?",
        [to, po.id]
      );
      if (taken) throw withStatus(`PO ${taken.po_number} already exists - pick another number, or open that PO`, 409);
    }

    await conn.query("UPDATE customer_pos SET po_number = ?, updated_by = ? WHERE id = ? AND source = 'BRIGADE'", [to, req.user.id, po.id]);
    // The bookings and pending flat requests that typed the old number (matched like the PO key).
    const [bookings] = await conn.query(
      "SELECT booking_id FROM brigade_booking_details WHERE LOWER(TRIM(client_po_number)) = LOWER(TRIM(?))",
      [po.po_number]
    );
    await conn.query(
      "UPDATE brigade_booking_details SET client_po_number = ? WHERE LOWER(TRIM(client_po_number)) = LOWER(TRIM(?))",
      [to, po.po_number]
    );
    await conn.query(
      "UPDATE brigade_flat_requests SET client_po_number = ? WHERE LOWER(TRIM(client_po_number)) = LOWER(TRIM(?))",
      [to, po.po_number]
    );

    // History: every job on the PO, and every job of a booking that typed it.
    const bookingIds = bookings.map((b) => b.booking_id).filter(Boolean);
    const [jobs] = await conn.query(
      `SELECT id FROM jobs WHERE id IN (SELECT job_id FROM brigade_po_lines WHERE po_id = ?)
       ${bookingIds.length ? "OR booking_id IN (?)" : ""}`,
      bookingIds.length ? [po.id, bookingIds] : [po.id]
    );
    for (const j of jobs) {
      await conn.query(
        `INSERT INTO job_history (id, job_id, action, message, metadata, visible_to_client, created_by_user_id, created_at)
         VALUES (?, ?, 'BOOKING_EDITED', ?, ?, 0, ?, NOW())`,
        [uuid(), j.id, `PO number changed: ${po.po_number} -> ${to}`.slice(0, 1000), JSON.stringify({ po_id: po.id, from: po.po_number, to }), req.user.id]
      );
    }

    await conn.commit();
    res.json({ po_number: to, previous: po.po_number, bookings: bookingIds.length, jobs: jobs.length });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err?.code === "ER_DUP_ENTRY") return res.status(409).json({ error: "Another PO already has that number" });
    sendBillingError(res, err, "Failed to change the PO number");
  } finally {
    if (conn) conn.release();
  }
}

/**
 * Puts services on a PO (or updates their price on it), in the caller's transaction. A service already
 * under another PO, a canceled one or a non-Brigade job is refused.
 */
async function upsertPoLines(conn, poId, poNumber, lines, userId) {
    if (lines.length) {
      const [jobs] = await conn.query(
        `SELECT j.id, j.code, j.status, bd.booking_id AS brigade_booking,
                NULLIF(TRIM(bd.client_po_number), '') AS booking_po,
                l.id AS line_id, p.po_number AS line_po
         FROM jobs j
         LEFT JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
         LEFT JOIN brigade_po_lines l ON l.job_id = j.id
         LEFT JOIN customer_pos p ON p.id = l.po_id
         WHERE j.id IN (?)`,
        [lines.map((l) => l.jobId)]
      );
      const jobsById = new Map(jobs.map((j) => [String(j.id), j]));

      for (const line of lines) {
        const job = jobsById.get(line.jobId);
        if (!job || !job.brigade_booking) throw withStatus("Only Brigade booking services can be billed", 400);
        if (job.status === "CANCELED") throw withStatus(`${job.code} is canceled`, 400);
        const currentPo = job.line_po || job.booking_po;
        if (currentPo && !samePo(currentPo, poNumber)) {
          throw withStatus(`${job.code} is already under PO ${currentPo}`, 409);
        }
        if (job.line_id) {
          await conn.query(
            "UPDATE brigade_po_lines SET amount = ?, updated_by_user_id = ? WHERE id = ?",
            [line.amount, userId, job.line_id]
          );
        } else {
          await conn.query(
            `INSERT INTO brigade_po_lines (id, po_id, job_id, amount, updated_by_user_id)
             VALUES (?, ?, ?, ?, ?)`,
            [uuid(), poId, line.jobId, line.amount, userId]
          );
        }
      }
    }
}

// POST /api/brigade/billing/po/services { po_number, lines: [{ job_id, amount }] }
// Services without a PO -> an existing PO (Brigade -> Services without PO). The PO's details are not
// touched; a number only typed on a booking gets its PO row first.
async function addServicesToPo(req, res) {
  let conn;
  try {
    const number = readPoNumber(req.body?.po_number);
    const { lines } = readBillingLines({ lines: req.body?.lines });
    if (!lines.length) throw withStatus("Tick the services to add to the PO", 400);
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const po = await ensureBrigadePo(conn, number, req.user.id);
    await upsertPoLines(conn, po.id, po.po_number, lines, req.user.id);
    await conn.commit();
    res.json(await loadBillingPo(pool, po.po_number, { allStatuses: true }));
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    if (err?.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "One of these services was just put on a PO by someone else. Please reload." });
    }
    sendBillingError(res, err, "Failed to add the services to the PO");
  } finally {
    if (conn) conn.release();
  }
}

/* ------------------------------------------------------------------ */
/* Flat history + flats board + job flats (Brigade Executive panel)    */
/* ------------------------------------------------------------------ */

// GET /api/brigade/flat-history?company_id=&flat_number=
// The flat's last BHK and every service's state (booked / completed / none).
async function getFlatHistory(req, res) {
  try {
    const companyId = trimString(req.query.company_id);
    await assertBrigadeCompany(pool, companyId);
    const flatNumber = readFlatNumber(req.query.flat_number);
    const jobs = await loadFlatJobs(pool, companyId, flatNumber);
    const summary = summariseFlatJobs(jobs);
    const bySub = new Map(summary.map((s) => [s.sub_service, s]));
    res.json({
      company_id: companyId,
      flat_number: flatNumber,
      last_bhk: jobs[0]?.bhk || null,
      services: BRIGADE_SUB_SERVICES.map(
        (name) => bySub.get(name) || { sub_service: name, state: "none", job: null, last_completed: null, times_booked: 0 }
      ),
      jobs: jobs.map((j) => ({
        id: j.id,
        code: j.code,
        sub_service: j.sub_service,
        status: j.status,
        bhk: j.bhk,
        date: serviceDate(j),
      })),
    });
  } catch (err) {
    sendError(res, err, "Failed to load flat history");
  }
}

// GET /api/brigade/flats-status?company_id=
// Every booked flat with each service's state, for the dashboard Flats view.
async function getFlatsStatus(req, res) {
  try {
    const companyId = trimString(req.query.company_id);
    const params = [];
    let filter = "";
    if (companyId) {
      await assertBrigadeCompany(pool, companyId);
      filter = " AND bd.company_id = ?";
      params.push(companyId);
    }
    const [rows] = await pool.query(
      `${FLAT_JOBS_SELECT}${filter} ORDER BY co.name ASC, bd.flat_number ASC, j.created_at DESC`,
      params
    );

    const flats = new Map();
    for (const row of rows) {
      const key = `${row.company_id}|${row.flat_number}`;
      if (!flats.has(key)) {
        flats.set(key, {
          company_id: row.company_id,
          property: row.property,
          flat_number: row.flat_number,
          bhk: row.bhk, // latest booking first
          site_id: row.site_id,
          contact_id: row.contact_id,
          last_activity: row.created_at,
          jobs: [],
        });
      }
      flats.get(key).jobs.push(row);
    }

    const list = [...flats.values()].map((flat) => {
      const services = summariseFlatJobs(flat.jobs);
      return {
        company_id: flat.company_id,
        property: flat.property,
        flat_number: flat.flat_number,
        bhk: flat.bhk,
        site_id: flat.site_id,
        contact_id: flat.contact_id,
        last_activity: flat.last_activity,
        services,
        completed: services.filter((s) => s.state === "completed").length,
        booked: services.filter((s) => s.state === "booked").length,
      };
    });
    res.json({ sub_services: BRIGADE_SUB_SERVICES, flats: list });
  } catch (err) {
    sendError(res, err, "Failed to load flats");
  }
}

// GET /api/brigade/job-flats — { [jobId]: { property, flat_number, bhk } } for
// Brigade booking jobs, so the dashboard rows can show the flat.
async function getJobFlats(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT j.id, co.name AS property, bd.flat_number, bd.bhk
       FROM jobs j
       JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
       LEFT JOIN companies co ON co.id = bd.company_id`
    );
    res.json(Object.fromEntries(rows.map((r) => [r.id, { property: r.property, flat_number: r.flat_number, bhk: r.bhk }])));
  } catch (err) {
    sendError(res, err, "Failed to load flats");
  }
}

// GET /api/brigade/jobs/:jobId/flat — the job's flat card: flat history plus
// the job's PO and billing figures.
async function getJobFlatCard(req, res) {
  try {
    const { jobId } = req.params;
    if (!(await canSeeJob(req.user, jobId))) throw withStatus("Job not found", 404);
    const [[row]] = await pool.query(
      `SELECT bd.company_id, co.name AS property, s.name AS site_name, bd.flat_number, bd.bhk
       FROM jobs j
       JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
       LEFT JOIN companies co ON co.id = bd.company_id
       LEFT JOIN sites s ON s.id = bd.site_id
       WHERE j.id = ?`,
      [jobId]
    );
    if (!row) return res.json({ is_brigade: false });

    const jobs = await loadFlatJobs(pool, row.company_id, row.flat_number);

    // PO + billing: the PO this service is billed under (Billing page link
    // first, else the PO typed at booking) and that PO's totals.
    let billing = null;
    try {
      const [[svc]] = await pool.query(
        `${BILLING_SERVICE_SELECT} AND j.id = ?`,
        [jobId]
      );
      if (svc?.po_number) {
        const po = await loadBillingPo(pool, svc.po_number);
        const line = po.services.find((x) => x.job_id === jobId);
        billing = {
          po_number: po.po_number,
          po_amount: po.po_amount,
          amount: line ? line.amount : null,
          po_billed: po.totals.billed,
          po_balance: po.totals.balance,
        };
      }
    } catch (err) {
      if (err?.code !== "ER_NO_SUCH_TABLE") throw err; // billing tables not created yet
    }

    res.json({
      is_brigade: true,
      company_id: row.company_id,
      property: row.property,
      site_name: row.site_name,
      flat_number: row.flat_number,
      bhk: row.bhk,
      services: summariseFlatJobs(jobs),
      jobs: jobs.map((j) => ({ id: j.id, code: j.code, sub_service: j.sub_service, status: j.status, date: serviceDate(j) })),
      billing,
    });
  } catch (err) {
    sendError(res, err, "Failed to load flat");
  }
}

/* ------------------------------------------------------------------ */
/* Flats report (.xlsx) — Brigade Executive Flats board                */
/* ------------------------------------------------------------------ */

const FLAT_REPORT_STATES = { all: "All flats", open: "Open work", done: "Nothing pending" };

function parseIdList(value) {
  if (!value) return [];
  try {
    const list = Array.isArray(value) ? value : JSON.parse(value);
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
}

// GET /api/brigade/flats-report?company_id=&state=all|open|done
async function getFlatsReport(req, res) {
  try {
    const companyId = trimString(req.query.company_id);
    const state = FLAT_REPORT_STATES[req.query.state] ? req.query.state : "all";
    const params = [];
    let filter = "";
    let propertyName = "All properties";
    if (companyId) {
      await assertBrigadeCompany(pool, companyId);
      filter = " AND bd.company_id = ?";
      params.push(companyId);
      const [[co]] = await pool.query("SELECT name FROM companies WHERE id = ?", [companyId]);
      propertyName = co?.name || propertyName;
    }

    const [rows] = await pool.query(
      `SELECT j.id, j.code, j.sub_service, j.status, j.start_date, j.completed_at, j.created_at,
              j.supervisor_id, j.team, b.created_at AS booked_at,
              bd.company_id, co.name AS property, bd.flat_number, bd.bhk, bd.prices,
              NULLIF(TRIM(bd.client_po_number), '') AS booking_po
       FROM jobs j
       JOIN brigade_booking_details bd ON bd.booking_id = j.booking_id
       JOIN bookings b ON b.id = j.booking_id
       LEFT JOIN companies co ON co.id = bd.company_id
       WHERE j.status <> 'CANCELED'${filter}
       ORDER BY co.name ASC, bd.flat_number ASC, j.created_at DESC`,
      params
    );

    // Flats (jobs newest first, as summariseFlatJobs expects)
    const flatMap = new Map();
    for (const row of rows) {
      const key = `${row.company_id}|${row.flat_number}`;
      if (!flatMap.has(key)) {
        flatMap.set(key, { property: row.property, flat_number: row.flat_number, bhk: row.bhk, last_activity: row.created_at, jobs: [] });
      }
      flatMap.get(key).jobs.push(row);
    }
    let flats = [...flatMap.values()].map((f) => {
      const services = summariseFlatJobs(f.jobs);
      return {
        property: f.property,
        flat_number: f.flat_number,
        bhk: f.bhk,
        last_activity: f.last_activity,
        services,
        completed: services.filter((s) => s.state === "completed").length,
        booked: services.filter((s) => s.state === "booked").length,
      };
    });
    if (state === "open") flats = flats.filter((f) => f.booked > 0);
    if (state === "done") flats = flats.filter((f) => f.booked === 0);
    const keep = new Set(flats.map((f) => `${f.property}|${f.flat_number}`));

    // PO + billed per job (billing tables may not exist yet)
    const billing = new Map();
    try {
      const [lines] = await pool.query(
        `SELECT l.job_id, l.amount, p.po_number
         FROM brigade_po_lines l JOIN customer_pos p ON p.id = l.po_id`
      );
      for (const l of lines) billing.set(String(l.job_id), { po: l.po_number, amount: Number(l.amount) });
    } catch (err) {
      if (err?.code !== "ER_NO_SUCH_TABLE") throw err;
    }

    // Names for supervisors and technicians
    const userIds = new Set();
    for (const row of rows) {
      if (row.supervisor_id) userIds.add(String(row.supervisor_id));
      for (const id of parseIdList(row.team)) userIds.add(id);
    }
    const names = new Map();
    if (userIds.size) {
      const [users] = await pool.query("SELECT id, name FROM users WHERE id IN (?)", [[...userIds]]);
      for (const u of users) names.set(String(u.id), u.name);
    }

    const jobs = rows
      .filter((r) => keep.has(`${r.property}|${r.flat_number}`))
      .sort((a, b) =>
        String(a.property || "").localeCompare(String(b.property || "")) ||
        a.flat_number.localeCompare(b.flat_number) ||
        new Date(a.created_at) - new Date(b.created_at)
      )
      .map((r) => {
        let prices = r.prices;
        if (typeof prices === "string") {
          try { prices = JSON.parse(prices); } catch { prices = {}; }
        }
        const price = prices?.[r.sub_service] ?? null;
        const line = billing.get(String(r.id));
        const po = line?.po || r.booking_po || null;
        return {
          property: r.property,
          flat_number: r.flat_number,
          bhk: r.bhk,
          sub_service: r.sub_service,
          code: r.code,
          status: r.status,
          booked_at: r.booked_at,
          start_date: r.start_date,
          completed_at: r.completed_at,
          price: price === null ? null : Number(price),
          po_number: po,
          // Billed: the amount saved on the Billing page, else the booked price while on a PO.
          billed: line ? line.amount : po && price !== null ? Number(price) : null,
          supervisor: r.supervisor_id ? names.get(String(r.supervisor_id)) || `#${r.supervisor_id}` : "",
          technicians: parseIdList(r.team).map((id) => names.get(id) || `#${id}`).join(", "),
        };
      });

    const generatedAt = new Date();
    const wb = await buildFlatsReport({
      generatedAt,
      filters: { property: propertyName, state: FLAT_REPORT_STATES[state] },
      subServices: BRIGADE_SUB_SERVICES,
      flats,
      jobs,
    });

    const fileName = `Brigade-Flats-Report-${generatedAt.toISOString().slice(0, 10)}.xlsx`;
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    if (res.headersSent) {
      console.error("Flats report failed", err);
      return res.end();
    }
    sendError(res, err, "Failed to build the flats report");
  }
}

module.exports = {
  getMeta,
  listBhkTypes,
  createBhkType,
  updateBhkType,
  deleteBhkType,
  listProperties,
  listFlats,
  createFlat,
  updateFlat,
  deleteFlat,
  listPrices,
  savePrice,
  updatePrice,
  deletePrice,
  getQuote,
  createBrigadeBooking,
  getBookingForEdit,
  previewBookingEdit,
  saveBookingEdit,
  listBrigadeBookings,
  getJobDetails,
  getVisitPhotos,
  startPhotoUpload,
  listBillingPos,
  getBillingPo,
  listUnassignedServices,
  addServicesToPo,
  saveBillingPo,
  renameBillingPo,
  getFlatHistory,
  getFlatsStatus,
  getJobFlats,
  getJobFlatCard,
  getFlatsReport,
  createFlatRequest,
  listFlatRequests,
  cancelFlatRequest,
  listAllPos,
  getDashboard,
  getDashboardFlats,
  getDashboardOptions,
  getPoDetail,
  // Shared with brigadeInvoices.controller / brigadePoFiles.controller.
  ensureBrigadePo,
  loadInvoicedTotals,
  // Shared with brigadeInvoices.controller: a PO's details and services.
  loadBillingPo,
  loadInvoicedJobs,
  gstOn,
};
