import { useCallback, useEffect, useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { FiPlus, FiSend } from "react-icons/fi";
import { ApplyModal } from "../leave/StaffLeavePage";
import { staffLeaveRequest } from "../leave/staffLeaveApi";
import { FEEDBACK_HOME } from "./access";
import NumberRequests from "./NumberRequests";
import DepartmentRequests, { SendRequestModal } from "./DepartmentRequests";
import { LEAVE_PAGE_TAB } from "./leaves/leaveApi";
import { useFeedbackAccess } from "./feedbackContext";
import { PageHead, Toast } from "./ui";
import "./requests.css";

// Feedback Desk > Requests.
// Every login: "Send request" (top right) sends a request to a department; the "Department requests"
// card shows what was received (for my departments, to answer) and what I sent.
// Below it, the number requests (when they may see them). Leave is on the Leave page (pages/leave).

// Who may open the number requests (the Requests menu item's permissions, FeedbackLayout NAV).
// Requests to departments ("Send request" + the Department requests card): switched off for now.
// Set to true to bring them back (backend and table are in place).
export const DEPT_REQUESTS_ON = false;

const NUMBER_PERMS = ["FEEDBACK_COLLECT", "FEEDBACK_VIEW", "FEEDBACK_MANAGE", "FEEDBACK_ADMIN", "FEEDBACK_ISSUES", "FEEDBACK_SCHEDULE"];

export default function RequestsPage() {
  const { permissions = [], reloadRequestCounts } = useFeedbackAccess();
  const numbersAllowed = NUMBER_PERMS.some((p) => permissions.includes(p));
  const [sending, setSending] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [notice, setNotice] = useState("");
  const clearNotice = useCallback(() => setNotice(""), []);
  const navigate = useNavigate();
  const [params] = useSearchParams();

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

  // Leave used to be a tab here: an old link goes to the Leave page.
  if (params.get("section") === "leaves") return <Navigate replace to={LEAVE_PAGE_TAB} />;

  return (
    <div className="rq-page">
      <PageHead
        title="Requests"
        sub="Number requests."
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

      {DEPT_REQUESTS_ON && <DepartmentRequests reloadKey={reloadKey} alwaysShow={!numbersAllowed} onCounts={() => reloadRequestCounts?.()} />}

      {numbersAllowed && <NumberRequests embedded />}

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
