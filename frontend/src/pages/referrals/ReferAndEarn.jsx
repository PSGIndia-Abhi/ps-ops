import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FiArrowLeft, FiBriefcase, FiCamera, FiCheckCircle, FiChevronRight, FiGift, FiUser, FiX } from "react-icons/fi";
import {
  BUSINESS_STATUS,
  jobLabel,
  useBusinessTypes,
  EMPLOYEE_STATUS,
  JOB_ROLES,
  RELATIONS,
  referralRequest,
  when,
} from "./referralApi";
import ReferralPhoto from "./ReferralPhoto";
import "./referrals.css";

// Refer & Earn (every staff panel's side menu -> <panel>/refer). Two choices: refer a person for a
// job (with their photo) or refer a business as a customer. Below: what this user referred so far.
// ?type=employee | business opens the form, so Back in the browser returns to the choices.

const MAX_PHOTO = 5 * 1024 * 1024;
const EMPTY_EMPLOYEE = { full_name: "", phone: "", email: "", job_role: "", job_role_other: "", experience_years: "", city: "", relation: "", notes: "" };
const EMPTY_BUSINESS = {
  business_name: "",
  business_type: "",
  contact_person: "",
  phone: "",
  email: "",
  address: "",
  city: "",
  pincode: "",
  service_needed: "",
  notes: "",
};

// group: a set of buttons (not one input), so a <div> - a <label> would click the first button.
function Field({ label, required, hint, children, wide, group }) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className={`rf-field ${wide ? "rf-wide" : ""}`} role={group ? "group" : undefined} aria-label={group ? label : undefined}>
      <span className="rf-label">
        {label}
        {required && <b aria-hidden="true"> *</b>}
      </span>
      {children}
      {hint && <span className="rf-hint">{hint}</span>}
    </Tag>
  );
}

function Pills({ options, value, onChange, label, children }) {
  return (
    <div className="rf-pills" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={`rf-pill ${value === o.value ? "is-on" : ""}`}
          onClick={() => onChange(value === o.value ? "" : o.value)}
        >
          {o.label}
        </button>
      ))}
      {children}
    </div>
  );
}

