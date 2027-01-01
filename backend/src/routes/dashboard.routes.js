const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const PERMISSIONS = require("../access/permissions");
const { liveSite, liveCustomer } = require("../utils/softDeleted");
const { BRIGADE_GROUP_NAME } = require("../services/brigade.service");

// Parses "YYYY-MM-DD" into a local Date (NOT via `new Date(str)`, which
// treats a date-only string as UTC midnight and can roll the calendar date
// back a day once converted to local time in a negative-offset timezone).
function parseYMD(str) {
  const [y, m, d] = str.split("-").map(Number);
  return new Date(y, m - 1, d);
}

// The calendar date of a Date in the server's own time zone (India). toISOString() gives the UTC
// date, which is a day early for midnight dates and before 5:30 AM.
function localYMD(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// A filter's ticked ids: "a,b,c" -> ["a","b","c"].
function idList(value) {
  return typeof value === "string" ? [...new Set(value.split(",").map((v) => v.trim()).filter(Boolean))] : [];
}

// When the dates are just today, "overdue" means everything still open from all earlier days
// (today's own work is never overdue). Any other dates: only the overdue work in those dates.
function overdueRange(fromDate, toDate) {
  const today = localYMD(new Date());
  if (fromDate === today && toDate === today) return { allEarlier: true, sql: "1 = 1", params: [] };
  return { allEarlier: false, sql: "DATE(j.start_date) BETWEEN ? AND ?", params: [fromDate, toDate] };
}

// A job's time: its own, else the earliest time on its visits that day. NULL when nobody entered
// one (it is then saved as midnight).
const JOB_TIME_SQL = `IF(TIME(j.start_date) <> '00:00:00', j.start_date,
  (SELECT MIN(jv.scheduled_date) FROM job_visits jv
   WHERE jv.job_id = j.id AND jv.status <> 'CANCELED'
     AND DATE(jv.scheduled_date) = DATE(j.start_date) AND TIME(jv.scheduled_date) <> '00:00:00'))`;

const notStartedTodaySql = (today) => `j.status IN ('CREATED','NOT_STARTED') AND DATE(j.start_date) = '${today}'`;

// Pending = today's jobs nobody has started although their time has passed. The clock is this
// server's (India time), not the database's.
function missedTimeSql() {
  const now = new Date();
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
  return `(${notStartedTodaySql(localYMD(now))} AND COALESCE(${JOB_TIME_SQL} < '${localYMD(now)} ${time}', 0))`;
}

function noTimeTodaySql() {
  return `(${notStartedTodaySql(localYMD(new Date()))} AND ${JOB_TIME_SQL} IS NULL)`;
}

// Reads ?from=&to= off the Analysis tab's date filter, defaulting both to
// today (so the page's default view matches the original "today" framing
// before this filter existed) and guarding against an inverted range.
function parseDateRange(req) {
  const todayStr = localYMD(new Date());
  const isValidDate = (v) =>
    typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(parseYMD(v).getTime());

  const fromDate = isValidDate(req.query.from) ? req.query.from : todayStr;
  let toDate = isValidDate(req.query.to) ? req.query.to : todayStr;
  if (toDate < fromDate) toDate = fromDate;

  return { fromDate, toDate };
}

// Generates one bucket per calendar month between fromDate and toDate
// (inclusive), capped at `maxBuckets` (keeping the months closest to
// toDate if the range is wider than that).
function buildMonthBuckets(fromDate, toDate, maxBuckets = 12) {
  const start = parseYMD(fromDate);
  const end = parseYMD(toDate);
  let cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);

  const buckets = [];
  while (cursor <= endMonth && buckets.length <= maxBuckets) {
    buckets.push({
      key: `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`,
      // MM/YYYY — matches the DD/MM/YYYY format used for every other date
      // on the Analysis dashboard (there's no day component at month
      // granularity). Only Monthly Service Summary displays this label;
      // the On-Time Completion Trend chart derives its own month labels
      // client-side from `key` instead.
      label: `${String(cursor.getMonth() + 1).padStart(2, "0")}/${cursor.getFullYear()}`,
    });
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }

  return buckets.length > maxBuckets ? buckets.slice(-maxBuckets) : buckets;
}

// Generates one bucket per calendar day between fromDate and toDate
// (inclusive), capped at `maxBuckets` days from the start of the range.
function buildDayBuckets(fromDate, toDate, maxBuckets = 10) {
  const start = parseYMD(fromDate);
  const end = parseYMD(toDate);
  const buckets = [];
  let cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());

  while (cursor <= end && buckets.length < maxBuckets) {
    buckets.push({
      key: `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`,
      label: cursor.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" }),
    });
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
  }

  return buckets;
}

// Shared role/branch/status/customer scope filter for the jobs-based
// analytics endpoints below. Deliberately does NOT include the date-range
// filter (from/to) — every endpoint applies that differently (a flat
// BETWEEN for the single-snapshot widgets, month/day bucket generation for
// the trend-style widgets), so it's built explicitly in each route instead
// of being baked in here.
async function buildJobScope(req) {
  // `extra` is just the AND-fragments (no leading WHERE), so it can be
  // embedded in a plain WHERE clause, a subquery, or a JOIN...ON clause
  // alike. `where` is the ready-to-use "WHERE 1=1 AND ... {extra}" form
  // used by the simpler single-table queries.
  let extra = "";
  const params = [];

  if (req.user.role === "supervisor") {
    extra += " AND j.supervisor_id = ?";
    params.push(req.user.id);
  }

  if (req.user.role === "technician") {
    extra += " AND JSON_CONTAINS(j.team, JSON_QUOTE(?))";
    params.push(String(req.user.id));
  }

  let branchId = null;
  if (req.user.role !== "admin") {
    const [[me]] = await pool.query(
      "SELECT branch_id FROM users WHERE id = ?",
      [req.user.id]
    );
    if (!me?.branch_id) {
      return { forbidden: true };
    }
    branchId = me.branch_id;
    extra += " AND j.branch_id = ?";
    params.push(branchId);
  }

  // ---- Explicit filters from the Analysis tab's filter panel ----

  // Branch filter is admin-only — every other role is already locked to
  // their own branch above, so a branch filter from them would be
  // redundant (or, worse, a way to see another branch's data).
  if (req.user.role === "admin" && req.query.branchId) {
    extra += " AND j.branch_id = ?";
    params.push(req.query.branchId);
    branchId = req.query.branchId;
  }

  if (req.query.status) {
    // Grouped as everywhere on the dashboard: Created counts as not started, Paused as in progress.
    const group = { NOT_STARTED: ["NOT_STARTED", "CREATED"], IN_PROGRESS: ["IN_PROGRESS", "PAUSED"] };
    extra += " AND j.status IN (?)";
    params.push(Object.hasOwn(group, req.query.status) ? group[req.query.status] : [String(req.query.status)]);
  }

  // Customer filter: jobs.company_id actually points at sites.id, not
  // companies.id directly (see docs/Summary.md) — resolve through sites.
  if (req.query.companyId) {
    extra += " AND j.company_id IN (SELECT id FROM sites WHERE is_active = 1 AND company_id = ?)";
    params.push(req.query.companyId);
  }

  // Several customers (?companyIds=a,b).
  const companyIds = idList(req.query.companyIds);
  if (companyIds.length) {
    extra += " AND j.company_id IN (SELECT id FROM sites WHERE is_active = 1 AND company_id IN (?))";
    params.push(companyIds);
  }

  // Several technicians (?technicianIds=1,2): jobs that any of them is on, by visit or by the job's team.
  const technicianIds = idList(req.query.technicianIds).map(Number).filter(Boolean);
  if (technicianIds.length) {
    extra += ` AND (EXISTS (SELECT 1 FROM job_visits fv JOIN visit_technicians ft ON ft.visit_id = fv.id
                            WHERE fv.job_id = j.id AND fv.status <> 'CANCELED' AND ft.technician_id IN (?))
                    OR JSON_OVERLAPS(j.team, CAST(? AS JSON)))`;
    params.push(technicianIds, JSON.stringify([...technicianIds, ...technicianIds.map(String)]));
  }

  // BestServe work only: Brigade Group customers have their own dashboard.
  extra += ` AND NOT EXISTS (SELECT 1 FROM sites bs JOIN companies bc ON bc.id = bs.company_id
                             JOIN group_name bg ON bg.id = bc.group_id
                             WHERE bs.id = j.company_id AND bg.name = ?)`;
  params.push(BRIGADE_GROUP_NAME);

  // Jobs of a deleted outlet / customer are not counted anywhere.
  extra += ` AND ${liveSite("j.company_id")}`;

  const where = `WHERE 1=1 AND COALESCE(j.is_archived, 0) = 0${extra}`;
  return { where, extra, params, branchId, companyIds, technicianIds };
}

