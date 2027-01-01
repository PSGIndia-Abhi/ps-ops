import { useEffect, useState } from "react";
import { parseDateValue, formatDate, formatDateTime, hasMeaningfulTime } from "../utils/date";

// "Work history" tab of the job page timeline: each visit's start, end, time spent and approval,
// built only from data the job page already loads (GET /api/visits/jobs/:id/visits + the job history).
//   Started   = job_visits.started_at
//   Ended     = the VISIT_SUBMITTED history line (who sent it for approval, when)
//   Approved  = the VISIT_APPROVED history line (who, when)
// Older / imported visits have no "sent for approval" line: their time is counted start -> completion.

const STATUS_LABEL = {
  SCHEDULED: "Scheduled",
  IN_PROGRESS: "In progress",
  AWAITING_APPROVAL: "Awaiting approval",
  COMPLETED: "Completed",
  CANCELED: "Cancelled",
  MISSED: "Missed",
};

function metaOf(item) {
  const m = item?.metadata;
  if (!m) return {};
  if (typeof m === "object") return m;
  try {
    return JSON.parse(m) || {};
  } catch {
    return {};
  }
}

function minutesBetween(a, b) {
  const x = parseDateValue(a);
  const y = parseDateValue(b);
  if (!x || !y) return null;
  const mins = Math.round((y.getTime() - x.getTime()) / 60000);
  return mins >= 0 ? mins : null;
}

export function formatMinutes(mins) {
  if (mins == null) return "-";
  if (mins < 60) return `${mins} min`;
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const rest = mins % 60;
  if (days) return `${days} d${hours ? ` ${hours} h` : ""}`;
  return `${hours} h${rest ? ` ${rest} min` : ""}`;
}

function minutesText(mins) {
  if (mins == null) return "-";
  return mins >= 60 ? `${formatMinutes(mins)} (${mins.toLocaleString("en-IN")} min)` : formatMinutes(mins);
}

// The newest history line of `action` for one visit.
function lastStep(history, action, visitId) {
  let found = null;
  for (const h of history) {
    if (h.action !== action || String(metaOf(h).visit_id || "") !== String(visitId)) continue;
    if (!found || (parseDateValue(h.created_at)?.getTime() || 0) > (parseDateValue(found.created_at)?.getTime() || 0)) found = h;
  }
  return found;
}

function describeVisit(v, history, now) {
  const submitted = lastStep(history, "VISIT_SUBMITTED", v.id);
  const approved = lastStep(history, "VISIT_APPROVED", v.id);
  const start = v.started_at || null;
  const done = v.completed_at || null;
  const team = [
    ...(v.technicians || []).map((t) => t.name).filter(Boolean),
    ...(v.temporary_workers || []).map((w) => `${w.name} (one-time)`),
  ];

  let workMins = null;
  let workNote = "";
  let oneStep = false;
  // Imported rows (Excel) carry dates only, no clock time: nothing to count.
  const dateOnly = !!(start && done && !hasMeaningfulTime(start) && !hasMeaningfulTime(done));
  if (dateOnly) {
    // no time spent, no "office" guess
  } else if (start && submitted) {
    workMins = minutesBetween(start, submitted.created_at);
  } else if (start && done) {
    const m = minutesBetween(start, done);
    // The office "Mark completed" on a visit nobody started stamps start and end together.
    if (m != null && m <= 1 && !approved) oneStep = true;
    else {
      workMins = m;
      workNote = "start \u2192 completion";
    }
  } else if (start && v.status === "IN_PROGRESS") {
    workMins = minutesBetween(start, now);
    workNote = "so far";
  }

  return {
    v,
    team,
    start,
    end: submitted?.created_at || null,
    endBy: submitted?.created_by || null,
    done,
    approved,
    waitMins: approved && submitted ? minutesBetween(submitted.created_at, approved.created_at) : null,
    workMins,
    workNote,
    oneStep,
    dateOnly,
    submitted,
  };
}

function Step({ kind, label, value, extra }) {
  return (
    <div className={`jwh-step jwh-step-${kind}`}>
      <span className="jwh-dot" aria-hidden="true" />
      <span className="jwh-step-label">{label}</span>
      <span className="jwh-step-value">
        {value}
        {extra ? <span className="jwh-step-extra"> · {extra}</span> : null}
      </span>
    </div>
  );
}

