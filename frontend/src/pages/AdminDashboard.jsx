import { useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { FiCheck, FiChevronDown } from "react-icons/fi";
import JobRow from "../components/JobRow";
import DeleteBookingDialog from "../components/DeleteBookingDialog";
import "../components/DeleteBookingDialog.css";
import AssignWorkOrderModal from "../components/AssignWorkOrderModal";
import ReassignRescheduleDialog from "../components/ReassignRescheduleDialog";
import CreateBookingModal from "../components/CreateBookingModal";
import BrigadeBookingModal from "./brigade/BrigadeBookingModal";
import { apiFetch } from "../api";
import JobFilters from "../components/JobFilters";
import { filterJobs, getSupervisorOptions, getTechnicianOptions, getCompanyOptions, STATUS_OPTIONS, jobDisplayStatus, sortByServiceDate, isUpcomingJob, filterList } from "../utils/jobFilters";
import Pagination from "../components/Pagination";
import { getTotalPages, paginate } from "../utils/pagination";
import "./AdminDashboard.css";
import { SkeletonCards } from "../components/Skeleton";

// Jobs shown per page on the dashboard list.
const JOBS_PER_PAGE = 30;

// Free-text search over the fields shown on a job card.
function matchesSearch(job, query) {
  if (!query) return true;
  return [
    job.code,
    job.companyname,
    job.site,
    job.title,
    job.service_type,
    job.address,
    job.supervisor?.name,
    job.requestedBy?.name,
    job.requestedBy?.phone,
    job.brigade_flat?.flat_number,
    job.brigade_flat?.bhk,
  ]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(query));
}

// Brigade Executive only: put each Brigade job's flat (number + BHK) on the
// job so the row can show it and search can find it.
async function withBrigadeFlats(jobs) {
  try {
    const res = await apiFetch("/api/brigade/job-flats");
    const flats = res.ok ? await res.json() : {};
    return jobs.map((job) => (flats[job.id] ? { ...job, brigade_flat: flats[job.id] } : job));
  } catch {
    return jobs;
  }
}

// The Jobs list's business dropdown (right of the status tabs). BestServe is the default.
const JOB_SOURCES = [
  { value: "all", label: "All jobs" },
  { value: "bestserve", label: "BestServe" },
  { value: "brigade", label: "Brigade" },
];
const matchesSource = (job, source) =>
  source === "brigade" ? job.is_brigade : source === "bestserve" ? !job.is_brigade : true;

