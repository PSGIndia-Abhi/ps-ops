import { useState } from "react";
import { FiCalendar, FiCheckCircle, FiClock, FiRepeat, FiXCircle } from "react-icons/fi";
import { pestServices, deepCleaningServices } from "../../../components/CreateBookingModal";
import { Modal } from "../ui";
import { complaintRequest } from "./complaintApi";

const SLOTS = [
  { key: "ANY", label: "Any time" },
  { key: "MORNING", label: "Morning" },
  { key: "AFTERNOON", label: "Afternoon" },
  { key: "EVENING", label: "Evening" },
];
const SLOT_LABEL = Object.fromEntries(SLOTS.map((s) => [s.key, s.label]));
const day = (v) => (v ? new Date(v).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short" }) : "");
const todayYmd = () => new Date().toLocaleDateString("en-CA");

// Feedback Desk > complaint > "Revisit": ask Admin to book a revisit. The request goes to
// Admin > Service Requests; when Admin books it the complaint gets an automatic message and is
// marked Resolved (done by the server).
export default function RevisitCard({ complaint, jobs, revisit, onChanged, setNotice }) {
  const [open, setOpen] = useState(false);
  const deep = jobs.some((j) => /deep|clean/i.test(String(j.service_type || "")));
  const catalog = deep ? deepCleaningServices : pestServices;
  const fromJobs = jobs.map((j) => j.sub_service).filter((s) => catalog.includes(s));
  const [form, setForm] = useState({ services: fromJobs, date: "", slot: "ANY", notes: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const done = ["RESOLVED", "CLOSED"].includes(complaint.status);
  const waiting = revisit?.status === "NEW";

  function toggle(s) {
    setForm((f) => ({ ...f, services: f.services.includes(s) ? f.services.filter((x) => x !== s) : [...f.services, s] }));
  }

  async function submit() {
    if (!form.services.length) return setError("Choose at least one service for the revisit.");
    setSaving(true);
    setError(null);
    try {
      await complaintRequest(`/complaints/${encodeURIComponent(complaint.id)}/revisit`, {
        method: "POST",
        body: JSON.stringify({ sub_services: form.services, preferred_date: form.date || null, preferred_slot: form.slot, notes: form.notes }),
      });
      setOpen(false);
      setNotice({ tone: "ok", text: "Revisit sent to Admin and the stage moved to Visit scheduled. When Admin books it, the client gets a message and the complaint is marked Resolved." });
      onChanged();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="fb-card">
      <div className="fb-card-h"><h2>Revisit</h2></div>
      <div className="fb-card-b fbc-revisit">
        {waiting && (
          <div className="fbc-rv-state wait">
            <FiClock aria-hidden="true" />
            <span>
              <b>Waiting for Admin to book</b>
              <small>{revisit.sub_services.join(", ")}{revisit.preferred_date ? ` · ${day(revisit.preferred_date)}` : ""}{revisit.preferred_slot && revisit.preferred_slot !== "ANY" ? `, ${SLOT_LABEL[revisit.preferred_slot]}` : ""}</small>
            </span>
          </div>
        )}
        {revisit?.status === "ASSIGNED" && (
          <div className="fbc-rv-state ok">
            <FiCheckCircle aria-hidden="true" />
            <span><b>Revisit booked</b><small>{revisit.handled_by_name ? `By ${revisit.handled_by_name} · ` : ""}{day(revisit.handled_at)}</small></span>
          </div>
        )}
        {revisit?.status === "REJECTED" && (
          <div className="fbc-rv-state bad">
            <FiXCircle aria-hidden="true" />
            <span><b>Admin declined the revisit</b><small>{revisit.staff_note || "No reason given"}</small></span>
          </div>
        )}
        {!waiting && !done && (
          <>
            {!revisit && <p className="fbc-rv-hint">Client wants someone to come again? Ask Admin to book a revisit. Once booked, the client gets a message and this complaint is marked Resolved.</p>}
            <button type="button" className="fb-btn fb-btn-primary fbc-rv-btn" onClick={() => { setError(null); setOpen(true); }}>
              <FiRepeat aria-hidden="true" /> {revisit ? "Request another revisit" : "Request revisit"}
            </button>
          </>
        )}
        {done && !revisit && <p className="fbc-rv-hint">This complaint is {complaint.status === "CLOSED" ? "closed" : "resolved"}.</p>}
      </div>

      {open && (
        <Modal
          title="Request a revisit"
          onClose={() => setOpen(false)}
          footer={(
            <>
              <button type="button" className="fb-btn" onClick={() => setOpen(false)}>Cancel</button>
              <button type="button" className="fb-btn fb-btn-primary" onClick={submit} disabled={saving}>{saving ? "Sending…" : "Send to Admin"}</button>
            </>
          )}
        >
          <div className="fbc-rv-form">
            <p className="fbc-rv-hint">
              Goes to <b>Admin → Service Requests</b> for <b>{complaint.site_name || "the outlet"}</b>. When Admin books it, the client gets an automatic message and the complaint is marked Resolved.
            </p>
            <div className="fbc-rv-label">Services <small>({form.services.length} chosen)</small></div>
            <div className="fbc-rv-services">
              {catalog.map((s) => (
                <label key={s} className={`fbc-rv-svc ${form.services.includes(s) ? "on" : ""}`}>
                  <input type="checkbox" checked={form.services.includes(s)} onChange={() => toggle(s)} />
                  <span>{s}</span>
                </label>
              ))}
            </div>
            <div className="fbc-rv-row">
              <label>Preferred date <small>(optional)</small>
                <input className="fb-input" type="date" min={todayYmd()} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </label>
              <label>Time of day
                <select className="fb-select" value={form.slot} onChange={(e) => setForm({ ...form, slot: e.target.value })}>
                  {SLOTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </label>
            </div>
            <label>Note for Admin <small>(optional)</small>
              <textarea className="fb-input" rows={3} maxLength={900} value={form.notes} placeholder="e.g. Cockroaches seen again near the sink, client is available after 3 PM" onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </label>
            {error && <div className="fbc-rv-error"><FiCalendar aria-hidden="true" /> {error}</div>}
          </div>
        </Modal>
      )}
    </section>
  );
}