function EmployeeForm({ onDone, onCancel }) {
  const [form, setForm] = useState(EMPTY_EMPLOYEE);
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: typeof e === "string" ? e : e.target.value }));

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  function pickPhoto(file) {
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return setError("The photo must be a JPG, PNG or WEBP image.");
    if (file.size > MAX_PHOTO) return setError("The photo must be 5 MB or less.");
    setError("");
    setPhoto(file);
    setPreview(URL.createObjectURL(file));
  }

  async function submit(e) {
    e.preventDefault();
    if (!form.job_role) return setError("Choose the work they are looking for.");
    if (form.job_role === "other" && !form.job_role_other.trim()) return setError("Type the work they are looking for.");
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      Object.entries(form).forEach(([k, v]) => {
        if (k === "job_role_other" && form.job_role !== "other") return;
        if (v.trim && v.trim()) body.append(k, v.trim());
      });
      if (photo) body.append("photo", photo); // optional
      await referralRequest("/employee", { method: "POST", body });
      onDone(`${form.full_name.trim()} is referred. The office will contact them.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="rf-card rf-form" onSubmit={submit} noValidate>
      <div className="rf-form-head">
        <span className="rf-form-icon rf-emp">
          <FiUser />
        </span>
        <div>
          <h2>Employee referral</h2>
          <p>Refer someone you know for a job with us.</p>
        </div>
      </div>

      <div className="rf-photo-row">
        <button
          type="button"
          className={`rf-photo-pick ${preview ? "has-photo" : ""}`}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            pickPhoto(e.dataTransfer.files?.[0]);
          }}
          aria-label={preview ? "Change photo" : "Add photo"}
        >
          {preview ? <img src={preview} alt="Selected" /> : <FiCamera aria-hidden="true" />}
        </button>
        <div className="rf-photo-text">
          <strong>
            Photo <small>(optional)</small>
          </strong>
          <span>A clear face photo. JPG, PNG or WEBP, up to 5 MB.</span>
          <div className="rf-photo-actions">
            <button type="button" className="rf-btn rf-btn-sm" onClick={() => fileRef.current?.click()}>
              {preview ? "Change photo" : "Upload photo"}
            </button>
            {preview && (
              <button
                type="button"
                className="rf-btn rf-btn-sm rf-btn-ghost"
                onClick={() => {
                  setPhoto(null);
                  setPreview(null);
                }}
              >
                <FiX aria-hidden="true" /> Remove
              </button>
            )}
          </div>
        </div>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => pickPhoto(e.target.files?.[0])} />
      </div>

      <div className="rf-grid">
        <Field label="Full name" required>
          <input className="rf-input" value={form.full_name} onChange={set("full_name")} maxLength={120} required placeholder="Person's full name" />
        </Field>
        <Field label="Phone number" required>
          <input className="rf-input" type="tel" inputMode="numeric" value={form.phone} onChange={set("phone")} maxLength={16} required placeholder="10-digit mobile number" />
        </Field>
        <Field label="Email">
          <input className="rf-input" type="email" value={form.email} onChange={set("email")} maxLength={160} placeholder="Optional" />
        </Field>
        <Field label="Area / city" required>
          <input className="rf-input" value={form.city} onChange={set("city")} maxLength={120} required placeholder="Where they live" />
        </Field>
        <Field label="Work they are looking for" required wide group>
          <Pills options={JOB_ROLES} value={form.job_role} onChange={set("job_role")} label="Work they are looking for">
            {/* "Other": the work is typed in right beside the pills. */}
            {form.job_role === "other" && (
              <input
                className="rf-input rf-pill-other"
                value={form.job_role_other}
                onChange={set("job_role_other")}
                maxLength={80}
                required
                autoFocus
                aria-label="What work are they looking for?"
                placeholder="Type the work, e.g. Electrician"
              />
            )}
          </Pills>
        </Field>
        <Field label="Experience (years)" hint="0 if new to this work">
          <input className="rf-input" type="number" min="0" max="60" step="0.5" value={form.experience_years} onChange={set("experience_years")} />
        </Field>
        <Field label="How do you know them?">
          <select className="rf-input" value={form.relation} onChange={set("relation")}>
            <option value="">Choose</option>
            {RELATIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Notes" wide>
          <textarea className="rf-input rf-textarea" rows={3} value={form.notes} onChange={set("notes")} maxLength={1000} placeholder="Anything the office should know" />
        </Field>
      </div>

      {error && (
        <div className="rf-error" role="alert">
          {error}
        </div>
      )}
      <div className="rf-actions">
        <button type="button" className="rf-btn" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="rf-btn rf-btn-primary" disabled={saving}>
          {saving ? "Sending…" : "Send referral"}
        </button>
      </div>
    </form>
  );
}

function BusinessForm({ onDone, onCancel }) {
  const businessTypes = useBusinessTypes();
  const [form, setForm] = useState(EMPTY_BUSINESS);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const body = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
      await referralRequest("/business", { method: "POST", body: JSON.stringify(body) });
      onDone(`${form.business_name.trim()} is referred. The team will contact them.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="rf-card rf-form" onSubmit={submit} noValidate>
      <div className="rf-form-head">
        <span className="rf-form-icon rf-biz">
          <FiBriefcase />
        </span>
        <div>
          <h2>Business referral</h2>
          <p>Refer a business that may need our services.</p>
        </div>
      </div>

      <div className="rf-grid">
        <Field label="Business name" required>
          <input className="rf-input" value={form.business_name} onChange={set("business_name")} maxLength={160} required placeholder="e.g. Hotel Sunrise" />
        </Field>
        <Field label="Type of business">
          <select className="rf-input" value={form.business_type} onChange={set("business_type")}>
            <option value="">Choose</option>
            {businessTypes.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Contact person" required>
          <input className="rf-input" value={form.contact_person} onChange={set("contact_person")} maxLength={120} required placeholder="Who to speak to" />
        </Field>
        <Field label="Phone number" required>
          <input className="rf-input" type="tel" inputMode="numeric" value={form.phone} onChange={set("phone")} maxLength={16} required placeholder="10-digit number" />
        </Field>
        <Field label="Email">
          <input className="rf-input" type="email" value={form.email} onChange={set("email")} maxLength={160} placeholder="Optional" />
        </Field>
        <Field label="What do they need?">
          <input className="rf-input" value={form.service_needed} onChange={set("service_needed")} maxLength={300} placeholder="e.g. Pest control for the kitchen" />
        </Field>
        <Field label="Address" required wide>
          <textarea className="rf-input rf-textarea" rows={2} value={form.address} onChange={set("address")} maxLength={500} required placeholder="Building, street, area" />
        </Field>
        <Field label="City" required>
          <input className="rf-input" value={form.city} onChange={set("city")} maxLength={120} required />
        </Field>
        <Field label="Pincode">
          <input className="rf-input" inputMode="numeric" value={form.pincode} onChange={set("pincode")} maxLength={6} placeholder="6 digits" />
        </Field>
        <Field label="Notes" wide>
          <textarea className="rf-input rf-textarea" rows={3} value={form.notes} onChange={set("notes")} maxLength={1000} placeholder="Best time to call, who referred you to them…" />
        </Field>
      </div>

      {error && (
        <div className="rf-error" role="alert">
          {error}
        </div>
      )}
      <div className="rf-actions">
        <button type="button" className="rf-btn" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="rf-btn rf-btn-primary" disabled={saving}>
          {saving ? "Sending…" : "Send referral"}
        </button>
      </div>
    </form>
  );
}

function StatusChip({ map, status }) {
  const s = map[status] || { label: status, tone: "muted" };
  return <span className={`rf-chip rf-tone-${s.tone}`}>{s.label}</span>;
}

function MyReferrals({ data, error, onRetry }) {
  const [tab, setTab] = useState("employee");
  if (error) {
    return (
      <div className="rf-error" role="alert">
        {error} <button type="button" className="rf-btn rf-btn-sm" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  const list = data ? data[tab] : null;
  return (
    <section className="rf-card rf-mine">
      <div className="rf-mine-head">
        <h2>My referrals</h2>
        <div className="rf-tabs" role="tablist">
          {[
            ["employee", "Employees"],
            ["business", "Businesses"],
          ].map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className={`rf-tab ${tab === key ? "is-on" : ""}`} onClick={() => setTab(key)}>
              {label}
              {data && <span className="rf-tab-n">{data[key].length}</span>}
            </button>
          ))}
        </div>
      </div>
      {!list ? (
        <div className="rf-muted rf-pad">Loading…</div>
      ) : !list.length ? (
        <div className="rf-empty">
          <FiGift aria-hidden="true" />
          <span>{tab === "employee" ? "You have not referred anyone yet." : "You have not referred a business yet."}</span>
        </div>
      ) : (
        <ul className="rf-list">
          {list.map((r) =>
            tab === "employee" ? (
              <li key={r.id}>
                <ReferralPhoto path={r.photo_path} name={r.full_name} />
                <div className="rf-li-main">
                  <strong>{r.full_name}</strong>
                  <span>
                    {jobLabel(r)} · {r.phone} · {r.city}
                  </span>
                </div>
                <div className="rf-li-side">
                  <StatusChip map={EMPLOYEE_STATUS} status={r.status} />
                  <span>{when(r.created_at)}</span>
                </div>
              </li>
            ) : (
              <li key={r.id}>
                <span className="rf-photo rf-photo-empty rf-biz-ico" aria-hidden="true">
                  <FiBriefcase />
                </span>
                <div className="rf-li-main">
                  <strong>{r.business_name}</strong>
                  <span>
                    {r.contact_person} · {r.phone} · {r.city}
                  </span>
                </div>
                <div className="rf-li-side">
                  <StatusChip map={BUSINESS_STATUS} status={r.status} />
                  <span>{when(r.created_at)}</span>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}

export default function ReferAndEarn() {
  const [params, setParams] = useSearchParams();
  const type = params.get("type");
  const [mine, setMine] = useState(null);
  const [mineError, setMineError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(() => {
    referralRequest("/mine")
      .then((d) => {
        setMine(d);
        setMineError("");
      })
      .catch((err) => setMineError(err.message));
  }, []);
  useEffect(load, [load]);

  const open = (t) => {
    setNotice("");
    setParams(t ? { type: t } : {});
    window.scrollTo({ top: 0 });
  };
  const done = (text) => {
    setNotice(text);
    setParams({});
    load();
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="rf-page">
      <div className="rf-head">
        {type && (
          <button type="button" className="rf-back" onClick={() => open(null)}>
            <FiArrowLeft aria-hidden="true" /> Back
          </button>
        )}
        <div>
          <h1>Refer &amp; Earn</h1>
          <p>Know someone looking for work, or a business that needs our services? Refer them here.</p>
        </div>
      </div>

      {notice && (
        <div className="rf-success" role="status">
          <FiCheckCircle aria-hidden="true" /> {notice}
        </div>
      )}

      {type === "employee" ? (
        <EmployeeForm onDone={done} onCancel={() => open(null)} />
      ) : type === "business" ? (
        <BusinessForm onDone={done} onCancel={() => open(null)} />
      ) : (
        <>
          <div className="rf-choices">
            <button type="button" className="rf-choice rf-choice-emp" onClick={() => open("employee")}>
              <span className="rf-choice-icon">
                <FiUser />
              </span>
              <span className="rf-choice-text">
                <strong>Employee referral</strong>
                <span>Refer a person for a job: technician, supervisor, helper, driver and more.</span>
              </span>
              <FiChevronRight className="rf-choice-go" aria-hidden="true" />
            </button>
            <button type="button" className="rf-choice rf-choice-biz" onClick={() => open("business")}>
              <span className="rf-choice-icon">
                <FiBriefcase />
              </span>
              <span className="rf-choice-text">
                <strong>Business referral</strong>
                <span>Refer a hotel, restaurant, office or any business that may need our services.</span>
              </span>
              <FiChevronRight className="rf-choice-go" aria-hidden="true" />
            </button>
          </div>
          <MyReferrals data={mine} error={mineError} onRetry={load} />
        </>
      )}
    </div>
  );
}
