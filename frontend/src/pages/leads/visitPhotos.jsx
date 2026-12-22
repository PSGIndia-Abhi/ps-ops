// Site visit photos (the same ones the Android app takes). A started site visit needs at least one
// before it can be ended - the server checks it too. The image view sits behind the Bearer auth, so
// each photo is fetched and shown from an object URL.

import { useEffect, useRef, useState } from "react";
import { FiCamera, FiCheck, FiImage, FiRotateCw, FiX } from "react-icons/fi";
import { createPortal } from "react-dom";
import { deleteVisitPhoto, listVisitPhotos, MAX_VISIT_PHOTOS, uploadVisitPhoto, visitPhotoUrl } from "./leadsApi";

const ACCEPT = "image/jpeg,image/png,image/webp";
const newRef = () => `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** One saved photo: loads its image with the auth header; opens full size on click. */
function SavedThumb({ meetingId, photo, onOpen, onRemove }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let alive = true;
    let made = null;
    visitPhotoUrl(meetingId, photo.id)
      .then((u) => {
        made = u;
        if (alive) setUrl(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => alive && setUrl(""));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [meetingId, photo.id]);

  return (
    <div className="lm-vp-thumb">
      {url ? (
        <button type="button" className="lm-vp-img" onClick={() => onOpen(url)} aria-label={`Open ${photo.fileName}`}>
          <img src={url} alt={photo.fileName} />
        </button>
      ) : (
        <span className={`lm-vp-img${url === null ? " loading" : ""}`} />
      )}
      {onRemove && (
        <button type="button" className="lm-vp-remove" onClick={() => onRemove(photo)} aria-label="Remove photo">
          <FiX />
        </button>
      )}
    </div>
  );
}

function Viewer({ url, onClose }) {
  useEffect(() => {
    if (!url) return undefined;
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [url, onClose]);
  if (!url) return null;
  return createPortal(
    <div className="lm-modal-root">
      <div className="lm-vp-viewer" onClick={onClose} role="dialog" aria-label="Photo">
        <img src={url} alt="Site photo" onClick={(e) => e.stopPropagation()} />
        <button type="button" className="lm-vp-viewer-close" onClick={onClose} aria-label="Close">
          <FiX />
        </button>
      </div>
    </div>,
    document.body
  );
}

/**
 * "Site photos" in Update After Visit: add (uploaded at once), view, remove. `onChange({ saved, uploading })`
 * tells the dialog whether the visit can be ended; `missing` shows it in red.
 */
export function VisitPhotosField({ meetingId, missing, onChange }) {
  const [saved, setSaved] = useState(null);
  const [pending, setPending] = useState([]); // { ref, file, preview, failed }
  const [problem, setProblem] = useState("");
  const [open, setOpen] = useState(null);
  const input = useRef(null);
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  });

  useEffect(() => {
    let alive = true;
    listVisitPhotos(meetingId)
      .then((list) => alive && setSaved(list))
      .catch(() => {
        if (!alive) return;
        setSaved([]);
        setProblem("Saved photos could not be loaded.");
      });
    return () => {
      alive = false;
    };
  }, [meetingId]);

  const count = saved?.length || 0;
  const uploading = pending.some((p) => !p.failed);
  useEffect(() => {
    changed.current?.({ saved: count, uploading });
  }, [count, uploading]);

  // Previews of photos still uploading are freed when they go.
  const previews = useRef(new Set());
  useEffect(() => () => previews.current.forEach((u) => URL.revokeObjectURL(u)), []);

  async function upload(item) {
    setPending((list) => list.map((p) => (p.ref === item.ref ? { ...p, failed: false } : p)));
    try {
      const row = await uploadVisitPhoto(meetingId, item.file, item.ref);
      setSaved((list) => (list?.some((s) => s.id === row.id) ? list : [...(list || []), row]));
      setPending((list) => list.filter((p) => p.ref !== item.ref));
      URL.revokeObjectURL(item.preview);
      previews.current.delete(item.preview);
    } catch (err) {
      setProblem(err.message || "A photo did not upload. Click it to try again.");
      setPending((list) => list.map((p) => (p.ref === item.ref ? { ...p, failed: true } : p)));
    }
  }

  const room = MAX_VISIT_PHOTOS - count - pending.length;

  function pick(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    setProblem("");
    const bad = files.find((f) => !ACCEPT.split(",").includes(f.type));
    if (bad) setProblem("Only JPG, PNG or WEBP photos can be added.");
    const items = files
      .filter((f) => ACCEPT.split(",").includes(f.type))
      .slice(0, Math.max(0, room))
      .map((file) => {
        const preview = URL.createObjectURL(file);
        previews.current.add(preview);
        return { ref: newRef(), file, preview, failed: false };
      });
    if (files.length > room) setProblem(`A visit can have at most ${MAX_VISIT_PHOTOS} photos.`);
    setPending((list) => [...list, ...items]);
    items.forEach(upload);
  }

  async function remove(photo) {
    setSaved((list) => (list || []).filter((p) => p.id !== photo.id));
    try {
      await deleteVisitPhoto(meetingId, photo.id);
    } catch (err) {
      setSaved((list) => [...(list || []), photo]);
      setProblem(err.message || "The photo could not be removed.");
    }
  }

  const done = count > 0;
  return (
    <div className={`lm-vp${missing && !done ? " missing" : ""}`}>
      <div className="lm-vp-head">
        <span className="lm-vp-icon"><FiCamera /></span>
        <div>
          <strong>Site photos</strong>
          <small>Required · at least 1, up to {MAX_VISIT_PHOTOS}</small>
        </div>
        <span className={`lm-vp-count${done ? " done" : missing ? " missing" : ""}`}>
          {done && <FiCheck />} {count}/{MAX_VISIT_PHOTOS}
        </span>
      </div>

      <div className="lm-vp-grid">
        {saved === null && <span className="lm-vp-img loading" />}
        {(saved || []).map((p) => (
          <SavedThumb key={p.id} meetingId={meetingId} photo={p} onOpen={setOpen} onRemove={remove} />
        ))}
        {pending.map((p) => (
          <div key={p.ref} className="lm-vp-thumb">
            <button type="button" className="lm-vp-img" disabled={!p.failed} onClick={() => upload(p)} aria-label={p.failed ? "Upload failed - try again" : "Uploading"}>
              <img src={p.preview} alt="" />
              <span className="lm-vp-veil">{p.failed ? <><FiRotateCw /> Retry</> : <span className="lm-vp-spin" />}</span>
            </button>
            {p.failed && (
              <button type="button" className="lm-vp-remove" onClick={() => setPending((list) => list.filter((x) => x.ref !== p.ref))} aria-label="Discard photo">
                <FiX />
              </button>
            )}
          </div>
        ))}
        {saved !== null && room > 0 && (
          <button type="button" className="lm-vp-add" onClick={() => input.current?.click()}>
            <FiImage />
            <span>Add photo</span>
          </button>
        )}
      </div>
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={pick} />

      {missing && !done && <p className="lm-err">Add at least one photo from the site to end the visit.</p>}
      {!!problem && <p className="lm-err">{problem}</p>}
      <Viewer url={open} onClose={() => setOpen(null)} />
    </div>
  );
}

/** A visit's photos, read-only (Site Visits tab). Nothing when it has none. */
export function VisitPhotoStrip({ meetingId }) {
  const [photos, setPhotos] = useState(null);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    let alive = true;
    listVisitPhotos(meetingId)
      .then((list) => alive && setPhotos(list))
      .catch(() => alive && setPhotos([]));
    return () => {
      alive = false;
    };
  }, [meetingId]);
  if (!photos || photos.length === 0) return null;
  return (
    <div className="lm-vp-grid small">
      {photos.map((p) => (
        <SavedThumb key={p.id} meetingId={meetingId} photo={p} onOpen={setOpen} />
      ))}
      <Viewer url={open} onClose={() => setOpen(null)} />
    </div>
  );
}