// Resolves the technician/supervisor ids on a batch of job rows (job.team
// is a JSON array of technician ids, not a normalized join table) into an
// "Employee" display string per row — shared by the Overdue Services
// preview (overdue-overview) and its full-list page (overdue-services).
async function resolveJobTeamNames(rows) {
  const teamIds = new Set();
  const supervisorIds = new Set();
  for (const row of rows) {
    let ids = [];
    if (Array.isArray(row.team)) ids = row.team;
    else if (typeof row.team === "string") {
      try { ids = JSON.parse(row.team); } catch { ids = []; }
    }
    ids.map(Number).filter(Boolean).forEach((id) => teamIds.add(id));
    if (row.supervisor_id) supervisorIds.add(Number(row.supervisor_id));
  }

  const allUserIds = Array.from(new Set([...teamIds, ...supervisorIds]));
  let userNameMap = new Map();
  if (allUserIds.length) {
    const [userRows] = await pool.query(
      `SELECT id, name FROM users WHERE id IN (${allUserIds.map(() => "?").join(",")})`,
      allUserIds
    );
    userNameMap = new Map(userRows.map((u) => [Number(u.id), u.name]));
  }

  return rows.map((row) => {
    let ids = [];
    if (Array.isArray(row.team)) ids = row.team;
    else if (typeof row.team === "string") {
      try { ids = JSON.parse(row.team); } catch { ids = []; }
    }
    const techNames = ids.map(Number).filter(Boolean)
      .map((id) => userNameMap.get(id))
      .filter(Boolean);

    const employee = techNames.length
      ? techNames.join(", ")
      : (row.supervisor_id ? userNameMap.get(Number(row.supervisor_id)) : null) || "Unassigned";

    return {
      jobId: row.job_id,
      companyName: row.company_name,
      siteName: row.site_name,
      service: row.sub_service,
      dueDate: row.due_date,
      employee,
      daysLate: Number(row.days_late) || 0,
    };
  });
}

// Maps a set of month buckets onto a monthly_rows query's results (keyed by
// "YYYY-MM"), filling in zeros for any month with no matching jobs — shared
// by the Monthly Service Summary preview (overdue-overview) and its full
// page (monthly-summary).
function buildMonthlySummaryRows(monthlyRows, monthBuckets) {
  const monthlyMap = new Map(monthlyRows.map((row) => [row.month_key, row]));
  return monthBuckets.map((bucket) => {
    const row = monthlyMap.get(bucket.key);
    const scheduled = row ? Number(row.scheduled) || 0 : 0;
    const completed = row ? Number(row.completed) || 0 : 0;
    const pending = row ? Number(row.pending) || 0 : 0;
    const overdue = row ? Number(row.overdue) || 0 : 0;
    const onTime = row ? Number(row.on_time) || 0 : 0;

    const completionPct = scheduled > 0
      ? Number(((completed / scheduled) * 100).toFixed(1))
      : 0;
    const onTimePct = completed > 0
      ? Number(((onTime / completed) * 100).toFixed(1))
      : 0;

    return {
      month: bucket.key,
      label: bucket.label,
      scheduled,
      completed,
      pending,
      overdue,
      completionPct,
      onTimePct,
    };
  });
}

// Hard cap applied to every "full list" endpoint below (the ones behind a
// dashboard card's "View All" link). This is an internal ops dashboard, not
// a bulk-export API — the destination pages fetch once and do their own
// sorting/searching/pagination over whatever comes back, the same
// fetch-once-then-filter-client-side pattern AdminCompanies/BookingsPage
// already use elsewhere in this app, rather than SQL-level pagination.
const FULL_LIST_CAP = 500;

router.get("/summary", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    let where = "WHERE 1=1 AND COALESCE(j.is_archived, 0) = 0";
    let params = [];



    if (req.user.role === "supervisor") {
      where += " AND j.supervisor_id = ?";
      params.push(req.user.id);
    }

    if (req.user.role === "technician") {
      where += " AND JSON_CONTAINS(j.team, JSON_QUOTE(?))";
      params.push(String(req.user.id));
    }

    let branchId = null;
    if (req.user.role !== "admin") {
      const [[me]] = await pool.query(
        "SELECT branch_id FROM users WHERE id = ?",
        [req.user.id]
      );
      if (!me?.branch_id) {
        return res.status(403).json({ error: "Branch not assigned" });
      }
      branchId = me.branch_id;
      where += " AND j.branch_id = ?";
      params.push(branchId);
    }

    const [rows] = await pool.query(`
      SELECT
        COUNT(*) AS total,

        SUM(j.status = 'CREATED')      AS created,
        SUM(j.status = 'ASSIGNED')     AS assigned,
        SUM(j.status = 'IN_PROGRESS')  AS in_progress,
        SUM(j.status = 'PAUSED')       AS paused,
        SUM(j.status = 'COMPLETED')    AS completed,
        SUM(j.status = 'CANCELLED')    AS cancelled,

        SUM(DATE(j.due_date) = CURDATE()) AS due_today,

        SUM(
          DATE(j.due_date) < CURDATE()
          AND j.status NOT IN ('COMPLETED','CANCELLED')
        ) AS overdue,

        SUM(DATE(j.due_date) > CURDATE()) AS upcoming,

        SUM(j.company_id IS NULL)     AS residential,
        SUM(j.company_id IS NOT NULL) AS corporate

      FROM jobs j
      ${where}
    `, params);

    const s = rows[0];

    let bookingCountQuery = `SELECT COUNT(*) AS total_bookings FROM bookings`;
    const bookingParams = [];
    if (branchId) {
      bookingCountQuery = `
        SELECT COUNT(DISTINCT b.id) AS total_bookings
        FROM bookings b
        JOIN jobs j ON j.booking_id = b.id
        WHERE j.branch_id = ?
      `;
      bookingParams.push(branchId);
    }

    const [[bookingCount]] = await pool.query(
      bookingCountQuery,
      bookingParams
    );

    res.json({
      total: s.total,

      status: {
        created: s.created,
        assigned: s.assigned,
        inProgress: s.in_progress,
        paused: s.paused,
        completed: s.completed,
        cancelled: s.cancelled
      },

      calendar: {
        today: s.due_today,
        overdue: s.overdue,
        upcoming: s.upcoming
      },

      customerType: {
        residential: s.residential,
        corporate: s.corporate
      },

      totalBookings: bookingCount.total_bookings
    });

  } catch (err) {
    console.error("Dashboard summary error:", err);
    res.status(500).json({ error: "Failed to fetch dashboard summary" });
  }
});

