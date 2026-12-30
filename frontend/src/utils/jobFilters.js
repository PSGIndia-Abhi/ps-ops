const toStringSafe = (value) => (value == null ? "" : String(value));

const resolveDisplayName = (obj, fallback) =>
  obj?.name || obj?.full_name || obj?.email || fallback;

const resolveId = (obj, fallback) =>
  obj?.id || obj?.user_id || obj?._id || fallback;

export const STATUS_OPTIONS = [
  { value: "", label: "All Status" }, // no status picked; shown in the jobs filter dropdown

  // "Created", "Lost", "Paused" and "Canceled" are not offered: no listed job is ever in them
  // (nothing sets a job to Paused; a canceled job is archived with its booking, and archived jobs are not listed).
  { value: "NOT_STARTED", label: "Not Started" },
  { value: "PENDING", label: "Pending" },
  { value: "AWAITING_APPROVAL", label: "Awaiting Approval" },
  { value: "IN_PROGRESS", label: "In Progress" },
  { value: "COMPLETED", label: "Completed" },
];

export const TECHNICIAN_STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "NOT_STARTED", label: "Not Started" },
  { value: "PENDING", label: "Pending" },
  { value: "AWAITING_APPROVAL", label: "Awaiting for approval" },
  { value: "IN_PROGRESS", label: "In Progress" },
];

export function getSupervisorOptions(jobs) {
  const map = new Map();
  jobs.forEach((job) => {
    const sup = job?.supervisor;
    if (!sup) return;

    if (typeof sup === "object") {
      const id = resolveId(sup, resolveDisplayName(sup, ""));
      const label = resolveDisplayName(sup, toStringSafe(id));
      if (!id) return;
      map.set(toStringSafe(id), { value: toStringSafe(id), label });
      return;
    }

    const value = toStringSafe(sup);
    if (!value) return;
    map.set(value, { value, label: value });
  });

  return Array.from(map.values()).sort((a, b) =>
    a.label.localeCompare(b.label)
  );
}

export function getTechnicianOptions(jobs) {
  const map = new Map();
  jobs.forEach((job) => {
    const team = Array.isArray(job?.team) ? job.team : [];
    team.forEach((member) => {
      if (member == null) return;
      if (typeof member === "object") {
        const id = resolveId(member, resolveDisplayName(member, ""));
        const label = resolveDisplayName(member, toStringSafe(id));
        if (!id) return;
        map.set(toStringSafe(id), { value: toStringSafe(id), label });
        return;
      }

      const value = toStringSafe(member);
      if (!value) return;
      map.set(value, { value, label: value });
    });
  });

  return Array.from(map.values()).sort((a, b) =>
    a.label.localeCompare(b.label)
  );
}

export function getCompanyOptions(jobs) {
  const map = new Map();
  jobs.forEach((job) => {
    const companyId =
      job?.company_id || job?.companyId || job?.company?.id || "";
    if (!companyId) return;

    const name =
      job?.companyname || job?.company_name || job?.company?.name || "";
    const site = job?.site || job?.company_site || job?.company?.site || "";
    const code = job?.company_code || job?.company?.code || "";

    const parts = [];
    if (name) parts.push(name);
    if (site) parts.push(site);

    let label = parts.join(" - ");
    if (!label) label = code || toStringSafe(companyId);
    if (code && !label.includes(`(${code})`)) {
      label = `${label} (${code})`;
    }

    const value = toStringSafe(companyId);
    map.set(value, { value, label });
  });

  return Array.from(map.values()).sort((a, b) =>
    a.label.localeCompare(b.label)
  );
}

