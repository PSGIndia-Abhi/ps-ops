import { useEffect, useState } from "react";
import { apiFetch, safeJson } from "../../api";

// Number of service cards waiting for approval, for the admin sidebar badge.
// Refreshes every minute, on page change, and when the Service Cards page approves / rejects / withdraws.
export default function useServiceCardCount(pathname, enabled) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    async function load() {
      try {
        const res = await apiFetch("/api/service-cards/admin/count");
        if (!res?.ok) return;
        const body = await safeJson(res);
        if (!cancelled) setCount(Number(body?.pending || 0));
      } catch {
        /* badge is optional; ignore */
      }
    }
    load();
    const timer = setInterval(load, 60000);
    window.addEventListener("service-cards-changed", load);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("service-cards-changed", load);
    };
  }, [pathname, enabled]);

  return enabled ? count : 0;
}