// =====================================================
// ANALYSIS TAB — TOP KPI TILES
// GET /api/dashboard/top-tiles?from=YYYY-MM-DD&to=YYYY-MM-DD&branchId=&status=&companyId=
//
// Scheduled | Completed | Pending | Overdue | Completion % | On-time %
//
// All six numbers are now scoped to the selected [from, to] date range
// (defaulting to "today" when neither is supplied, matching the original
// behavior). "Overdue" is evaluated against the real current moment
// (start_date < CURDATE()) rather than the review window, so it always means
// "of the jobs in this period, how many are overdue right now" — for the
// default today-only range that naturally reduces to "today's jobs whose
// time has already passed", the same definition the status donut already
// used. See docs/SQL.md for the pre-filter version of this endpoint.
// =====================================================
router.get("/top-tiles", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { where, params } = scope;
    const { fromDate, toDate } = parseDateRange(req);

    const [rows] = await pool.query(
      `
      SELECT
        COUNT(*) AS scheduled,

        SUM(j.status IN ('CREATED','NOT_STARTED')) AS not_started,

        SUM(${missedTimeSql()}) AS pending,

        SUM(${noTimeTodaySql()}) AS no_time_today,

        SUM(j.status = 'COMPLETED') AS completed,

        SUM(j.start_date < CURDATE()
            AND j.status NOT IN ('COMPLETED','CANCELED')) AS overdue,

        SUM(j.status = 'COMPLETED'
            AND j.completed_at IS NOT NULL
            AND DATE(j.completed_at) <= DATE(j.start_date)) AS on_time

      FROM jobs j
      ${where}
        AND DATE(j.start_date) BETWEEN ? AND ?
      `,
      [...params, fromDate, toDate]
    );

    const r = rows[0];
    const late = overdueRange(fromDate, toDate);
    if (late.allEarlier) {
      const [[all]] = await pool.query(
        `SELECT COUNT(*) AS n, MIN(j.start_date) AS oldest FROM jobs j ${where}${TILE_JOB_KINDS.overdue}`,
        params
      );
      r.overdue = all.n;
      r.oldest = all.oldest;
    }
    const scheduled = Number(r.scheduled) || 0;
    const completed = Number(r.completed) || 0;
    const onTime = Number(r.on_time) || 0;

    const completionPct = scheduled > 0
      ? Number(((completed / scheduled) * 100).toFixed(1))
      : 0;

    const onTimePct = completed > 0
      ? Number(((onTime / completed) * 100).toFixed(1))
      : 0;

    res.json({
      scheduled,
      completed,
      notStarted: Number(r.not_started) || 0,
      pending: Number(r.pending) || 0,
      noTimeToday: Number(r.no_time_today) || 0, // today's jobs not started that have no time, so never pending
      overdue: Number(r.overdue) || 0,
      completionPct,
      onTimePct,
      overdueSince: r.oldest ? localYMD(new Date(r.oldest)) : null, // only when it covers every earlier day
      range: { from: fromDate, to: toDate },
    });

  } catch (err) {
    console.error("Dashboard top-tiles error:", err);
    res.status(500).json({ error: "Failed to fetch dashboard top tiles" });
  }
});

// =====================================================
// GET /api/dashboard/top-tiles/jobs?kind=&from=&to=&branchId=&status=&companyId=
// The jobs behind one top tile, for the page a tile opens. Read only. Same scope
// (buildJobScope) and the same conditions as /top-tiles above, so the list
// matches the number on the tile:
//   scheduled  every job in the range
//   completed  status COMPLETED (also behind "Completion %")
//   notStarted status CREATED / NOT_STARTED, any day in the range (late ones too)
//   pending    today's jobs not started whose time has passed (see missedTimeSql)
//   overdue    dated before today, not COMPLETED / CANCELED (see overdueRange)
//   onTime     the completed jobs, each marked on time or late (behind "On-time %")
// =====================================================
const TILE_JOB_KINDS = {
  scheduled: "",
  completed: " AND j.status = 'COMPLETED'",
  notStarted: " AND j.status IN ('CREATED','NOT_STARTED')",
  overdue: " AND j.start_date < CURDATE() AND j.status NOT IN ('COMPLETED','CANCELED')",
  onTime: " AND j.status = 'COMPLETED'",
};
const TILE_LIST_CAP = 5000;

router.get("/top-tiles/jobs", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const kind = String(req.query.kind || "");
    if (kind !== "pending" && !Object.prototype.hasOwnProperty.call(TILE_JOB_KINDS, kind)) {
      return res.status(400).json({ error: "Unknown tile" });
    }
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { where, params } = scope;
    const { fromDate, toDate } = parseDateRange(req);

    const dates = kind === "overdue"
      ? overdueRange(fromDate, toDate)
      : { sql: "DATE(j.start_date) BETWEEN ? AND ?", params: [fromDate, toDate] };

    // LEFT JOINs: /top-tiles counts every job, even one whose site is missing.
    const [jobRows] = await pool.query(
      `
      SELECT
        j.id AS job_id,
        co.name AS company_name,
        s.name  AS site_name,
        j.sub_service,
        j.supervisor_id,
        j.team,
        j.start_date AS due_date,
        DATE_FORMAT(${JOB_TIME_SQL}, '%Y-%m-%d %H:%i:%s') AS job_time,
        DATEDIFF(CURDATE(), j.start_date) AS days_late,
        j.status,
        j.completed_at,
        (j.status = 'COMPLETED'
          AND j.completed_at IS NOT NULL
          AND DATE(j.completed_at) <= DATE(j.start_date)) AS on_time
      FROM jobs j
      LEFT JOIN sites s      ON j.company_id = s.id
      LEFT JOIN companies co ON s.company_id = co.id
      ${where}
        AND ${dates.sql}${kind === "pending" ? ` AND ${missedTimeSql()}` : TILE_JOB_KINDS[kind]}
      ORDER BY j.start_date ASC
      LIMIT ${TILE_LIST_CAP}
      `,
      [...params, ...dates.params]
    );

    const named = await resolveJobTeamNames(jobRows);
    const rows = named.map((row, i) => ({
      ...row,
      daysLate: kind === "overdue" ? row.daysLate : undefined,
      status: jobRows[i].status,
      jobTime: jobRows[i].job_time, // null when no time was entered
      completedAt: jobRows[i].completed_at,
      onTime: Number(jobRows[i].on_time) === 1,
    }));

    res.json({ rows, capped: rows.length >= TILE_LIST_CAP, range: { from: fromDate, to: toDate } });
  } catch (err) {
    console.error("Dashboard top-tiles jobs error:", err);
    res.status(500).json({ error: "Failed to fetch the tile's jobs" });
  }
});

