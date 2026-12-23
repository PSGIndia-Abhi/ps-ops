import { FiCheck, FiX, FiClock, FiSlash } from "react-icons/fi";

// Service request status -> label / colour / icon. Shared by My Requests and the request detail page.
export const REQUEST_STATUS = {
  NEW: { label: "Waiting", tone: "amber", Icon: FiClock },
  ASSIGNED: { label: "Scheduled", tone: "green", Icon: FiCheck },
  REJECTED: { label: "Declined", tone: "red", Icon: FiX },
  CANCELLED: { label: "Cancelled", tone: "slate", Icon: FiSlash },
};
export const statusOf = (s) => REQUEST_STATUS[s] || { label: s, tone: "slate", Icon: FiClock };

export const SLOT_LABEL = { ANY: "Any time", MORNING: "Morning", AFTERNOON: "Afternoon", EVENING: "Evening" };

// Short reference shown to the client, e.g. "REQ-8F2A1C".
export const requestRef = (id) => `REQ-${String(id || "").replace(/-/g, "").slice(0, 6).toUpperCase()}`;
