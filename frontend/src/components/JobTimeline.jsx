import { useState, useEffect, useRef } from "react";
import "./JobRow.css";
import "./JobTimeline.css";

// Status codes in history messages read as words ("IN_PROGRESS" -> "In progress"). Display only.
const STATUS_WORDS = {
  CREATED: "Created",
  NOT_STARTED: "Not started",
  IN_PROGRESS: "In progress",
  PAUSED: "Paused",
  COMPLETED: "Completed",
  CANCELED: "Cancelled",
  CANCELLED: "Cancelled",
  SCHEDULED: "Scheduled",
  AWAITING_APPROVAL: "Awaiting approval",
  MISSED: "Missed",
};
const readableMessage = (text) =>
  String(text ?? "").replace(/\b(CREATED|NOT_STARTED|IN_PROGRESS|PAUSED|COMPLETED|CANCELL?ED|SCHEDULED|AWAITING_APPROVAL|MISSED)\b/g, (w) => STATUS_WORDS[w] || w);
import { FiDownload, FiImage, FiEye, FiMaximize2 } from "react-icons/fi";

// The per-entry "Internal / Client visible" switch is hidden; photos are shared with the
// client through the photo checkboxes + "Show to client". Set true to bring the switch back.
const SHOW_ENTRY_VISIBILITY_SWITCH = false;
import { API_BASE, apiFetch } from "../api";
import ConfirmDialog from "./ConfirmDialog";
import { formatDateTime } from "../utils/date";
import JobWorkHistory from "./JobWorkHistory";

// Entries the client portal shows even when switched to Internal (backend CLIENT_SAFE_ACTIONS).
const CLIENT_SAFE_ACTIONS = ["CREATED", "STATUS_CHANGED", "BEFORE_PHOTOS", "AFTER_PHOTOS"];
const entryShownToClient = (item) => !!item.visible_to_client || CLIENT_SAFE_ACTIONS.includes(item.action);
// What the client sees for a photo: its own setting, else its entry's.
const photoShownToClient = (att, item) =>
  att.visible_to_client === true || att.visible_to_client === false ? att.visible_to_client : entryShownToClient(item);
const isImage = (att) => att.type === "IMAGE";