// =====================================================
// ANALYSIS TAB — SERVICE PIPELINE / STATUS / CUSTOMER WIDGETS
// GET /api/dashboard/service-overview?from=&to=&branchId=&status=&companyId=
//
// Feeds four widgets below the top tiles:
//   Today's Service Pipeline, Today's Service Status (donut),
//   Customer Pending Services, Customers At Risk
//
// All scoped to the selected date range the same way as top-tiles above.
// Full query breakdown + definitions (pre-filter version): docs/SQL2.md
// =====================================================
router.get("/service-overview", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { where, params } = scope;
    const { fromDate, toDate } = parseDateRange(req);
    const dateParams = [fromDate, toDate];

    // ---- 1. Pipeline stages + status breakdown (one pass) ----
    const [[p]] = await pool.query(
      `
      SELECT
        COUNT(*) AS scheduled,

        SUM(j.supervisor_id IS NOT NULL) AS assigned,

        SUM(j.status IN ('IN_PROGRESS','PAUSED','COMPLETED')) AS in_progress_or_beyond,

        SUM(j.status = 'COMPLETED') AS completed,

        SUM(j.status IN ('CREATED','NOT_STARTED') AND j.start_date >= CURDATE()) AS pending,

        SUM(j.start_date < CURDATE()
            AND j.status NOT IN ('COMPLETED','CANCELED')) AS overdue,

        -- status donut: mutually exclusive buckets, always sum to 'scheduled'.
        -- "Overdue" here is defined identically to the pipeline's overdue
        -- above (any unfinished job whose start_date has passed) rather
        -- than the narrower "not-started-and-late" it used before — so a
        -- job that's IN_PROGRESS/PAUSED and running late is now counted as
        -- Overdue here too, not silently left under "In Progress". In
        -- Progress/Pending are narrowed to "...and NOT already overdue" so
        -- every job still lands in exactly one bucket.
        SUM(j.status NOT IN ('COMPLETED','CANCELED')
            AND j.start_date < CURDATE()) AS status_overdue,

        SUM(j.status IN ('IN_PROGRESS','PAUSED')
            AND j.start_date >= CURDATE()) AS status_in_progress,

        -- what the dashboard's circle shows: late jobs included, so with
        -- completed and cancelled they add up to 'scheduled'
        SUM(j.status IN ('IN_PROGRESS','PAUSED')) AS all_in_progress,
        SUM(j.status IN ('CREATED','NOT_STARTED')) AS all_not_started,

        SUM(j.status IN ('CREATED','NOT_STARTED')
            AND j.start_date >= CURDATE()) AS status_pending,

        SUM(j.status = 'CANCELED') AS status_cancelled

      FROM jobs j
      ${where}
        AND DATE(j.start_date) BETWEEN ? AND ?
      `,
      [...params, ...dateParams]
    );

    const pipeline = {
      scheduled: Number(p.scheduled) || 0,
      assigned: Number(p.assigned) || 0,
      inProgress: Number(p.in_progress_or_beyond) || 0,
      completed: Number(p.completed) || 0,
      pending: Number(p.pending) || 0,
      overdue: Number(p.overdue) || 0,
    };

    const statusBreakdown = {
      completed: Number(p.completed) || 0,
      inProgress: Number(p.status_in_progress) || 0,
      pending: Number(p.status_pending) || 0,
      overdue: Number(p.status_overdue) || 0,
      cancelled: Number(p.status_cancelled) || 0,
      allInProgress: Number(p.all_in_progress) || 0,
      allNotStarted: Number(p.all_not_started) || 0,
      total: Number(p.scheduled) || 0,
    };

    // ---- 2. Customer Pending Services (top 5, soonest/most-overdue first) ----
    const [pendingRows] = await pool.query(
      `
      SELECT
        co.id   AS company_id,
        co.name AS company_name,
        COUNT(*) AS pending_count,
        MIN(j.start_date) AS oldest_due
      FROM jobs j
      JOIN sites s     ON s.is_active = 1 AND j.company_id = s.id
      JOIN companies co ON co.is_active = 1 AND s.company_id = co.id
      ${where}
        AND DATE(j.start_date) BETWEEN ? AND ?
        AND j.status NOT IN ('COMPLETED','CANCELED')
      GROUP BY co.id, co.name
      ORDER BY oldest_due ASC
      LIMIT 5
      `,
      [...params, ...dateParams]
    );

    const todayStr = localYMD(new Date());
    const customerPendingServices = pendingRows.map((row) => {
      const dueDateStr = row.oldest_due
        ? localYMD(new Date(row.oldest_due))
        : null;

      let status = "Upcoming";
      if (dueDateStr && dueDateStr < todayStr) status = "Overdue";
      else if (dueDateStr === todayStr) status = "Pending";

      return {
        companyId: row.company_id,
        companyName: row.company_name,
        pending: Number(row.pending_count) || 0,
        oldestDue: row.oldest_due,
        status,
      };
    });

    // ---- 3. Customers At Risk ----
    const [[risk]] = await pool.query(
      `
      SELECT COUNT(*) AS at_risk_count
      FROM (
        SELECT
          co.id,
          SUM(j.status NOT IN ('COMPLETED','CANCELED')
              AND j.start_date < CURDATE())                     AS overdue_count,
          SUM(j.status NOT IN ('COMPLETED','CANCELED'))      AS pending_count,
          SUM(j.status = 'COMPLETED'
              AND j.completed_at IS NOT NULL
              AND DATE(j.completed_at) > DATE(j.start_date)) AS late_completed_count
        FROM jobs j
        JOIN sites s     ON s.is_active = 1 AND j.company_id = s.id
        JOIN companies co ON co.is_active = 1 AND s.company_id = co.id
        ${where}
          AND DATE(j.start_date) BETWEEN ? AND ?
        GROUP BY co.id
      ) x
      WHERE x.overdue_count >= 1
         OR x.pending_count >= 2
         OR x.late_completed_count >= 2
      `,
      [...params, ...dateParams]
    );

    res.json({
      pipeline,
      statusBreakdown,
      customerPendingServices,
      customersAtRisk: {
        count: Number(risk?.at_risk_count) || 0,
      },
      range: { from: fromDate, to: toDate },
    });

  } catch (err) {
    console.error("Dashboard service-overview error:", err);
    res.status(500).json({ error: "Failed to fetch dashboard service overview" });
  }
});