export default function JobWorkHistory({ visits = [], history = [] }) {
  // A visit in progress shows "time so far": refresh it every minute.
  const [now, setNow] = useState(() => new Date());
  const live = visits.some((v) => v.status === "IN_PROGRESS");
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, [live]);

  const ordered = [...visits].sort(
    (a, b) => (Number(a.visit_number) || 0) - (Number(b.visit_number) || 0)
      || (parseDateValue(a.scheduled_date)?.getTime() || 0) - (parseDateValue(b.scheduled_date)?.getTime() || 0)
  );
  const rows = ordered.map((v) => describeVisit(v, history, now));

  const counted = rows.filter((r) => r.v.status !== "CANCELED");
  const doneCount = counted.filter((r) => r.v.status === "COMPLETED").length;
  const measured = rows.filter((r) => r.workMins != null && r.workNote !== "so far");
  const totalMins = measured.length ? measured.reduce((s, r) => s + r.workMins, 0) : null;
  const lastDone = [...rows]
    .filter((r) => r.v.status === "COMPLETED")
    .sort((a, b) => (parseDateValue(b.approved?.created_at || b.done)?.getTime() || 0) - (parseDateValue(a.approved?.created_at || a.done)?.getTime() || 0))[0];

  if (!rows.length) {
    return (
      <div className="jwh-empty">
        No visits yet. When a visit is scheduled, its start, end, time spent and approval show here.
      </div>
    );
  }

  return (
    <div className="jwh">
      <div className="jwh-summary">
        <div className="jwh-stat">
          <span className="jwh-stat-label">Total time spent</span>
          <strong className="jwh-stat-value">{totalMins != null ? formatMinutes(totalMins) : "-"}</strong>
          {totalMins != null && totalMins >= 60 && (
            <span className="jwh-stat-sub">{totalMins.toLocaleString("en-IN")} min</span>
          )}
        </div>
        <div className="jwh-stat">
          <span className="jwh-stat-label">Visits done</span>
          <strong className="jwh-stat-value">
            {doneCount} of {counted.length}
          </strong>
        </div>
        <div className="jwh-stat">
          <span className="jwh-stat-label">Last completed</span>
          <strong className="jwh-stat-value">
            {lastDone ? formatDateTime(lastDone.approved?.created_at || lastDone.done) : "-"}
          </strong>
          {lastDone?.approved?.created_by && <span className="jwh-stat-sub">approved by {lastDone.approved.created_by}</span>}
        </div>
      </div>

      {rows.map((r) => {
        const status = r.v.status || "SCHEDULED";
        return (
          <div key={r.v.id} className="jwh-visit">
            <div className="jwh-visit-head">
              <div>
                <div className="jwh-visit-title">
                  Visit {r.v.visit_number || ""}
                  {r.v.scheduled_date ? <span className="jwh-visit-date"> · {formatDate(r.v.scheduled_date)}</span> : null}
                </div>
                <div className="jwh-visit-team">{r.team.length ? `Team: ${r.team.join(", ")}` : "No team assigned"}</div>
              </div>
              <span className={`jwh-pill jwh-pill-${status.toLowerCase()}`}>{STATUS_LABEL[status] || status}</span>
            </div>

            <div className="jwh-steps">
              {r.dateOnly ? (
                <Step
                  kind="done"
                  label="Completed"
                  value={formatDate(r.done)}
                  extra={formatDate(r.start) !== formatDate(r.done) ? `started ${formatDate(r.start)} · date only, no clock time` : "date only, no clock time (imported)"}
                />
              ) : r.oneStep ? (
                <Step kind="done" label="Completed" value={formatDateTime(r.done)} extra="marked completed from the office (no start / end)" />
              ) : (
                <>
                  {r.start ? (
                    <Step kind="start" label="Started" value={formatDateTime(r.start)} />
                  ) : status === "MISSED" ? (
                    <Step kind="missed" label="Not started" value="Visit missed" />
                  ) : status === "CANCELED" ? (
                    <Step kind="missed" label="Not started" value="Visit cancelled" />
                  ) : (
                    <Step kind="wait" label="Not started" value="Waiting for the team to start" />
                  )}
                  {r.end && (
                    <Step
                      kind="end"
                      label="Ended"
                      value={formatDateTime(r.end)}
                      extra={r.endBy ? `sent for approval by ${r.endBy}` : null}
                    />
                  )}
                  {r.workMins != null && (
                    <Step kind="time" label={r.workNote === "so far" ? "Working for" : "Time spent"} value={minutesText(r.workMins)} extra={r.workNote || null} />
                  )}
                  {status === "AWAITING_APPROVAL" && r.submitted && (
                    <Step kind="wait" label="Approval" value="Waiting for approval" extra={`since ${formatDateTime(r.submitted.created_at)}`} />
                  )}
                  {r.approved ? (
                    <Step
                      kind="done"
                      label="Approved"
                      value={formatDateTime(r.approved.created_at)}
                      extra={[r.approved.created_by ? `by ${r.approved.created_by}` : null, r.waitMins != null ? `waited ${formatMinutes(r.waitMins)}` : null].filter(Boolean).join(" · ") || null}
                    />
                  ) : status === "COMPLETED" && r.done ? (
                    <Step kind="done" label="Completed" value={formatDateTime(r.done)} />
                  ) : null}
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
