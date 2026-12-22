import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiBell } from "react-icons/fi";
import { roleBasePath } from "../auth/roleBasePath";
import useNotifications from "../hooks/useNotifications";
import BrandLoader from "../components/BrandLoader";

function formatNotificationTime(value) {
  if (!value) return "";
  const date = new Date(value.replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return value;

  const diffMs = Date.now() - date.getTime();
  const diffMinutes = Math.floor(diffMs / 60000);

  if (diffMinutes < 1) return "Just now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;

  return date.toLocaleDateString();
}

function formatNotificationType(type) {
  if (!type) return "UPDATE";
  return String(type).replaceAll("_", " ");
}

function resolveNotificationPath(notification, role) {
  const basePath = roleBasePath(role);

  if (notification.entity_type === "invoice_import" && notification.entity_id) {
    return `/accountant/invoices/review?import=${notification.entity_id}`;
  }

  // A payment reminder that has come due opens that reminder.
  if (notification.entity_type === "payment_reminder" && notification.entity_id) {
    return `/accountant/follow-ups/${notification.entity_id}`;
  }

  // Customer Feedback: a ticket given to you, a call given to you, a form sent back, a call-back due.
  if (notification.entity_type === "feedback_ticket" && notification.entity_id) {
    return `/feedback-desk/tickets/${notification.entity_id}`;
  }
  // Client complaints worked in the Feedback Desk (feedback collector, service coordinator).
  if (notification.entity_type === "desk_complaint" && notification.entity_id) {
    return `/feedback-desk/complaints/${notification.entity_id}`;
  }
  if (notification.entity_type === "feedback_call" && notification.entity_id) {
    return `/feedback-desk/calls/${notification.entity_id}`;
  }

  // Billing: an SOS (received / sent back / reopened) opens that customer's SOS for that month;
  // older SOS notifications without the customer and month open the Monthly SOS list.
  if (notification.entity_type === "billing_sos") {
    const [companyId, month] = String(notification.entity_id || "").split(":");
    return companyId && /^\d{4}-\d{2}$/.test(month || "")
      ? `/billing/sos/${encodeURIComponent(companyId)}?month=${month}`
      : "/billing/sos";
  }
  // Billing late alert: the contract that is late.
  if (notification.entity_type === "billing_contract" && notification.entity_id) {
    return `/billing/contracts/${encodeURIComponent(notification.entity_id)}`;
  }
  // PO expiring: Purchase Orders.
  if (notification.entity_type === "customer_po") {
    return "/billing/pos";
  }
  // Older service-shortfall alert (Service Tracker, now Monthly SOS) for that month.
  if (notification.entity_type === "billing_service_tracker") {
    const month = String(notification.entity_id || "");
    return /^\d{4}-\d{2}$/.test(month) ? `/billing/sos?month=${month}` : "/billing/sos";
  }

  if (notification.entity_type === "job" && notification.entity_id) {
    return role === "client"
      ? `/client/jobs/${notification.entity_id}`
      : `${basePath}/jobs/${notification.entity_id}`;
  }

  if (notification.entity_type === "branch") {
    return role === "admin" || role === "branch_admin"
      ? "/admin/branches"
      : basePath;
  }

  if (notification.entity_type === "team") {
    if (role === "admin" || role === "branch_admin") return "/admin/team";
    if (role === "supervisor") return "/supervisor/team";
  }

  return basePath;
}

// iconOnly shows a bell instead of the word "Notifications".
export default function NotificationsMenu({ iconOnly = false }) {
  const navigate = useNavigate();
  const role = localStorage.getItem("role") || "";
  const menuRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [showUnreadOnly, setShowUnreadOnly] = useState(false);
  const {
    notifications,
    unreadCount,
    loading,
    refresh,
    markAsRead,
    markAllAsRead,
  } = useNotifications(8);

  useEffect(() => {
    function handleOutsideClick(event) {
      if (!menuRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
    };
  }, []);

  async function handleOpenToggle() {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) {
      await refresh({ unreadOnly: showUnreadOnly });
    }
  }

  async function handleNotificationClick(notification) {
    if (!notification.is_read) {
      await markAsRead(notification.id);
    }

    setOpen(false);
    navigate(resolveNotificationPath(notification, role));
  }

  async function handleMarkAll() {
    await markAllAsRead();
    await refresh({ unreadOnly: showUnreadOnly });
  }

  return (
    <div className="notifications-root" ref={menuRef}>
      <button
        type="button"
        className={`notifications-trigger${iconOnly ? " icon-only" : ""}`}
        onClick={handleOpenToggle}
        aria-label={iconOnly ? (unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications") : undefined}
      >
        {iconOnly ? <FiBell aria-hidden="true" /> : <span>Notifications</span>}
        {unreadCount > 0 && (
          <span className="notifications-badge">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <button
            type="button"
            className="notifications-backdrop"
            onClick={() => setOpen(false)}
            aria-label="Close notifications"
          />
          <div className="notifications-popover">
            <div className="notifications-header">
              <div>
                <div className="notifications-title">Notifications</div>
                <div className="notifications-subtitle">
                  {unreadCount > 0 ? `${unreadCount} unread` : "All caught up"}
                </div>
              </div>
              <button
                type="button"
                className="notifications-mark-all"
                onClick={handleMarkAll}
                disabled={unreadCount === 0}
              >
                Mark all read
              </button>
              <button
                type="button"
                className="notifications-mark-all"
                onClick={() => {
                  setShowUnreadOnly(true);
                  refresh({ unreadOnly: true });
                }}
              >
                Clear read
              </button>

            </div>

            {loading ? (
              <BrandLoader variant="compact" label="Loading notifications" />
            ) : notifications.length === 0 ? (
              <div className="notifications-empty">No notifications yet.</div>
            ) : (
              <div className="notifications-list">
                {notifications.map((notification) => (
                  <button
                    key={notification.id}
                    type="button"
                    className={`notifications-item 
  ${notification.is_read ? "" : "unread"} 
  ${notification.type === "JOB_APPROVAL_REQUEST" ? "approval-highlight" : ""}
`}
                    onClick={() => handleNotificationClick(notification)}
                  >
                    <div className="notifications-item-top">
                      <span className="notifications-item-type">
                        {formatNotificationType(notification.type)}
                      </span>
                      <span className="notifications-item-time">
                        {formatNotificationTime(notification.created_at)}
                      </span>
                    </div>
                    <div className="notifications-item-title">{notification.title}</div>
                    <div className="notifications-item-message">{notification.message}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