// =====================================================
// ANALYSIS TAB — TEAM / TREND / UPCOMING WIDGETS
// GET /api/dashboard/team-overview?from=&to=&branchId=&status=&companyId=
//
// Feeds four widgets below the service-overview row:
//   Employee Performance, On-Time Completion Trend,
//   Employee Workload, Upcoming Services
//
// Employee Performance/Workload are scoped to the selected date range.
// On-Time Completion Trend re-buckets by month across the selected range
// (capped at 12 months) instead of a fixed trailing 6. Upcoming Services
// re-buckets by day across the selected range (capped at 10 days) instead
// of a fixed "next 5 days from today".
// Full query breakdown + definitions (pre-filter version): docs/SQL3.md
// =====================================================
router.get("/team-overview", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { extra, params, branchId, technicianIds } = scope;
    const { fromDate, toDate } = parseDateRange(req);

    // ---- 1. Employee Performance + Employee Workload (within range) ----
    const technicianBranchFilter = `${branchId ? " AND u.branch_id = ?" : ""}${technicianIds.length ? " AND u.id IN (?)" : ""}`;
    const employeeParams = [
      ...params,
      fromDate, toDate,
      ...(branchId ? [branchId] : []),
      ...(technicianIds.length ? [technicianIds] : []),
    ];

    const [employeeRows] = await pool.query(
      `
      SELECT
        u.id   AS technician_id,
        u.name AS technician_name,

        SUM(j.id IS NOT NULL)                                             AS assigned,
        SUM(j.status = 'COMPLETED')                                       AS completed,
        SUM(j.status IN ('CREATED','NOT_STARTED') AND j.start_date >= CURDATE())                        AS pending,
        SUM(j.start_date < CURDATE()
            AND j.status NOT IN ('COMPLETED','CANCELED'))                 AS overdue,
        SUM(j.status = 'COMPLETED'
            AND j.completed_at IS NOT NULL
            AND DATE(j.completed_at) <= DATE(j.start_date))                AS on_time

      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN jobs j
        ON (
             JSON_CONTAINS(j.team, CAST(u.id AS JSON))
          OR JSON_CONTAINS(j.team, JSON_QUOTE(CAST(u.id AS CHAR)))
        )
        AND 1=1 AND COALESCE(j.is_archived, 0) = 0${extra}
        AND DATE(j.start_date) BETWEEN ? AND ?

      WHERE u.is_active = 1
        AND (LOWER(r.name) = 'technician' OR LOWER(u.role) = 'technician')
        ${technicianBranchFilter}

      GROUP BY u.id, u.name
      ORDER BY assigned DESC, u.name ASC
      LIMIT 5
      `,
      employeeParams
    );

    const employeePerformance = employeeRows.map((row) => {
      const completed = Number(row.completed) || 0;
      const onTime = Number(row.on_time) || 0;
      const onTimePct = completed > 0
        ? Number(((onTime / completed) * 100).toFixed(1))
        : 0;

      return {
        technicianId: row.technician_id,
        technicianName: row.technician_name,
        assigned: Number(row.assigned) || 0,
        completed,
        pending: Number(row.pending) || 0,
        overdue: Number(row.overdue) || 0,
        onTimePct,
      };
    });

    // ---- 2. On-Time Completion Trend (trailing 12 months ending at toDate) ----
    // Deliberately NOT bucketed from fromDate..toDate like the other
    // widgets — the Analysis tab's fromDate can be as narrow as "1st of
    // this month", which would leave this "trend" with a single month
    // bucket (no line to draw, just one dot). Anchored at a fixed trailing
    // window ending at toDate instead, independent of fromDate, the same
    // way Upcoming Services is anchored at "today" regardless of fromDate.
    const trendMonthsBack = 12;
    const toDateForTrend = parseYMD(toDate);
    const trendWindowStartDate = new Date(
      toDateForTrend.getFullYear(),
      toDateForTrend.getMonth() - (trendMonthsBack - 1),
      1
    );
    const trendWindowStart = `${trendWindowStartDate.getFullYear()}-${String(trendWindowStartDate.getMonth() + 1).padStart(2, "0")}-01`;

    const monthBuckets = buildMonthBuckets(trendWindowStart, toDate, 60);
    const trendStart = `${monthBuckets[0].key}-01`;

    // Uses approved_at, not completed_at — the job-completion write path
    // (jobs.routes.js) sets approval_status/approved_at when a job is
    // marked COMPLETED but never sets completed_at, so completed_at is
    // NULL on every job in this database and on_time_count would always
    // be 0 if this used that column. approved_at is set in that same
    // UPDATE, so it's a reliable stand-in for "when this job was actually
    // completed" until that write path sets completed_at itself.
    const [trendRows] = await pool.query(
      `
      SELECT
        DATE_FORMAT(j.start_date, '%Y-%m') AS month_key,
        COUNT(*) AS completed_count,
        SUM(j.approved_at IS NOT NULL
            AND DATE(j.approved_at) <= DATE(j.start_date)) AS on_time_count
      FROM jobs j
      WHERE j.status = 'COMPLETED'
        AND COALESCE(j.is_archived, 0) = 0
        AND j.start_date >= ?
        AND DATE(j.start_date) <= ?${extra}
      GROUP BY month_key
      `,
      [trendStart, toDate, ...params]
    );

    const trendMap = new Map(trendRows.map((row) => [row.month_key, row]));
    const onTimeTrend = monthBuckets.map((bucket) => {
      const row = trendMap.get(bucket.key);
      const completedCount = row ? Number(row.completed_count) || 0 : 0;
      const onTimeCount = row ? Number(row.on_time_count) || 0 : 0;
      const onTimePct = completedCount > 0
        ? Number(((onTimeCount / completedCount) * 100).toFixed(1))
        : null; // nothing completed that month: no point on the chart

      return { month: bucket.key, label: bucket.label, onTimePct };
    });

    // ---- 3. Upcoming Services -> daily breakdown, today forward ----
    // Anchored at max(today, fromDate) rather than fromDate itself — the
    // Analysis tab's date filter can point entirely at the past (e.g. "this
    // month to date"), but "upcoming" always means today forward regardless
    // of that filter. Widened to a 30-day window (well past the ~5 the
    // dashboard card actually shows) so there's enough runway to find real
    // upcoming dates even when the near term is sparse; the card itself
    // filters out zero-count days and caps the count client-side.
    const todayForUpcoming = localYMD(new Date());
    const upcomingWindowStart = fromDate > todayForUpcoming ? fromDate : todayForUpcoming;
    const upcomingWindowEndDate = parseYMD(upcomingWindowStart);
    upcomingWindowEndDate.setDate(upcomingWindowEndDate.getDate() + 30);
    const upcomingWindowEnd = `${upcomingWindowEndDate.getFullYear()}-${String(upcomingWindowEndDate.getMonth() + 1).padStart(2, "0")}-${String(upcomingWindowEndDate.getDate()).padStart(2, "0")}`;

    const dayBuckets = buildDayBuckets(upcomingWindowStart, upcomingWindowEnd, 30);
    const dayRangeStart = dayBuckets[0]?.key || fromDate;
    const lastBucket = parseYMD(dayBuckets[dayBuckets.length - 1]?.key || toDate);
    const dayRangeEndExclusive = new Date(lastBucket.getFullYear(), lastBucket.getMonth(), lastBucket.getDate() + 1);
    const dayRangeEnd = `${dayRangeEndExclusive.getFullYear()}-${String(dayRangeEndExclusive.getMonth() + 1).padStart(2, "0")}-${String(dayRangeEndExclusive.getDate()).padStart(2, "0")}`;

    const [upcomingRows] = await pool.query(
      `
      SELECT DATE(j.start_date) AS service_date, COUNT(*) AS cnt
      FROM jobs j
      WHERE j.start_date >= ?
        AND j.start_date < ?
        AND COALESCE(j.is_archived, 0) = 0
        AND j.status <> 'CANCELED'${extra}
      GROUP BY service_date
      `,
      [dayRangeStart, dayRangeEnd, ...params]
    );

    const upcomingMap = new Map(
      upcomingRows.map((row) => [
        localYMD(new Date(row.service_date)),
        Number(row.cnt) || 0,
      ])
    );
    const upcomingServices = dayBuckets.map((bucket) => ({
      date: bucket.key,
      label: bucket.label,
      count: upcomingMap.get(bucket.key) || 0,
    }));

    res.json({
      employeePerformance,
      onTimeTrend,
      upcomingServices,
      range: { from: fromDate, to: toDate },
    });

  } catch (err) {
    console.error("Dashboard team-overview error:", err);
    res.status(500).json({ error: "Failed to fetch dashboard team overview" });
  }
});

// =====================================================
// ANALYSIS TAB — OVERDUE ACTION LIST / MONTHLY SUMMARY
// GET /api/dashboard/overdue-overview?from=&to=&branchId=&status=&companyId=
//
// Feeds two widgets below the team-overview row:
//   Overdue Services - Action Required, Monthly Service Summary
//
// The overdue list is now scoped to jobs whose start_date falls in the
// selected range (still requires start_date < CURDATE() to count as overdue).
// Monthly Service Summary re-buckets by month across the selected range
// (capped at 12 months) instead of a fixed trailing 6.
// Full query breakdown + definitions (pre-filter version): docs/SQL4.md
// =====================================================
router.get("/overdue-overview", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { extra, params } = scope;
    const { fromDate, toDate } = parseDateRange(req);

    // ---- 1. Overdue Services - Action Required (top 5, most overdue first) ----
    const late = overdueRange(fromDate, toDate);
    const [overdueRows] = await pool.query(
      `
      SELECT
        j.id AS job_id,
        co.name AS company_name,
        s.name  AS site_name,
        j.sub_service,
        j.supervisor_id,
        j.team,
        j.start_date AS due_date,
        DATEDIFF(CURDATE(), j.start_date) AS days_late
      FROM jobs j
      JOIN sites s      ON s.is_active = 1 AND j.company_id = s.id
      JOIN companies co ON co.is_active = 1 AND s.company_id = co.id
      WHERE COALESCE(j.is_archived, 0) = 0
        AND j.status NOT IN ('COMPLETED','CANCELED')
        AND j.start_date < CURDATE()
        AND ${late.sql}${extra}
      ORDER BY j.start_date ASC
      LIMIT 5
      `,
      [...late.params, ...params]
    );

    const overdueServices = await resolveJobTeamNames(overdueRows);

    // ---- 2. Monthly Service Summary (months spanning the selected range) ----
    const monthBuckets = buildMonthBuckets(fromDate, toDate);
    const firstBucket = `${monthBuckets[0].key}-01`;
    const monthlyStart = fromDate > firstBucket ? fromDate : firstBucket;

    const [monthlyRows] = await pool.query(
      `
      SELECT
        DATE_FORMAT(j.start_date, '%Y-%m') AS month_key,
        COUNT(*) AS scheduled,
        SUM(j.status = 'COMPLETED')                                    AS completed,
        SUM(j.status IN ('CREATED','NOT_STARTED') AND j.start_date >= CURDATE())                      AS pending,
        SUM(j.start_date < CURDATE()
            AND j.status NOT IN ('COMPLETED','CANCELED'))               AS overdue,
        SUM(j.status = 'COMPLETED'
            AND j.completed_at IS NOT NULL
            AND DATE(j.completed_at) <= DATE(j.start_date))              AS on_time
      FROM jobs j
      WHERE COALESCE(j.is_archived, 0) = 0
        AND j.start_date >= ?
        AND DATE(j.start_date) <= ?${extra}
      GROUP BY month_key
      `,
      [monthlyStart, toDate, ...params]
    );

    const monthlySummary = buildMonthlySummaryRows(monthlyRows, monthBuckets);

    res.json({
      overdueServices,
      monthlySummary,
      range: { from: fromDate, to: toDate },
    });

  } catch (err) {
    console.error("Dashboard overdue-overview error:", err);
    res.status(500).json({ error: "Failed to fetch dashboard overdue overview" });
  }
});

