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
import { API_BASE, apiFetch } from "../api";
import { formatDateTime } from "../utils/date";
import JobWorkHistory from "./JobWorkHistory";

// `visits` given (job page): two tabs - Work history (visit times + activity) and Booking edits.
// Not given (client updates page): the plain timeline, as before.
export default function JobTimeline({ history = [], visits = null }) {
  const tabbed = Array.isArray(visits);
  const [tab, setTab] = useState("work");
  const [activeImage, setActiveImage] = useState(null);
  const [attachmentMap, setAttachmentMap] = useState({});
  const attachmentUrlRef = useRef({});
  const token = localStorage.getItem("token");
  const role = localStorage.getItem("role");
  const [timeline, setTimeline] = useState([]);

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
      throw new Error("Failed to fetch attachment");
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    attachmentUrlRef.current[att.id] = url;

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

      for (const att of toLoad) {
        if (attachmentUrlRef.current[att.id]) continue;
        try {
          await fetchAttachment(att);
        } catch (err) {
          if (!cancelled) {
            console.error("Failed to load attachment", err);
          }
        }
      }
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

  // optimistic update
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

              {item.action === "BOOKING_EDITED" ? (
                // "Booking edited: BHK 3 BHK -> 2 BHK · price Rs. X -> Rs. Y" shown as one line per change.
                <ul className="timeline-message timeline-changes">
                  {String(item.message || "")
                    .replace(/^Booking edited:\s*/, "")
                    .split(" \u00B7 ")
                    .filter(Boolean)
                    .map((part, i) => (
                      <li key={i}>{part.replace(/\s->\s/g, " \u2192 ")}</li>
                    ))}
                </ul>
              ) : (
                <div className="timeline-message">
                  {readableMessage(item.message)}
                </div>
              )}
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

              {item.attachments?.length > 0 && (
                <div className="timeline-attachments">
                  {item.attachments.map((att) => {
                    const isAudio = (att.file_type || "").startsWith("audio/");
                    const fileInfo = attachmentMap[att.id];

                    if (att.type === "IMAGE") {
                      // Photo + its own Download button (the download fetches the file if not loaded yet).
                      return (
                        <div key={att.id} className="attachment-photo">
                          {fileInfo?.url ? (
                            <img
                              src={fileInfo.url}
                              alt={att.file_name}
                              className="attachment-thumb"
                              onClick={() => setActiveImage(fileInfo.url)}
                            />
                          ) : (
                            <button
                              type="button"
                              className="attachment-load-btn"
                              onClick={() => fetchAttachment(att)}
                            >
                              Load image
                            </button>
                          )}
                          <button
                            type="button"
                            className="attachment-download-btn"
                            onClick={() => handleDownload(att)}
                          >
                            Download
                          </button>
                        </div>
                      );
                    }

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

      {activeImage && (
        <div
          className="image-modal"
          onClick={() => setActiveImage(null)}
        >
          <img
            src={activeImage}
            className="image-modal-content"
            alt="Preview"
          />
        </div>
      )}
    </>
  );
}