// The business dropdown, drawn like the status tabs (a pill) with its own menu instead of the
// browser's native list. Closes on outside click, Escape or a pick.
function SourcePicker({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const current = JOB_SOURCES.find((s) => s.value === value) || JOB_SOURCES[1];

  return (
    <div className="dash-source" ref={ref}>
      <button
        type="button"
        className={`dash-source-btn ${open ? "open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Show jobs of: ${current.label}`}
        onClick={() => setOpen((o) => !o)}
      >
        {current.label}
        <FiChevronDown className="dash-source-chev" aria-hidden="true" />
      </button>
      {open && (
        <ul className="dash-source-menu" role="listbox" aria-label="Show jobs of">
          {JOB_SOURCES.map((s) => (
            <li key={s.value} role="option" aria-selected={s.value === value}>
              <button
                type="button"
                className={s.value === value ? "selected" : ""}
                onClick={() => { onChange(s.value); setOpen(false); }}
              >
                {s.label}
                {s.value === value && <FiCheck aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const statusLabel = (value) => STATUS_OPTIONS.find((o) => o.value === value)?.label || value.replace(/_/g, " ");





// Tomorrow as a date input value (YYYY-MM-DD, local time).
function tomorrowInput() {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function AdminDashboard() {
  const outletContext = useOutletContext();
  const setActionsConfig = outletContext?.setActionsConfig;
  //toast
  const [toast, setToast] = useState(null);
  //Assign open  
  const [isAssignOpen, setIsAssignOpen] = useState(false);
  // What the dialog changes: "reassign" (supervisor + technicians), "reschedule" (visit date & time),
  // or "both" (the header menu's single action).
  const [assignMode, setAssignMode] = useState("both");
  const openAssign = (mode) => {
    setAssignMode(mode);
    setIsAssignOpen(true);
  };

  //the create new booking -  form
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  // Multiple selection (checkboxes)
  const [selectedJobIds, setSelectedJobIds] = useState([]);

  // A job card has no expanded summary here: clicking it (or "View more") opens the job's page.
  // The job being deleted: admin roles and the Brigade Executive (Brigade jobs) take back a booking made by mistake (Delete on its card).
  const [deleting, setDeleting] = useState(null);
  const canDelete = ["admin", "branch_admin", "admin_assistant", "brigade_executive"].includes(localStorage.getItem("role"));
  // The Brigade Executive sees this same dashboard (backend limits it to Brigade jobs)
  // and books through the Brigade form.
  const isBrigadeExecutive = localStorage.getItem("role") === "brigade_executive";

  //job usestates
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const defaultFilters = {
    // Status / Supervisor / Technician / Company: ticked values, [] = all
    status: [],
    startDate: "",
    endDate: "",
    supervisorId: [],
    technicianId: [],
    companyId: [],
  };
  // Filters, search and page are kept for this browser tab (sessionStorage), so opening a job and
  // coming back shows the same list. Only the Reset button clears them. The key carries the role
  // and a piece of the login token, so a new login starts with a clean list.
  const viewKey = `jobsView:${localStorage.getItem("role") || ""}:${String(localStorage.getItem("token") || "").slice(-12)}`;
  const [savedView] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(viewKey)) || {};
    } catch {
      return {};
    }
  });
  const [filters, setFiltersState] = useState(() => ({ ...defaultFilters, ...(savedView.filters || {}) }));
  const [search, setSearchState] = useState(() => (typeof savedView.search === "string" ? savedView.search : ""));
  const [page, setPage] = useState(() => Number(savedView.page) || 1);
  // BestServe / Brigade / All. The Brigade Executive only ever gets Brigade jobs, so no dropdown for them.
  const [jobSource, setJobSourceState] = useState(() =>
    isBrigadeExecutive ? "all" : JOB_SOURCES.some((s) => s.value === savedView.jobSource) ? savedView.jobSource : "bestserve"
  );
  const setJobSource = (value) => {
    setJobSourceState(value);
    setPage(1);
    setSelectedJobIds([]);
  };
  useEffect(() => {
    try {
      sessionStorage.setItem(viewKey, JSON.stringify({ filters, search, page, jobSource }));
    } catch {
      /* storage full or blocked: the list just won't be remembered */
    }
  }, [viewKey, filters, search, page, jobSource]);
  // Any filter change starts again from page 1.
  const setFilters = (next) => {
    setFiltersState(next);
    setPage(1);
  };
  const setSearch = (value) => {
    setSearchState(value);
    setPage(1);
  };
  const searchQuery = search.trim().toLowerCase();
  const [supervisors, setSupervisors] = useState([]);
  const [technicians, setTechnicians] = useState([]);

  const fetchJobs = async () => {
    setLoading(true);
    setError(null);

    try {
      const res = await apiFetch(`/api/jobs`);
      if (!res.ok) throw new Error("Failed to fetch jobs");
      const data = await res.json();
      setJobs(localStorage.getItem("role") === "brigade_executive" ? await withBrigadeFlats(data) : data);
    } catch (err) {
      console.error(err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchJobs();
  }, []);

  useEffect(() => {
    setSelectedJobIds([]);
  }, [jobs]);

  useEffect(() => {
    let isMounted = true;

    async function fetchUsersByRole(role) {
      const res = await apiFetch(`/api/users?role=${role}`);
      if (!res?.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    }

    async function loadPeople() {
      try {
        const [sData, tData] = await Promise.all([
          fetchUsersByRole("supervisor"),
          fetchUsersByRole("technician"),
        ]);

        if (isMounted) {
          setSupervisors(sData);
          setTechnicians(tData);
        }
      } catch (err) {
        console.error("Failed to load supervisors/technicians", err);
      }
    }

    loadPeople();

    return () => {
      isMounted = false;
    };
  }, []);

  // Completed / cancelled jobs can't be reassigned or rescheduled (the job page hides these too).
  const closedSelectedCount = jobs.filter(
    (j) => selectedJobIds.includes(j.id) && ["COMPLETED", "CANCELED", "CANCELLED"].includes(String(j.status || "").toUpperCase())
  ).length;
  const closedHint = closedSelectedCount
    ? `${closedSelectedCount} selected job${closedSelectedCount === 1 ? " is" : "s are"} completed or cancelled and can't be reassigned or rescheduled`
    : "";
  const untickClosed = () =>
    setSelectedJobIds((prev) =>
      prev.filter((id) => {
        const j = jobs.find((x) => x.id === id);
        return !(j && ["COMPLETED", "CANCELED", "CANCELLED"].includes(String(j.status || "").toUpperCase()));
      })
    );

  useEffect(() => {
    if (!setActionsConfig) return undefined;

    setActionsConfig({
      onCreate: () => setIsCreateOpen(true),
      onAssign: () => openAssign("both"),
      disableAssign: selectedJobIds.length === 0 || closedSelectedCount > 0,
    });

    return () => setActionsConfig(null);
  }, [setActionsConfig, selectedJobIds.length, closedSelectedCount]);

  const supervisorOptions = useMemo(() => {
    if (supervisors.length > 0) {
      return supervisors.map((s) => ({
        value: String(s.id),
        label: s.name || s.email || String(s.id),
      }));
    }
    return getSupervisorOptions(jobs);
  }, [supervisors, jobs]);

  const technicianOptions = useMemo(() => {
    if (technicians.length > 0) {
      return technicians.map((t) => ({
        value: String(t.id),
        label: t.name || t.email || String(t.id),
      }));
    }
    return getTechnicianOptions(jobs);
  }, [technicians, jobs]);

  // Everything below (tabs, counts, filters, list) works on the jobs of the chosen business only.
  // Jobs after today (repeat bookings make them ahead) are left out until a date is picked.
  const byDate = !!(filters.startDate || filters.endDate);
  const allSourceJobs = useMemo(() => jobs.filter((job) => matchesSource(job, jobSource)), [jobs, jobSource]);
  const sourceJobs = useMemo(
    () => (byDate ? allSourceJobs : allSourceJobs.filter((job) => !isUpcomingJob(job))),
    [allSourceJobs, byDate]
  );
  const companyOptions = useMemo(() => getCompanyOptions(sourceJobs), [sourceJobs]);
  // In Date of Service order: today at the top, then back in time; with a date picked, earliest to latest.
  const filteredJobs = useMemo(
    () =>
      sortByServiceDate(
        filterJobs(sourceJobs, filters).filter((job) => matchesSearch(job, searchQuery)),
        { earliestFirst: byDate }
      ),
    [sourceJobs, filters, byDate, searchQuery]
  );

  // "Upcoming" tab: jobs after today. It is the Start Date filter set to tomorrow (no End Date),
  // so the date boxes always show what is listed.
  const tomorrow = tomorrowInput();
  const upcomingOn = filters.startDate === tomorrow && !filters.endDate;
  // Jobs after today under the other filters + search (status and dates aside, as the tab clears them).
  const upcomingCount = useMemo(
    () =>
      filterJobs(allSourceJobs, { ...filters, status: [], startDate: "", endDate: "" })
        .filter((job) => isUpcomingJob(job) && matchesSearch(job, searchQuery)).length,
    [allSourceJobs, filters, searchQuery]
  );
  // Every other tab leaves "Upcoming" (its date goes); a date range the user picked stays.
  const pickStatusTab = (status) => setFilters({ ...filters, status, ...(upcomingOn ? { startDate: "" } : {}) });
  const toggleUpcoming = () =>
    setFilters({ ...filters, status: [], startDate: upcomingOn ? "" : tomorrow, endDate: "" });

  // Status tabs: counts under every other filter + search, so each tab shows
  // how many jobs it would list.
  const statusCounts = useMemo(() => {
    const counts = new Map();
    // While "Upcoming" is open the other tabs keep counting what they open: jobs up to today.
    const list = upcomingOn ? allSourceJobs.filter((job) => !isUpcomingJob(job)) : sourceJobs;
    const under = { ...filters, status: [], ...(upcomingOn ? { startDate: "" } : {}) };
    for (const job of filterJobs(list, under)) {
      if (!matchesSearch(job, searchQuery)) continue;
      const status = jobDisplayStatus(job);
      counts.set(status, (counts.get(status) || 0) + 1);
    }
    return counts;
  }, [sourceJobs, allSourceJobs, upcomingOn, filters, searchQuery]);
  // Ticked statuses (the Status filter and the tabs share them; [] = all).
  const pickedStatuses = filterList(filters.status);
  const statusTabs = STATUS_OPTIONS.filter((o) => o.value && (statusCounts.get(o.value) || pickedStatuses.includes(o.value)));
  const allCount = [...statusCounts.values()].reduce((sum, n) => sum + n, 0);
  const filtersActive = Boolean(
    filters.startDate || filters.endDate || filterList(filters.supervisorId).length ||
      filterList(filters.technicianId).length || filterList(filters.companyId).length
  );
  // Never past the last page (e.g. after a refresh returns fewer jobs).
  const currentPage = Math.min(page, getTotalPages(filteredJobs.length, JOBS_PER_PAGE));
  const pagedJobs = useMemo(
    () => paginate(filteredJobs, currentPage, JOBS_PER_PAGE),
    [filteredJobs, currentPage]
  );

  function goToPage(p) {
    setPage(p);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  //  checkbox 
  function toggleJobSelection(jobId) {
    setSelectedJobIds(prev =>
      prev.includes(jobId)
        ? prev.filter(id => id !== jobId)
        : [...prev, jobId]
    );
  }

  //handle newbooking

  async function handleCreateBooking(form) {

    const payload = {
      client: {
        contact_id: form.contact_id,
        serviceType: form.serviceType,
      },

      subServices: form.subServices,
      address: form.location || null,
      start_date: form.start_date,
      end_date: form.end_date,
      notes: form.notes,
      recurrence: form.recurrence || null,
      serviceSchedules: form.serviceSchedules,


      supervisor_id: form.supervisor_id ?? null,
      technician_ids: form.technician_ids ?? [],
    };

    const res = await apiFetch("/api/bookings", {
      method: "POST",
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      let errorMsg = "Create booking failed";

      try {
        const data = await res.clone().json();
        errorMsg = data.error || errorMsg;
      } catch { }

      // Thrown so the booking form shows the reason in its error popup instead of a success message.
      throw new Error(errorMsg);
    }

    await res.json();

    await fetchJobs();
    // The form stays open to show its "Booking created" popup and closes when that is dismissed.
  }


  // assign the job
  async function handleAssign({ supervisorId, technicianIds, scope, rangeStart, rangeEnd, reason }) {
    const prevJobs = jobs;
    const today = new Date().toISOString().split("T")[0];

    // OPTIMISTIC UPDATE FIRST
    setJobs(prev =>
      prev.map(job => {
        if (!selectedJobIds.includes(job.id)) return job;

        const oldSupervisor = job.supervisor?.name ?? "Unassigned";

        return {
          ...job,
          team: technicianIds,
        };
      })
    );
    try {
      const payload = {
        jobIds: selectedJobIds,
        supervisorId,
        technicianIds,
      };

      if (selectedJobIds.length === 1 && scope) {
        payload.scope = scope;
        payload.rangeStart = rangeStart;
        payload.rangeEnd = rangeEnd;
      }
      if (reason) payload.reason = reason;

      // const res = await apiFetch("/api/jobs/assign", {
      //   method: "POST",
      //   body: JSON.stringify(payload),
      // });

      // if (!res.ok) throw new Error("Assign failed");

      const res = await apiFetch("/api/jobs/assign", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      let errorMsg = "Assignment failed";

      if (!res.ok) {
        try {
          const data = await res.clone().json();
          errorMsg = data.error || errorMsg;
        } catch { }

        alert(errorMsg);
        return;
      }

      await fetchJobs();

      setIsAssignOpen(false);
      setSelectedJobIds([]);

    } catch (err) {
      console.error(err);


      setJobs(prevJobs);

      alert(err.message || "Assignment failed");


    }


  }




  // "Select all": every job matching the current filters and search, on every page.
  const selectedSet = new Set(selectedJobIds);
  const matchingSelected = filteredJobs.reduce((n, job) => n + (selectedSet.has(job.id) ? 1 : 0), 0);
  const allMatchingSelected = filteredJobs.length > 0 && matchingSelected === filteredJobs.length;
  const someMatchingSelected = matchingSelected > 0;

  const firstShown = filteredJobs.length ? (currentPage - 1) * JOBS_PER_PAGE + 1 : 0;
  const lastShown = Math.min(currentPage * JOBS_PER_PAGE, filteredJobs.length);

  return (
    <>
      <div className="dash">
        {/* HEADER: title, search, actions */}
        <div className={`dash-head ${isBrigadeExecutive ? "dash-head-brigade" : ""}`}>
          {/* Brigade Executive: no title block (the tabs above already say where they are). */}
          {!isBrigadeExecutive && (
          <div>
            <h2>Jobs</h2>
            <p>
              {loading
                ? "Loading jobs…"
                : `${sourceJobs.length} job${sourceJobs.length === 1 ? "" : "s"}${
                    filteredJobs.length !== sourceJobs.length ? ` · ${filteredJobs.length} match` : ""
                  }`}
            </p>
          </div>
          )}
          <div className="dash-head-actions">
            <input
              type="search"
              className="dash-search"
              placeholder="Search job, company, service, person…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search jobs"
            />
            {/* Reassign / Reschedule lives in the selection row above the list (shown once jobs are ticked). */}
            <button type="button" className="primary" onClick={() => setIsCreateOpen(true)}>
              {isBrigadeExecutive ? "+ New Request" : "+ New Booking"}
            </button>
          </div>
        </div>

        {/* STATUS TABS (not for the Brigade Executive: the Status filter below does the same) */}
        {!isBrigadeExecutive && (
        <div className="dash-tabs" role="tablist" aria-label="Job status">
          <button
            type="button"
            role="tab"
            aria-selected={!pickedStatuses.length && !upcomingOn}
            className={`dash-tab ${!pickedStatuses.length && !upcomingOn ? "active" : ""}`}
            onClick={() => pickStatusTab([])}
          >
            All <span>{allCount}</span>
          </button>
          {statusTabs.map((o) => (
            <button
              key={o.value}
              type="button"
              role="tab"
              aria-selected={!upcomingOn && pickedStatuses.includes(o.value)}
              className={`dash-tab ${!upcomingOn && pickedStatuses.includes(o.value) ? "active" : ""} s-${o.value}`}
              // A tab shows that status alone; clicking it again goes back to all.
              onClick={() =>
                pickStatusTab(!upcomingOn && pickedStatuses.length === 1 && pickedStatuses[0] === o.value ? [] : [o.value])
              }
            >
              {statusLabel(o.value)} <span>{statusCounts.get(o.value) || 0}</span>
            </button>
          ))}
          {(upcomingCount > 0 || upcomingOn) && (
            <button
              type="button"
              role="tab"
              aria-selected={upcomingOn}
              className={`dash-tab ${upcomingOn ? "active" : ""} s-UPCOMING`}
              title="Jobs after today"
              onClick={toggleUpcoming}
            >
              Upcoming <span>{upcomingCount}</span>
            </button>
          )}
          {!isBrigadeExecutive && <SourcePicker value={jobSource} onChange={setJobSource} />}
        </div>
        )}

        {/* FILTERS */}
        <div className="dash-filters">
          <JobFilters
            filters={filters}
            setFilters={setFilters}
            onReset={() => {
              setFilters(defaultFilters);
              setSearch("");
            }}
            // Nothing to reset: no filter, status or search set.
            resetDisabled={!filtersActive && !filterList(filters.status).length && !search}
            supervisorOptions={supervisorOptions}
            technicianOptions={technicianOptions}
            companyOptions={companyOptions}
            showSupervisor
            showTechnician
            showCompany
          />
        </div>

        {/* The Brigade Executive has no status tabs, so "Upcoming" is a button of its own. */}
        {isBrigadeExecutive && (upcomingCount > 0 || upcomingOn) && (
          <div className="dash-tabs">
            <button
              type="button"
              aria-pressed={upcomingOn}
              className={`dash-tab ${upcomingOn ? "active" : ""} s-UPCOMING`}
              title="Jobs after today"
              onClick={toggleUpcoming}
            >
              Upcoming <span>{upcomingCount}</span>
            </button>
          </div>
        )}

        {/* LIST */}
        {loading && !jobs.length ? (
          <SkeletonCards count={4} label="Loading jobs" />
        ) : error ? (
          <div className="dash-state dash-state-error">
            Could not load jobs. <button type="button" onClick={fetchJobs}>Try again</button>
          </div>
        ) : filteredJobs.length === 0 ? (
          <div className="dash-state">
            <strong>{jobs.length ? "No jobs match" : "No jobs yet"}</strong>
            {jobs.length ? (
              <span>
                Try another status{filtersActive || searchQuery ? ", clear the search or reset the filters" : ""}.
              </span>
            ) : (
              <span>Create the first booking with “{isBrigadeExecutive ? "+ New Request" : "+ New Booking"}”.</span>
            )}
          </div>
        ) : (
          <>
            <div className="dash-count">
              {filteredJobs.length > 0 && (
                <label className="dash-selectall">
                  <input
                    type="checkbox"
                    checked={allMatchingSelected}
                    ref={(el) => { if (el) el.indeterminate = someMatchingSelected && !allMatchingSelected; }}
                    onChange={() =>
                      setSelectedJobIds(allMatchingSelected ? [] : filteredJobs.map((job) => job.id))
                    }
                  />
                  Select all {filteredJobs.length}
                </label>
              )}
              <span>Showing {firstShown}–{lastShown} of {filteredJobs.length}</span>
              {selectedJobIds.length > 0 && (
                <div className="dash-count-actions" role="status">
                  <strong>{selectedJobIds.length} selected</strong>
                  <button
                    type="button"
                    className="dash-btn-primary"
                    onClick={() => openAssign("reassign")}
                    disabled={closedSelectedCount > 0}
                    title={closedHint || "Change the supervisor and technicians"}
                  >
                    Reassign
                  </button>
                  <button
                    type="button"
                    className="dash-btn-outline"
                    onClick={() => openAssign("reschedule")}
                    disabled={selectedJobIds.length !== 1 || closedSelectedCount > 0}
                    title={closedHint || (selectedJobIds.length !== 1 ? "Select one job to reschedule" : "Change the visit date & time")}
                  >
                    Reschedule
                  </button>
                  <button type="button" className="dash-btn" onClick={() => setSelectedJobIds([])}>
                    Clear
                  </button>
                  {closedSelectedCount > 0 && (
                    <span className="dash-closed-note">
                      {closedSelectedCount} completed/cancelled ·{" "}
                      <button type="button" className="dash-link" onClick={untickClosed}>
                        Untick them
                      </button>
                    </span>
                  )}
                </div>
              )}
            </div>
            <div className="dash-list">
              {pagedJobs.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  isSelected={selectedJobIds.includes(job.id)}
                  onToggleSelect={() => toggleJobSelection(job.id)}
                  onDelete={canDelete ? setDeleting : undefined}
                />
              ))}
            </div>
          </>
        )}

        <Pagination
          page={currentPage}
          totalItems={filteredJobs.length}
          pageSize={JOBS_PER_PAGE}
          onChange={goToPage}
        />
      </div>

      {/* MODAL booking form */}
      {isBrigadeExecutive ? (
        <BrigadeBookingModal
          isOpen={isCreateOpen}
          onClose={() => setIsCreateOpen(false)}
          onCreated={fetchJobs}
        />
      ) : (
        <CreateBookingModal
          isOpen={isCreateOpen}
          onClose={() => setIsCreateOpen(false)}
          onCreate={handleCreateBooking}
          supervisors={supervisors}
          technicians={technicians}
        />
      )}


      {/* MODAL (outside layout, global) */}
      {/* One job: the job page's Reassign / Reschedule dialog. Several jobs: Assign team. */}
      {isAssignOpen && selectedJobIds.length === 1 && jobs.some((j) => j.id === selectedJobIds[0]) && (
        <ReassignRescheduleDialog
          job={jobs.find((j) => j.id === selectedJobIds[0])}
          mode={assignMode}
          onClose={() => setIsAssignOpen(false)}
          onDone={async () => {
            setIsAssignOpen(false);
            setSelectedJobIds([]);
            await fetchJobs();
          }}
        />
      )}
      <AssignWorkOrderModal
        isOpen={isAssignOpen && !(selectedJobIds.length === 1 && jobs.some((j) => j.id === selectedJobIds[0]))}
        jobCount={selectedJobIds.length}
        onClose={() => setIsAssignOpen(false)}
        onAssign={handleAssign}
        showVisitAndReason
        showVisit={assignMode !== "reassign"}
      />
      {deleting && (
        <DeleteBookingDialog
          job={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            fetchJobs();
          }}
        />
      )}
      {toast && (
        <div
          style={{
            position: "fixed",
            bottom: "24px",
            right: "24px",
            padding: "12px 16px",
            borderRadius: "8px",
            background: toast.type === "error" ? "#fee2e2" : "#dcfce7",
            color: toast.type === "error" ? "#991b1b" : "#166534",
            fontWeight: 500,
            boxShadow: "0 10px 25px rgba(0,0,0,0.15)",
            zIndex: 2000,
          }}
        >
          {toast.message}
        </div>


      )}




    </>
  )
}