// =====================================================
// ANALYSIS TAB — "VIEW ALL" FULL-LIST PAGES
//
// Each dashboard card above only shows a short preview (top 5, or a
// 12-month window). These sibling endpoints back the destination page
// behind that card's "View All" / "View Full Report" / "View Calendar"
// link — same scope filters (role/branch/status/customer) and the same
// [from, to] date range, just without the preview's row cap. See
// FULL_LIST_CAP above for why that's a generous cap rather than true
// pagination.
// =====================================================

// GET /api/dashboard/pending-customers?from=&to=&branchId=&status=&companyId=
// Full list behind Customer Pending Services' "View All".
router.get("/pending-customers", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { where, params } = scope;
    const { fromDate, toDate } = parseDateRange(req);

    const [rows] = await pool.query(
      `
      SELECT
        co.id   AS company_id,
        co.name AS company_name,
        COUNT(*) AS pending_count,
        MIN(j.start_date) AS oldest_due
      FROM jobs j
      JOIN sites s     ON s.is_active = 1 AND j.company_id = s.id
      JOIN companies co ON co.is_active = 1 AND s.company_id = co.id
      ${where}
        AND DATE(j.start_date) BETWEEN ? AND ?
        AND j.status NOT IN ('COMPLETED','CANCELED')
      GROUP BY co.id, co.name
      ORDER BY oldest_due ASC
      LIMIT ${FULL_LIST_CAP}
      `,
      [...params, fromDate, toDate]
    );

    const todayStr = localYMD(new Date());
    const customerPendingServices = rows.map((row) => {
      const dueDateStr = row.oldest_due
        ? localYMD(new Date(row.oldest_due))
        : null;

      let status = "Upcoming";
      if (dueDateStr && dueDateStr < todayStr) status = "Overdue";
      else if (dueDateStr === todayStr) status = "Pending";

      return {
        companyId: row.company_id,
        companyName: row.company_name,
        pending: Number(row.pending_count) || 0,
        oldestDue: row.oldest_due,
        status,
      };
    });

    res.json({ rows: customerPendingServices, range: { from: fromDate, to: toDate } });
  } catch (err) {
    console.error("Dashboard pending-customers error:", err);
    res.status(500).json({ error: "Failed to fetch pending customers" });
  }
});

// GET /api/dashboard/at-risk-customers?from=&to=&branchId=&status=&companyId=
// Full list behind Customers At Risk's "View All" — the dashboard card only
// ever showed a count, so this is the first place the underlying companies
// are actually listed out.
router.get("/at-risk-customers", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { where, params } = scope;
    const { fromDate, toDate } = parseDateRange(req);

    const [rows] = await pool.query(
      `
      SELECT * FROM (
        SELECT
          co.id   AS company_id,
          co.name AS company_name,
          SUM(j.status NOT IN ('COMPLETED','CANCELED')
              AND j.start_date < CURDATE())                     AS overdue_count,
          SUM(j.status NOT IN ('COMPLETED','CANCELED'))      AS pending_count,
          SUM(j.status = 'COMPLETED'
              AND j.completed_at IS NOT NULL
              AND DATE(j.completed_at) > DATE(j.start_date)) AS late_completed_count
        FROM jobs j
        JOIN sites s     ON s.is_active = 1 AND j.company_id = s.id
        JOIN companies co ON co.is_active = 1 AND s.company_id = co.id
        ${where}
          AND DATE(j.start_date) BETWEEN ? AND ?
        GROUP BY co.id, co.name
      ) x
      WHERE x.overdue_count >= 1
         OR x.pending_count >= 2
         OR x.late_completed_count >= 2
      ORDER BY x.overdue_count DESC, x.pending_count DESC
      LIMIT ${FULL_LIST_CAP}
      `,
      [...params, fromDate, toDate]
    );

    const atRiskCustomers = rows.map((row) => {
      const overdueCount = Number(row.overdue_count) || 0;
      const pendingCount = Number(row.pending_count) || 0;
      const lateCompletedCount = Number(row.late_completed_count) || 0;
      const reasons = [];
      if (overdueCount >= 1) reasons.push("Overdue services exist");
      if (pendingCount >= 2) reasons.push("Multiple pending services");
      if (lateCompletedCount >= 2) reasons.push("Repeated late services");

      return {
        companyId: row.company_id,
        companyName: row.company_name,
        overdueCount,
        pendingCount,
        lateCompletedCount,
        reasons,
      };
    });

    res.json({ rows: atRiskCustomers, range: { from: fromDate, to: toDate } });
  } catch (err) {
    console.error("Dashboard at-risk-customers error:", err);
    res.status(500).json({ error: "Failed to fetch at-risk customers" });
  }
});

// GET /api/dashboard/employee-performance?from=&to=&branchId=&status=&companyId=
// Full list behind both Employee Performance's and Employee Workload's
// "View All" — same underlying rows, the two dashboard cards just sort
// them differently (worst on-time % first vs. highest workload first),
// which the destination page's own sortable columns cover either way.
router.get("/employee-performance", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { extra, params, branchId, technicianIds } = scope;
    const { fromDate, toDate } = parseDateRange(req);

    const technicianBranchFilter = `${branchId ? " AND u.branch_id = ?" : ""}${technicianIds.length ? " AND u.id IN (?)" : ""}`;
    const employeeParams = [
      ...params,
      fromDate, toDate,
      ...(branchId ? [branchId] : []),
      ...(technicianIds.length ? [technicianIds] : []),
    ];

    const [employeeRows] = await pool.query(
      `
      SELECT
        u.id   AS technician_id,
        u.name AS technician_name,

        SUM(j.id IS NOT NULL)                                             AS assigned,
        SUM(j.status = 'COMPLETED')                                       AS completed,
        SUM(j.status IN ('CREATED','NOT_STARTED') AND j.start_date >= CURDATE())                        AS pending,
        SUM(j.start_date < CURDATE()
            AND j.status NOT IN ('COMPLETED','CANCELED'))                 AS overdue,
        SUM(j.status = 'COMPLETED'
            AND j.completed_at IS NOT NULL
            AND DATE(j.completed_at) <= DATE(j.start_date))                AS on_time

      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN jobs j
        ON (
             JSON_CONTAINS(j.team, CAST(u.id AS JSON))
          OR JSON_CONTAINS(j.team, JSON_QUOTE(CAST(u.id AS CHAR)))
        )
        AND 1=1 AND COALESCE(j.is_archived, 0) = 0${extra}
        AND DATE(j.start_date) BETWEEN ? AND ?

      WHERE u.is_active = 1
        AND (LOWER(r.name) = 'technician' OR LOWER(u.role) = 'technician')
        ${technicianBranchFilter}

      GROUP BY u.id, u.name
      ORDER BY assigned DESC, u.name ASC
      LIMIT ${FULL_LIST_CAP}
      `,
      employeeParams
    );

    const employeePerformance = employeeRows.map((row) => {
      const completed = Number(row.completed) || 0;
      const onTime = Number(row.on_time) || 0;
      const onTimePct = completed > 0
        ? Number(((onTime / completed) * 100).toFixed(1))
        : 0;

      return {
        technicianId: row.technician_id,
        technicianName: row.technician_name,
        assigned: Number(row.assigned) || 0,
        completed,
        pending: Number(row.pending) || 0,
        overdue: Number(row.overdue) || 0,
        onTimePct,
      };
    });

    res.json({ rows: employeePerformance, range: { from: fromDate, to: toDate } });
  } catch (err) {
    console.error("Dashboard employee-performance error:", err);
    res.status(500).json({ error: "Failed to fetch employee performance" });
  }
});

