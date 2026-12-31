// Shared pieces of the supervisor app routes (shifts, site visits, complaints, technician feedback)
// and technician leave: errors, role checks, the operations team, and input readers.

const { pool } = require("../../db");

class HttpError extends Error {
  constructor(status, message, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sendError(res, err, what, tag = "supervisor-app") {
  if (err && err.status && err.message && (err instanceof HttpError || err.code)) {
    return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
  }
  console.error(`${tag}: failed to ${what}:`, err);
  return res.status(500).json({ error: `Failed to ${what}` });
}

// The real role (req.user.role is the data-scope role; role_name is the role itself).
const roleOf = (req) => req.user?.role_name || req.user?.role || null;
const isAdmin = (req) => req.user?.role === "admin" || roleOf(req) === "admin";
const isSupervisor = (req) => roleOf(req) === "supervisor";
const isTechnician = (req) => roleOf(req) === "technician";

// The operations team: complaints from site visits, and the 2nd / 3rd leave approvers.
const SERVICE_COORDINATOR = "Service Coordinator";
const OPERATIONS_MANAGER = "Operations Manager";
const OPS_ROLES = [SERVICE_COORDINATOR, OPERATIONS_MANAGER];
const isOps = (req) => OPS_ROLES.includes(roleOf(req));

/** Real (signed-in) user middleware for a set of role checks. */
function needRole(check, message = "You do not have access to this") {
  return (req, res, next) => {
    if (!req.user?.id || !check(req)) return res.status(403).json({ error: message });
    return next();
  };
}

async function userBranch(userId, conn = pool) {
  const [[u]] = await conn.query("SELECT branch_id FROM users WHERE id = ?", [userId]);
  return u?.branch_id || null;
}

/** Active users with one of these role names, of this branch (or with no branch set). branchId null = all. */
async function usersWithRoles(roleNames, branchId = null, conn = pool) {
  if (!roleNames.length) return [];
  const [rows] = await conn.query(
    `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name IN (${roleNames.map(() => "?").join(",")}) AND COALESCE(u.is_active, 1) = 1
        AND (? IS NULL OR u.branch_id IS NULL OR u.branch_id = ?)`,
    [...roleNames, branchId, branchId]
  );
  return rows.map((r) => String(r.id));
}

/**
 * The branch an operations user is limited to: their own (null = every branch, e.g. no branch set
 * or admin). A record with no branch is seen by every operations user.
 */
async function opsBranchScope(req) {
  if (isAdmin(req)) return null;
  return userBranch(req.user.id);
}

// ---------- input ----------

function readCoord(value, max, label) {
  const n = Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(n) || Math.abs(n) > max) {
    throw new HttpError(400, `${label} is missing or invalid - turn on GPS and try again`);
  }
  return n;
}

function readCoords(body) {
  return {
    lat: readCoord(body?.latitude, 90, "Latitude"),
    lng: readCoord(body?.longitude, 180, "Longitude"),
    accuracy: optionalNumber(body?.accuracy_m ?? body?.accuracy, 0, 999999),
  };
}

function optionalNumber(value, min, max) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function readText(value, label, { max = 2000, required = false, min = 0 } = {}) {
  const text = value === null || value === undefined ? "" : String(value).trim();
  if (required && text.length < Math.max(1, min)) {
    throw new HttpError(400, min > 1 ? `${label}: write at least ${min} characters` : `${label} is required`);
  }
  if (text.length > max) throw new HttpError(400, `${label} can be at most ${max} characters`);
  return text || null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const readDate = (v) => (typeof v === "string" && DATE_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : null);

function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (v) => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function inTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

const num = (v) => (v === null || v === undefined ? null : Number(v));
const placeholders = (list) => list.map(() => "?").join(",");

module.exports = {
  HttpError,
  sendError,
  roleOf,
  isAdmin,
  isSupervisor,
  isTechnician,
  isOps,
  SERVICE_COORDINATOR,
  OPERATIONS_MANAGER,
  OPS_ROLES,
  needRole,
  userBranch,
  usersWithRoles,
  opsBranchScope,
  readCoords,
  optionalNumber,
  readText,
  readDate,
  distanceMeters,
  inTransaction,
  num,
  placeholders,
};
