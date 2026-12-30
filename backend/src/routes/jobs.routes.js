
const express = require("express");
const router = express.Router();
const sharp = require("sharp");
const { pool } = require("../../db");
const multer = require("multer");
const minioClient = require("../lib/minio");
const { v4: uuid } = require("uuid");
const upload = multer({
  storage: multer.memoryStorage(),
});
const auth = require("../middleware/auth.middleware");
const requirePermission = require("../middleware/permission.middleware");
const PERMISSIONS = require("../access/permissions");
const { liveSite, liveCustomer } = require("../utils/softDeleted");
const { createBooking } = require("../controllers/bookings.controller");
const { notifyJobAssignmentChange } = require("../services/notifications.service");
const { writeReassignedHistory } = require("../services/reassignLog.service");
const buildScopeFilter = require("../utils/buildScopeFilter");
const { isBrigadeExecutive, getBrigadeGroupId, BRIGADE_GROUP_NAME, brigadeJobOnly, isBrigadeGroupJob } = require("../services/brigade.service");
const { hasAttachmentVisibility, clientPhotoFilter, photoVisibilityColumn, photoVisibleToClient } = require("../services/attachmentVisibility.service");

// The Admin Assistant's data scope is branch_admin (req.user.role); its real role is in role_name.
const isAdminAssistant = (user) => user?.role_name === "admin_assistant";


const isValidJobId = (jobId) => {
  if (!jobId) return false;
  const isNumeric = /^\d+$/.test(jobId);
  const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId);
  return isNumeric || isUUID;
};

const isMissingTableError = (err, tableName) => {
  if (!err) return false;
  const raw = `${err.code || ""} ${err.sqlMessage || err.message || ""}`;
  return raw.includes("ER_NO_SUCH_TABLE") && raw.includes(tableName);
};

const parseAssignedIds = (value) => {
  if (!value) return [];
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed)
      ? parsed.map((id) => Number(id)).filter(Boolean)
      : [];
  } catch {
    return [];
  }
};

const getUserBranchId = async (executor, userId) => {
  if (!userId) return null;
  const [[row]] = await executor.query(
    "SELECT branch_id FROM users WHERE id = ?",
    [userId]
  );
  return row?.branch_id || null;
};

const ensureUsersInBranch = async (executor, userIds, branchId) => {
  if (!branchId) return false;
  if (!userIds || userIds.length === 0) return true;
  const uniqueIds = Array.from(new Set(userIds.map(id => String(id))));
  const placeholders = uniqueIds.map(() => "?").join(",");
  const [rows] = await executor.query(
    `SELECT id, branch_id FROM users WHERE id IN (${placeholders})`,
    uniqueIds
  );
  const branchMap = new Map(rows.map(row => [String(row.id), row.branch_id]));
  return uniqueIds.every(id => branchMap.get(String(id)) === branchId);
};

const resolveJobBranchId = async (executor, job, supervisorId) => {
  let branchId = job?.branch_id || null;
  if (!branchId && supervisorId) {
    branchId = await getUserBranchId(executor, supervisorId);
    if (branchId && job?.id) {
      await executor.query(
        "UPDATE jobs SET branch_id = ? WHERE id = ?",
        [branchId, job.id]
      );
    }
  }
  return branchId;
};

const resolveJobBranchForAccess = async (executor, job) => {
  if (!job) return null;
  let branchId = job.branch_id || null;
  if (branchId) return branchId;

  if (job.supervisor_id) {
    branchId = await getUserBranchId(executor, job.supervisor_id);
  }

  if (!branchId && job.requested_by_contact_id) {
    const [[row]] = await executor.query(
      "SELECT branch_id FROM contacts WHERE id = ?",
      [job.requested_by_contact_id]
    );
    branchId = row?.branch_id || null;
  }

  if (!branchId && job.created_by_user_id) {
    branchId = await getUserBranchId(executor, job.created_by_user_id);
  }

  if (branchId) {
    await executor.query(
      "UPDATE jobs SET branch_id = ? WHERE id = ?",
      [branchId, job.id]
    );
  }

  return branchId;
};

const canAccessJob = async (executor, user, jobId) => {
  // A job of a deleted outlet or customer is hidden from everyone.
  const [[liveJob]] = await executor.query(
    `SELECT j.id FROM jobs j WHERE j.id = ? AND ${liveSite("j.company_id")} LIMIT 1`,
    [jobId]
  );
  if (!liveJob) return false;

  if (user.is_temporary_worker) {
    return String(user.temp_access_job_id) === String(jobId);
  }

  // Brigade Executive: any job whose company is in Brigade Group, any branch.
  if (isBrigadeExecutive(user)) {
    const [[job]] = await executor.query(
      `SELECT j.id
       FROM jobs j
       JOIN sites s ON s.is_active = 1 AND s.id = j.company_id
       JOIN companies co ON co.is_active = 1 AND co.id = s.company_id
       JOIN group_name g ON g.id = co.group_id
       WHERE j.id = ? AND g.name = ?
       LIMIT 1`,
      [jobId, BRIGADE_GROUP_NAME]
    );
    return !!job;
  }

  // Admin Assistant: no Brigade Group jobs (same rule as the jobs list); otherwise branch_admin rules below.
  if (isAdminAssistant(user) && (await isBrigadeGroupJob(executor, jobId))) {
    return false;
  }

  const branchId = user.role === "admin"
    ? null
    : await getUserBranchId(executor, user.id);

  if (user.role !== "admin" && !branchId) {
    return false;
  }

  if (user.role === "admin") {
    const [[job]] = await executor.query(
      `SELECT id FROM jobs WHERE id = ? LIMIT 1`,
      [jobId]
    );
    return !!job;
  }

  if (user.role === "supervisor") {
    const [[job]] = await executor.query(
      `SELECT id, supervisor_id, branch_id, requested_by_contact_id, created_by_user_id
       FROM jobs WHERE id = ? AND supervisor_id = ? LIMIT 1`,
      [jobId, user.id]
    );
    if (!job) return false;
    const resolvedBranch = await resolveJobBranchForAccess(executor, job);
    return resolvedBranch === branchId;
  }

  if (user.role === "technician") {
    const [[job]] = await executor.query(
      `
      SELECT j.id
      FROM jobs j
      WHERE j.id = ?
        AND j.branch_id = ?
        AND (
          JSON_CONTAINS(j.team, CAST(? AS JSON))
          OR JSON_CONTAINS(j.team, JSON_QUOTE(?))
          OR EXISTS (
            SELECT 1
            FROM job_visits v
            JOIN visit_technicians vt ON vt.visit_id = v.id
            WHERE v.job_id = j.id
              AND vt.technician_id = ?
          )
        )
      LIMIT 1
      `,
      [jobId, branchId, String(user.id), String(user.id), user.id]
    );
    return !!job;
  }
  if (user.role === "branch_admin") {
    const [[job]] = await executor.query(
      `SELECT id, branch_id, supervisor_id, requested_by_contact_id, created_by_user_id
       FROM jobs WHERE id = ? LIMIT 1`,
      [jobId]
    );
    if (!job) return false;
    const resolvedBranch = await resolveJobBranchForAccess(executor, job);
    return resolvedBranch === branchId;
  }

  if (user.role === "client") {
    const [[userRow]] = await executor.query(
      `SELECT contact_id FROM users WHERE id = ?`,
      [user.id]
    );

    if (!userRow?.contact_id) return false;

    const [[job]] = await executor.query(
      `SELECT id FROM jobs WHERE id = ? AND requested_by_contact_id = ? AND branch_id = ? LIMIT 1`,
      [jobId, userRow.contact_id, branchId]
    );

    return !!job;
  }

  return false;
};

const ensureJobAccess = async (req, res, executor, jobId) => {
  if (!isValidJobId(jobId)) {
    res.status(400).json({ error: "Invalid job ID" });
    return false;
  }

  const allowed = await canAccessJob(executor, req.user, jobId);
  if (!allowed) {
    res.status(404).json({ error: "Job not found" });
    return false;
  }



  return true;
};

// A job's visits that have not started yet follow the job's team: when the job is (re)assigned,
// its SCHEDULED visits are given to the new technicians - so the technician app (shift, visits)
// shows them to the new people and no longer to the old ones. Visits already started, finished,
// missed or cancelled keep whoever was on them. `jobFilter` is SQL on `j` (the jobs to sync).
const syncScheduledVisitTeam = async (executor, jobFilter, params, teamJson) => {
  await executor.query(
    `DELETE vt FROM visit_technicians vt
       JOIN job_visits v ON v.id = vt.visit_id
       JOIN jobs j ON j.id = v.job_id
      WHERE v.status = 'SCHEDULED' AND ${jobFilter}`,
    params
  );
  await executor.query(
    `INSERT INTO visit_technicians (id, visit_id, technician_id)
     SELECT UUID(), v.id, t.technician_id
       FROM job_visits v
       JOIN jobs j ON j.id = v.job_id
       JOIN JSON_TABLE(?, '$[*]' COLUMNS (technician_id BIGINT PATH '$')) t
      WHERE v.status = 'SCHEDULED' AND t.technician_id IS NOT NULL AND ${jobFilter}`,
    [teamJson || "[]", ...params]
  );
};