// GET /api/dashboard/overdue-services?from=&to=&branchId=&status=&companyId=
// Full list behind Overdue Services - Action Required's "View All".
router.get("/overdue-services", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { extra, params } = scope;
    const { fromDate, toDate } = parseDateRange(req);

    const late = overdueRange(fromDate, toDate);
    const [overdueRows] = await pool.query(
      `
      SELECT
        j.id AS job_id,
        co.name AS company_name,
        s.name  AS site_name,
        j.sub_service,
        j.supervisor_id,
        j.team,
        j.start_date AS due_date,
        DATEDIFF(CURDATE(), j.start_date) AS days_late
      FROM jobs j
      JOIN sites s      ON s.is_active = 1 AND j.company_id = s.id
      JOIN companies co ON co.is_active = 1 AND s.company_id = co.id
      WHERE COALESCE(j.is_archived, 0) = 0
        AND j.status NOT IN ('COMPLETED','CANCELED')
        AND j.start_date < CURDATE()
        AND ${late.sql}${extra}
      ORDER BY j.start_date ASC
      LIMIT ${FULL_LIST_CAP}
      `,
      [...late.params, ...params]
    );

    const overdueServices = await resolveJobTeamNames(overdueRows);

    res.json({ rows: overdueServices, range: { from: fromDate, to: toDate } });
  } catch (err) {
    console.error("Dashboard overdue-services error:", err);
    res.status(500).json({ error: "Failed to fetch overdue services" });
  }
});

// GET /api/dashboard/monthly-summary?from=&to=&branchId=&status=&companyId=
// Full list behind Monthly Service Summary's "View Full Report" — same
// bucketing as the preview, just a much wider cap (5 years vs. 12 months).
router.get("/monthly-summary", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { extra, params } = scope;
    const { fromDate, toDate } = parseDateRange(req);

    const monthBuckets = buildMonthBuckets(fromDate, toDate, 60);
    const firstBucket = `${monthBuckets[0].key}-01`;
    const monthlyStart = fromDate > firstBucket ? fromDate : firstBucket;

    const [monthlyRows] = await pool.query(
      `
      SELECT
        DATE_FORMAT(j.start_date, '%Y-%m') AS month_key,
        COUNT(*) AS scheduled,
        SUM(j.status = 'COMPLETED')                                    AS completed,
        SUM(j.status IN ('CREATED','NOT_STARTED') AND j.start_date >= CURDATE())                      AS pending,
        SUM(j.start_date < CURDATE()
            AND j.status NOT IN ('COMPLETED','CANCELED'))               AS overdue,
        SUM(j.status = 'COMPLETED'
            AND j.completed_at IS NOT NULL
            AND DATE(j.completed_at) <= DATE(j.start_date))              AS on_time
      FROM jobs j
      WHERE COALESCE(j.is_archived, 0) = 0
        AND j.start_date >= ?
        AND DATE(j.start_date) <= ?${extra}
      GROUP BY month_key
      `,
      [monthlyStart, toDate, ...params]
    );

    const monthlySummary = buildMonthlySummaryRows(monthlyRows, monthBuckets);

    res.json({ rows: monthlySummary, range: { from: fromDate, to: toDate } });
  } catch (err) {
    console.error("Dashboard monthly-summary error:", err);
    res.status(500).json({ error: "Failed to fetch monthly summary" });
  }
});

