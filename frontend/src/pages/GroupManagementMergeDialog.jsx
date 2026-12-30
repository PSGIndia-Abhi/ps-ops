import { useEffect, useMemo, useState } from "react";
import { apiFetch, safeJson } from "../api";
import BrandLoader from "../components/BrandLoader";

const usageText = (usage) => usage?.items?.map((i) => `${i.label} ${i.count}`).join(" · ") || "Not used";

const KINDS = {
  company: { path: "companies", many: "companies", detail: (c) => `${c.id} · ${c.group_name || "No group"}` },
  site: {
    path: "sites",
    many: "sites",
    detail: (s) => `${s.id} · ${s.company_name || "No company"} · ${[s.address, s.city, s.state].filter(Boolean).join(", ") || "No address"}`,
  },
  group: { path: "groups", many: "groups", detail: () => "" },
};

// Group Management > Merge, for a company, site or group (`kind`). `item` is the duplicate that
// goes away; the admin picks the one to keep from `options`, sees what will move, then confirms.
export default function GroupManagementMergeDialog({ kind, item, options, usage, onClose, onMerged }) {
  const { path, many, detail } = KINDS[kind];
  const describe = (row) => [detail(row), usageText(usage[row.id])].filter(Boolean).join(" · ");
  // Companies are many: start with the first word of the name, so the likely matches are listed.
  const [search, setSearch] = useState(() => (kind === "company" ? (item.name || "").trim().split(/[\s\-,(]+/)[0] || "" : ""));
  const [keep, setKeep] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [clashes, setClashes] = useState([]);
  const [merging, setMerging] = useState(false);

  const matches = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return options
      .filter((o) => o.id !== item.id)
      .filter((o) => {
        const text = `${o.name || ""} ${o.display_name || ""} ${o.group_name || ""} ${o.address || ""} ${o.id}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .slice(0, 50);
  }, [options, item.id, search]);

  useEffect(() => {
    if (!keep) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(`/api/${path}/${item.id}/merge-preview?into=${encodeURIComponent(keep.id)}`);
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
  }, [path, item.id, keep]);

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
      const res = await apiFetch(`/api/${path}/${item.id}/merge`, {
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
      <div className="group-mgmt-modal group-mgmt-merge" role="dialog" aria-modal="true" aria-label={`Merge duplicate ${kind}`} onClick={(e) => e.stopPropagation()}>
        <h3>Merge duplicate {kind}</h3>

        <div className="group-mgmt-merge-box remove">
          <span>Duplicate (will be removed)</span>
          <strong>{item.name}</strong>
          <small>{describe(item)}</small>
        </div>

        {!keep ? (
          <>
            <label className="group-mgmt-field">
              <span>Choose the correct {kind} to keep</span>
              <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${many}`} />
            </label>
            <div className="group-mgmt-merge-list">
              {matches.length === 0 && <div className="group-mgmt-empty">{kind === "site" && !search.trim() ? "This company has no other site to merge with." : `No ${many} match your search.`}</div>}
              {matches.map((c) => (
                <button type="button" key={c.id} onClick={() => choose(c)}>
                  <strong>{c.name}</strong>
                  <small>{describe(c)}</small>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="group-mgmt-merge-box keep">
              <span>Correct {kind} (stays)</span>
              <strong>{keep.name}</strong>
              <small>{describe(keep)}</small>
              <button type="button" onClick={() => choose(null)} disabled={merging}>Change</button>
            </div>

            {!preview && !error && <BrandLoader variant="compact" label="Checking what will move" />}

            {preview && (
              <div className="group-mgmt-merge-info">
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
              <div className="group-mgmt-merge-info blocked">
                <strong>Cannot merge until this is corrected</strong>
                <ul>{clashes.map((clash) => <li key={clash}>{clash}</li>)}</ul>
              </div>
            )}
          </>
        )}

        {error && <div className="group-mgmt-error">{error}</div>}
        {preview && clashes.length === 0 && <p className="group-mgmt-merge-warning">This cannot be undone.</p>}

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
