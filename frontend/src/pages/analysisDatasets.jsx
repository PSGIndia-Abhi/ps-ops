import { Link } from "react-router-dom";
import { FaEye } from "react-icons/fa";
import { formatDate, formatDateTime, formatTime } from "../utils/date";

// Config for the /admin/analysis/:dataset full-list pages — one entry per
// dashboard card's "View All" / "View Full Report" link.
//
// `colWidths` is a fixed set of percentages (summing to 100, one per entry
// in `columns`, an optional trailing entry is a blank spacer column with
// no header/cell) rendered as a <colgroup> under table-layout: fixed — see
// AnalysisDataPage.jsx. That's what keeps a column's data directly under
// its own header instead of drifting into a neighboring column.
//
// Dates render via the shared formatDate() (DD/MM/YYYY) so every date on
// these pages matches the dashboard's own date formatting.

function statusBadgeClass(status) {
  if (status === "Overdue") return "adp-badge adp-badge-overdue";
  if (status === "Pending") return "adp-badge adp-badge-pending";
  return "adp-badge adp-badge-upcoming";
}

function onTimeTone(pct) {
  if (pct >= 90) return "adp-good";
  if (pct >= 75) return "adp-warn";
  return "adp-bad";
}

// ---- The jobs behind each top tile (GET /api/dashboard/top-tiles/jobs?kind=) ----

const JOB_STATUS_LABELS = {
  CREATED: "Created",
  NOT_STARTED: "Not Started",
  IN_PROGRESS: "In Progress",
  PAUSED: "Paused",
  COMPLETED: "Completed",
  CANCELED: "Canceled",
};

const JOB_STATUS_TONE = {
  COMPLETED: "adp-good",
  CANCELED: "adp-bad",
  IN_PROGRESS: "adp-warn",
  PAUSED: "adp-warn",
};

const viewJobColumn = {
  key: "action",
  label: "Action",
  align: "center",
  sortable: false,
  render: (row) => (
    <Link to={`/admin/jobs/${row.jobId}`} className="adp-icon-btn" title="View job">
      <FaEye />
    </Link>
  ),
};

const jobBaseColumns = [
  { key: "companyName", label: "Customer", render: (row) => row.companyName || "—" },
  { key: "siteName", label: "Site", render: (row) => row.siteName || "—" },
  { key: "service", label: "Service", render: (row) => row.service || "—" },
  { key: "dueDate", label: "Date", render: (row) => formatDate(row.dueDate) },
  { key: "employee", label: "Employee" },
];

const statusColumn = {
  key: "status",
  label: "Status",
  render: (row) => <span className={JOB_STATUS_TONE[row.status]}>{JOB_STATUS_LABELS[row.status] || row.status}</span>,
};

function tileJobs(kind, title, emptyMessage, extraColumns, colWidths, defaultSort = { key: "dueDate", dir: "asc" }) {
  return {
    title,
    endpoint: `/api/dashboard/top-tiles/jobs?kind=${kind}`,
    rowKey: (row) => row.jobId,
    searchKeys: ["companyName", "siteName", "service", "employee"],
    defaultSort,
    emptyMessage,
    colWidths,
    columns: [...jobBaseColumns, ...extraColumns, viewJobColumn],
  };
}

const TILE_DATASETS = {
  "tile-scheduled": tileJobs("scheduled", "Scheduled Services", "No services scheduled in this period.", [statusColumn], [18, 15, 22, 11, 14, 12, 8]),
  "tile-completed": tileJobs("completed", "Completed Services", "No services completed in this period.",
    [{ key: "completedAt", label: "Completed on", render: (row) => (row.completedAt ? formatDate(row.completedAt) : "—") }],
    [18, 15, 22, 11, 14, 12, 8]),
  "tile-not-started": tileJobs("notStarted", "Jobs Not Started", "No job is waiting to start in this period.", [statusColumn], [18, 15, 22, 11, 14, 12, 8]),
  "tile-pending": tileJobs("pending", "Pending Jobs - Time Passed, Not Started", "No job has missed its time today.",
    [{ key: "jobTime", label: "Time", render: (row) => <span className="adp-bad">{formatTime(row.jobTime)}</span> }],
    [18, 15, 22, 11, 14, 12, 8], { key: "jobTime", dir: "asc" }),
  // The dashboard's Upcoming card: tomorrow's jobs still to be done (the card sends tomorrow's date).
  "tile-tomorrow": tileJobs("notStarted", "Upcoming Jobs - Tomorrow", "No jobs for tomorrow.", [{ key: "jobTime", label: "Time", render: (row) => (row.jobTime ? formatTime(row.jobTime) : "—") }], [18, 15, 22, 11, 14, 12, 8]),
  "tile-overdue": tileJobs("overdue", "Overdue Services", "No overdue services in this period.",
    [{ key: "daysLate", label: "Days late", align: "right", render: (row) => <span className="adp-bad">{row.daysLate}</span> }],
    [18, 15, 22, 11, 14, 12, 8], { key: "daysLate", dir: "desc" }),
  // "Completion %" = completed / scheduled: every scheduled job, with its status, so both sides show.
  "tile-completion": tileJobs("scheduled", "Completion % - Completed vs Scheduled", "No services scheduled in this period.",
    [statusColumn], [18, 15, 22, 11, 14, 12, 8], { key: "status", dir: "asc" }),
  // "On-time %" = completed on or before the scheduled day / completed.
  "tile-on-time": tileJobs("onTime", "On-time % - Completed Services", "No services completed in this period.",
    [
      { key: "completedAt", label: "Completed on", render: (row) => (row.completedAt ? formatDate(row.completedAt) : "—") },
      { key: "onTime", label: "On time", align: "center", render: (row) => (row.onTime ? <span className="adp-good">On time</span> : <span className="adp-bad">Late</span>) },
    ],
    [17, 14, 20, 10, 13, 10, 9, 7]),
};

