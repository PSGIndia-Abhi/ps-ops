import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FiPlus, FiSend } from "react-icons/fi";
import { ApplyModal } from "../leave/StaffLeavePage";
import { staffLeaveRequest } from "../leave/staffLeaveApi";
import { FEEDBACK_HOME } from "./access";
import NumberRequests from "./NumberRequests";
import LeaveList from "./leaves/LeaveList";
import DepartmentRequests, { SendRequestModal } from "./DepartmentRequests";
import { isRequestDeskRole, leaveRequest } from "./leaves/leaveApi";
import { listNumberRequests } from "./feedbackApi";
import { useFeedbackAccess } from "./feedbackContext";
import { PageHead, Toast } from "./ui";
import "./requests.css";

// Feedback Desk > Requests.
// Every login: "Send request" (top right) sends a request to a department; the "Department requests"
// card shows what was received (for my departments, to answer) and what I sent.
// Service Coordinator and Operations Manager: below it, the Leaves and Numbers tabs with their counts
// (leave waiting at their level; wrong-number requests waiting).
// Everyone else: below it, the number requests as before (when they may see them).

// Who may open the number requests (the Requests menu item's permissions, FeedbackLayout NAV).
// Requests to departments ("Send request" + the Department requests card): switched off for now.
// Set to true to bring them back (backend and table are in place).
export const DEPT_REQUESTS_ON = false;

const NUMBER_PERMS = ["FEEDBACK_COLLECT", "FEEDBACK_VIEW", "FEEDBACK_MANAGE", "FEEDBACK_ADMIN", "FEEDBACK_ISSUES", "FEEDBACK_SCHEDULE"];

export default function RequestsPage() {
  const { role, permissions = [], reloadRequestCounts } = useFeedbackAccess();
  const desk = isRequestDeskRole(localStorage.getItem("role"), role);
  const numbersAllowed = NUMBER_PERMS.some((p) => permissions.includes(p));
  const [sending, setSending] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [notice, setNotice] = useState("");
  const clearNotice = useCallback(() => setNotice(""), []);
  const navigate = useNavigate();

  // "Apply for leave": my own leave, to my reporting manager in the user hierarchy (pages/leave).
  const [leaveMe, setLeaveMe] = useState(null);
  const [applying, setApplying] = useState(false);
  useEffect(() => {
    let live = true;
    staffLeaveRequest("/me")
      .then((d) => live && setLeaveMe(d))
      .catch(() => live && setLeaveMe(null));
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="rq-page">
      <PageHead
        title="Requests"
        sub={desk ? "Leave requests and number requests." : "Number requests."}
        actions={
          <>
            {leaveMe && (
              <>
                <button
                  type="button"
                  className="fb-btn"
                  onClick={() => navigate(`${FEEDBACK_HOME}/leave?tab=mine`)}
                  title="Your own leave requests"
                >
                  My leave
                </button>
                <button
                  type="button"
                  className="fb-btn fb-btn-primary rq-send"
                  onClick={() => (leaveMe.can_apply ? setApplying(true) : setNotice(leaveMe.reason))}
                  title={leaveMe.can_apply ? `Goes to ${leaveMe.manager.name}` : leaveMe.reason}
                >
                  <FiPlus aria-hidden="true" /> Apply for leave
                </button>
              </>
            )}
            {DEPT_REQUESTS_ON && <button type="button" className="fb-btn fb-btn-primary rq-send" onClick={() => setSending(true)}>
            <FiSend aria-hidden="true" /> Send request
          </button>}
          </>
        }
      />
      <Toast notice={notice ? { text: notice } : null} onClose={clearNotice} />

      {DEPT_REQUESTS_ON && <DepartmentRequests reloadKey={reloadKey} alwaysShow={!desk && !numbersAllowed} onCounts={() => reloadRequestCounts?.()} />}

      {desk ? <DeskTabs numbersAllowed={numbersAllowed} /> : numbersAllowed ? <NumberRequests embedded /> : null}

      {applying && leaveMe?.manager && (
        <ApplyModal
          me={leaveMe}
          onClose={() => setApplying(false)}
          onSent={() => {
            setApplying(false);
            setNotice(`Leave request sent to ${leaveMe.manager.name}. See it under "My leave".`);
          }}
        />
      )}

      {sending && (
        <SendRequestModal
          onClose={() => setSending(false)}
          onSent={(r) => {
            setSending(false);
            setNotice(`Request sent to ${r.department.name}.`);
            setReloadKey((k) => k + 1);
          }}
        />
      )}
    </div>
  );
}

function DeskTabs({ numbersAllowed }) {
  const [params, setParams] = useSearchParams();
  const sections = [{ value: "leaves", label: "Leaves" }, ...(numbersAllowed ? [{ value: "numbers", label: "Numbers" }] : [])];
  const asked = params.get("section");
  const section = sections.some((s) => s.value === asked) ? asked : "leaves";

  // The numbers on the tabs: leave waiting at this user's level; number requests waiting.
  const [counts, setCounts] = useState({ leaves: null, numbers: null });
  useEffect(() => {
    let live = true;
    leaveRequest("/count")
      .then((d) => live && setCounts((c) => ({ ...c, leaves: Number(d?.pending) || 0 })))
      .catch(() => {});
    if (numbersAllowed) {
      listNumberRequests("OPEN")
        .then((d) => live && setCounts((c) => ({ ...c, numbers: Number(d?.counts?.OPEN) || 0 })))
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [section, numbersAllowed]);

  const pick = (value) => setParams(value === "leaves" ? {} : { section: value }, { replace: true });

  return (
    <>
      <div className="rq-tabs" role="tablist" aria-label="Request type">
        {sections.map((s) => {
          const n = counts[s.value];
          return (
            <button
              key={s.value}
              type="button"
              role="tab"
              aria-selected={section === s.value}
              className={`rq-tab ${section === s.value ? "is-on" : ""}`}
              onClick={() => pick(s.value)}
            >
              {s.label}
              {n !== null && <span className={`rq-count ${n > 0 ? "is-new" : ""}`}>{n}</span>}
            </button>
          );
        })}
      </div>
      {section === "leaves" && <LeaveList embedded />}
      {section === "numbers" && <NumberRequests embedded />}
    </>
  );
}