const updateFutureRecurringJobs = async (
  executor,
  bookingId,
  startDate,
  supervisorId,
  teamJson,
  branchId
) => {
  if (!bookingId || !startDate) return 0;

  const [result] = await executor.query(
    `
    UPDATE jobs
    SET status = IF(status = 'CREATED', 'NOT_STARTED', status),
        supervisor_id = ?, team = ?, branch_id = ?, updated_at = NOW()
    WHERE booking_id = ?
      AND start_date IS NOT NULL
      AND DATE(start_date) >= DATE(?)
    `,
    [supervisorId, teamJson, branchId, bookingId, startDate]
  );
  await syncScheduledVisitTeam(
    executor,
    "j.booking_id = ? AND j.start_date IS NOT NULL AND DATE(j.start_date) >= DATE(?)",
    [bookingId, startDate],
    teamJson
  );

  return result?.affectedRows || 0;
};

const updateRangeRecurringJobs = async (
  executor,
  bookingId,
  rangeStart,
  rangeEnd,
  supervisorId,
  teamJson,
  branchId
) => {
  if (!bookingId || !rangeStart || !rangeEnd) return 0;

  const [result] = await executor.query(
    `
    UPDATE jobs
    SET status = IF(status = 'CREATED', 'NOT_STARTED', status),
        supervisor_id = ?, team = ?, branch_id = ?, updated_at = NOW()
    WHERE booking_id = ?
      AND start_date IS NOT NULL
      AND DATE(start_date) BETWEEN DATE(?) AND DATE(?)
    `,
    [supervisorId, teamJson, branchId, bookingId, rangeStart, rangeEnd]
  );
  await syncScheduledVisitTeam(
    executor,
    "j.booking_id = ? AND j.start_date IS NOT NULL AND DATE(j.start_date) BETWEEN DATE(?) AND DATE(?)",
    [bookingId, rangeStart, rangeEnd],
    teamJson
  );

  return result?.affectedRows || 0;
};
// GET /api/jobs → from MySQL
router.get(
  "/",
  auth,
  requirePermission(PERMISSIONS.VIEW_JOB),

  async (req, res) => {
    try {

      const conditions = [];
      const params = [];
      //
      if (isBrigadeExecutive(req.user)) {
        // Brigade Executive: every Brigade Group job, regardless of branch.
        const brigadeGroupId = await getBrigadeGroupId(pool);
        if (!brigadeGroupId) {
          return res.json([]);
        }
        conditions.push("co.group_id = ?");
        params.push(brigadeGroupId);
      } else {
        const scope = buildScopeFilter(req.user, {
          branch: "j.branch_id",
          company: "s.company_id",
          site: "j.company_id"
        });

        if (scope.forbidden) {
          return res.status(403).json({ error: "No scope assigned" });
        }

        if (scope.condition) {
          conditions.push(scope.condition);
          params.push(...scope.params);
        }

        // Admin Assistant: every job of their branch except Brigade Group jobs (those are the
        // Brigade Executive's). req.user.role is "branch_admin" for them; role_name is the real role.
        if (isAdminAssistant(req.user)) {
          const brigadeGroupId = await getBrigadeGroupId(pool);
          if (brigadeGroupId) {
            conditions.push("(co.group_id IS NULL OR co.group_id <> ?)");
            params.push(brigadeGroupId);
          }
        }
      }
      conditions.push("COALESCE(j.is_archived, 0) = 0");
      conditions.push(liveSite("j.company_id"));

      const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

      const [rows] = await pool.query(
        `
        SELECT
          j.id,
          j.code,
          j.booking_id,
          j.service_type,
          j.sub_service,
          j.status,
          j.approval_status,
          j.start_date,
          j.due_date,
          j.notes,
          j.address,
          j.created_at,
          j.supervisor_id,
          j.team,
          COALESCE(j.is_archived, 0) AS is_archived,
          v.next_visit_date,
          COALESCE(v.has_visit_awaiting_approval, 0) AS has_visit_awaiting_approval,

          -- Supervisor
          u.name AS supervisor_name,
          u.phone AS supervisor_phone,

          -- Contact
          c.id   AS contact_id,
          c.name AS contact_name,
          c.phone AS contact_phone,
          c.email AS contact_email,

          -- Company
          s.id   AS company_id,
          co.code AS company_code,
          co.name AS company_name,
          co.type AS company_type,
          s.name AS company_site,
          g.name AS company_group

        FROM jobs j

        LEFT JOIN users u
          ON j.supervisor_id = u.id

        LEFT JOIN contacts c
          ON j.requested_by_contact_id = c.id

        LEFT JOIN sites s
          ON j.company_id = s.id
        LEFT JOIN companies co
          ON s.company_id = co.id
        LEFT JOIN group_name g
          ON g.id = co.group_id
        LEFT JOIN (
          SELECT
            job_id,
            DATE_FORMAT(MIN(scheduled_date), '%Y-%m-%d %H:%i:%s') AS next_visit_date,
            MAX(status = 'AWAITING_APPROVAL') AS has_visit_awaiting_approval
          FROM job_visits
          WHERE status IN ('SCHEDULED', 'IN_PROGRESS', 'AWAITING_APPROVAL')
            AND scheduled_date IS NOT NULL
          GROUP BY job_id
        ) v ON v.job_id = j.id

        ${where}

        ORDER BY
          (j.start_date IS NULL) ASC,
          j.start_date ASC,
          j.created_at DESC
        `,
        params
      );

      const jobs = rows.map((row) => {
        let teamIds = [];

        if (row.team) {
          try {
            teamIds = Array.isArray(row.team)
              ? row.team
              : JSON.parse(row.team);
          } catch {
            teamIds = [];
          }
        }

        return {
          id: row.id,
          code: row.code,
          booking_id: row.booking_id,

          service_type: row.service_type,
          title: row.sub_service,

          status: row.status,
          approval_status: row.approval_status,

          start_date: row.start_date,
          dueDate: row.due_date,
          next_visit_date: row.next_visit_date,
          // A visit submitted for approval (the job itself stays IN_PROGRESS): the list shows
          // the job as "Awaiting approval", like the job page.
          has_visit_awaiting_approval: !!Number(row.has_visit_awaiting_approval),
          notes: row.notes,
          address: row.address,

          company_id: row.company_id,
          companyname: row.company_name,
          site: row.company_site,
          // Brigade Group company: the Jobs page's BestServe / Brigade dropdown splits on this
          is_brigade: row.company_group === BRIGADE_GROUP_NAME,

          supervisor: row.supervisor_id
            ? {
              id: row.supervisor_id,
              name: row.supervisor_name,
              phone: row.supervisor_phone,
            }
            : null,

          requestedBy: req.user.is_temporary_worker
            ? null
            : row.contact_id
              ? {
                id: row.contact_id,
                name: row.contact_name,
                phone: row.contact_phone,
                email: row.contact_email,
                company: row.company_name,
              }
              : null,

          teamIds,
          is_archived: Boolean(row.is_archived),
          team: [],
          history: [],
          attachments: [],
        };
      });

      // resolve team users
      const allTeamIds = Array.from(
        new Set(jobs.flatMap((j) => j.teamIds))
      );

      let teamUserMap = new Map();

      if (allTeamIds.length) {
        const placeholders = allTeamIds.map(() => "?").join(",");

        const [users] = await pool.query(
          `SELECT id, name FROM users WHERE id IN (${placeholders})`,
          allTeamIds
        );

        teamUserMap = new Map(users.map((u) => [Number(u.id), u]));
      }

      let finalJobs = jobs.map((job) => {
        const team = job.teamIds.map((id) => {
          const user = teamUserMap.get(Number(id));
          return user ? { id: user.id, name: user.name } : { id };
        });

        const { teamIds, ...rest } = job;

        return {
          ...rest,
          team,
        };
      });

      if (req.user.role === "client" && finalJobs.length) {
        const jobIds = finalJobs.map((job) => job.id);
        const placeholders = jobIds.map(() => "?").join(",");

        const [historyRows] = await pool.query(
          `
          SELECT job_id, message, created_at, id
          FROM job_history
          WHERE (
              visible_to_client = 1
                          )
            AND job_id IN (${placeholders})
          ORDER BY created_at DESC, id DESC
          `,
          jobIds
        );

        const latestMap = new Map();
        for (const row of historyRows) {
          const key = String(row.job_id);
          if (!latestMap.has(key)) {
            latestMap.set(key, row);
          }
        }

        finalJobs = finalJobs.map((job) => {
          const latest = latestMap.get(String(job.id));
          return {
            ...job,
            latest_comment: latest?.message || null,
            latest_comment_at: latest?.created_at || null,
          };
        });
      }

      // Staff: each job's latest reassign (old -> new names) so the Jobs list can show
      // "testcust3 -> Akash". Names come from the REASSIGNED history entry's metadata.
      if (req.user.role !== "client" && finalJobs.length) {
        try {
          const [reassignRows] = await pool.query(
            `SELECT job_id, metadata, created_at
             FROM job_history
             WHERE action = 'REASSIGNED'
             ORDER BY created_at DESC, id DESC`
          );
          const lastReassign = new Map();
          for (const row of reassignRows) {
            const key = String(row.job_id);
            if (lastReassign.has(key)) continue;
            let meta = row.metadata;
            if (typeof meta === "string") {
              try {
                meta = JSON.parse(meta);
              } catch {
                meta = null;
              }
            }
            if (!meta) continue;
            lastReassign.set(key, {
              at: row.created_at,
              old_supervisor_name: meta.old_supervisor_name || null,
              new_supervisor_name: meta.new_supervisor_name || null,
              old_technician_names: Array.isArray(meta.old_technician_names) ? meta.old_technician_names : [],
              new_technician_names: Array.isArray(meta.new_technician_names) ? meta.new_technician_names : [],
            });
          }
          finalJobs = finalJobs.map((job) => {
            const last = lastReassign.get(String(job.id));
            return last ? { ...job, last_reassign: last } : job;
          });
        } catch (reassignErr) {
          console.error("Jobs list: last reassign lookup failed:", reassignErr.message);
        }
      }

      res.json(finalJobs);
    } catch (err) {
      console.error("Error fetching jobs:", err);
      res.status(500).json({ error: "Failed to fetch jobs" });
    }
  }
);
// GET single job by ID - updated with geo location and address components
router.get("/:jobId", auth, requirePermission(PERMISSIONS.VIEW_JOB), async (req, res) => {
  const { jobId } = req.params;

  try {
    if (!(await ensureJobAccess(req, res, pool, jobId))) return;

    const [rows] = await pool.query(
      `
  SELECT
    j.*,
    CASE
      WHEN j.status IN ('IN_PROGRESS', 'PAUSED')
        AND (
          j.approval_status = 'PENDING'
          OR EXISTS (SELECT 1 FROM job_visits av WHERE av.job_id = j.id AND av.status = 'AWAITING_APPROVAL')
        )
        THEN 'AWAITING_APPROVAL'
      WHEN j.status = 'NOT_STARTED'
        AND j.start_date IS NOT NULL
        AND j.start_date < NOW()
        AND (
          YEAR(j.start_date) < YEAR(NOW())
          OR (YEAR(j.start_date) = YEAR(NOW()) AND MONTH(j.start_date) < MONTH(NOW()))
        )
        THEN 'LOST'
      WHEN j.status = 'NOT_STARTED'
        AND j.start_date IS NOT NULL
        AND j.start_date < NOW()
        THEN 'PENDING'
      ELSE j.status
    END AS display_status,

    u.name AS supervisor_name,

    c.id    AS contact_id,
    c.name  AS contact_name,
    c.phone AS contact_phone,
    c.email AS contact_email,

    s.id    AS company_id,
    s.name  AS company_site,

    l.formatted_address AS site_address,
    l.latitude          AS site_latitude,
    l.longitude         AS site_longitude,
    l.provider_place_id AS site_place_id,
    l.city              AS site_city,
    l.state             AS site_state,
    l.postal_code       AS site_postal_code,
    l.country           AS site_country,

    co.name AS company_name,
    co.code AS company_code,
    co.type AS company_type,

    b.code AS booking_code

  FROM jobs j
  LEFT JOIN bookings b
    ON b.id = j.booking_id

  LEFT JOIN users u
    ON j.supervisor_id = u.id

  LEFT JOIN contacts c
    ON j.requested_by_contact_id = c.id

  LEFT JOIN sites s
    ON c.company_id = s.id

  LEFT JOIN locations l
    ON s.location_id = l.id

  LEFT JOIN companies co
    ON s.company_id = co.id

  WHERE j.id = ?
  LIMIT 1
  `,
      [jobId]
    );

    if (!rows.length) {
      return res.status(404).json({ error: "Job not found" });
    }

    const job = rows[0];
    let teamMembers = [];
    let _team = [];

    // 1️⃣ Copy DB value
    if (job.team) {

      // mysql JSON column already returns array → [106]
      if (Array.isArray(job.team)) {
        _team = job.team;
      }

      // sometimes mysql sends string "[106]"
      else if (typeof job.team === "string") {
        try {
          _team = JSON.parse(job.team);
        } catch {
          _team = [];
        }
      }
    }

    // 2️⃣ normalize to numbers
    _team = _team.map(id => Number(id)).filter(Boolean);

    // 3️⃣ lookup users
    if (_team.length > 0) {
      const placeholders = _team.map(() => "?").join(",");
      const [users] = await pool.query(
        `SELECT id, name FROM users WHERE id IN (${placeholders})`,
        _team
      );

      teamMembers = users;
    }




    let recurringRow = null;
    try {
      const [rows] = await pool.query(
        `SELECT id FROM recurring_rules WHERE booking_id = ? LIMIT 1`,
        [job.booking_id]
      );
      recurringRow = rows?.[0] || null;
    } catch (err) {
      if (!isMissingTableError(err, "recurring_rules")) throw err;
    }

    let tempWorkers = [];
    try {
      const [rows] = await pool.query(
        `SELECT
           id,
           worker_name,
           phone_number,
           expires_at,
           used_at,
           revoked_at
         FROM temporary_access
         WHERE job_id = ?
         ORDER BY created_at DESC`,
        [job.id]
      );
      tempWorkers = rows || [];
    } catch (err) {
      if (!isMissingTableError(err, "temporary_access")) throw err;
    }

    res.json({
      id: job.id,
      code: job.code,
      booking_id: job.booking_id,
      booking_code: job.booking_code || null,
      title: job.sub_service,
      service_type: job.service_type,
      status: job.status,
      display_status: job.display_status,
      approval_status: job.approval_status,
      approved_at: job.approved_at,
      notes: job.notes,
      address: job.address,
      start_date: job.start_date,
      dueDate: job.due_date,

      supervisor: job.supervisor_id
        ? { id: job.supervisor_id, name: job.supervisor_name }
        : null,

      requestedBy: req.user.is_temporary_worker
        ? null
        : job.contact_id
          ? {
            id: job.contact_id,
            name: job.contact_name,
            phone: job.contact_phone,
            email: job.contact_email,
            company: job.company_id
              ? {
                id: job.company_id,
                code: job.company_code,
                name: job.company_name,
                type: job.company_type,
                site: job.company_site,

                address: job.site_address,
                latitude: job.site_latitude,
                longitude: job.site_longitude,
                place_id: job.site_place_id,
                postal_code: job.site_postal_code,
                country: job.site_country,
              }
              : null,
          }
          : null,

      team: teamMembers,
      temporary_workers: req.user.is_temporary_worker
        ? []
        : tempWorkers.map((w) => ({
          id: w.id,
          name: w.worker_name || "Temporary Worker",
          phone_number: w.phone_number || null,
          expires_at: w.expires_at,
          used_at: w.used_at,
          revoked_at: w.revoked_at,
        })),
      has_recurring: !!recurringRow,

    });

  } catch (err) {
    console.error("Failed to fetch job:", err);
    res.status(500).json({ error: "Failed to fetch job" });
  }
});

