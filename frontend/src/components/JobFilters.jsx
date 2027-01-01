import { STATUS_OPTIONS } from "../utils/jobFilters";
import FilterSelect from "./FilterSelect";

// Job list filters (Admin Jobs page, Supervisor dashboard). The dropdowns are FilterSelect, the
// app's styled dropdown (same as Service Cards / Reports); long lists (company, people) are searchable.
export default function JobFilters({
  filters,
  setFilters,
  supervisorOptions = [],
  technicianOptions = [],
  companyOptions = [],
  statusOptions = STATUS_OPTIONS,
  showSupervisor = false,
  showTechnician = false,
  showCompany = false,
  onReset,
  resetDisabled = false, // true: nothing to reset (greyed out, not clickable)
}) {
  function update(key, value) {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }

  const datesReversed = !!(filters.startDate && filters.endDate && filters.endDate < filters.startDate);

  return (
    <div className="job-filters">
      <div className="job-filter-field">
        <label>Status</label>
        <FilterSelect
          value={filters.status}
          options={statusOptions}
          onChange={(v) => update("status", v)}
          multiple
          countLabel={(n) => `${n} statuses`}
        />
      </div>

      {showCompany && (
        <div className="job-filter-field">
          <label>Company</label>
          <FilterSelect
            value={filters.companyId}
            options={[{ value: "", label: "All companies" }, ...companyOptions]}
            onChange={(v) => update("companyId", v)}
            searchable
            searchPlaceholder="Search company…"
            multiple
            countLabel={(n) => `${n} companies`}
          />
        </div>
      )}

      <div className="job-filter-field">
        <label>Start Date</label>
        <input
          type="date"
          value={filters.startDate}
          max={filters.endDate || undefined}
          onChange={(e) => update("startDate", e.target.value)}
        />
      </div>

      <div className="job-filter-field">
        <label>End Date</label>
        <input
          type="date"
          value={filters.endDate}
          min={filters.startDate || undefined}
          aria-invalid={datesReversed}
          onChange={(e) => update("endDate", e.target.value)}
        />
        {datesReversed && (
          <small role="alert" style={{ color: "#b91c1c" }}>End date is before the start date</small>
        )}
      </div>

      {showSupervisor && (
        <div className="job-filter-field">
          <label>Supervisor</label>
          <FilterSelect
            value={filters.supervisorId}
            options={[{ value: "", label: "All supervisors" }, ...supervisorOptions]}
            onChange={(v) => update("supervisorId", v)}
            searchable
            searchPlaceholder="Search supervisor…"
            multiple
            countLabel={(n) => `${n} supervisors`}
          />
        </div>
      )}

      {showTechnician && (
        <div className="job-filter-field">
          <label>Technician</label>
          <FilterSelect
            value={filters.technicianId}
            options={[{ value: "", label: "All technicians" }, ...technicianOptions]}
            onChange={(v) => update("technicianId", v)}
            searchable
            searchPlaceholder="Search technician…"
            multiple
            countLabel={(n) => `${n} technicians`}
            className="align-right"
          />
        </div>
      )}

      <div className="job-filter-actions">
        <button
          type="button"
          onClick={onReset}
          disabled={resetDisabled}
          className="job-filter-reset"
        >
          Reset
        </button>
      </div>
    </div>
  );
}
