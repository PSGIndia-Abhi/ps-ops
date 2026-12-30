import { useEffect, useMemo, useState } from "react";
import { apiFetch, safeJson } from "../api";
import BrandLoader from "../components/BrandLoader";

const usageText = (usage) => usage?.items?.map((i) => `${i.label} ${i.count}`).join(" · ") || "Not used";

// Group Management > Companies > Merge. `company` is the duplicate that goes away; the
// admin picks the company to keep, sees what will move, then confirms.
export default function CompanyMergeDialog({ company, companies, usage, onClose, onMerged }) {
  // Start with the first word of the name, so the likely matches are already listed.
  const [search, setSearch] = useState(() => (company.name || "").trim().split(/[\s\-,(]+/)[0] || "");
  const [keep, setKeep] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [clashes, setClashes] = useState([]);
  const [merging, setMerging] = useState(false);

  const matches = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return companies
      .filter((c) => c.id !== company.id)
      .filter((c) => {
        const text = `${c.name || ""} ${c.display_name || ""} ${c.group_name || ""} ${c.id}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .slice(0, 50);
  }, [companies, company.id, search]);

  useEffect(() => {
    if (!keep) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(`/api/companies/${company.id}/merge-preview?into=${encodeURIComponent(keep.id)}`);
        const data = await safeJson(res);
        if (!res?.ok) throw new Error(data?.error || "Failed to check the merge");
        if (!cancelled) {
          setPreview(data);
          setClashes(data.clashes || []);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || "Failed to check the merge");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [company.id, keep]);

  function choose(next) {
    setKeep(next);
    setPreview(null);
    setClashes([]);
    setError(null);
  }

  async function handleMerge() {
    try {
      setMerging(true);
      setError(null);
      const res = await apiFetch(`/api/companies/${company.id}/merge`, {
        method: "POST",
        body: JSON.stringify({ into: keep.id }),
      });
      const data = await safeJson(res);
      if (!res?.ok) {
        setClashes(data?.clashes || []);
        throw new Error(data?.error || "Merge failed, nothing was changed");
      }
      onMerged(data);
    } catch (err) {
      setError(err.message || "Merge failed");
      setMerging(false);
    }
  }

  const close = () => !merging && onClose();

  return (
    <div className="group-mgmt-modal-overlay" onClick={close}>
      <div className="group-mgmt-modal company-merge" role="dialog" aria-modal="true" aria-label="Merge duplicate company" onClick={(e) => e.stopPropagation()}>
        <h3>Merge duplicate company</h3>

        <div className="company-merge-box remove">
          <span>Duplicate (will be removed)</span>
          <strong>{company.name}</strong>
          <small>{company.id} · {company.group_name || "No group"} · {usageText(usage[company.id])}</small>
        </div>

        {!keep ? (
          <>
            <label className="group-mgmt-field">
              <span>Choose the correct company to keep</span>
              <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, group or ID" />
            </label>
            <div className="company-merge-list">
              {matches.length === 0 && <div className="group-mgmt-empty">No companies match your search.</div>}
              {matches.map((c) => (
                <button type="button" key={c.id} onClick={() => choose(c)}>
                  <strong>{c.name}</strong>
                  <small>{c.id} · {c.group_name || "No group"} · {usageText(usage[c.id])}</small>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="company-merge-box keep">
              <span>Correct company (stays)</span>
              <strong>{keep.name}</strong>
              <small>{keep.id} · {keep.group_name || "No group"} · {usageText(usage[keep.id])}</small>
              <button type="button" onClick={() => choose(null)} disabled={merging}>Change</button>
            </div>

            {!preview && !error && <BrandLoader variant="compact" label="Checking what will move" />}

            {preview && (
              <div className="company-merge-info">
                <strong>Will move</strong>
                <p>{preview.moves.length ? usageText({ items: preview.moves }) : "Nothing to move. Only the duplicate is removed."}</p>
                {preview.notes.length > 0 && (
                  <>
                    <strong>Please note</strong>
                    <ul>{preview.notes.map((note) => <li key={note}>{note}</li>)}</ul>
                  </>
                )}
              </div>
            )}

            {clashes.length > 0 && (
              <div className="company-merge-info blocked">
                <strong>Cannot merge until this is corrected</strong>
                <ul>{clashes.map((clash) => <li key={clash}>{clash}</li>)}</ul>
              </div>
            )}
          </>
        )}

        {error && <div className="group-mgmt-error">{error}</div>}
        {preview && clashes.length === 0 && <p className="company-merge-warning">This cannot be undone.</p>}

        <div className="group-mgmt-modal-actions">
          <button type="button" className="secondary" onClick={close} disabled={merging}>Cancel</button>
          <button type="button" className="primary" onClick={handleMerge} disabled={!preview || clashes.length > 0 || merging}>
            {merging ? "Merging..." : "Merge"}
          </button>
        </div>
      </div>
    </div>
  );
}
