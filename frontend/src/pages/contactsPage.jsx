import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { FiEdit2, FiMail, FiPhone, FiPlus, FiSearch, FiUsers, FiX } from "react-icons/fi";
import { apiFetch, safeJson } from "../api";
import CreateContactModal from "../components/CreateContactModal";
import ConfirmDialog from "../components/ConfirmDialog";
import "./contactsList.css";
import BrandLoader from "../components/BrandLoader";

/**
 * Contacts (Admin panel and Brigade panel): search, filters (group / company), paged rows,
 * an Edit dialog (also opened by /contacts/:contactId), an Active on/off switch on each row
 * (off asks to confirm), and toasts.
 * Data: GET /api/contacts?status=all (active + inactive), PUT/DELETE /api/contacts/:id
 * (DELETE = deactivate), POST /api/contacts/:id/activate, GET /api/sites.
 */

const PAGE_SIZE = 25;
const AVATAR_TONES = ["#2563eb", "#0f9d74", "#e2711d", "#7b46d8", "#d6406a", "#1f8fbf", "#5b6b7f"];
const toneOf = (id) => AVATAR_TONES[String(id || "").split("").reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 0) % AVATAR_TONES.length];
const isActive = (c) => Number(c.is_active ?? 1) === 1;
const initialsOf = (name) =>
  String(name || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || "")
    .join("") || "?";