// ---- The second row of cards (GET /api/dashboard/attention/list?kind=) ----
const TEAM_TONE = { "Not started": "adp-bad", Working: "adp-warn", Done: "adp-good" };

function attentionList(kind, title, emptyMessage, extraColumns, colWidths, defaultSort = { key: "dueDate", dir: "asc" }, columns = jobBaseColumns) {
  return {
    title,
    endpoint: `/api/dashboard/attention/list?kind=${kind}`,
    rowKey: (row) => row.id,
    searchKeys: ["companyName", "siteName", "service", "employee", "type"],
    defaultSort,
    emptyMessage,
    colWidths,
    columns: [...columns, ...extraColumns],
  };
}

const ATTENTION_DATASETS = {
  "attention-technicians": {
    title: "Technicians - Work Status",
    endpoint: "/api/dashboard/attention/list?kind=technicians",
    rowKey: (row) => row.technicianId,
    searchKeys: ["technicianName", "status", "next"],
    defaultSort: { key: "status", dir: "asc" },
    emptyMessage: "No technician has work today or in these dates.",
    colWidths: [22, 14, 14, 32, 18],
    columns: [
      { key: "technicianName", label: "Technician" },
      { key: "status", label: "Status", sortValue: (row) => ["Not started", "Working", "Done"].indexOf(row.status), render: (row) => <span className={TEAM_TONE[row.status]}>{row.status}</span> },
      { key: "done", label: "Services done", render: (row) => `${row.done} of ${row.total}` },
      { key: "next", label: "Next customer", render: (row) => row.next || "—" },
      { key: "phone", label: "Phone", sortable: false, render: (row) => (row.phone ? <a href={`tel:${row.phone}`}>{row.phone}</a> : "—") },
    ],
  },
  "attention-in-progress": attentionList("inProgress", "Visits In Progress Now", "No visit is going on right now.",
    [{ key: "startedAt", label: "Started on", render: (row) => (row.startedAt ? formatDateTime(row.startedAt) : "—") },
      { key: "daysOld", label: "From", render: (row) => (row.daysOld ? <span className="adp-bad">{row.daysOld === 1 ? "1 day ago" : `${row.daysOld} days ago`}</span> : "Today") },
      viewJobColumn],
    [17, 14, 18, 10, 13, 12, 9, 7], { key: "daysOld", dir: "asc" }),
  "attention-unassigned": attentionList("unassigned", "Services Not Assigned", "Every service in this period has a technician.",
    [viewJobColumn], [22, 18, 27, 12, 13, 8]),
  "attention-approvals": attentionList("approvals", "Waiting for Approval", "Nothing is waiting for approval.",
    [{
      key: "action", label: "Action", align: "center", sortable: false,
      render: (row) => (
        <Link to={row.jobId ? `/admin/jobs/${row.jobId}` : "/admin/service-cards"} className="adp-icon-btn" title={row.jobId ? "View job" : "Open Service Cards"}>
          <FaEye />
        </Link>
      ),
    }],
    [11, 20, 16, 21, 14, 11, 7], { key: "since", dir: "asc" },
    [
      { key: "type", label: "Type" },
      jobBaseColumns[0],
      jobBaseColumns[1],
      { ...jobBaseColumns[2], render: (row) => row.service || (row.jobId ? "—" : `Month of ${formatDate(row.dueDate)}`) },
      { key: "employee", label: "Technician" },
      { key: "since", label: "Sent on", render: (row) => (row.since ? formatDate(row.since) : "—") },
    ]),
};