// POST /api/jobs/:jobId/delete { whole_booking? } -- admin / branch admin / Brigade Executive take back a booking made
// by mistake. Only work that has not started is removed: the job(s) become CANCELED and archived
// (gone from every list and from the technician / supervisor apps) and their scheduled visits are
// cancelled. Nothing is erased, so history, comments and invoices stay intact. `whole_booking`
// removes every not-started job of the booking and stops it making new repeat jobs; jobs where work
// has started or finished are kept (and counted in the answer).
const STARTED_JOB_STATUSES = ["IN_PROGRESS", "AWAITING_APPROVAL", "COMPLETED", "PAUSED"];
const STARTED_VISIT_STATUSES = ["IN_PROGRESS", "AWAITING_APPROVAL", "COMPLETED"];

router.post("/:jobId/delete", auth, requirePermission(PERMISSIONS.UPDATE_JOB), async (req, res) => {
  const { jobId } = req.params;
  // The Brigade Executive too, for Brigade Group jobs only (ensureJobAccess below checks the job).
  if (!["admin", "branch_admin"].includes(req.user?.role) && !isBrigadeExecutive(req.user)) {
    return res.status(403).json({ error: "You are not allowed to delete a booking" });
  }
  const wholeBooking = req.body?.whole_booking === true;

  const connection = await pool.getConnection();
  try {
    if (!(await ensureJobAccess(req, res, connection, jobId))) return;
    await connection.beginTransaction();

    const [[job]] = await connection.query("SELECT id, booking_id, status FROM jobs WHERE id = ? FOR UPDATE", [jobId]);
    if (!job) {
      await connection.rollback();
      return res.status(404).json({ error: "Job not found" });
    }

    const [candidates] = wholeBooking && job.booking_id
      ? await connection.query("SELECT id, status FROM jobs WHERE booking_id = ? AND COALESCE(is_archived, 0) = 0 FOR UPDATE", [job.booking_id])
      : [[job]];
    const ids = candidates.map((j) => j.id);
    const [startedVisits] = ids.length
      ? await connection.query(
          "SELECT DISTINCT job_id FROM job_visits WHERE job_id IN (?) AND status IN (?)",
          [ids, STARTED_VISIT_STATUSES]
        )
      : [[]];
    const started = new Set(startedVisits.map((v) => v.job_id));
    candidates.forEach((j) => STARTED_JOB_STATUSES.includes(j.status) && started.add(j.id));
    const toDelete = candidates.filter((j) => !started.has(j.id) && j.status !== "CANCELED").map((j) => j.id);
    const alreadyCancelled = candidates.filter((j) => !started.has(j.id) && j.status === "CANCELED").map((j) => j.id);

    if (!wholeBooking && started.has(job.id)) {
      await connection.rollback();
      return res.status(400).json({ error: "Work has started on this job, so it can't be deleted. You can archive it instead." });
    }

    const removing = [...toDelete, ...alreadyCancelled];
    const [[actor]] = await connection.query("SELECT name FROM users WHERE id = ?", [req.user?.id || null]);
    if (removing.length) {
      await connection.query(
        "UPDATE jobs SET status = IF(status = 'COMPLETED', status, 'CANCELED'), is_archived = 1, updated_at = NOW() WHERE id IN (?)",
        [removing]
      );
      await connection.query(
        "UPDATE job_visits SET status = 'CANCELED', updated_at = NOW() WHERE job_id IN (?) AND status IN ('SCHEDULED', 'MISSED')",
        [removing]
      );
      for (const id of removing) {
        await connection.query(
          `INSERT INTO job_history
           (id, job_id, action, message, metadata, created_by_user_id, visible_to_client, created_at)
           VALUES (?, ?, 'DELETED', ?, ?, ?, 0, NOW())`,
          [uuid(), id, `Booking deleted by ${actor?.name || "an admin"}`, JSON.stringify({ whole_booking: wholeBooking }), req.user?.id || null]
        );
      }
    }
    // The whole booking: no new repeat jobs from it (the generator only reads ACTIVE bookings).
    if (wholeBooking && job.booking_id) {
      await connection.query("UPDATE bookings SET status = 'CANCELED', updated_at = NOW() WHERE id = ?", [job.booking_id]);
    }

    await connection.commit();
    res.json({ success: true, deleted: removing.length, kept: started.size });
  } catch (err) {
    await connection.rollback().catch(() => {});
    console.error("Failed to delete booking:", err);
    res.status(500).json({ error: "Failed to delete the booking" });
  } finally {
    connection.release();
  }
});