// A filter value as a list: the Status / Company / Supervisor / Technician filters tick several
// (an array); an older saved single value counts as one; "" or [] = all.
export function filterList(value) {
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function matchesSupervisor(job, supervisorId) {
  const ids = filterList(supervisorId);
  if (!ids.length) return true;
  const sup = job?.supervisor;
  if (!sup) return false;
  if (typeof sup === "object") {
    const id = resolveId(sup, resolveDisplayName(sup, ""));
    return ids.includes(toStringSafe(id));
  }
  return ids.includes(toStringSafe(sup));
}

// Any ticked technician is on the job's team.
function matchesTechnician(job, technicianId) {
  const ids = filterList(technicianId);
  if (!ids.length) return true;
  const team = Array.isArray(job?.team) ? job.team : [];
  return team.some((member) => {
    if (member == null) return false;
    if (typeof member === "object") {
      const id = resolveId(member, resolveDisplayName(member, ""));
      return ids.includes(toStringSafe(id));
    }
    return ids.includes(toStringSafe(member));
  });
}

// companyId: one id, or a list of ids (the Company filter ticks several); empty = all companies.
function matchesCompany(job, companyId) {
  const ids = filterList(companyId);
  if (!ids.length) return true;
  const value =
    job?.company_id || job?.companyId || job?.company?.id || "";
  return ids.includes(toStringSafe(value));
}

// The job's Date of Service: the one date the card shows, the date filter checks and the list sorts by.
// start_date first - a reschedule moves start_date only, so dueDate can still hold the old day.
export function jobServiceDate(job) {
  return job?.start_date || job?.startDate || job?.dueDate || null;
}

// A job dated after today. The Jobs list leaves these out until a date is picked.
export function isUpcomingJob(job, now = new Date()) {
  const value = jobServiceDate(job);
  if (!value) return false;
  return new Date(value).getTime() >= new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
}

// Jobs in Date of Service order (a new array).
//   earliestFirst (a date range is picked): straight through, earliest to latest.
//   otherwise: latest first (today at the top, then yesterday, ...).
// Same date and time: the newest booking first. Jobs with no date go last.
export function sortByServiceDate(jobs, { earliestFirst = false } = {}) {
  const keyed = jobs.map((job) => {
    const value = jobServiceDate(job);
    const time = value ? new Date(value).getTime() : NaN;
    return { job, time, undated: Number.isNaN(time), created: new Date(job.created_at).getTime() || 0 };
  });
  keyed.sort((a, b) =>
    a.undated - b.undated ||
    (a.undated ? 0 : earliestFirst ? a.time - b.time : b.time - a.time) ||
    b.created - a.created ||
    String(b.job.code || "").localeCompare(String(a.job.code || ""), undefined, { numeric: true })
  );
  return keyed.map((k) => k.job);
}

function matchesDateRange(job, startDate, endDate) {
  if (!startDate && !endDate) return true;
  const jobDateValue = jobServiceDate(job);
  if (!jobDateValue) return false;
  const jobDate = new Date(jobDateValue);
  if (Number.isNaN(jobDate.getTime())) return false;

  if (startDate) {
    const start = new Date(`${startDate}T00:00:00`);
    if (jobDate < start) return false;
  }

  if (endDate) {
    const end = new Date(`${endDate}T23:59:59.999`);
    if (jobDate > end) return false;
  }

  return true;
}

// The status a job shows, as on the job page (backend GET /api/jobs/:id display_status), worked out
// here because the jobs list only sends the saved status:
//   AWAITING_APPROVAL - in progress / paused with approval pending or a visit awaiting approval
//   PENDING           - not started and its date has passed (the job page's "Lost" counts here too)
//   otherwise the saved status (NOT_STARTED, IN_PROGRESS, PAUSED, COMPLETED, CANCELED).
export function jobDisplayStatus(job) {
  const status = String(job?.status || "").toUpperCase();
  const approval = String(job?.approval_status || "").toUpperCase();
  // Waiting for approval: the job is marked pending approval, or one of its visits was submitted
  // for approval (has_visit_awaiting_approval, from the jobs list API).
  if ((approval === "PENDING" || job?.has_visit_awaiting_approval) && (status === "IN_PROGRESS" || status === "PAUSED")) {
    return "AWAITING_APPROVAL";
  }
  if (status === "NOT_STARTED" && job?.start_date) {
    const start = new Date(job.start_date);
    if (!Number.isNaN(start.getTime()) && start < new Date()) return "PENDING";
  }
  if (status === "CREATED") return "NOT_STARTED";
  return status;
}

export function filterJobs(jobs, filters) {
  return jobs.filter((job) => {
    const status = jobDisplayStatus(job);
    const statuses = filterList(filters.status);
    if (statuses.length && !statuses.includes(status)) return false;
    if (!matchesSupervisor(job, filters.supervisorId)) return false;
    if (!matchesTechnician(job, filters.technicianId)) return false;
    if (!matchesCompany(job, filters.companyId)) return false;
    if (!matchesDateRange(job, filters.startDate, filters.endDate)) return false;
    return true;
  });
}
