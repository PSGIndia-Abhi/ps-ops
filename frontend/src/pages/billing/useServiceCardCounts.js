import { useCallback, useEffect, useState } from "react";
import { apiFetch, safeJson } from "../../api";

// Service cards on the Monthly SOS screens: the API base, a JSON helper and the per-row counts.
// The button and dialog are in ServiceCardDialog.jsx.

export const CARDS_API = "/api/service-cards";

export async function getJson(path, init) {
  const res = await apiFetch(path, init);
  if (!res) throw new Error("You need to log in again");
  const data = await safeJson(res);
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

/** The outlets (site ids) of one customer that have an approved card that month: a Set
 * (empty while loading or when it fails). For the per-outlet buttons on the SOS entry page. */
export function useApprovedOutlets(companyId, month) {
  const [approved, setApproved] = useState(() => new Set());
  useEffect(() => {
    let alive = true;
    if (!companyId || !month) return undefined;
    getJson(`${CARDS_API}/sos/${encodeURIComponent(companyId)}?month=${month}`)
      .then((data) => {
        if (!alive) return;
        setApproved(new Set((data.outlets || []).filter((o) => o.cards.some((c) => c.status === "APPROVED")).map((o) => o.site_id)));
      })
      .catch(() => alive && setApproved(new Set()));
    return () => {
      alive = false;
    };
  }, [companyId, month]);
  return approved;
}

/** "approved / outlets" for each SOS row ({ company_id, sos_month }); key `${company_id}|${month}`. */
export default function useServiceCardCounts(rows) {
  const [counts, setCounts] = useState({});
  const [tick, setTick] = useState(0);
  const wanted = JSON.stringify(
    Object.entries(
      (rows || []).reduce((acc, r) => {
        (acc[r.sos_month] ||= new Set()).add(r.company_id);
        return acc;
      }, {})
    ).map(([m, set]) => [m, [...set].sort()])
  );
  useEffect(() => {
    let alive = true;
    const groups = JSON.parse(wanted);
    Promise.all(
      groups.map(async ([month, ids]) => {
        const out = {};
        // In chunks, to keep the query string short.
        for (let i = 0; i < ids.length; i += 100) {
          const part = ids.slice(i, i + 100);
          const data = await getJson(`${CARDS_API}/sos?month=${month}&company_ids=${part.map(encodeURIComponent).join(",")}`);
          for (const [id, c] of Object.entries(data.counts || {})) out[`${id}|${month}`] = c;
        }
        return out;
      })
    )
      .then((parts) => alive && setCounts(Object.assign({}, ...parts)))
      .catch(() => alive && setCounts({}));
    return () => {
      alive = false;
    };
  }, [wanted, tick]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { counts, refresh };
}