// POST /api/jobs/:jobId/archive
router.post("/:jobId/archive", auth, requirePermission(PERMISSIONS.UPDATE_JOB), async (req, res) => {
  const { jobId } = req.params;
  const shouldArchive = req.body?.archived !== false;

  const connection = await pool.getConnection();
  try {
    if (!(await ensureJobAccess(req, res, connection, jobId))) return;

    const [result] = await connection.query(
      `UPDATE jobs
       SET is_archived = ?, updated_at = NOW()
       WHERE id = ?`,
      [shouldArchive ? 1 : 0, jobId]
    );

    if (!result?.affectedRows) {
      return res.status(404).json({ error: "Job not found" });
    }

    await connection.query(
      `INSERT INTO job_history
       (id, job_id, action, message, metadata, created_by_user_id, visible_to_client, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, NOW())`,
      [
        uuid(),
        jobId,
        shouldArchive ? "ARCHIVED" : "UNARCHIVED",
        shouldArchive ? "Job archived" : "Job unarchived",
        JSON.stringify({ archived: shouldArchive }),
        req.user?.id || null,
      ]
    );

    res.json({ success: true, id: jobId, archived: shouldArchive });
  } catch (err) {
    console.error("Failed to update archive state:", err);
    res.status(500).json({ error: "Failed to update archive state" });
  } finally {
    connection.release();
  }
});


// GET job history (timeline)
router.get("/:jobId/history", auth, requirePermission(PERMISSIONS.VIEW_JOB), async (req, res) => {
  const { jobId } = req.params;

  try {
    if (!(await ensureJobAccess(req, res, pool, jobId))) return;

    const isClient = req.user.role === "client";
    const visibilityClause = isClient ? "AND h.visible_to_client = 1" : "";
    // Clients get only photos not hidden from them; staff get every photo plus its setting.
    const photoClause = isClient ? `AND ${await clientPhotoFilter("a")}` : "";
    const photoSetting = await photoVisibilityColumn("a");

    const [rows] = await pool.query(
      ` SELECT
        h.id                AS history_id,
        h.action,
        h.message,
        h.metadata,
        h.created_at,
        h.visible_to_client,
        COALESCE(
  u.name,
  CASE
    WHEN JSON_UNQUOTE(JSON_EXTRACT(h.metadata, '$.temp_worker_name')) IS NOT NULL
      THEN JSON_UNQUOTE(JSON_EXTRACT(h.metadata, '$.temp_worker_name'))
    ELSE NULL
  END
) AS created_by,
        CASE
          WHEN JSON_EXTRACT(h.metadata, '$.is_temporary_worker') = true THEN 1
          ELSE 0
        END                 AS is_temporary_worker_comment,

        a.id                AS attachment_id,
        a.type              AS attachment_type,
        a.file_name,
        a.file_type,
        ${photoSetting} AS attachment_visible_to_client
      FROM job_history h
      LEFT JOIN users u
        ON h.created_by_user_id = u.id
      LEFT JOIN job_attachments a
        ON a.history_id = h.id ${photoClause}
      WHERE h.job_id = ?
      ${visibilityClause}
      ORDER BY h.created_at DESC, h.id DESC`,
      [jobId]
    );

    const timelineMap = {};

    for (const row of rows) {
      // If we haven’t seen this history item before, create it
      if (!timelineMap[row.history_id]) {
        timelineMap[row.history_id] = {
          id: row.history_id,
          action: row.action,
          message: row.message,
          metadata: row.metadata,
          created_at: row.created_at,
          created_by: row.created_by,
          is_temporary_worker_comment: !!row.is_temporary_worker_comment,
          visible_to_client: !!row.visible_to_client, //client things :)
          attachments: [],
        };
      }

      // If this row has an attachment, add it
      if (row.attachment_id) {
        const setting = row.attachment_visible_to_client;
        timelineMap[row.history_id].attachments.push({
          id: row.attachment_id,
          type: row.attachment_type,
          file_name: row.file_name,
          file_type: row.file_type,
          // own setting (null = follows the entry) and what the client actually sees
          visible_to_client: setting === null || setting === undefined ? null : !!Number(setting),
          client_visible: photoVisibleToClient(setting, row),
        });
      }
    }

    res.json(Object.values(timelineMap));
  } catch (err) {
    console.error("Failed to fetch job history:", err);
    res.status(500).json({ error: "Failed to fetch job history" });
  }
});

// POST job comment (timeline update)
router.post("/:jobId/comments", auth, requirePermission(PERMISSIONS.ADD_JOB_COMMENT), async (req, res) => {
  const { jobId } = req.params;
  const { message, visible_to_client } = req.body;
  const created_by_user_id = req.user.is_temporary_worker ? null : req.user.id;
  const metadata = req.user.is_temporary_worker
    ? JSON.stringify({
      is_temporary_worker: true,
      temp_access_id: req.user.temp_access_id || null,
      temp_worker_name: req.user.temp_worker_name || "Temporary Worker",
    })
    : null;

  if (!message?.trim()) {
    return res.status(400).json({ error: "Message is required" });
  }

  try {
    if (!(await ensureJobAccess(req, res, pool, jobId))) return;

    // ensure job exists
    const [[job]] = await pool.query(
      `SELECT id FROM jobs WHERE id = ?`,
      [jobId]
    );

    if (!job) {
      return res.status(404).json({ error: "Job not found" });
    }

    const id = uuid();

    await pool.query(
      `
      INSERT INTO job_history (
        id,
        job_id,
        action,
        message,
        metadata,
        visible_to_client,
        created_by_user_id,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
      `,
      [
        id,
        jobId,
        "COMMENT",
        message,
        metadata,
        visible_to_client ? 1 : 0,
        created_by_user_id
      ]
    );

    res.json({
      success: true,
      history_id: id,
      action: "COMMENT",
      message
    });

  } catch (err) {
    console.error("Failed to create job comment:", err);
    res.status(500).json({ error: "Failed to create comment" });
  }
});


// Show / hide chosen photos of a job to the client.
// Body: { attachmentIds: [uuid, ...], visible_to_client: true|false }
// Showing also makes each photo's timeline entry client-visible (the client sees an entry's
// photos only through the entry). Before that, the entry's other photos that still follow the
// entry are pinned to what the client saw until now, so only the chosen photos change.
router.patch(
  "/:jobId/attachments/visibility",
  auth,
  requirePermission(PERMISSIONS.WHITELIST_CLIENT_COMMENT),
  async (req, res) => {
    const { jobId } = req.params;
    const { attachmentIds, visible_to_client } = req.body || {};

    if (!Array.isArray(attachmentIds) || !attachmentIds.length || typeof visible_to_client !== "boolean") {
      return res.status(400).json({ error: "attachmentIds (non-empty list) and visible_to_client (true/false) are required" });
    }
    const ids = [...new Set(attachmentIds.map(String))];
    if (ids.length > 500) {
      return res.status(400).json({ error: "Too many photos at once (max 500)" });
    }
    if (!(await hasAttachmentVisibility())) {
      return res.status(503).json({
        error: "Photo visibility is not set up yet. Run backend/src/data/migrations/20261223_job_attachment_client_visibility.sql on the database.",
      });
    }

    const connection = await pool.getConnection();
    try {
      if (!(await ensureJobAccess(req, res, connection, jobId))) return;

      const marks = ids.map(() => "?").join(",");
      const [found] = await connection.query(
        `SELECT a.id, a.history_id FROM job_attachments a
         WHERE a.job_id = ? AND a.id IN (${marks})`,
        [jobId, ...ids]
      );
      if (found.length !== ids.length) {
        return res.status(404).json({ error: "Some photos were not found on this job" });
      }

      await connection.beginTransaction();
      const historyIds = [...new Set(found.map((r) => r.history_id).filter(Boolean))];

      if (visible_to_client && historyIds.length) {
        const hMarks = historyIds.map(() => "?").join(",");
        const [entries] = await connection.query(
          `SELECT id, action, visible_to_client FROM job_history WHERE id IN (${hMarks})`,
          historyIds
        );
        for (const entry of entries) {
          const shownBefore = photoVisibleToClient(null, entry) ? 1 : 0;
          await connection.query(
            `UPDATE job_attachments SET visible_to_client = ?
             WHERE history_id = ? AND visible_to_client IS NULL AND id NOT IN (${marks})`,
            [shownBefore, entry.id, ...ids]
          );
        }
        await connection.query(
          `UPDATE job_history SET visible_to_client = 1 WHERE id IN (${hMarks})`,
          historyIds
        );
      }

      await connection.query(
        `UPDATE job_attachments SET visible_to_client = ? WHERE job_id = ? AND id IN (${marks})`,
        [visible_to_client ? 1 : 0, jobId, ...ids]
      );
      await connection.commit();

      res.json({ success: true, updated: ids.length, visible_to_client });
    } catch (err) {
      await connection.rollback().catch(() => {});
      console.error("Failed to update photo visibility:", err);
      res.status(500).json({ error: "Failed to update photo visibility" });
    } finally {
      connection.release();
    }
  }
);

