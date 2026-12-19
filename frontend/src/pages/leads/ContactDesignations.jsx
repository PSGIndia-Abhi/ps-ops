// The contact designation master (crm_contact_designations): what the app's new commercial lead
// form offers as the contact person's "Designation" (Manager, Owner, Facility Manager ...). Kept by
// whoever manages leads (sales manager, Managing Director, Personal Assistant) and admin.
// A title is never deleted, only switched off. "Other" is always offered by the app, typed.

import { useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import { FiCheck, FiEdit2, FiPlus, FiSearch, FiUser, FiX } from "react-icons/fi";
import { LEADS_HOME } from "./access";
import { addContactDesignation, listAllContactDesignations, updateContactDesignation } from "./leadsApi";
import { useToast } from "./hooks";
import { Alert, Badge, Button, Card, Empty, Note, SkeletonRows } from "./ui";
import { useViewer } from "./viewer";

/** The popup that adds a new title. `onAdded` runs once the server has saved it. */
function AddDesignationPopup({ onClose, onAdded }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(close) {
    if (busy) return;
    if (name.trim().length < 2) {
      toast("Enter a designation.", true);
      return;
    }
    setBusy(true);
    try {
      await addContactDesignation(name);
      toast(`"${name.trim()}" added`);
      onAdded();
      close();
    } catch (err) {
      toast(err.message || "Could not add the designation.", true);
      setBusy(false);
    }
  }

  return (
    <Alert
      icon={<FiUser />}
      title="Add a Contact Designation"
      onClose={onClose}
      actions={(close) => (
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button busy={busy} icon={<FiPlus />} onClick={() => save(close)}>
            Add Designation
          </Button>
        </>
      )}
    >
      <input
        className="lm-input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && save(onClose)}
        placeholder="e.g. Estate Manager, Principal, Store In-charge"
        maxLength={60}
        autoFocus
        aria-label="Designation"
      />
    </Alert>
  );
}

export default function ContactDesignations() {
  const { persona } = useViewer();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0); // bumped after every change, to read the list again
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null); // { id, name, order }
  const [busyId, setBusyId] = useState(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows && q ? rows.filter((r) => r.name.toLowerCase().includes(q)) : rows;
  }, [rows, query]);

  useEffect(() => {
    let alive = true;
    listAllContactDesignations()
      .then((list) => alive && (setRows(list), setError("")))
      .catch((err) => alive && setError(err.message || "Could not load the designations."));
    return () => {
      alive = false;
    };
  }, [version]);

  if (persona !== "sales_manager") return <Navigate to={LEADS_HOME} replace />;

  async function change(row, patch, done) {
    setBusyId(row.id);
    try {
      await updateContactDesignation(row.id, patch);
      toast(done);
      setEditing(null);
      setVersion((v) => v + 1);
    } catch (err) {
      toast(err.message || "Could not update the designation.", true);
    } finally {
      setBusyId(null);
    }
  }

  function saveEdit(row) {
    const name = editing.name.trim();
    const order = Number(editing.order);
    if (name.length < 2) return toast("Enter a designation.", true);
    if (!Number.isInteger(order) || order < 0 || order > 9999) return toast("Order must be a whole number from 0 to 9999.", true);
    const patch = {};
    if (name !== row.name) patch.name = name;
    if (order !== row.order) patch.order = order;
    if (Object.keys(patch).length === 0) return setEditing(null);
    change(row, patch, `"${name}" updated`);
  }

  const onKey = (row) => (e) => {
    if (e.key === "Enter") saveEdit(row);
    if (e.key === "Escape") setEditing(null);
  };

  return (
    <>
      <div className="lm-head">
        <div>
          <h1>Contact Designations</h1>
          <p>
            The choices in &quot;Designation&quot; for the contact person on the app&apos;s new commercial lead form. &quot;Other&quot; is
            always offered last, with a box to type the title.
          </p>
        </div>
      </div>

      <Card index={0}>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <label className="lm-search" style={{ flex: "1 1 240px", maxWidth: "none" }}>
            <FiSearch />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search designations..." aria-label="Search designations" />
          </label>
          <Button icon={<FiPlus />} onClick={() => setAdding(true)}>
            Add Designation
          </Button>
        </div>
      </Card>

      <Card
        title="All Contact Designations"
        sub={rows ? `${rows.filter((r) => r.active).length} active of ${rows.length}` : undefined}
        index={1}
        flush
        className="lm-detail"
      >
        <div style={{ height: 14 }} />
        {error ? (
          <Empty title="Could not load the designations" text={error} icon={<FiUser />} />
        ) : !rows ? (
          <SkeletonRows rows={5} />
        ) : rows.length === 0 ? (
          <Empty title="No designations yet" text="Add the first one above." icon={<FiUser />} />
        ) : shown.length === 0 ? (
          <Empty title="No matching designations" text="Try a different search." icon={<FiSearch />} />
        ) : (
          <div className="lm-table-wrap">
            <table className="lm-table">
              <thead>
                <tr>
                  <th>Designation</th>
                  <th>Order</th>
                  <th>Leads</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {shown.map((row, i) => {
                  const isEditing = editing?.id === row.id;
                  return (
                    <tr key={row.id} style={{ "--i": i, cursor: "default" }}>
                      <td>
                        {isEditing ? (
                          <input
                            className="lm-input"
                            value={editing.name}
                            maxLength={60}
                            autoFocus
                            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                            onKeyDown={onKey(row)}
                            aria-label="Designation"
                          />
                        ) : (
                          <strong>{row.name}</strong>
                        )}
                      </td>
                      <td className="num">
                        {isEditing ? (
                          <input
                            className="lm-input"
                            type="number"
                            min={0}
                            max={9999}
                            style={{ width: 90 }}
                            value={editing.order}
                            onChange={(e) => setEditing({ ...editing, order: e.target.value })}
                            onKeyDown={onKey(row)}
                            aria-label="Order"
                          />
                        ) : (
                          row.order
                        )}
                      </td>
                      <td className="num">{row.leads}</td>
                      <td>
                        <Badge tone={row.active ? "success" : "neutral"}>{row.active ? "Active" : "Inactive"}</Badge>
                      </td>
                      <td>
                        <span style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                          {isEditing ? (
                            <>
                              <Button size="sm" busy={busyId === row.id} icon={<FiCheck />} onClick={() => saveEdit(row)}>
                                Save
                              </Button>
                              <Button size="sm" variant="ghost" icon={<FiX />} onClick={() => setEditing(null)}>
                                Cancel
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={<FiEdit2 />}
                                onClick={() => setEditing({ id: row.id, name: row.name, order: String(row.order) })}
                              >
                                Edit
                              </Button>
                              <Button
                                size="sm"
                                variant={row.active ? "danger" : "ghost"}
                                busy={busyId === row.id}
                                onClick={() =>
                                  change(row, { active: !row.active }, row.active ? `"${row.name}" switched off` : `"${row.name}" switched on`)
                                }
                              >
                                {row.active ? "Deactivate" : "Activate"}
                              </Button>
                            </>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Note tone="info">
        A designation is never deleted. Deactivate it to stop it being offered on new leads. Leads keep the title as it was saved, so
        renaming or deactivating one does not change existing leads. Lower order numbers come first in the dropdown.
      </Note>

      {adding && <AddDesignationPopup onClose={() => setAdding(false)} onAdded={() => setVersion((v) => v + 1)} />}
    </>
  );
}