export const DATASETS = {
  ...TILE_DATASETS,
  ...ATTENTION_DATASETS,
  "pending-customers": {
    title: "Customer Pending Services",
    endpoint: "/api/dashboard/pending-customers",
    rowKey: (row) => row.companyId,
    searchKeys: ["companyName", "status"],
    defaultSort: { key: "oldestDue", dir: "asc" },
    emptyMessage: "No pending services in this period.",
    colWidths: [30, 15, 25, 30],
    columns: [
      { key: "companyName", label: "Customer" },
      { key: "pending", label: "Pending", align: "right" },
      { key: "oldestDue", label: "Oldest due", render: (row) => formatDate(row.oldestDue) },
      {
        key: "status",
        label: "Status",
        render: (row) => <span className={statusBadgeClass(row.status)}>{row.status}</span>,
      },
    ],
  },

  "at-risk-customers": {
    title: "Customers At Risk",
    endpoint: "/api/dashboard/at-risk-customers",
    rowKey: (row) => row.companyId,
    searchKeys: ["companyName"],
    defaultSort: { key: "overdueCount", dir: "desc" },
    emptyMessage: "No customers at risk in this period.",
    colWidths: [25, 15, 15, 20, 25],
    columns: [
      { key: "companyName", label: "Customer" },
      { key: "overdueCount", label: "Overdue", align: "right" },
      { key: "pendingCount", label: "Pending", align: "right" },
      { key: "lateCompletedCount", label: "Late Completions", align: "right" },
      {
        key: "reasons",
        label: "Risk Criteria",
        sortable: false,
        render: (row) => row.reasons.join(", ") || "-",
      },
    ],
  },

  // Employee Performance's dashboard card was trimmed to 4 columns
  // (Employee, Assigned, Completed, On-Time %) to fit the card width —
  // this mirrors exactly that, not the full 6-column set the API returns.
  // The 15% spacer keeps "On-Time %" from sitting flush against the page
  // edge now that the table is fixed-width across the full page.
  "employee-performance": {
    title: "Employee Performance",
    endpoint: "/api/dashboard/employee-performance",
    rowKey: (row) => row.technicianId,
    searchKeys: ["technicianName"],
    defaultSort: { key: "onTimePct", dir: "asc" },
    emptyMessage: "No technicians found.",
    colWidths: [25, 20, 20, 20, 15],
    columns: [
      { key: "technicianName", label: "Employee" },
      { key: "assigned", label: "Assigned", align: "right" },
      { key: "completed", label: "Completed", align: "right" },
      {
        key: "onTimePct",
        label: "On-Time %",
        align: "right",
        render: (row) => (row.completed ? <span className={onTimeTone(row.onTimePct)}>{row.onTimePct}%</span> : "–"),
      },
    ],
  },

  // Employee Workload's dashboard card only ever shows a name + assigned
  // count (as a bar), so that's the full extent of its columns here too.
  "employee-workload": {
    title: "Employee Workload",
    endpoint: "/api/dashboard/employee-performance",
    rowKey: (row) => row.technicianId,
    searchKeys: ["technicianName"],
    defaultSort: { key: "assigned", dir: "desc" },
    emptyMessage: "No technicians found.",
    colWidths: [60, 40],
    columns: [
      { key: "technicianName", label: "Employee" },
      { key: "assigned", label: "Assigned", align: "right" },
    ],
  },

  "overdue-services": {
    title: "Overdue Services - Action Required",
    endpoint: "/api/dashboard/overdue-services",
    rowKey: (row) => row.jobId,
    searchKeys: ["companyName", "siteName", "service", "employee"],
    defaultSort: { key: "daysLate", dir: "desc" },
    emptyMessage: "No overdue services in this period.",
    colWidths: [18, 15, 27, 13, 12, 8, 7],
    columns: [
      { key: "companyName", label: "Customer" },
      { key: "siteName", label: "Site" },
      { key: "service", label: "Service" },
      { key: "dueDate", label: "Due date", render: (row) => formatDate(row.dueDate) },
      { key: "employee", label: "Employee" },
      { key: "daysLate", label: "Days late", align: "right", render: (row) => <span className="adp-bad">{row.daysLate}</span> },
      {
        key: "action",
        label: "Action",
        align: "center",
        sortable: false,
        render: (row) => (
          <Link to={`/admin/jobs/${row.jobId}`} className="adp-icon-btn" title="View job">
            <FaEye />
          </Link>
        ),
      },
    ],
  },

  // Unlike the other five, this is a report view rather than a paginated
  // record list (see AnalysisDataPage.jsx's `noPagination`), and shows the
  // full column set the API returns — the dashboard card only trims down
  // to 4 columns to fit; "View Full Report" is where the rest lives.
  "monthly-summary": {
    title: "Monthly Service Summary",
    endpoint: "/api/dashboard/monthly-summary",
    rowKey: (row) => row.month,
    searchKeys: ["label"],
    defaultSort: { key: "month", dir: "desc" },
    emptyMessage: "No data in this period.",
    noPagination: true,
    colWidths: [16, 14, 14, 14, 14, 14, 14],
    columns: [
      { key: "label", label: "Month" },
      { key: "scheduled", label: "Scheduled", align: "right" },
      { key: "completed", label: "Completed", align: "right" },
      { key: "pending", label: "Pending", align: "right" },
      { key: "overdue", label: "Overdue", align: "right" },
      {
        key: "completionPct",
        label: "Completion %",
        align: "right",
        render: (row) => <span className={onTimeTone(row.completionPct)}>{row.completionPct}%</span>,
      },
      {
        key: "onTimePct",
        label: "On-Time %",
        align: "right",
        render: (row) => <span className={onTimeTone(row.onTimePct)}>{row.onTimePct}%</span>,
      },
    ],
  },
};