//client vis toggle
router.patch(
  "/history/:historyId/visibility",
  auth,
  requirePermission(PERMISSIONS.WHITELIST_CLIENT_COMMENT),
  async (req, res) => {

    const { historyId } = req.params;
    const { visible_to_client } = req.body;

    if (visible_to_client === undefined) {
      return res.status(400).json({
        error: "visible_to_client required"
      });
    }

    try {

      const [result] = await pool.query(
        `
        UPDATE job_history
        SET visible_to_client = ?
        WHERE id = ?
        `,
        [visible_to_client ? 1 : 0, historyId]
      );

      if (!result.affectedRows) {
        return res.status(404).json({
          error: "History entry not found"
        });
      }

      res.json({ success: true });

    } catch (err) {
      console.error(err);
      res.status(500).json({
        error: "Failed to update visibility"
      });
    }
  }
);


// JOB STATUS UPDATE (single source of truth)
router.patch("/:id/status", auth, requirePermission(PERMISSIONS.UPDATE_JOB_STATUS), brigadeJobOnly((req) => req.params.id), async (req, res) => {
  const jobId = req.params.id;
  const newStatus = req.body?.status;
  const userId = req.user.id;
  const userRole = req.user.role;

  // basic validation
  if (!newStatus) {
    return res.status(400).json({ error: "Status is required" });
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 1️⃣ read current status (lock row)
    const [[job]] = await connection.query(
      "SELECT status, approval_status, start_date FROM jobs WHERE id = ? FOR UPDATE",
      [jobId]
    );

    if (!job) {
      await connection.rollback();
      return res.status(404).json({ error: "Job not found" });
    }

    const currentStatus = job.status;
    const currentApproval = job.approval_status;



    const isLost =
      currentStatus === "NOT_STARTED"
      && job.start_date
      && new Date(job.start_date) < new Date()
      && (
        new Date(job.start_date).getFullYear() < new Date().getFullYear()
        || (
          new Date(job.start_date).getFullYear() === new Date().getFullYear()
          && new Date(job.start_date).getMonth() < new Date().getMonth()
        )
      );

    if (newStatus === "IN_PROGRESS" && (currentStatus === "CANCELED" || isLost)) {
      await connection.rollback();
      return res.status(400).json({
        error: "Cannot start a canceled or lost job"
      });
    }

    // 2️⃣ allowed transitions (global rules)
    const allowedTransitions = {
      CREATED: [],
      NOT_STARTED: ["IN_PROGRESS", "CANCELED"],
      IN_PROGRESS: ["PAUSED", "COMPLETED", "CANCELED"],
      PAUSED: ["IN_PROGRESS", "COMPLETED", "CANCELED"],
      COMPLETED: [],
      CANCELED: []
    };

    if (!allowedTransitions[currentStatus]?.includes(newStatus)) {
      await connection.rollback();
      return res.status(400).json({
        error: `Invalid transition ${currentStatus} → ${newStatus}`
      });
    }

    // 3️⃣ technician restrictions
    if (userRole === "technician") {
      const technicianAllowed = {
        NOT_STARTED: ["IN_PROGRESS"],
      };

      if (!technicianAllowed[currentStatus]?.includes(newStatus)) {
        await connection.rollback();
        return res.status(403).json({
          error: "Technician not allowed to perform this action"
        });
      }
    }

    if (userRole === "technician" && currentApproval === "PENDING") {
      await connection.rollback();
      return res.status(400).json({
        error: "Job is awaiting supervisor approval"
      });
    }

    // 4️⃣ update job status and check for approval if needed
    if (newStatus === "COMPLETED") {

      // 🔥 block if pending visits
      const [pendingVisits] = await connection.query(
        `SELECT id FROM job_visits
     WHERE job_id = ?
     AND status IN ('SCHEDULED', 'IN_PROGRESS', 'AWAITING_APPROVAL')`,
        [jobId]
      );

      if (pendingVisits.length > 0) {
        await connection.rollback();
        return res.status(400).json({
          error: "Cannot complete job with pending visits"
        });
      }

      if (userRole === "technician") {
        await connection.rollback();
        return res.status(403).json({
          error: "Technician not allowed to complete jobs"
        });
      }

      await connection.query(
        `UPDATE jobs
     SET status = ?, approval_status = 'APPROVED', approved_at = NOW(), completed_at = NOW(), updated_at = NOW()
     WHERE id = ?`,
        [newStatus, jobId]
      );



    } else {

      await connection.query(
        `UPDATE jobs 
     SET status = ?, updated_at = NOW() 
     WHERE id = ?`,
        [newStatus, jobId]
      );

    }


    // 5️⃣ history entry
    await connection.query(
      `INSERT INTO job_history
      (id, job_id, action, message, created_by_user_id, created_at)
      VALUES (UUID(), ?, 'STATUS_CHANGED', ?, ?, NOW())`,
      [
        jobId,
        `Status changed from ${currentStatus} to ${newStatus}`,
        userId
      ]
    );

    await connection.commit();

    res.json({
      success: true,
      previous: currentStatus,
      current: newStatus
    });

  } catch (err) {
    await connection.rollback();
    console.error("Status update failed:", err);
    res.status(500).json({ error: "Failed to update status" });
  } finally {
    connection.release();
  }
});


// Update job schedule (start/end date)
router.patch(
  "/:jobId/dates",
  auth,
  requirePermission(PERMISSIONS.UPDATE_JOB),
  async (req, res) => {
    const { jobId } = req.params;
    const { start_date, end_date } = req.body;

    try {
      if (!(await ensureJobAccess(req, res, pool, jobId))) return;
      if (start_date && end_date) {
        const start = new Date(start_date);
        const end = new Date(end_date);
        if (end < start) {
          return res.status(400).json({ error: "End date cannot be before start date" });
        }
      }

      await pool.query(
        `
        UPDATE jobs
        SET start_date = ?, due_date = ?, updated_at = NOW()
        WHERE id = ?
        `,
        [start_date || null, end_date || null, jobId]
      );

      res.json({ success: true });
    } catch (err) {
      console.error("Failed to update job dates:", err);
      res.status(500).json({ error: "Failed to update job dates" });
    }
  }
);



// create jobs from the booking form
router.post("/", auth, requirePermission(PERMISSIONS.CREATE_JOB), createBooking);

