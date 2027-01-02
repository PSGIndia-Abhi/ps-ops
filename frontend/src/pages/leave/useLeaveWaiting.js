import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { isRequestDeskRole, leaveRequest } from "../feedback/leaves/leaveApi";
import { staffLeaveRequest } from "./staffLeaveApi";

// The number on the "Leave" menu link: leave waiting for my answer - my team's, plus (Service Coordinator /
// Operations Manager) technicians' and supervisors' at my level. Admin only views leave: no number.
const CHANGED = "leave-changed";

/** Tell the menu that leave was applied, answered or taken back. */
export const leaveChanged = () => window.dispatchEvent(new Event(CHANGED));

const count = (request) => request("/count").then((d) => Number(d?.pending) || 0).catch(() => 0);

export function useLeaveWaiting() {
  const { pathname } = useLocation();
  const role = localStorage.getItem("role")?.trim() || "";
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (!role || role === "admin") return undefined;
    let live = true;
    const load = () =>
      Promise.all([count(staffLeaveRequest), isRequestDeskRole(role) ? count(leaveRequest) : 0]).then(([a, b]) => live && setWaiting(a + b));
    load();
    const timer = setInterval(load, 60000);
    window.addEventListener(CHANGED, load);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener(CHANGED, load);
    };
  }, [role, pathname]);
  return waiting;
}