// GET /api/dashboard/upcoming-calendar?month=YYYY-MM&branchId=&status=&companyId=
// Backs Upcoming Services' "View Calendar" — a month grid, not a table, so
// this is keyed off its own `month` param (defaulting to the current
// month) rather than the Analysis tab's [from, to] range, which a calendar
// page browses past/away from on its own axis.
router.get("/upcoming-calendar", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) {
      return res.status(403).json({ error: "Branch not assigned" });
    }
    const { extra, params } = scope;

    const monthParam = /^\d{4}-\d{2}$/.test(req.query.month)
      ? req.query.month
      : localYMD(new Date()).slice(0, 7);
    const [y, m] = monthParam.split("-").map(Number);
    const monthStart = `${monthParam}-01`;
    // m is 1-based (from the "YYYY-MM" string), so new Date(y, m, 1) is
    // already the first day of the *next* month — exactly the exclusive
    // upper bound this query needs.
    const nextMonth = new Date(y, m, 1);
    const monthEndExclusive = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, "0")}-01`;

    const [rows] = await pool.query(
      `
      SELECT DATE(j.start_date) AS service_date, COUNT(*) AS cnt
      FROM jobs j
      WHERE j.start_date >= ?
        AND j.start_date < ?
        AND COALESCE(j.is_archived, 0) = 0
        AND j.status <> 'CANCELED'${extra}
      GROUP BY service_date
      `,
      [monthStart, monthEndExclusive, ...params]
    );

    const days = rows.map((row) => ({
      date: localYMD(new Date(row.service_date)),
      count: Number(row.cnt) || 0,
    }));

    res.json({ month: monthParam, days });
  } catch (err) {
    console.error("Dashboard upcoming-calendar error:", err);
    res.status(500).json({ error: "Failed to fetch upcoming calendar" });
  }
});

// =====================================================
// GET /api/dashboard/attention?from=&to=&status=&companyIds=&technicianIds=
// The second row of cards and the Technicians list: what needs someone to act. Read only, same scope
// as everything above. Counted by visit, because one job can have several visits on different days
// with different technicians (a job with no visit counts once, on its start date).
//   technicians  who has work today, not started first (dates without today: work in those dates)
//   inProgress   visits going on right now: today's, and apart from them (inProgressOld) those of earlier days
//   unassigned   open visits in the chosen dates with no technician
//   approvals    visits and service cards waiting for approval now, whatever their date
//   newRequests  client service requests nobody has handled yet (they have no technician)
// GET /api/dashboard/attention/list?kind=technicians|inProgress|unassigned|approvals -> { rows }
// =====================================================
function teamIds(team) {
  let ids = team;
  if (typeof team === "string") {
    try { ids = JSON.parse(team); } catch { ids = []; }
  }
  return Array.isArray(ids) ? [...new Set(ids.map(Number).filter(Boolean))] : [];
}

async function loadAttention(req, scope) {
  const { fromDate, toDate } = parseDateRange(req);
  const { where, params, branchId, companyIds, technicianIds } = scope;
  const today = localYMD(new Date());
  const hasToday = fromDate <= today && today <= toDate;
  const teamFrom = hasToday ? today : fromDate;
  const teamTo = hasToday ? today : toDate;

  const [found] = await pool.query(
    `SELECT x.* FROM (
       SELECT j.id AS job_id, v.id AS visit_id, j.team, COALESCE(j.sub_service, j.service_type) AS service,
              co.name AS company_name, s.name AS site_name,
              DATE_FORMAT(COALESCE(v.scheduled_date, j.start_date), '%Y-%m-%d') AS day,
              DATE_FORMAT(COALESCE(v.scheduled_date, j.start_date), '%H:%i') AS time,
              DATE_FORMAT(v.started_at, '%Y-%m-%d %H:%i:%s') AS started_at,
              DATE_FORMAT(v.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
              CASE WHEN j.status = 'COMPLETED' OR v.status = 'COMPLETED' THEN 'completed'
                   WHEN v.status = 'AWAITING_APPROVAL' THEN 'approval'
                   WHEN v.status = 'IN_PROGRESS' THEN 'inProgress'
                   ELSE 'open' END AS state
       FROM jobs j
       LEFT JOIN job_visits v ON v.job_id = j.id AND v.status <> 'CANCELED'
       LEFT JOIN sites s ON s.id = j.company_id
       LEFT JOIN companies co ON co.id = s.company_id
       ${where} AND j.status <> 'CANCELED'
     ) x
     WHERE x.day BETWEEN ? AND ?
        OR x.state IN ('approval', 'inProgress')
        OR (x.state = 'open' AND x.day BETWEEN ? AND ?)
     ORDER BY x.day, x.time`,
    [...params, teamFrom, teamTo, fromDate, toDate]
  );

  // Who does each visit: its own technicians (or temporary workers), else the job's team.
  const visitTeam = new Map();
  const tempNames = new Map();
  const push = (map, key, value) => map.set(key, [...(map.get(key) || []), value]);
  const visitIds = found.map((v) => v.visit_id).filter(Boolean);
  if (visitIds.length) {
    const [vt] = await pool.query("SELECT visit_id, technician_id FROM visit_technicians WHERE visit_id IN (?)", [visitIds]);
    vt.forEach((v) => push(visitTeam, v.visit_id, Number(v.technician_id)));
    const [temp] = await pool.query(
      `SELECT vta.visit_id, ta.worker_name FROM visit_temporary_access vta
       JOIN temporary_access ta ON ta.id = vta.temp_access_id WHERE vta.visit_id IN (?)`,
      [visitIds]
    );
    temp.forEach((v) => push(tempNames, v.visit_id, v.worker_name || "Temporary worker"));
  }
  const teamOf = (v) => {
    const own = [...new Set(visitTeam.get(v.visit_id) || [])];
    return own.length || tempNames.has(v.visit_id) ? own : teamIds(v.team);
  };
  const isWanted = (id) => !technicianIds.length || technicianIds.includes(id);
  const visits = technicianIds.length ? found.filter((v) => teamOf(v).some(isWanted)) : found;

  const userIds = [...new Set(visits.flatMap(teamOf))];
  const users = new Map();
  if (userIds.length) {
    const [rows] = await pool.query("SELECT id, name, phone FROM users WHERE id IN (?)", [userIds]);
    rows.forEach((u) => users.set(Number(u.id), u));
  }

  const inProgress = [];
  const unassigned = [];
  const approvals = [];
  const people = new Map();
  for (const v of visits) {
    const ids = teamOf(v);
    const names = [...ids.map((id) => users.get(id)?.name?.trim()).filter(Boolean), ...(tempNames.get(v.visit_id) || [])];
    const row = {
      id: v.visit_id || v.job_id,
      jobId: v.job_id,
      companyName: v.company_name || "",
      siteName: v.site_name || "",
      service: v.service || "",
      dueDate: v.day,
      employee: names.join(", ") || "Not assigned",
    };
    if (v.state === "inProgress") {
      // Whole days between the visit's day and today; 0 = today's (or started early).
      const daysOld = Math.max(0, Math.round((parseYMD(today) - parseYMD(v.day)) / 86400000));
      inProgress.push({ ...row, startedAt: v.started_at, daysOld });
    }
    if (v.state === "approval") approvals.push({ ...row, type: "Visit", since: v.updated_at });
    if (v.state === "open" && !names.length && v.day >= fromDate && v.day <= toDate) unassigned.push(row);

    if (v.day < teamFrom || v.day > teamTo) continue;
    for (const id of ids) {
      const user = users.get(id);
      if (!user || !isWanted(id)) continue;
      if (!people.has(id)) people.set(id, { technicianId: id, technicianName: user.name?.trim() || "", phone: user.phone || "", total: 0, done: 0, working: 0, next: "" });
      const t = people.get(id);
      t.total += 1;
      if (v.state === "completed" || v.state === "approval") t.done += 1;
      else if (v.state === "inProgress") t.working += 1;
      else if (!t.next) t.next = [v.company_name, v.site_name].filter((x, i, all) => x && all.indexOf(x) === i).join(", ");
    }
  }
  const RANK = { "Not started": 0, Working: 1, Done: 2 };
  const technicians = [...people.values()].map((t) => ({
    ...t,
    status: t.done === t.total ? "Done" : t.done || t.working ? "Working" : "Not started",
  })).sort((a, b) => RANK[a.status] - RANK[b.status] || a.technicianName.localeCompare(b.technicianName));

  // Service cards waiting: the Service Cards page's own rules, without Brigade.
  const noBrigade = (col) => `NOT EXISTS (SELECT 1 FROM companies bc JOIN group_name bg ON bg.id = bc.group_id WHERE bc.id = ${col} AND bg.name = ?)`;
  const customers = [...companyIds, ...(req.query.companyId ? [req.query.companyId] : [])];
  const [cards] = await pool.query(
    `SELECT c.id, co.name AS company_name, s.name AS site_name, u.name AS technician_name,
            DATE_FORMAT(c.period_month, '%Y-%m-%d') AS month, DATE_FORMAT(c.uploaded_at, '%Y-%m-%d %H:%i:%s') AS since
     FROM service_cards c
     JOIN companies co ON co.is_active = 1 AND co.id = c.company_id
     JOIN users u ON u.id = c.technician_id
     LEFT JOIN sites s ON s.id = c.site_id
     WHERE c.status = 'PENDING' AND ${liveCustomer("c.company_id")} AND ${liveSite("c.site_id")} AND ${noBrigade("c.company_id")}
       ${branchId ? "AND (s.branch_id = ? OR c.site_id IS NULL)" : ""}
       ${customers.length ? "AND c.company_id IN (?)" : ""}
       ${technicianIds.length ? "AND c.technician_id IN (?)" : ""}`,
    [BRIGADE_GROUP_NAME, ...(branchId ? [branchId] : []), ...(customers.length ? [customers] : []), ...(technicianIds.length ? [technicianIds] : [])]
  );
  cards.forEach((c) => approvals.push({
    id: c.id, jobId: null, companyName: c.company_name || "", siteName: c.site_name || "", service: "",
    dueDate: c.month, employee: c.technician_name?.trim() || "", type: "Service card", since: c.since,
  }));
  approvals.sort((a, b) => String(a.since || "").localeCompare(String(b.since || ""))); // longest waiting first

  const [[requests]] = await pool.query(
    `SELECT COUNT(*) AS n FROM client_service_requests r
     JOIN sites s ON s.is_active = 1 AND s.id = r.site_id
     WHERE r.status = 'NEW' AND ${noBrigade("s.company_id")}
       ${branchId ? "AND s.branch_id = ?" : ""} ${customers.length ? "AND s.company_id IN (?)" : ""}`,
    [BRIGADE_GROUP_NAME, ...(branchId ? [branchId] : []), ...(customers.length ? [customers] : [])]
  );

  return {
    technicians, inProgress, unassigned, approvals,
    newRequests: Number(requests.n) || 0,
    cardApprovals: cards.length,
    teamIsToday: hasToday,
  };
}

router.get("/attention", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const scope = await buildJobScope(req);
    if (scope.forbidden) return res.status(403).json({ error: "Branch not assigned" });
    const a = await loadAttention(req, scope);
    res.json({
      notStarted: a.technicians.filter((t) => t.status === "Not started").length,
      withWork: a.technicians.length,
      inProgress: a.inProgress.filter((v) => !v.daysOld).length,
      inProgressOld: a.inProgress.filter((v) => v.daysOld).length, // started on an earlier day, never finished
      unassigned: a.unassigned.length,
      approvals: a.approvals.length,
      visitApprovals: a.approvals.length - a.cardApprovals,
      cardApprovals: a.cardApprovals,
      newRequests: a.newRequests,
      teamIsToday: a.teamIsToday,
      technicians: a.technicians.slice(0, 6),
    });
  } catch (err) {
    console.error("Dashboard attention error:", err);
    res.status(500).json({ error: "Failed to load what needs attention" });
  }
});

router.get("/attention/list", auth, requirePermission(PERMISSIONS.VIEW_ANALYTICS), async (req, res) => {
  try {
    const kind = String(req.query.kind || "");
    if (!["technicians", "inProgress", "unassigned", "approvals"].includes(kind)) {
      return res.status(400).json({ error: "Unknown list" });
    }
    const scope = await buildJobScope(req);
    if (scope.forbidden) return res.status(403).json({ error: "Branch not assigned" });
    const rows = (await loadAttention(req, scope))[kind];
    res.json({ rows: rows.slice(0, TILE_LIST_CAP) });
  } catch (err) {
    console.error("Dashboard attention list error:", err);
    res.status(500).json({ error: "Failed to load the list" });
  }
});

module.exports = router;