// `visits` given (job page): two tabs - Work history (visit times + activity) and Booking edits.
// Not given (client updates page): the plain timeline, as before.
export default function JobTimeline({ history = [], jobId, visits = null }) {
  const tabbed = Array.isArray(visits);
  const [tab, setTab] = useState("work");
  // Photo open in the full-size viewer: { id, name } (the file comes from attachmentMap).
  const [activeImage, setActiveImage] = useState(null);
  const [attachmentMap, setAttachmentMap] = useState({});
  const attachmentUrlRef = useRef({});
  const token = localStorage.getItem("token");
  const role = localStorage.getItem("role");
  const [timeline, setTimeline] = useState([]);
  const [failedMap, setFailedMap] = useState({}); // attachment id -> true when the file could not be loaded
  const [selected, setSelected] = useState({}); // photo id -> true (admin / supervisor)
  const [savingEntry, setSavingEntry] = useState(null);
  const [photoConfirm, setPhotoConfirm] = useState(null); // { item, photos, show, ids } while asking
  const [photoError, setPhotoError] = useState(null); // { entryId, text }
  // Photo ticks need the job id (JobPage passes it); without it the photos are view-only.
  const canManage = (role === "admin" || role === "supervisor") && !!jobId;

  useEffect(() => {
    setTimeline(history);
  }, [history]);

  const editItems = timeline.filter((h) => h.action === "BOOKING_EDITED");
  const shownItems = !tabbed
    ? timeline
    : tab === "edits"
      ? editItems
      : timeline.filter((h) => h.action !== "BOOKING_EDITED");

  const actionMeta = (action) => {
    switch (action) {
      case "CREATED":
        return { icon: "\u2728", label: "Created", className: "created" };
      case "COMMENT":
        return { icon: "\uD83D\uDCAC", label: "Comment", className: "comment" };
      case "ASSIGNED":
        return { icon: "\uD83D\uDC64", label: "Assigned", className: "assigned" };
      case "STATUS_CHANGED":
        return { icon: "\u23F1", label: "Status", className: "status" };
      case "VISIT_SUBMITTED":
        return { icon: "\uD83D\uDCE4", label: "Sent for approval", className: "status" };
      case "VISIT_APPROVED":
        return { icon: "\u2705", label: "Visit approved", className: "assigned" };
      case "REASSIGNED":
        return { icon: "\uD83D\uDD01", label: "Team changed", className: "assigned" };
      case "BOOKING_EDITED":
        return { icon: "\u270F\uFE0F", label: "Booking edited", className: "booking-edited" };
      default:
        return { icon: "\uD83D\uDCCC", label: "Update", className: "default" };
    }
  };

  async function fetchAttachment(att) {
    if (attachmentUrlRef.current[att.id]) {
      return attachmentUrlRef.current[att.id];
    }

    if (!token) {
      throw new Error("Missing auth token");
    }

    const res = await fetch(`${API_BASE}/api/attachments/${att.id}/view`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!res.ok) {
      setFailedMap((prev) => ({ ...prev, [att.id]: true }));
      throw new Error("Failed to fetch attachment");
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    attachmentUrlRef.current[att.id] = url;
    setFailedMap((prev) => {
      if (!prev[att.id]) return prev;
      const next = { ...prev };
      delete next[att.id];
      return next;
    });

    setAttachmentMap((prev) => ({
      ...prev,
      [att.id]: {
        url,
        fileType: att.file_type,
        fileName: att.file_name,
      },
    }));

    return url;
  }

  async function handleDownload(att) {
    try {
      let url = attachmentUrlRef.current[att.id];
      let revokeAfter = false;

      if (!url) {
        if (!token) throw new Error("Missing auth token");
        const res = await fetch(`${API_BASE}/api/attachments/${att.id}/view`, {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        if (!res.ok) throw new Error("Failed to fetch attachment");
        const blob = await res.blob();
        url = URL.createObjectURL(blob);
        revokeAfter = true;
      }

      const link = document.createElement("a");
      link.href = url;
      link.download = att.file_name || "attachment";
      document.body.appendChild(link);
      link.click();
      link.remove();

      if (revokeAfter) {
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      console.error("Failed to download attachment", err);
    }
  }

  useEffect(() => {
    let cancelled = false;

    async function prefetchMedia() {
      const toLoad = [];

      history.forEach((item) => {
        if (item.attachments?.length > 0) {
          item.attachments.forEach((att) => {
            const isAudio = (att.file_type || "").startsWith("audio/");
            if (att.type === "IMAGE" || isAudio) {
              toLoad.push(att);
            }
          });
        }
      });

      // Load every photo up front, a few at a time.
      const queue = toLoad.filter((att) => !attachmentUrlRef.current[att.id]);
      const worker = async () => {
        while (queue.length && !cancelled) {
          const att = queue.shift();
          try {
            await fetchAttachment(att);
          } catch (err) {
            if (!cancelled) console.warn("Photo not available:", att.file_name || att.id, err.message);
          }
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
    }

    if (history.length) {
      prefetchMedia();
    }

    return () => {
      cancelled = true;
    };
  }, [history, token]);

  useEffect(() => {
    return () => {
      Object.values(attachmentUrlRef.current).forEach((url) => {
        URL.revokeObjectURL(url);
      });
      attachmentUrlRef.current = {};
    };
  }, []);

async function changeVisibility(itemId, newValue) {
  const current = timeline.find((h) => h.id === itemId);
  if (!current) return;

  if (current.visible_to_client === newValue) return;

  const msg = newValue
    ? "Make this update visible to client?"
    : "Client may have already seen this. Hide anyway?";

  const ok = window.confirm(msg);
  if (!ok) return;

  const previousValue = current.visible_to_client;

  // optimistic update (photos without their own setting follow the entry)
  setTimeline((prev) =>
    prev.map((h) =>
      h.id === itemId ? { ...h, visible_to_client: newValue } : h
    )
  );

  try {
    const res = await apiFetch(`/api/jobs/history/${itemId}/visibility`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ visible_to_client: newValue }),
    });

    if (!res?.ok) throw new Error("Failed");
  } catch (err) {
    console.error(err);

    // rollback
    setTimeline((prev) =>
      prev.map((h) =>
        h.id === itemId
          ? { ...h, visible_to_client: previousValue }
          : h
      )
    );
  }
}

  // Open the full-size viewer. A photo that has not loaded is tried again while the viewer is open.
  const openPreview = (att) => {
    setActiveImage({ id: att.id, name: att.file_name || "Photo" });
    if (!attachmentUrlRef.current[att.id]) fetchAttachment(att).catch(() => {});
  };

  const toggleSelected = (id) =>
    setSelected((prev) => {
      const next = { ...prev };
      if (next[id]) delete next[id];
      else next[id] = true;
      return next;
    });

  const setEntrySelection = (photos, on) =>
    setSelected((prev) => {
      const next = { ...prev };
      photos.forEach((p) => {
        if (on) next[p.id] = true;
        else delete next[p.id];
      });
      return next;
    });

  // Show / hide the ticked photos of one entry to the client.
  async function changePhotoVisibility(item, photos, show) {
    const ids = photos.filter((p) => selected[p.id]).map((p) => p.id);
    if (!ids.length) return;
    setPhotoError(null);
    setPhotoConfirm({ item, photos, show, ids });
  }

  // After "Show" / "Hide" is confirmed in the dialog.
  async function applyPhotoVisibility({ item, photos, show, ids }) {
    setSavingEntry(item.id);
    try {
      const res = await apiFetch(`/api/jobs/${jobId}/attachments/visibility`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attachmentIds: ids, visible_to_client: show }),
      });
      if (!res?.ok) {
        const body = await res?.json().catch(() => null);
        throw new Error(body?.error || "Could not update the photos. Please try again.");
      }
      const chosen = new Set(ids);
      setTimeline((prev) =>
        prev.map((h) => {
          if (h.id !== item.id) return h;
          // Showing pins the other photos to what the client saw until now, then opens the entry.
          const attachments = h.attachments.map((a) => {
            if (chosen.has(a.id)) return { ...a, visible_to_client: show, client_visible: show };
            if (show && isImage(a) && a.visible_to_client !== true && a.visible_to_client !== false) {
              const was = photoShownToClient(a, h);
              return { ...a, visible_to_client: was, client_visible: was };
            }
            return a;
          });
          return { ...h, attachments, visible_to_client: show ? true : h.visible_to_client };
        })
      );
      setEntrySelection(photos, false);
    } catch (err) {
      setPhotoError({ entryId: item.id, text: err.message });
    } finally {
      setSavingEntry(null);
    }
  }

  return (
    <>
      <div className="job-timeline">
        <div className="timeline-head">
          <h3>Timeline</h3>
          {tabbed && (
            <div className="timeline-tabs" role="tablist" aria-label="Timeline view">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "work"}
                className={tab === "work" ? "on" : ""}
                onClick={() => setTab("work")}
              >
                Work history
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "edits"}
                className={tab === "edits" ? "on" : ""}
                onClick={() => setTab("edits")}
              >
                {"\u270F\uFE0F"} Booking edits
                <span className="timeline-tab-count">{editItems.length}</span>
              </button>
            </div>
          )}
        </div>

        {tabbed && tab === "work" && (
          <>
            <JobWorkHistory visits={visits} history={timeline} />
            <h4 className="timeline-subhead">Activity</h4>
          </>
        )}
        {tabbed && tab === "edits" && editItems.length === 0 && (
          <div className="jwh-empty">
            No booking edits yet. Changes made with Edit booking (BHK, price, client PO) show here: who changed it, when, and old {"\u2192"} new.
          </div>
        )}

        {shownItems.map((item) => (
          <div key={item.id} className="timeline-item">
            <div className="timeline-icon">
              {(() => {
                const meta = actionMeta(item.action);
                return (
                  <span
                    className={`timeline-icon-badge timeline-icon-${meta.className}`}
                    title={meta.label}
                  >
                    {meta.icon}
                  </span>
                );
              })()}
            </div>

            <div className="timeline-content">
              <div className="timeline-meta">
                <strong className="timeline-author">
                  {item.created_by || "System"}
                  {item.is_temporary_worker_comment ? " (One Time Access)" : ""}
                </strong>
                {item.action === "BOOKING_EDITED" && (
                  <span className="timeline-tag timeline-tag-booking-edited">{"\u270F\uFE0F"} Booking edited</span>
                )}
                <span className="timeline-date">
                  {formatDateTime(item.created_at)}
                </span>
              </div>

              <div className="timeline-message">
                {readableMessage(item.message)}
              </div>
              {(role === "admin" || role === "supervisor") && (
                // Who sees this entry - same as the old Internal / Client Visible radios.
                <div className="timeline-visibility" role="radiogroup" aria-label="Who can see this">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!item.visible_to_client}
                    className={!item.visible_to_client ? "on" : ""}
                    onClick={() => item.visible_to_client && changeVisibility(item.id, false)}
                  >
                    Internal
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!!item.visible_to_client}
                    className={item.visible_to_client ? "on client" : ""}
                    onClick={() => !item.visible_to_client && changeVisibility(item.id, true)}
                  >
                    Client visible
                  </button>
                </div>
              )}

              {item.attachments?.some(isImage) && (() => {
                const photos = item.attachments.filter(isImage);
                const chosen = photos.filter((p) => selected[p.id]);
                const allChosen = chosen.length === photos.length;
                const busy = savingEntry === item.id;
                const anyChosenShown = chosen.some((p) => photoShownToClient(p, item));
                const anyChosenHidden = chosen.some((p) => !photoShownToClient(p, item));
                return (
                  <div className="tl-photos">
                    {canManage && (
                      <div className="tl-photo-bar">
                        <label className="tl-photo-selectall">
                          <input
                            type="checkbox"
                            checked={allChosen}
                            ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && !allChosen; }}
                            onChange={() => setEntrySelection(photos, !allChosen)}
                          />
                          Select all
                          <span className="tl-photo-count">
                            {chosen.length ? `${chosen.length} of ${photos.length} selected` : `${photos.length} photo${photos.length === 1 ? "" : "s"}`}
                          </span>
                        </label>
                        <div className="tl-photo-actions">
                          {anyChosenShown && (
                            <button
                              type="button"
                              className="tl-photo-btn"
                              disabled={busy}
                              onClick={() => changePhotoVisibility(item, photos, false)}
                            >
                              Hide from client
                            </button>
                          )}
                          <button
                            type="button"
                            className="tl-photo-btn tl-photo-btn-primary"
                            disabled={busy || !chosen.length || !anyChosenHidden}
                            title={!chosen.length ? "Select photos first" : !anyChosenHidden ? "Selected photos are already shown to the client" : ""}
                            onClick={() => changePhotoVisibility(item, photos, true)}
                          >
                            <FiEye /> {busy ? "Saving..." : `Show to client${chosen.length ? ` (${chosen.length})` : ""}`}
                          </button>
                        </div>
                      </div>
                    )}
                    {photoError?.entryId === item.id && (
                      <div className="tl-photo-error" role="alert">{photoError.text}</div>
                    )}
                    <div className="tl-photo-grid">
                      {photos.map((att) => {
                        const fileInfo = attachmentMap[att.id];
                        const failed = failedMap[att.id];
                        const isChosen = !!selected[att.id];
                        return (
                          <div key={att.id} className={`tl-photo${isChosen ? " is-selected" : ""}`}>
                            {fileInfo?.url ? (
                              <img
                                src={fileInfo.url}
                                alt={att.file_name || "Photo"}
                                className={canManage ? "is-pickable" : ""}
                                // Staff: clicking a photo ticks it; the expand button opens it.
                                onClick={() => (canManage ? toggleSelected(att.id) : openPreview(att))}
                              />
                            ) : failed ? (
                              <button
                                type="button"
                                className="tl-photo-missing"
                                title="Try again"
                                onClick={() => fetchAttachment(att).catch(() => {})}
                              >
                                <FiImage />
                                <span>Image not available</span>
                              </button>
                            ) : (
                              <div className="tl-photo-loading" aria-label="Loading photo" />
                            )}
                            {canManage && (
                              <input
                                type="checkbox"
                                className="tl-photo-check"
                                aria-label={`Select ${att.file_name || "photo"}`}
                                checked={isChosen}
                                onChange={() => toggleSelected(att.id)}
                              />
                            )}
                            {/* Preview always works; download is greyed out when the file is missing. */}
                            <div className="tl-photo-tools">
                              <button
                                type="button"
                                className="tl-photo-tool"
                                title="Preview"
                                aria-label="Preview"
                                onClick={() => openPreview(att)}
                              >
                                <FiMaximize2 />
                              </button>
                              <button
                                type="button"
                                className="tl-photo-tool"
                                title={failed ? "Image not available" : "Download"}
                                aria-label="Download"
                                disabled={failed}
                                onClick={() => handleDownload(att)}
                              >
                                <FiDownload />
                              </button>
                            </div>
                            {canManage && photoShownToClient(att, item) && (
                              <span className="tl-photo-client">Client</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {item.attachments?.some((att) => !isImage(att)) && (
                <div className="timeline-attachments">
                  {item.attachments.filter((att) => !isImage(att)).map((att) => {
                    const isAudio = (att.file_type || "").startsWith("audio/");
                    const fileInfo = attachmentMap[att.id];

                    if (isAudio) {
                      return (
                        <div key={att.id} className="attachment-audio">
                          {fileInfo?.url ? (
                            <audio controls src={fileInfo.url} />
                          ) : (
                            <button
                              type="button"
                              className="attachment-load-btn"
                              onClick={() => fetchAttachment(att)}
                            >
                              Load voice note
                            </button>
                          )}
                          <div className="attachment-file-row">
                            <div className="attachment-file-name">
                              {att.file_name || "Voice note"}
                            </div>
                            <div className="attachment-file-actions">
                              <button
                                type="button"
                                className="attachment-download-btn"
                                onClick={() => handleDownload(att)}
                              >
                                Download
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={att.id} className="attachment-file-row">
                        <div className="attachment-file-name">
                          {att.file_name || "Attachment"}
                        </div>
                        <div className="attachment-file-actions">
                          <button
                            type="button"
                            className="attachment-download-btn"
                            onClick={() => handleDownload(att)}
                          >
                            Download
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {photoConfirm && (() => {
        const n = photoConfirm.ids.length;
        const label = `${n} photo${n === 1 ? "" : "s"}`;
        return (
          <ConfirmDialog
            title={photoConfirm.show ? `Show ${label} to the client?` : `Hide ${label} from the client?`}
            message={
              photoConfirm.show
                ? entryShownToClient(photoConfirm.item)
                  ? "The client will see the selected photos on this job."
                  : "The client will see the selected photos, and this update's text will also become visible to them."
                : `The client may have already seen ${n === 1 ? "it" : "them"}.`
            }
            confirmText={photoConfirm.show ? "Show to client" : "Hide from client"}
            cancelText="Cancel"
            onAnswer={(yes) => {
              const ask = photoConfirm;
              setPhotoConfirm(null);
              if (yes) applyPhotoVisibility(ask);
            }}
          />
        );
      })()}

      {activeImage && (() => {
        const url = attachmentMap[activeImage.id]?.url;
        const missing = failedMap[activeImage.id];
        return (
          <div className="image-modal" onClick={() => setActiveImage(null)}>
            {url ? (
              <img src={url} className="image-modal-content" alt={activeImage.name} />
            ) : (
              <div className="tl-preview-empty" onClick={(e) => e.stopPropagation()}>
                <FiImage />
                <strong>{missing ? "Image not available" : "Loading photo..."}</strong>
                <span>{missing ? "The file for this photo could not be found in storage." : activeImage.name}</span>
                <button type="button" onClick={() => setActiveImage(null)}>Close</button>
              </div>
            )}
          </div>
        );
      })()}
    </>
  );
}