export default function ContactsPage() {
  const navigate = useNavigate();
  const { contactId } = useParams();
  // Same page serves the admin panel and the Brigade panel; links stay in the current one.
  const basePath = useLocation().pathname.startsWith("/brigade") ? "/brigade" : "/admin";

  const [contacts, setContacts] = useState(null); // null = loading
  const [companies, setCompanies] = useState([]);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [company, setCompany] = useState("");
  const [status, setStatus] = useState(""); // "" all | "active" | "inactive"
  const [page, setPage] = useState(0);
  const [creating, setCreating] = useState(false);
  const [deactivating, setDeactivating] = useState(null); // contact waiting for the confirm
  const [busyId, setBusyId] = useState(null); // contact whose switch is saving
  const [toast, setToast] = useState(null); // { text, tone }

  const showToast = useCallback((text, tone = "ok") => {
    setToast({ text, tone, at: Date.now() });
  }, []);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);

  const loadContacts = useCallback(async () => {
    try {
      const res = await apiFetch("/api/contacts?status=all");
      const data = await safeJson(res);
      if (!res?.ok) throw new Error(data?.error || "Could not load contacts");
      setContacts(Array.isArray(data) ? data : data?.contacts || []);
      setLoadError("");
    } catch (err) {
      setLoadError(err.message || "Could not load contacts");
      setContacts((prev) => prev || []);
    }
  }, []);

  useEffect(() => {
    loadContacts();
  }, [loadContacts]);

  useEffect(() => {
    apiFetch("/api/sites")
      .then(safeJson)
      .then((d) => setCompanies(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, []);

  // Filter options from the contacts themselves.
  const groupOptions = useMemo(() => [...new Set((contacts || []).map((c) => c.group_name).filter(Boolean))].sort(), [contacts]);
  const companyOptions = useMemo(
    () => [...new Set((contacts || []).filter((c) => !group || c.group_name === group).map((c) => c.company_name).filter(Boolean))].sort(),
    [contacts, group]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (contacts || [])
      .filter((c) => !group || c.group_name === group)
      .filter((c) => !company || c.company_name === company)
      .filter((c) => !status || (status === "active") === isActive(c))
      .filter((c) => !q || [c.name, c.phone, c.email, c.company_site, c.company_name].some((v) => v && String(v).toLowerCase().includes(q)))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  }, [contacts, search, group, company, status]);

  // Any filter change goes back to the first page.
  useEffect(() => setPage(0), [search, group, company, status]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const shown = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  const filtersOn = !!(search || group || company || status);
  const clearFilters = () => {
    setSearch("");
    setGroup("");
    setCompany("");
    setStatus("");
  };
  const activeCount = (contacts || []).filter(isActive).length;
  const markActive = (id, on) => setContacts((prev) => (prev || []).map((x) => (x.id === id ? { ...x, is_active: on ? 1 : 0 } : x)));

  async function doDeactivate() {
    const c = deactivating;
    setDeactivating(null);
    if (!c) return;
    setBusyId(c.id);
    try {
      const res = await apiFetch(`/api/contacts/${c.id}`, { method: "DELETE" });
      if (!res?.ok) {
        const data = await safeJson(res);
        throw new Error(data?.error || "Could not deactivate the contact");
      }
      markActive(c.id, false);
      showToast(`${c.name || "Contact"} deactivated`);
    } catch (err) {
      showToast(err.message || "Could not deactivate the contact", "error");
    } finally {
      setBusyId(null);
    }
  }

  async function doActivate(c) {
    setBusyId(c.id);
    try {
      const res = await apiFetch(`/api/contacts/${c.id}/activate`, { method: "POST" });
      if (!res?.ok) {
        const data = await safeJson(res);
        throw new Error(data?.error || "Could not activate the contact");
      }
      markActive(c.id, true);
      showToast(`${c.name || "Contact"} is active again`);
    } catch (err) {
      showToast(err.message || "Could not activate the contact", "error");
    } finally {
      setBusyId(null);
    }
  }

  const closeEdit = () => navigate(`${basePath}/contacts`);

  return (
    <div className="ct-page">
      <div className="ct-head">
        <div>
          <h2>Contacts</h2>
          <p className="ct-sub">
            {contacts
              ? `${filtered.length} of ${contacts.length} contact${contacts.length === 1 ? "" : "s"} · ${activeCount} active · ${contacts.length - activeCount} inactive`
              : "Loading…"}
          </p>
        </div>
        <button type="button" className="ct-btn primary" onClick={() => setCreating(true)}>
          <FiPlus aria-hidden="true" /> Add contact
        </button>
      </div>

      <div className="ct-toolbar">
        <label className="ct-search">
          <FiSearch aria-hidden="true" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone, email or site" aria-label="Search contacts" />
          {search && (
            <button type="button" className="ct-icon-btn" onClick={() => setSearch("")} aria-label="Clear search">
              <FiX />
            </button>
          )}
        </label>
        <select
          className="ct-select"
          value={group}
          onChange={(e) => {
            setGroup(e.target.value);
            setCompany("");
          }}
          aria-label="Group"
        >
          <option value="">All groups</option>
          {groupOptions.map((g) => (
            <option key={g} value={g}>{g}</option>
          ))}
        </select>
        <select className="ct-select" value={company} onChange={(e) => setCompany(e.target.value)} aria-label="Company">
          <option value="">All companies</option>
          {companyOptions.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select className="ct-select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Active &amp; inactive</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </select>
        {filtersOn && (
          <button type="button" className="ct-btn ghost" onClick={clearFilters}>
            Clear
          </button>
        )}
      </div>

      {loadError && (
        <div className="ct-error">
          {loadError}
          <button type="button" className="ct-btn ghost" onClick={loadContacts}>
            Retry
          </button>
        </div>
      )}

      <div className="ct-card">
        {contacts === null ? (
          Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="ct-row ct-skel">
              <span className="ct-avatar sk" />
              <span className="sk sk-line" style={{ width: "22%" }} />
              <span className="sk sk-line" style={{ width: "18%" }} />
              <span className="sk sk-line" style={{ width: "26%" }} />
            </div>
          ))
        ) : shown.length === 0 ? (
          <div className="ct-empty">
            <span className="ct-empty-icon">
              <FiUsers />
            </span>
            <strong>{filtersOn ? "No contacts match" : "No contacts yet"}</strong>
            <span>{filtersOn ? "Try another search or filter." : "Add the first contact for a site."}</span>
            {filtersOn && (
              <button type="button" className="ct-btn ghost" onClick={clearFilters}>
                Clear filters
              </button>
            )}
          </div>
        ) : (
          shown.map((c) => {
            const place = [c.company_site, c.company_name].filter(Boolean).join(" · ");
            const on = isActive(c);
            return (
              <div key={c.id} className={`ct-row${on ? "" : " inactive"}`}>
                <span className="ct-avatar" style={{ background: on ? toneOf(c.id) : "#9aa3b2" }} aria-hidden="true">
                  {initialsOf(c.name)}
                </span>
                <div className="ct-who">
                  <strong title={c.name}>{c.name || "—"}</strong>
                </div>
                <div className="ct-reach">
                  {c.phone ? (
                    <a href={`tel:${c.phone}`}>
                      <FiPhone aria-hidden="true" /> {c.phone}
                    </a>
                  ) : (
                    <span className="ct-muted">No phone</span>
                  )}
                  {c.email ? (
                    <a href={`mailto:${c.email}`} title={c.email}>
                      <FiMail aria-hidden="true" /> {c.email}
                    </a>
                  ) : (
                    <span className="ct-muted">No email</span>
                  )}
                </div>
                <div className="ct-place" title={place}>
                  <span>{c.company_site || "—"}</span>
                  {c.company_name && <span className="ct-muted">{[c.company_name, c.group_name].filter(Boolean).join(" · ")}</span>}
                </div>
                <div className="ct-actions">
                  <button
                    type="button"
                    className="ct-row-btn edit"
                    onClick={() => navigate(`${basePath}/contacts/${c.id}`)}
                    disabled={!on}
                    aria-label={`Edit ${c.name}`}
                    title={on ? "Edit" : "Switch on to edit"}
                  >
                    <FiEdit2 />
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    className={`ct-toggle${on ? " on" : ""}`}
                    onClick={() => (on ? setDeactivating(c) : doActivate(c))}
                    disabled={busyId === c.id}
                    aria-label={`${c.name}: ${on ? "active" : "inactive"}`}
                    title={on ? "Active: click to deactivate" : "Inactive: click to activate"}
                  >
                    <span className="ct-toggle-track" aria-hidden="true">
                      <span className="ct-toggle-knob" />
                    </span>
                    <span className="ct-toggle-label">{on ? "Active" : "Inactive"}</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {pages > 1 && (
        <div className="ct-pager">
          <button type="button" className="ct-btn ghost" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            ‹ Prev
          </button>
          <span>
            Page {page + 1} of {pages}
          </span>
          <button type="button" className="ct-btn ghost" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>
            Next ›
          </button>
        </div>
      )}

      {contactId && (
        <EditContactDialog
          contactId={contactId}
          place={(() => {
            const row = (contacts || []).find((x) => String(x.id) === String(contactId));
            return row ? [row.company_site, row.company_name].filter(Boolean).join(" · ") : "";
          })()}
          onClose={closeEdit}
          onSaved={(saved) => {
            setContacts((prev) => (prev || []).map((x) => (x.id === saved.id ? { ...x, name: saved.name, phone: saved.phone, email: saved.email } : x)));
            showToast("Contact saved");
            closeEdit();
          }}
        />
      )}

      {creating && (
        <CreateContactModal
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            loadContacts();
            showToast(created?.reactivated ? `${created.name || "Contact"} was inactive at this site, now active again` : "Contact added");
          }}
          companies={companies}
        />
      )}

      <ConfirmDialog
        open={!!deactivating}
        title="Deactivate this contact?"
        message={
          deactivating
            ? `${deactivating.name || "This contact"} will stop showing in booking and job contact lists. Nothing is deleted — switch them back on any time.`
            : ""
        }
        confirmLabel="Deactivate"
        onConfirm={doDeactivate}
        onCancel={() => setDeactivating(null)}
      />

      {toast && (
        <div key={toast.at} className={`ct-toast ${toast.tone}`} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}

/** Edit a contact in a dialog (loads the full record: name, role, phone, email, primary). */
function EditContactDialog({ contactId, place, onClose, onSaved }) {
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    apiFetch(`/api/contacts/${contactId}`)
      .then(async (res) => {
        const data = await safeJson(res);
        if (!res?.ok || !data) throw new Error(data?.error || "Could not load this contact");
        if (live) setForm(data);
      })
      .catch((err) => live && setError(err.message || "Could not load this contact"));
    return () => {
      live = false;
    };
  }, [contactId]);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !saving && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  async function save(e) {
    e.preventDefault();
    const name = String(form.name || "").trim();
    const phone = String(form.phone || "").trim();
    const email = String(form.email || "").trim();
    if (!name) return setError("Please enter the name.");
    if (phone && !/^[0-9+\-\s()]{6,20}$/.test(phone)) return setError("Please enter a valid phone number.");
    if (email && !/^\S+@\S+\.\S+$/.test(email)) return setError("Please enter a valid email address.");
    setSaving(true);
    setError("");
    try {
      const body = { ...form, name, phone, email: email || null, role: String(form.role || "").trim() || null, is_primary: form.is_primary ? 1 : 0 };
      const res = await apiFetch(`/api/contacts/${contactId}`, { method: "PUT", body: JSON.stringify(body) });
      if (!res?.ok) {
        const data = await safeJson(res);
        throw new Error(data?.error || "Could not save the contact");
      }
      onSaved({ ...body, id: form.id ?? contactId });
    } catch (err) {
      setError(err.message || "Could not save the contact");
      setSaving(false);
    }
  }

  return (
    <div className="ct-overlay" onMouseDown={(e) => e.target === e.currentTarget && !saving && onClose()}>
      <form className="ct-dialog" onSubmit={save} role="dialog" aria-modal="true" aria-labelledby="ct-edit-title">
        <div className="ct-dialog-head">
          <h3 id="ct-edit-title">Edit contact</h3>
          <button type="button" className="ct-icon-btn" onClick={onClose} disabled={saving} aria-label="Close">
            <FiX />
          </button>
        </div>

        {!form ? (
          error ? <div className="ct-form-error">{error}</div> : <BrandLoader variant="compact" label="Loading contact" />
        ) : (
          <>
            {!!place && <p className="ct-dialog-sub">{place}</p>}
            <label className="ct-field">
              <span>Name</span>
              <input value={form.name || ""} onChange={(e) => set("name", e.target.value)} autoFocus />
            </label>
            <label className="ct-field">
              <span>Role</span>
              <input value={form.role || ""} onChange={(e) => set("role", e.target.value)} placeholder="e.g. Site manager" />
            </label>
            <div className="ct-field-row">
              <label className="ct-field">
                <span>Phone</span>
                <input value={form.phone || ""} onChange={(e) => set("phone", e.target.value)} inputMode="tel" />
              </label>
              <label className="ct-field">
                <span>Email</span>
                <input value={form.email || ""} onChange={(e) => set("email", e.target.value)} type="email" />
              </label>
            </div>
            <label className="ct-switch">
              <input type="checkbox" checked={!!Number(form.is_primary)} onChange={(e) => set("is_primary", e.target.checked ? 1 : 0)} />
              <span className="ct-switch-track" aria-hidden="true" />
              Primary contact for this site
            </label>
            {error && <div className="ct-form-error">{error}</div>}
            <div className="ct-dialog-actions">
              <button type="button" className="ct-btn ghost" onClick={onClose} disabled={saving}>
                Cancel
              </button>
              <button type="submit" className="ct-btn primary" disabled={saving}>
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