// Reassign a recurring job and propagate to future occurrences
router.post(
  "/:jobId/assign-recurring",
  auth,
  requirePermission(PERMISSIONS.ASSIGN_RECURRING_JOB),
  brigadeJobOnly((req) => req.params.jobId),
  async (req, res) => {
    const { jobId } = req.params;
    const { supervisorId, technicianIds } = req.body;
    const created_by_user_id = req.user?.id;

    if (!isValidJobId(jobId)) {
      return res.status(400).json({ error: "Invalid job ID" });
    }

    if (!supervisorId) {
      return res.status(400).json({ error: "Supervisor is required" });
    }

    const normalizedTechIds = Array.isArray(technicianIds)
      ? technicianIds.map(id => Number(id)).filter(Boolean)
      : [];
    const teamJson = JSON.stringify(normalizedTechIds);

    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();

      const [[job]] = await connection.query(
        "SELECT id, booking_id, start_date, status, supervisor_id, branch_id, team FROM jobs WHERE id = ? FOR UPDATE",
        [jobId]
      );
      const previousTechnicianIds = parseAssignedIds(job?.team);

      if (!job) {
        await connection.rollback();
        return res.status(404).json({ error: "Job not found" });
      }

      if (req.user.role === "supervisor") {
        const currentSupervisorId = job.supervisor_id ? Number(job.supervisor_id) : null;
        if (currentSupervisorId && currentSupervisorId !== Number(req.user.id)) {
          await connection.rollback();
          return res.status(403).json({ error: "Not allowed to reassign this job" });
        }
      }

      const supervisorBranchId = await getUserBranchId(connection, supervisorId);
      const branchId = req.user.role === "admin"
        ? supervisorBranchId
        : await resolveJobBranchId(connection, job, supervisorId);
      if (!branchId) {
        await connection.rollback();
        return res.status(400).json({ error: "Selected supervisor must belong to a branch" });
      }

      const branchOk = await ensureUsersInBranch(
        connection,
        [supervisorId, ...normalizedTechIds],
        branchId
      );
      if (!branchOk) {
        await connection.rollback();
        return res.status(400).json({ error: "Assigned users must belong to the same branch" });
      }

      if (job.status === "CREATED") {
        await connection.query(
          `UPDATE jobs
           SET status = 'NOT_STARTED',
               supervisor_id = ?,
               team = ?,
               branch_id = ?,
               updated_at = NOW()
           WHERE id = ?`,
          [supervisorId, teamJson, branchId, jobId]
        );
      } else {
        await connection.query(
          `UPDATE jobs
           SET supervisor_id = ?,
               team = ?,
               branch_id = ?,
               updated_at = NOW()
           WHERE id = ?`,
          [supervisorId, teamJson, branchId, jobId]
        );
      }
      await syncScheduledVisitTeam(connection, "j.id = ?", [jobId], teamJson);

      // Update recurring rule defaults for future occurrences
      if (job.booking_id) {
        await connection.query(
          `UPDATE recurring_rules
           SET supervisor_id = ?, team = ?
           WHERE booking_id = ?`,
          [supervisorId, teamJson, job.booking_id]
        );
      }

      // Propagate to future jobs only
      const updatedFuture = await updateFutureRecurringJobs(
        connection,
        job.booking_id,
        job.start_date,
        supervisorId,
        teamJson,
        branchId
      );

      await connection.query(
        `INSERT INTO job_history
         (id, job_id, action, message, metadata, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NOW())`,
        [
          uuid(),
          jobId,
          "ASSIGNED",
          "Recurring assignment updated",
          JSON.stringify({
            supervisorId,
            technicianIds: normalizedTechIds,
            propagatedToFuture: updatedFuture
          }),
          created_by_user_id,
        ]
      );

      await connection.commit();

      res.json({
        success: true,
        updated_future_jobs: updatedFuture,
      });
    } catch (err) {
      await connection.rollback();
      console.error("Recurring assignment failed:", err);
      res.status(500).json({ error: "Failed to update recurring assignment" });
    } finally {
      connection.release();
    }
  }
);

// Reassign a job with scope (current, range, future)
router.post(
  "/:jobId/reassign",
  auth,
  requirePermission(PERMISSIONS.REASSIGN_JOB),
  brigadeJobOnly((req) => req.params.jobId),
  async (req, res) => {
    const { jobId } = req.params;
    const { supervisorId, technicianIds, scope, rangeStart, rangeEnd } = req.body;
    const created_by_user_id = req.user?.id;

    if (!isValidJobId(jobId)) {
      return res.status(400).json({ error: "Invalid job ID" });
    }

    if (!supervisorId) {
      return res.status(400).json({ error: "Supervisor is required" });
    }

    const normalizedTechIds = Array.isArray(technicianIds)
      ? technicianIds.map(id => Number(id)).filter(Boolean)
      : [];
    const teamJson = JSON.stringify(normalizedTechIds);

    const selectedScope = scope || "current";
    const allowedScopes = new Set(["current", "range", "future"]);
    if (!allowedScopes.has(selectedScope)) {
      return res.status(400).json({ error: "Invalid scope" });
    }

    if (selectedScope === "range") {
      if (!rangeStart || !rangeEnd) {
        return res.status(400).json({ error: "rangeStart and rangeEnd are required" });
      }
      if (new Date(rangeEnd) < new Date(rangeStart)) {
        return res.status(400).json({ error: "rangeEnd cannot be before rangeStart" });
      }
    }

    const connection = await pool.getConnection();

    try {
      await connection.beginTransaction();

      const [[job]] = await connection.query(
        "SELECT id, booking_id, start_date, status, supervisor_id, branch_id, team FROM jobs WHERE id = ? FOR UPDATE",
        [jobId]
      );
      const previousTechnicianIds = parseAssignedIds(job?.team);

      if (!job) {
        await connection.rollback();
        return res.status(404).json({ error: "Job not found" });
      }

      if (req.user.role === "supervisor") {
        const currentSupervisorId = job.supervisor_id ? Number(job.supervisor_id) : null;
        if (currentSupervisorId && currentSupervisorId !== Number(req.user.id)) {
          await connection.rollback();
          return res.status(403).json({ error: "Not allowed to reassign this job" });
        }
      }

      const supervisorBranchId = await getUserBranchId(connection, supervisorId);
      const branchId = req.user.role === "admin"
        ? supervisorBranchId
        : await resolveJobBranchId(connection, job, supervisorId);
      if (!branchId) {
        await connection.rollback();
        return res.status(400).json({ error: "Selected supervisor must belong to a branch" });
      }

      const branchOk = await ensureUsersInBranch(
        connection,
        [supervisorId, ...normalizedTechIds],
        branchId
      );
      if (!branchOk) {
        await connection.rollback();
        return res.status(400).json({ error: "Assigned users must belong to the same branch" });
      }

      if ((selectedScope === "range" || selectedScope === "future") && !job.booking_id) {
        await connection.rollback();
        return res.status(400).json({ error: "Job is not part of a recurring series" });
      }

      if ((selectedScope === "range" || selectedScope === "future") && !job.start_date) {
        await connection.rollback();
        return res.status(400).json({ error: "Job start_date is required for range/future scope" });
      }

      let updatedCount = 0;

      if (selectedScope === "current") {
        await connection.query(
          `UPDATE jobs
           SET status = IF(status = 'CREATED', 'NOT_STARTED', status),
               supervisor_id = ?,
               team = ?,
               branch_id = ?,
               updated_at = NOW()
           WHERE id = ?`,
          [supervisorId, teamJson, branchId, jobId]
        );
        await syncScheduledVisitTeam(connection, "j.id = ?", [jobId], teamJson);
        updatedCount = 1;
      } else if (selectedScope === "range") {
        const effectiveStart = new Date(rangeStart) < new Date(job.start_date)
          ? job.start_date
          : rangeStart;
        updatedCount = await updateRangeRecurringJobs(
          connection,
          job.booking_id,
          effectiveStart,
          rangeEnd,
          supervisorId,
          teamJson,
          branchId
        );
      } else if (selectedScope === "future") {
        updatedCount = await updateFutureRecurringJobs(
          connection,
          job.booking_id,
          job.start_date,
          supervisorId,
          teamJson,
          branchId
        );
      }

      if (job.booking_id) {
        await connection.query(
          `UPDATE recurring_rules
           SET supervisor_id = ?, team = ?
           WHERE booking_id = ?`,
          [supervisorId, teamJson, job.booking_id]
        );
      }

      await connection.query(
        `INSERT INTO job_history
         (id, job_id, action, message, metadata, created_by_user_id, visible_to_client, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, NOW())`,
        [
          uuid(),
          jobId,
          "ASSIGNED",
          "Assignment updated via scope",
          JSON.stringify({
            scope: selectedScope,
            supervisorId,
            technicianIds: normalizedTechIds,
            updatedCount
          }),
          created_by_user_id,
          1 //client vis on by default for assignment changes
        ]
      );

      await connection.commit();
      res.json({ success: true, updatedCount });

      notifyJobAssignmentChange({
        jobId,
        supervisorId,
        technicianIds: normalizedTechIds,
        actorUserId: created_by_user_id,
        scope: selectedScope,
        previousSupervisorId: job.supervisor_id || null,
        previousTechnicianIds,
      }).catch((notifyErr) => {
        console.error("Scoped reassignment notification failed:", notifyErr);
      });
    } catch (err) {
      await connection.rollback();
      console.error("Scoped reassignment failed:", err);
      res.status(500).json({ error: "Failed to update assignment" });
    } finally {
      connection.release();
    }
  }
);

