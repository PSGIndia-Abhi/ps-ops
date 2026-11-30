import { useEffect, useState } from "react";
import { billingGet } from "./billingApi";

// Who may open the Billing area (/billing). Client-side only: the API checks the real permissions.
// Accounts Head / Accounts Executive bill customers; the Service Coordinator sets service plans.
export const BILLING_HOME = "/billing";
export const BILLING_ROLES = ["admin", "Accounts Head", "Accounts Executive", "Service Coordinator"];

export const canOpenBilling = (role) => BILLING_ROLES.includes(role);

/**
 * The signed-in user's billing permissions: { ready, permissions: [...], error, retry(), can(p) }.
 * `error` is set when the call itself failed (server down or starting, network): that is not
 * "no permissions", so the layout shows it with Try again instead of sending the user away.
 */
export function useBillingMe() {
  const [state, setState] = useState({ ready: false, permissions: [], error: "" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    billingGet("/me")
      .then((me) => live && setState({ ready: true, permissions: me?.permissions || [], error: "" }))
      .catch((err) => live && setState({ ready: true, permissions: [], error: err?.message || "Could not reach the server" }));
    return () => {
      live = false;
    };
  }, [attempt]);
  const retry = () => {
    setState({ ready: false, permissions: [], error: "" });
    setAttempt((n) => n + 1);
  };
  return { ...state, retry, can: (p) => state.permissions.includes(p) };
}