// POST /api/jobs/assign
router.post("/assign", auth, requirePermission(PERMISSIONS.REASSIGN_JOB), brigadeJobOnly((req) => req.body?.jobIds), async (req, res) => {
  const { jobIds, supervisorId, technicianIds, scope, rangeStart, rangeEnd } = req.body;
  // Why the team changed (job page "Reassign / Reschedule"); kept for Reports > Technicians.
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
  const created_by_user_id = req.user?.id;

  if (!jobIds?.length) {
    return res.status(400).json({ error: "No jobs selected" });
  }

  if (!supervisorId) {
    return res.status(400).json({ error: "Supervisor is required" });
  }

  const connection = await pool.getConnection();

  if (scope) {
    const selectedScope = scope;
    const allowedScopes = new Set(["current", "range", "future"]);
    if (!allowedScopes.has(selectedScope)) {
      return res.status(400).json({ error: "Invalid scope" });
    }

    if (jobIds?.length !== 1) {
      return res.status(400).json({ error: "Scoped reassignment requires a single jobId" });
    }

    if (selectedScope === "range") {
      if (!rangeStart || !rangeEnd) {
        return res.status(400).json({ error: "rangeStart and rangeEnd are required" });
      }
      if (new Date(rangeEnd) < new Date(rangeStart)) {
        return res.status(400).json({ error: "rangeEnd cannot be before rangeStart" });
      }
    }

    const normalizedTechIds = Array.isArray(technicianIds)
      ? technicianIds.map(id => Number(id)).filter(Boolean)
      : [];
    const teamJson = JSON.stringify(normalizedTechIds);

    try {
      await connection.beginTransaction();

      const [[job]] = await connection.query(
        "SELECT id, booking_id, start_date, status, supervisor_id, branch_id, team FROM jobs WHERE id = ? FOR UPDATE",
        [jobIds[0]]
      );
      const previousTechnicianIds = parseAssignedIds(job?.team);

      if (!job) {
        await connection.rollback();
        return res.status(404).json({ error: "Job not found" });
      }

      if (req.user.role === "supervisor") {
        const currentSupervisorId = job.supervisor_id ? Number(job.supervisor_id) : null;
        if (currentSupervisorId && currentSupervisorId !== Number(req.user.id)) {
          await connection.rollback();
          return res.status(403).json({ error: "Not allowed to reassign this job" });
        }
      }

      const supervisorBranchId = await getUserBranchId(connection, supervisorId);
      const branchId = req.user.role === "admin"
        ? supervisorBranchId
        : await resolveJobBranchId(connection, job, supervisorId);
      if (!branchId) {
        await connection.rollback();
        return res.status(400).json({ error: "Selected supervisor must belong to a branch" });
      }

      const branchOk = await ensureUsersInBranch(
        connection,
        [supervisorId, ...normalizedTechIds],
        branchId
      );
      if (!branchOk) {
        await connection.rollback();
        return res.status(400).json({ error: "Assigned users must belong to the same branch" });
      }

      if ((selectedScope === "range" || selectedScope === "future") && !job.booking_id) {
        await connection.rollback();
        return res.status(400).json({ error: "Job is not part of a recurring series" });
      }

      if ((selectedScope === "range" || selectedScope === "future") && !job.start_date) {
        await connection.rollback();
        return res.status(400).json({ error: "Job start_date is required for range/future scope" });
      }

      if (selectedScope === "range" && new Date(rangeEnd) < new Date(job.start_date)) {
        await connection.rollback();
        return res.status(400).json({ error: "rangeEnd cannot be before current job date" });
      }

      let updatedCount = 0;

      if (selectedScope === "current") {
        await connection.query(
          `UPDATE jobs
           SET status = IF(status = 'CREATED', 'NOT_STARTED', status),
               supervisor_id = ?,
               team = ?,
               branch_id = ?,
               updated_at = NOW()
           WHERE id = ?`,
          [supervisorId, teamJson, branchId, job.id]
        );
        await syncScheduledVisitTeam(connection, "j.id = ?", [job.id], teamJson);
        updatedCount = 1;
      } else if (selectedScope === "range") {
        const effectiveStart = new Date(rangeStart) < new Date(job.start_date)
          ? job.start_date
          : rangeStart;
        updatedCount = await updateRangeRecurringJobs(
          connection,
          job.booking_id,
          effectiveStart,
          rangeEnd,
          supervisorId,
          teamJson,
          branchId
        );
      } else if (selectedScope === "future") {
        updatedCount = await updateFutureRecurringJobs(
          connection,
          job.booking_id,
          job.start_date,
          supervisorId,
          teamJson,
          branchId
        );
      }

      if (job.booking_id) {
        await connection.query(
          `UPDATE recurring_rules
           SET supervisor_id = ?, team = ?
           WHERE booking_id = ?`,
          [supervisorId, teamJson, job.booking_id]
        );
      }

      await connection.query(
        `INSERT INTO job_history
         (id, job_id, action, message, metadata, created_by_user_id, visible_to_client, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, NOW())`,
        [
          uuid(),
          job.id,
          "ASSIGNED",
          "Assignment updated via scope",
          JSON.stringify({
            scope: selectedScope,
            supervisorId,
            technicianIds: normalizedTechIds,
            updatedCount
          }),
          created_by_user_id,
          1 //client vis on by default for assignment changes
        ]
      );

      // A reassignment record (internal) when the supervisor or technicians actually changed:
      // old -> new, the reason and who did it. Read by Reports > Technicians.
      const prevTechs = previousTechnicianIds.map(Number);
      const sameTeam = prevTechs.length === normalizedTechIds.length && prevTechs.every((id) => normalizedTechIds.includes(id));
      const sameSupervisor = Number(job.supervisor_id || 0) === Number(supervisorId || 0);
      if (!sameTeam || !sameSupervisor) {
        await writeReassignedHistory(connection, {
          jobId: job.id,
          oldSupervisorId: job.supervisor_id,
          newSupervisorId: supervisorId,
          oldTechnicianIds: prevTechs,
          newTechnicianIds: normalizedTechIds,
          reason,
          actorUserId: created_by_user_id,
        });
      }

      await connection.commit();
      res.json({ success: true, updatedCount });

      notifyJobAssignmentChange({
        jobId: job.id,
        supervisorId,
        technicianIds: normalizedTechIds,
        actorUserId: created_by_user_id,
        scope: selectedScope,
        previousSupervisorId: job.supervisor_id || null,
        previousTechnicianIds,
      }).catch((notifyErr) => {
        console.error("Scoped assignment notification failed:", notifyErr);
      });
      return;
    } catch (err) {
      await connection.rollback();
      console.error("Scoped assignment failed:", err);
      return res.status(500).json({ error: "Failed to assign jobs" });
    } finally {
      connection.release();
    }
  }

  try {
    await connection.beginTransaction();

    // 1️⃣ New supervisor name
    const [[newSup]] = await connection.query(
      "SELECT name FROM users WHERE id = ?",
      [supervisorId]
    );
    const newSupervisorName = newSup?.name || "Unknown";


    // 2️⃣ Technician name lookup (NEW)
    let technicianNames = [];
    let normalizedTechIds = [];

    if (technicianIds?.length) {
      normalizedTechIds = technicianIds.map(id => Number(id)).filter(Boolean);

      const placeholders = normalizedTechIds.map(() => "?").join(",");
      const [techRows] = await connection.query(
        `SELECT id, name FROM users WHERE id IN (${placeholders})`,
        normalizedTechIds
      );

      technicianNames = techRows.map(t => t.name);
    }

    const supervisorBranchId = await getUserBranchId(connection, supervisorId);
    if (!supervisorBranchId) {
      await connection.rollback();
      return res.status(400).json({ error: "Supervisor must belong to a branch" });
    }

    const branchOk = await ensureUsersInBranch(
      connection,
      [supervisorId, ...normalizedTechIds],
      supervisorBranchId
    );
    if (!branchOk) {
      await connection.rollback();
      return res.status(400).json({ error: "Assigned users must belong to the same branch" });
    }

    const notificationPayloads = [];

    for (const jobId of jobIds) {

      // current job
      const [[job]] = await connection.query(
        "SELECT id, supervisor_id, status, booking_id, branch_id, team FROM jobs WHERE id = ?",
        [jobId]
      );

      if (!job) continue;

      if (req.user.role !== "admin" && job.branch_id && job.branch_id !== supervisorBranchId) {
        await connection.rollback();
        return res.status(400).json({ error: "Job belongs to a different branch" });
      }

      if (!job.branch_id || req.user.role === "admin") {
        await connection.query(
          "UPDATE jobs SET branch_id = ? WHERE id = ?",
          [supervisorBranchId, job.id]
        );
      }

      const oldSupervisorId = job.supervisor_id;
      const previousTechnicianIds = parseAssignedIds(job.team);

      // old supervisor name
      let oldSupervisorName = "Unassigned";
      if (oldSupervisorId) {
        const [[oldSup]] = await connection.query(
          "SELECT name FROM users WHERE id = ?",
          [oldSupervisorId]
        );
        oldSupervisorName = oldSup?.name || "Unassigned";
      }


      // 3️⃣ Update job
      if (job.status === "CREATED") {
        // promote job to operational
        await connection.query(
          `UPDATE jobs
     SET status = 'NOT_STARTED',
         supervisor_id = ?,
         team = ?,
         branch_id = ?,
         updated_at = NOW()
     WHERE id = ?`,
          [supervisorId, JSON.stringify(normalizedTechIds), supervisorBranchId, jobId]
        );
      } else {
        // reassignment should not reset progress
        await connection.query(
          `UPDATE jobs
     SET supervisor_id = ?,
         team = ?,
         branch_id = ?,
         updated_at = NOW()
     WHERE id = ?`,
          [supervisorId, JSON.stringify(normalizedTechIds), supervisorBranchId, jobId]
        );
      }
      await syncScheduledVisitTeam(connection, "j.id = ?", [jobId], JSON.stringify(normalizedTechIds));

      if (job.booking_id) {
        await connection.query(
          `UPDATE recurring_rules
           SET supervisor_id = ?, team = ?
           WHERE booking_id = ?`,
          [supervisorId, JSON.stringify(normalizedTechIds), job.booking_id]
        );
      }



      // 4️⃣ Build readable message (NEW)
      let message = `Supervisor changed from ${oldSupervisorName} to ${newSupervisorName}`;

      if (technicianNames.length > 0) {
        message += ` | Team: ${technicianNames.join(", ")}`;
      } else {
        message += ` | Team cleared`;
      }


      // 5️⃣ History entry
      await connection.query(
        `INSERT INTO job_history
        (id, job_id, action, message, metadata, created_by_user_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, NOW())`,
        [
          uuid(),
          jobId,
          "ASSIGNED",
          message,
          JSON.stringify({
            oldSupervisorId,
            newSupervisorId: supervisorId,
            technicianIds: normalizedTechIds,
            technicianNames: technicianNames
          }),
          created_by_user_id,
        ]
      );

      // Reassign record (internal, old -> new names), same as the Reassign / Reschedule dialog,
      // so bulk assigns show in Reassign Log and Reports too. Only when something changed, and not
      // for a job's first assignment (no supervisor and no technicians before).
      const prevTechs = previousTechnicianIds.map(Number);
      const sameTeam = prevTechs.length === normalizedTechIds.length && prevTechs.every((id) => normalizedTechIds.includes(id));
      const sameSupervisor = Number(oldSupervisorId || 0) === Number(supervisorId || 0);
      const firstAssignment = !oldSupervisorId && !prevTechs.length;
      if (!firstAssignment && (!sameTeam || !sameSupervisor)) {
        await writeReassignedHistory(connection, {
          jobId,
          oldSupervisorId,
          newSupervisorId: supervisorId,
          oldTechnicianIds: prevTechs,
          newTechnicianIds: normalizedTechIds,
          reason,
          actorUserId: created_by_user_id,
        });
      }

      notificationPayloads.push({
        jobId,
        previousSupervisorId: oldSupervisorId || null,
        previousTechnicianIds,
      });
    }

    await connection.commit();

    res.json({
      success: true,
      updatedJobIds: jobIds,
    });

    Promise.allSettled(
      notificationPayloads.map(({ jobId, previousSupervisorId, previousTechnicianIds }) =>
        notifyJobAssignmentChange({
          jobId,
          supervisorId,
          technicianIds: normalizedTechIds,
          actorUserId: created_by_user_id,
          scope: "current",
          previousSupervisorId,
          previousTechnicianIds,
        })
      )
    ).catch((notifyErr) => {
      console.error("Assignment notification failed:", notifyErr);
    });

  } catch (err) {
    await connection.rollback();
    console.error("Assign failed:", err);
    res.status(500).json({ error: "Failed to assign jobs" });
  } finally {
    connection.release();
  }
});


// ADD attachments Meta Data
router.post("/:jobId/attachments", auth, requirePermission(PERMISSIONS.ADD_JOB_COMMENT), async (req, res) => {

  const { jobId } = req.params;
  const {
    history_id,
    type,
    file_name,
    file_type,
    file_url,
    object_key,
  } = req.body;

  if (!history_id || !type) {
    return res.status(400).json({
      error: "history_id and type are required",
    });
  }

  const connection = await pool.getConnection();

  try {
    if (!(await ensureJobAccess(req, res, connection, jobId))) return;

    // 1️⃣ Validate history + job relationship in ONE query
    const [[history]] = await connection.query(
      `
      SELECT id, job_id
      FROM job_history
      WHERE id = ? AND job_id = ?
      `,
      [history_id, jobId]
    );

    if (!history) {
      return res.status(404).json({
        error: "History not found for this job",
      });
    }

    const attachmentId = uuid();

    // 2️⃣ Insert attachment
    await connection.query(
      `
      INSERT INTO job_attachments (
        id,
        job_id,
        history_id,
        type,
        object_key,
        file_name,
        file_type,
        file_url,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
      `,
      [
        attachmentId,
        jobId,
        history_id,
        type,
        object_key || null,
        file_name || null,
        file_type || null,
        file_url || null,
      ]
    );

    res.json({
      success: true,
      attachment: {
        id: attachmentId,
        job_id: jobId,
        history_id,
        type,
        object_key: object_key || null,
        file_name: file_name || null,
        file_type: file_type || null,
        file_url: file_url || null,
      },
    });
  } catch (err) {
    console.error("Failed to add attachment:", err);
    res.status(500).json({
      error: "Failed to add attachment",
      details: err.message,
      code: err.code
    });
  } finally {
    connection.release();
  }
});

// GET attachments for a job
router.get("/:jobId/attachments", auth, requirePermission(PERMISSIONS.VIEW_JOB), async (req, res) => {
  const { jobId } = req.params;

  try {
    if (!(await ensureJobAccess(req, res, pool, jobId))) return;

    const [rows] = await pool.query(
      `
      SELECT
        id,
        job_id,
        history_id,
        type,
        object_key,
        file_name,
        file_type,
        file_url,
        created_at
      FROM job_attachments a
      WHERE job_id = ?
      ${req.user.role === "client"
        ? `AND EXISTS (SELECT 1 FROM job_history h WHERE h.id = a.history_id AND h.visible_to_client = 1)
           AND ${await clientPhotoFilter("a")}`
        : ""}
      ORDER BY created_at ASC
      `,
      [jobId]
    );

    res.json(rows);
  } catch (err) {
    console.error("Failed to fetch attachments:", err);
    res.status(500).json({ error: "Failed to fetch attachments" });
  }
});

//upload attachments to Minio directly from backend
router.post("/:jobId/attachments/upload",
  auth,
  requirePermission(PERMISSIONS.ADD_JOB_COMMENT),
  upload.single("file"),
  async (req, res) => {
    const { jobId } = req.params;
    const { history_id, type } = req.body;
    const file = req.file;

    if (!file || !history_id || !type) {
      return res.status(400).json({
        error: "file, history_id and type are required",
      });
    }

    const connection = await pool.getConnection();

    try {
      if (!(await ensureJobAccess(req, res, connection, jobId))) return;

      // 1️⃣ Validate history belongs to job
      const [[history]] = await connection.query(
        `
        SELECT id FROM job_history
        WHERE id = ? AND job_id = ?
        `,
        [history_id, jobId]
      );

      if (!history) {
        return res.status(404).json({
          error: "History not found for this job",
        });
      }

      // // 2️⃣ Generate object key
      // const ext = file.originalname.split(".").pop();
      // const objectKey = `jobs/${jobId}/${history_id}/${uuid()}.${ext}`;

      // // 3️⃣ Upload to MinIO
      // await minioClient.putObject(
      //   process.env.MINIO_BUCKET,
      //   objectKey,
      //   file.buffer,
      //   file.size,
      //   {
      //     "Content-Type": file.mimetype,
      //   }
      // );

      //optimized for Apple [heic] format
      let buffer = file.buffer;
      let fileType = file.mimetype;
      let fileName = file.originalname;
      let ext = file.originalname.split(".").pop().toLowerCase();

      const isHEIC =
        file.mimetype === "image/heic" ||
        file.mimetype === "image/heif" ||
        ext === "heic" ||
        ext === "heif";

      if (isHEIC) {
        buffer = await sharp(file.buffer)
          .jpeg({ quality: 90 })
          .toBuffer();

        fileType = "image/jpeg";
        fileName = file.originalname.replace(/\.(heic|heif)$/i, ".jpg");
        ext = "jpg";
      }

      const objectKey = `jobs/${jobId}/${history_id}/${uuid()}.${ext}`;

      await minioClient.putObject(
        process.env.MINIO_BUCKET,
        objectKey,
        buffer,
        buffer.length,
        {
          "Content-Type": fileType,
        }
      );

      // 4️⃣ Insert DB row ONLY after upload
      const attachmentId = uuid();

      await connection.query(
        `
        INSERT INTO job_attachments (
          id,
          job_id,
          history_id,
          type,
          object_key,
          file_name,
          file_type,
          created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
        `,
        [
          attachmentId,
          jobId,
          history_id,
          type,
          objectKey,
          file.originalname,
          file.mimetype,
        ]
      );

      res.json({
        success: true,
        attachment: {
          id: attachmentId,
          job_id: jobId,
          history_id,
          type,
          object_key: objectKey,
          file_name: file.originalname,
          file_type: file.mimetype,
        },
      });
    } catch (err) {
      console.error("Upload failed:", err);
      res.status(500).json({
        error: "Upload failed",
      });
    } finally {
      connection.release();
    }
  }
);

// --------------------------------------------------
// CLIENT → My Jobs
// --------------------------------------------------
router.get(
  "/client/my-jobs",
  auth,
  requirePermission(PERMISSIONS.VIEW_JOB),
  async (req, res) => {
    try {



      const userId = req.user.id;

      // get contact_id from users table
      const [[user]] = await pool.query(
        `SELECT contact_id FROM users WHERE id = ?`,
        [userId]
      );

      if (!user || !user.contact_id) {
        return res.status(400).json({
          error: "Client contact mapping not found"
        });
      }

      const contactId = user.contact_id;
      const branchId = await getUserBranchId(pool, userId);
      if (!branchId) {
        return res.status(403).json({ error: "Branch not assigned" });
      }

      const [rows] = await pool.query(
        `
        SELECT
          j.id,
          j.code,
          j.service_type,
          j.sub_service,
          j.status,
          j.approval_status,
          j.start_date,
          j.created_at,
          j.address,

          u.name AS supervisor_name

        FROM jobs j
        LEFT JOIN users u
          ON j.supervisor_id = u.id

        WHERE j.requested_by_contact_id = ?
          AND j.branch_id = ?
          AND COALESCE(j.is_archived, 0) = 0
        ORDER BY j.created_at DESC
        `,
        [contactId, branchId]
      );

      res.json(rows);

    } catch (err) {
      console.error("Client jobs error:", err);
      res.status(500).json({ error: "Failed to fetch client jobs" });
    }
  }
);



module.exports = router;


