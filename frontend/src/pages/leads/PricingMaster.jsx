// Pricing Master: what prices a commercial quotation. The server does the maths
// (utils/crmPricing.js); this page only keeps the numbers.
//   Segments             which services a segment (industry type) picks by default
//   Price Table          per service, the price of one visit for each sq ft range (columns shared
//                        by all services) and its plan (any Quotation Master plan): a quotation is
//                        price x the plan's services, billed as the plan is. "Try a price" shows it.
//   Manpower             the price of one dedicated manpower a month: with manpower on the lead the
//                        monthly bill is manpower x this, whatever the services
//   Hot / Warm / Cold    the days that make a lead Hot, Warm or Cold from its expected closing date
//   Sales Team Discounts each sales executive's own discount limit (%)
//   Site Types           Floor / Building / With garden - picked on the lead form, never printed
// Termite is hidden on this page for now (SHOW_TERMITE): its services and slabs are not shown, but
// their saved values are kept and quotations still price termite.
// Kept by the sales manager, MD, PA and admin. The quotation PDF is not changed by any of this.

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Navigate } from "react-router-dom";
import { FiCheck, FiEdit3, FiPlayCircle, FiX, FiGrid, FiHome, FiPercent, FiPlus, FiSave, FiSliders, FiSun, FiTag, FiTrash2, FiUsers } from "react-icons/fi";
import {
  MdAccountBalance, MdApartment, MdBusiness, MdComputer, MdConstruction, MdFactory, MdFastfood, MdHotel,
  MdLocalCafe, MdLocalHospital, MdPestControl, MdRestaurant, MdSchool, MdStorefront, MdWarehouse,
} from "react-icons/md";
import { GiAnt, GiBee, GiFly, GiGecko, GiInsectJaws, GiLongAntennaeBug, GiRat, GiSnake, GiSpiderAlt, GiSpottedBug, GiSpray } from "react-icons/gi";
import { FaMosquito } from "react-icons/fa6";
import { LEADS_HOME } from "./access";
import { money } from "./format";
import { calculatePricing, getPricingMaster, savePricingDiscountLimits, savePricingSegment, savePricingServiceRates, savePricingSettings, saveTemperatureDays } from "./leadsApi";
import { useToast } from "./hooks";
import { Alert, Badge, Button, Card, Empty, Modal, Note, SkeletonRows, Tabs } from "./ui";
import { useViewer } from "./viewer";

/* ------------------------------------------------------------ helpers */

/** Termite is hidden on this page for now; set to true to show it again. Saved values are kept either way. */
const SHOW_TERMITE = false;
/** Shown on this page? (A termite service is hidden while SHOW_TERMITE is off.) */
const visibleService = (s) => SHOW_TERMITE || !s.rate?.is_termite;

const clean = (text) => String(text ?? "").replace(/[^\d.]/g, "").slice(0, 12);
const cleanInt = (text) => String(text ?? "").replace(/\D/g, "").slice(0, 7);
/** Numbers as text for the inputs (null stays null); the server reads the text back as numbers. */
const asDraft = (value) =>
  Array.isArray(value) ? value.map(asDraft)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, asDraft(v)]))
  : typeof value === "number" ? String(value)
  : value;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** An icon for a segment, picked from words in its name (a general building when none match). */
const SEGMENT_ICONS = [
  [/qsr|fast ?food|quick/i, MdFastfood],
  [/restaurant|food|kitchen|dhaba|bar\b/i, MdRestaurant],
  [/cafe|coffee|bakery/i, MdLocalCafe],
  [/hotel|resort|lodge|guest/i, MdHotel],
  [/hospital|clinic|health|medical|pharma|lab/i, MdLocalHospital],
  [/apartment|residen|society|villa|flat|home/i, MdApartment],
  [/\bit\b|tech|software|office|corporate/i, MdComputer],
  [/builder|construct|real ?estate|site/i, MdConstruction],
  [/school|college|education|institut|universit/i, MdSchool],
  [/factory|industr|manufactur|plant/i, MdFactory],
  [/warehouse|godown|logistic|storage/i, MdWarehouse],
  [/retail|mall|shop|store|super ?market/i, MdStorefront],
  [/bank|finance|government|govt/i, MdAccountBalance],
];
/** An icon for a pest control service, picked from words in its name. */
const SERVICE_ICONS = [
  [/cockroach|roach/i, GiLongAntennaeBug],
  [/rodent|rat\b|mouse|mice/i, GiRat],
  [/bed ?bug/i, GiSpottedBug],
  [/mosquito/i, FaMosquito],
  [/bee|wasp|hornet/i, GiBee],
  [/snake/i, GiSnake],
  [/\bant/i, GiAnt],
  [/\bfly|flies/i, GiFly],
  [/lizard|gecko/i, GiGecko],
  [/termite/i, GiInsectJaws],
  [/spider/i, GiSpiderAlt],
  [/general|gpc|spray|fumigat|disinfect|sanit/i, GiSpray],
];
function ServiceIcon({ name }) {
  const Icon = SERVICE_ICONS.find(([re]) => re.test(name || ""))?.[1] || MdPestControl;
  return <Icon className="lm-seg-icon" aria-hidden="true" />;
}
function SegmentIcon({ name }) {
  const Icon = SEGMENT_ICONS.find(([re]) => re.test(name || ""))?.[1] || MdBusiness;
  return <Icon className="lm-seg-icon" aria-hidden="true" />;
}

/** "Weekly Once (4x)", "AMC - 3 Services / Year (3x)", "Two Services" (no number: typed on the quotation). */
const planLabel = (p) => (p.visits ? `${p.name} (${p.visits}x)` : p.name);

/** A small number box with a unit before or after it. */
function Num({ value, onChange, unit, before, label, int = false, width = 130, placeholder = "0" }) {
  return (
    <span className={`lm-qs-unit lm-pm-num${value === "" || value === null || value === undefined ? " empty" : ""}`} style={{ width, maxWidth: "100%" }}>
      {before && <em className="pre">{before === "Rs." ? "\u20B9" : before}</em>}
      <input
        inputMode={int ? "numeric" : "decimal"}
        value={value ?? ""}
        placeholder={placeholder}
        onChange={(e) => onChange(int ? cleanInt(e.target.value) : clean(e.target.value))}
        aria-label={label}
      />
      {unit && <em>{unit}</em>}
    </span>
  );
}

/** One labelled setting in a list: the words on the left, the box on the right. */
function Row({ label, hint, children }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "12px 0", borderBottom: "1px solid var(--lm-line, #eef0f3)", flexWrap: "wrap" }}>
      <div style={{ minWidth: 0, flex: "1 1 260px" }}>
        <div style={{ fontWeight: 600 }}>{label}</div>
        {hint && <div className="lm-hint">{hint}</div>}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>{children}</div>
    </div>
  );
}

/** Save / Discard buttons for a card. */
function SaveBar({ dirty, busy, onSave, onDiscard, count }) {
  return (
    <span style={{ display: "flex", gap: 8 }}>
      {dirty && <Button variant="ghost" onClick={onDiscard}>Discard</Button>}
      <Button icon={<FiSave />} busy={busy} disabled={!dirty} onClick={onSave}>
        {dirty ? (count ? `Save ${count} change${count > 1 ? "s" : ""}` : "Save changes") : "Saved"}
      </Button>
    </span>
  );
}

/**
 * The settings being edited (Manpower and Site Types change them; each
 * tab saves the whole card). Returns [draft, set(path, value), helpers].
 */
function useSettingsDraft(settings, reload) {
  const toast = useToast();
  const saved = useMemo(() => asDraft(settings), [settings]);
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(saved), [saved]);

  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  // A list the server did not send (an older server) counts as empty.
  const setItem = (key, i, field, value) => setDraft((d) => ({ ...d, [key]: (d[key] || []).map((x, j) => (j === i ? { ...x, [field]: value } : x)) }));
  const add = (key, item) => setDraft((d) => ({ ...d, [key]: [...(d[key] || []), item] }));
  const remove = (key, i) => setDraft((d) => ({ ...d, [key]: (d[key] || []).filter((_, j) => j !== i) }));
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      await savePricingSettings(draft);
      // The fresh data first, so the button shows Saved (disabled) as the message appears.
      await reload();
      toast("Pricing Master saved");
    } catch (err) {
      toast(err.message || "Could not save the Pricing Master.", true);
    } finally {
      setBusy(false);
    }
  }
  return { draft, set, setItem, add, remove, save, busy, dirty: !same(draft, saved), discard: () => setDraft(saved) };
}

/* ------------------------------------------------------------ service rates */

/** "Up to 1,000 sq ft" / "1,001 - 5,000 sq ft" / "Above 50,000 sq ft" (the server's labels). */
const inr = (n) => Number(n).toLocaleString("en-IN");
function columnLabel(i, cols) {
  const n = cols.map(Number);
  if (i >= n.length) return `Above ${inr(n[n.length - 1] || 0)} sq ft`;
  return i === 0 ? `Up to ${inr(n[0] || 0)} sq ft` : `${inr((n[i - 1] || 0) + 1)} - ${inr(n[i] || 0)} sq ft`;
}

/**
 * The sq ft price table: one row per service, one column per sq ft range, each cell = the price of
 * one visit. A quotation takes the cell of the column its area falls in. The columns are shared by
 * every service; changing them and the prices is one save.
 * One table per site type (tabs): the first site type's is the full table; on the others a box
 * left empty uses the first's price (shown faded), so only the prices that differ are typed.
 */
function ServiceRatesTab({ data, reload }) {
  const toast = useToast();
  // An older backend sends no columns or tables: start from the usual columns, empty prices.
  const savedCols = useMemo(() => (data.settings.price_columns || [1000, 5000, 10000, 20000, 50000]).map(String), [data.settings.price_columns]);
  const siteTypes = useMemo(() => data.settings.site_types || [], [data.settings.site_types]);
  const otherSites = useMemo(() => siteTypes.slice(1), [siteTypes]);
  const saved = useMemo(
    () =>
      Object.fromEntries(
        data.services.map((s) => {
          const empty = Array(savedCols.length + 1).fill("");
          const full = s.rate && !s.rate.is_termite && s.rate.slab_prices?.length === savedCols.length + 1;
          // The other site types' own prices ("" = as the first site type).
          const site = Object.fromEntries(
            otherSites.map((t) => {
              const own = full ? s.rate.site_prices?.[t.code] : null;
              return [t.code, Array.isArray(own) && own.length === empty.length ? own.map((p) => (p === null ? "" : String(p))) : empty];
            }),
          );
          return [s.id, { prices: full ? s.rate.slab_prices.map(String) : empty, plan: s.rate?.plan_id || "", site }];
        }),
      ),
    [data.services, savedCols, otherSites],
  );
  // Which site type's table is shown (the first = the full table).
  const [siteTab, setSiteTab] = useState("");
  const shownSite = otherSites.find((t) => t.code === siteTab) ? siteTab : "";
  const [cols, setCols] = useState(savedCols);
  const [cells, setCells] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setCols(savedCols), [savedCols]);
  useEffect(() => setCells(saved), [saved]);

  const rows = data.services.filter((s) => !s.rate?.is_termite);
  const colsChanged = !same(cols, savedCols);
  const changed = rows.filter((s) => !same(saved[s.id], cells[s.id])).length;
  const plans = data.plans || [];
  // A row's plan until one is picked: Weekly Once, else the first plan.
  const startPlan = (plans.find((p) => /weekly once/i.test(p.name)) || plans[0])?.id || "";
  const setPlan = (id, v) => setCells((c) => ({ ...c, [id]: { ...c[id], plan: v } }));
  const dirty = colsChanged || changed > 0;

  const setPrice = (id, i, v) =>
    setCells((c) => {
      const r = c[id];
      if (shownSite) return { ...c, [id]: { ...r, site: { ...r.site, [shownSite]: r.site[shownSite].map((p, j) => (j === i ? v : p)) } } };
      return { ...c, [id]: { ...r, plan: r.plan || startPlan, prices: r.prices.map((p, j) => (j === i ? v : p)) } };
    });
  // Each site type's table, for the columns: a new or removed column changes them all.
  const everyTable = (r, fn) => ({ ...r, prices: fn(r.prices), site: Object.fromEntries(Object.entries(r.site).map(([k, a]) => [k, fn(a)])) });
  // A new column goes after the last one ("above" stays last); its prices start empty.
  const addColumn = () => {
    const last = Number(cols[cols.length - 1]) || 0;
    setCols((c) => [...c, String(last ? last * 2 : 1000)]);
    setCells((c) => Object.fromEntries(Object.entries(c).map(([id, r]) => [id, everyTable(r, (a) => [...a.slice(0, -1), "", a[a.length - 1]])])));
  };
  // Removing a column joins its range to the next column (which keeps its price).
  const removeColumn = (i) => {
    setCols((c) => c.filter((_, j) => j !== i));
    setCells((c) => Object.fromEntries(Object.entries(c).map(([id, r]) => [id, everyTable(r, (a) => a.filter((_, j) => j !== i))])));
  };

  async function save() {
    if (busy || !dirty) return;
    const n = cols.map(Number);
    if (n.some((v, i) => !(v > 0) || (i > 0 && v <= n[i - 1]))) return toast("Each sq ft column must be bigger than the one before it.", true);
    const filled = (r) => r.prices.filter((p) => Number(p) > 0).length;
    const half = rows.find((s) => filled(cells[s.id]) > 0 && filled(cells[s.id]) < cells[s.id].prices.length);
    if (half) return toast(`Fill every sq ft column for ${half.name}, or clear the whole row.`, true);
    const noPlan = rows.find((s) => filled(cells[s.id]) > 0 && !cells[s.id].plan);
    if (noPlan) return toast(`Choose the plan for ${noPlan.name}.`, true);
    // A site type's own prices need the first site type's row (its empty boxes use those).
    for (const t of otherSites) {
      const orphan = rows.find((s) => !filled(cells[s.id]) && cells[s.id].site[t.code].some((p) => Number(p) > 0));
      if (orphan) return toast(`${orphan.name}: fill its ${siteTypes[0]?.name || "first"} prices first - ${t.name} uses them for any empty box.`, true);
    }
    setBusy(true);
    try {
      const payload = data.services.flatMap((s) => {
        // Termite keeps its own pricing (slabs); it has no sq ft table or plan.
        if (s.rate?.is_termite) return [{ service_id: s.id, is_termite: true, slab_prices: null, plan_id: null }];
        const r = cells[s.id];
        if (!filled(r)) return [];
        const sitePrices = Object.fromEntries(
          Object.entries(r.site)
            .filter(([, a]) => a.some((p) => Number(p) > 0))
            .map(([k, a]) => [k, a.map((p) => (Number(p) > 0 ? Number(p) : null))]),
        );
        return [{ service_id: s.id, is_termite: false, slab_prices: r.prices.map(Number), site_prices: sitePrices, plan_id: r.plan }];
      });
      await savePricingServiceRates(payload, colsChanged ? n : undefined);
      // The fresh data first, so the button shows Saved (disabled) as the message appears.
      await reload();
      toast("Price table saved");
    } catch (err) {
      toast(err.message || "Could not save the price table.", true);
    } finally {
      setBusy(false);
    }
  }

  const [trying, setTrying] = useState(false);
  const plain = { textTransform: "none", letterSpacing: 0, fontWeight: 400 };
  return (
    <>
      <Card
        title="Price per visit, by sq ft"
        action={
          <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Button variant="ghost" icon={<FiPlayCircle />} onClick={() => setTrying(true)}>Try a price</Button>
            <Button variant="ghost" icon={<FiPlus />} onClick={addColumn} disabled={cols.length >= 12}>Add column</Button>
            <SaveBar dirty={dirty} count={changed || undefined} busy={busy} onSave={save} onDiscard={() => (setCols(savedCols), setCells(saved))} />
          </span>
        }
        index={1}
        flush
        className="lm-detail"
      >
        <div style={{ height: 14 }} />
        {/* One table per site type: the first is the full one, the others only where they differ. */}
        {otherSites.length > 0 && rows.length > 0 && (
          <div className="lm-site-tabs" role="tablist" aria-label="Site type">
            {siteTypes.map((t, i) => {
              const code = i === 0 ? "" : t.code;
              const on = code === shownSite;
              const own = i === 0 ? null : rows.filter((s) => cells[s.id]?.site[t.code]?.some((p) => Number(p) > 0)).length;
              return (
                <button key={t.code} type="button" role="tab" aria-selected={on} className={`lm-seg-chip${on ? " on" : ""}`} onClick={() => setSiteTab(code)}>
                  <FiHome className="lm-seg-icon" aria-hidden="true" />
                  {t.name}
                  <span className={`lm-seg-count${i > 0 && !own ? " zero" : ""}`}>{i === 0 ? "Base" : own ? `${own} own` : "Same"}</span>
                </button>
              );
            })}
          </div>
        )}
        {shownSite && rows.length > 0 && (
          <div className="lm-hint lm-site-hint">
            Type only the prices that differ for {otherSites.find((t) => t.code === shownSite)?.name}. An empty box uses the {siteTypes[0]?.name} price (shown faded).
          </div>
        )}
        {!rows.length ? (
          <Empty title="No services yet" text="Add services in Quotation Master first." />
        ) : (
          <div className="lm-table-wrap">
            <table className="lm-table lm-price-grid" style={{ tableLayout: "fixed", minWidth: 230 + 190 + (cols.length + 1) * 150 }}>
              <colgroup>
                <col style={{ width: 230 }} />
                <col style={{ width: 190 }} />
                {[...cols, null].map((_, i) => <col key={i} />)}
              </colgroup>
              <thead>
                <tr>
                  <th style={{ verticalAlign: "bottom" }}>Service</th>
                  <th style={{ verticalAlign: "bottom" }}>Plan</th>
                  {[...cols, null].map((c, i) => (
                    <th key={i} style={{ verticalAlign: "top" }}>
                      <div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", marginBottom: 8 }} title={columnLabel(i, cols)}>{columnLabel(i, cols)}</div>
                      {c === null ? (
                        <div className="lm-hint" style={{ ...plain, height: 44, display: "flex", alignItems: "center" }}>and bigger</div>
                      ) : (
                        <div style={{ ...plain, display: "flex", gap: 4, alignItems: "center" }}>
                          <Num int unit="sq ft" value={c} onChange={(v) => setCols((all) => all.map((x, j) => (j === i ? v : x)))} label={`Column ${i + 1} ends at`} width="100%" />
                          {cols.length > 1 && <Button size="sm" variant="ghost" icon={<FiTrash2 />} onClick={() => removeColumn(i)} aria-label={`Remove column ${columnLabel(i, cols)}`} />}
                        </div>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((s, i) => {
                  const r = cells[s.id];
                  const rowDirty = !same(saved[s.id], r);
                  const hasPrice = r.prices.some((p) => Number(p) > 0);
                  const shown = shownSite ? r.site[shownSite] : r.prices;
                  return (
                    <tr key={s.id} style={{ "--i": i, cursor: "default", opacity: s.is_active ? 1 : 0.6, background: rowDirty ? "#fffbea" : undefined }}>
                      <td>
                        <strong>{s.name}</strong>
                        {!s.is_active && <div className="lm-hint">Inactive</div>}
                      </td>
                      <td>
                        <select
                          className={`lm-select lm-plan-pick${hasPrice && !r.plan ? " bad" : ""}`}
                          value={r.plan}
                          disabled={!!shownSite}
                          title={shownSite ? "The plan is the same for every site type" : undefined}
                          onChange={(e) => setPlan(s.id, e.target.value)}
                          aria-label={`${s.name} plan`}
                        >
                          <option value="">Select plan</option>
                          {plans.map((p) => <option key={p.id} value={p.id}>{planLabel(p)}</option>)}
                        </select>
                      </td>
                      {shown.map((p, j) => (
                        <td key={j}>
                          <Num
                            before="Rs."
                            value={p}
                            onChange={(v) => setPrice(s.id, j, v)}
                            label={`${s.name} ${columnLabel(j, cols)}${shownSite ? ` ${otherSites.find((t) => t.code === shownSite)?.name}` : ""}`}
                            width="100%"
                            placeholder={shownSite && Number(r.prices[j]) > 0 ? inr(r.prices[j]) : "-"}
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div style={{ height: 10 }} />
      </Card>
      {trying && <TryPrice data={data} onClose={() => setTrying(false)} />}
    </>
  );
}

/* ------------------------------------------------------------ try a price */

/** Pick a service and type the sq ft: shows the price a quotation would get on its plan (same server maths). */
function TryPrice({ data, onClose }) {
  const [closing, setClosing] = useState(false);
  const close = useCallback(() => {
    setClosing(true);
    setTimeout(onClose, 180);
  }, [onClose]);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  const priced = data.services.filter((s) => s.rate && s.is_active && visibleService(s));
  const [serviceId, setServiceId] = useState(priced[0]?.id || "");
  const [area, setArea] = useState("5000");
  const siteTypes = data.settings.site_types || [];
  const [siteType, setSiteType] = useState(siteTypes[0]?.code || "");
  const plans = data.plans || [];
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const service = priced.find((s) => s.id === serviceId);
  const termite = !!service?.rate?.is_termite;
  const plan = plans.find((p) => p.id === service?.rate?.plan_id);
  const visits = plan?.visits || 1;
  const billing = termite ? "ONE_TIME" : plan?.billing || "MONTHLY";

  const ready = !!serviceId && Number(area) > 0;

  useEffect(() => {
    if (!ready) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      calculatePricing({ technicians: 0, discount_pct: 0, site_type: siteType || undefined, lines: [{ service_id: serviceId, area: Number(area), visits: termite ? 1 : visits, billing }] })
        .then((r) => alive && (setResult(r), setError("")))
        .catch((err) => alive && (setResult(null), setError(err.message || "Could not work out the price.")));
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [ready, serviceId, area, visits, billing, termite, siteType]);

  const line = ready ? result?.lines?.[0] : null;
  const box = { background: "#f7f9fc", border: "1px solid #e6ebf2", borderRadius: 12, padding: "12px 14px" };
  const grid = { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 14 };
  const big = { fontSize: 19, fontWeight: 700, marginTop: 2 };

  return createPortal(
    <div className={`lm-alert-shade${closing ? " closing" : ""}`} onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="lm-alert lm-try-pop" role="dialog" aria-modal="true" aria-label="Try a price">
      <div className="lm-try-head">
        <span className="lm-try-icon"><FiPlayCircle /></span>
        <h3>Try a price</h3>
        <button type="button" className="lm-x" onClick={close} aria-label="Close"><FiX /></button>
      </div>
      {!priced.length ? (
        <Empty title="No prices yet" text="Fill the Price Table first." />
      ) : (
      <>
      <div style={{ ...grid, alignItems: "end" }}>
        <label className="lm-field">
          <span className="lm-label">Service</span>
          <select className="lm-input" value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
            {priced.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="lm-field">
          <span className="lm-label">Area</span>
          <Num int unit="sq ft" value={area} onChange={setArea} label="Area to try" width="100%" />
        </label>
        {siteTypes.length > 1 && !termite && (
          <label className="lm-field">
            <span className="lm-label">Site type</span>
            <select className="lm-input" value={siteType} onChange={(e) => setSiteType(e.target.value)}>
              {siteTypes.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
            </select>
          </label>
        )}
        {!termite && (
          <label className="lm-field">
            <span className="lm-label">Plan</span>
            <span className="lm-input" style={{ display: "flex", alignItems: "center", background: "#f7f9fc" }}>{plan ? planLabel(plan) : "Monthly Once (1x)"}</span>
          </label>
        )}
      </div>
      {ready && error && <div style={{ marginTop: 12 }}><Note>{error}</Note></div>}
      {line && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10, marginTop: 20 }}>
          {termite ? (
            <div style={{ ...box, gridColumn: "1 / -1" }}><div className="lm-hint">One-time price</div><div style={big}>{money(result.termite?.price ?? line.price)}</div></div>
          ) : (
            <>
              <div style={box}><div className="lm-hint">Per visit</div><div style={big}>{money(line.price_per_visit)}</div></div>
              <div style={{ ...box, background: "var(--lm-primary-soft)", borderColor: "#c7d7fe" }}><div className="lm-hint">{{ MONTHLY: "A month", YEARLY: "A year", ONE_TIME: "One-time" }[line.billing] || "A month"}</div><div style={{ ...big, color: "var(--lm-primary)" }}>{money(line.price)}</div></div>
              <div style={box}><div className="lm-hint">With GST</div><div style={big}>{money(Math.round(line.price * (1 + (Number(data.settings.gst_pct) || 0) / 100) * 100) / 100)}</div></div>
            </>
          )}
        </div>
      )}
      </>
      )}
      </div>
    </div>,
    document.querySelector(".lm-root") || document.body,
  );
}

/* ------------------------------------------------------------ segments */

function SegmentsTab({ data, reload }) {
  const toast = useToast();
  // A segment switched off in Industry Types is not offered on the lead form, so not shown here.
  const segments = data.segments.filter((s) => s.is_active);
  const [segId, setSegId] = useState(segments[0]?.id || "");
  const segment = segments.find((s) => s.id === segId);
  const [askSwitch, setAskSwitch] = useState(""); // the segment to open after "discard changes?"
  const saved = useMemo(() => (segment ? segment.services.map((x) => ({ service_id: x.service_id })) : []), [segment]);
  const [picked, setPicked] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setPicked(saved), [saved]);

  const dirty = !same(saved, picked);
  const byId = new Map(picked.map((p) => [p.service_id, p]));
  const toggle = (id) =>
    setPicked((list) => (list.some((p) => p.service_id === id) ? list.filter((p) => p.service_id !== id) : [...list, { service_id: id }]));

  async function save() {
    if (busy || !dirty) return;
    setBusy(true);
    try {
      await savePricingSegment(segId, picked.map((p) => ({ service_id: p.service_id })));
      // The fresh data first, so the button shows Saved (disabled) as the message appears.
      await reload();
      toast(`${segment.name}: services saved`);
    } catch (err) {
      toast(err.message || "Could not save the segment.", true);
    } finally {
      setBusy(false);
    }
  }

  if (!segments.length) {
    return (
      <Card index={1} className="lm-detail">
        <Empty title="No segments yet" text="Add industry types in Master > Industry Types first." />
      </Card>
    );
  }
  return (
    <Card
      title="Segments → Services"
      action={<SaveBar dirty={dirty} busy={busy} onSave={save} onDiscard={() => setPicked(saved)} />}
      index={1}
      className="lm-detail"
    >
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 22 }}>
        {segments.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`lm-seg-chip${s.id === segId ? " on" : ""}`}
            style={{ opacity: s.is_active ? 1 : 0.6 }}
            onClick={() => (dirty && s.id !== segId ? setAskSwitch(s.id) : setSegId(s.id))}
          >
            <SegmentIcon name={s.name} />
            <span>{s.name}</span>
            <span className={`lm-seg-count${s.services.length ? "" : " zero"}`}>{s.services.length}</span>
          </button>
        ))}
      </div>
      <div className="lm-pick-panel">
      <div className="lm-pick-head">
        Services for <strong>{segment?.name}</strong>
        <span className="lm-seg-count">{picked.length} picked</span>
      </div>
      <div className="lm-pick-grid">
        {data.services.filter((s) => (s.is_active || byId.has(s.id)) && visibleService(s)).map((s) => {
          const on = !!byId.get(s.id);
          return (
            <button key={s.id} type="button" className={`lm-pick${on ? " on" : ""}`} aria-pressed={on} onClick={() => toggle(s.id)}>
              <ServiceIcon name={s.name} />
              <span className="lm-pick-text">
                <span className="lm-pick-name">{s.name}</span>
                {!s.rate && <span className="lm-pick-note">No price yet</span>}
              </span>
              <span className="lm-pick-tick" aria-hidden="true">{on && <FiCheck />}</span>
            </button>
          );
        })}
      </div>
      </div>
      {!!askSwitch && (
        <Alert
          tone="warn"
          title="Discard unsaved changes?"
          onClose={() => setAskSwitch("")}
          actions={(close) => (
            <>
              <Button variant="ghost" onClick={close}>Keep editing</Button>
              <Button
                onClick={() => {
                  setSegId(askSwitch);
                  close();
                }}
              >
                Discard
              </Button>
            </>
          )}
        >
          The services you changed for {segment?.name} are not saved yet.
        </Alert>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------ manpower */

/** The price of one dedicated manpower a month: with manpower the monthly bill is manpower x this. */
function ManpowerTab({ data, reload }) {
  const s = useSettingsDraft(data.settings, reload);
  if (data.settings.manpower_month === undefined) {
    return (
      <Card index={1} className="lm-detail">
        <Empty title="Server needs an update" text="The backend running now is older than this screen. Restart it with the new code to set the manpower price." icon={<FiSliders />} />
      </Card>
    );
  }
  const n = Number(s.draft.manpower_month) || 0;
  return (
    <Card title="Manpower" action={<SaveBar dirty={s.dirty} busy={s.busy} onSave={s.save} onDiscard={s.discard} />} index={1} className="lm-detail">
      <Row label="1 manpower a month" hint={n ? `With manpower, every service is in this price: 2 manpower = ${money(n * 2)} a month.` : undefined}>
        <Num before="Rs." value={s.draft.manpower_month} onChange={(v) => s.set("manpower_month", v)} label="Price of one manpower a month" width={190} />
      </Row>
    </Card>
  );
}

/* ------------------------------------------------------------ hot / warm / cold */

function TemperatureTab({ data, reload }) {
  const toast = useToast();
  const saved = useMemo(() => asDraft(data.temperature || {}), [data.temperature]);
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(saved), [saved]);
  if (!data.temperature) {
    return (
      <Card index={1} className="lm-detail">
        <Empty title="Server needs an update" text="The backend running now is older than this screen. Restart it with the new code to set these days." icon={<FiSliders />} />
      </Card>
    );
  }
  const hot = Number(draft.hot_days) || 0;
  const warm = Number(draft.cold_days) || 0; // the last Warm day: after it the lead is Cold

  async function save() {
    if (busy) return;
    if (hot < 1) return toast("Enter the Hot days.", true);
    if (warm <= hot) return toast("The Warm days must be more than the Hot days.", true);
    if (warm > 365) return toast("The Warm days can be up to 365.", true);
    setBusy(true);
    try {
      await saveTemperatureDays({ hot_days: hot, cold_days: warm });
      await reload();
      toast("Hot / Warm / Cold days saved");
    } catch (err) {
      toast(err.message || "Could not save the days.", true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Hot / Warm / Cold"
      sub="Worked out from the expected closing date on the lead form. A change applies to every open lead."
      action={<SaveBar dirty={!same(saved, draft)} busy={busy} onSave={save} onDiscard={() => setDraft(saved)} />}
      index={1}
      className="lm-detail"
    >
      <Row label="Hot" hint={`Closing within ${hot || "-"} days. Not converted, it turns Warm after ${hot || "-"} days.`}>
        <Num int unit="days" value={draft.hot_days} onChange={(v) => setDraft((d) => ({ ...d, hot_days: v }))} label="Hot days" />
      </Row>
      <Row label="Warm" hint={`Closing in ${hot + 1} to ${warm || "-"} days. Not converted, it turns Cold after ${warm || "-"} days.`}>
        <Num int unit="days" value={draft.cold_days} onChange={(v) => setDraft((d) => ({ ...d, cold_days: v }))} label="Warm days" />
      </Row>
      <Row label="Cold" hint="Closing later than the Warm days. No quotation until a nearer closing date is given.">
        <strong style={{ width: 130 }}>{warm ? `After ${warm} days` : "-"}</strong>
      </Row>
    </Card>
  );
}

/* ------------------------------------------------------------ termite (hidden while SHOW_TERMITE is off) */

function TermiteTab({ data, reload }) {
  const s = useSettingsDraft(data.settings, reload);
  const d = s.draft;
  return (
    <Card title="Termite" sub="One-time price = the whole area x one rate, picked by the area." action={<SaveBar dirty={s.dirty} busy={s.busy} onSave={s.save} onDiscard={s.discard} />} index={1} className="lm-detail">
      <div className="lm-table-wrap">
        <table className="lm-table">
          <thead>
            <tr><th style={{ width: 220 }}>Area above</th><th style={{ width: 200 }}>Rate per sq ft</th><th /><th style={{ width: 50 }} aria-label="Remove" /></tr>
          </thead>
          <tbody>
            {d.termite_slabs.map((t, i) => (
              <tr key={i} style={{ cursor: "default" }}>
                <td>{i === 0 ? <strong>0 sq ft (from the start)</strong> : <Num int unit="sq ft" value={t.above} onChange={(v) => s.setItem("termite_slabs", i, "above", v)} label={`Slab ${i + 1} area above`} width={190} />}</td>
                <td><Num before="Rs." value={t.rate} onChange={(v) => s.setItem("termite_slabs", i, "rate", v)} label={`Slab ${i + 1} rate`} width={150} /></td>
                <td className="lm-hint">{d.termite_slabs[i + 1] ? `up to ${Number(d.termite_slabs[i + 1].above || 0).toLocaleString("en-IN")} sq ft` : "and above"}</td>
                <td>{i > 0 && <Button size="sm" variant="ghost" icon={<FiTrash2 />} onClick={() => s.remove("termite_slabs", i)} aria-label="Remove slab" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ marginTop: 8 }}>
        <Button size="sm" variant="ghost" icon={<FiPlus />} onClick={() => s.add("termite_slabs", { above: "", rate: "" })}>Add slab</Button>
      </div>
      <Row label="Termite minimum bill" hint="Plus GST.">
        <Num before="Rs." value={d.termite_min_bill} onChange={(v) => s.set("termite_min_bill", v)} label="Termite minimum bill" width={170} />
      </Row>
    </Card>
  );
}

/* ------------------------------------------------------------ site types */

function SiteTypesTab({ data, reload }) {
  const s = useSettingsDraft(data.settings, reload);
  const list = s.draft.site_types || [];
  // Which site type's services are shown (by position, so a new unnamed one can be picked too).
  const [at, setAt] = useState(0);
  const i = Math.min(at, list.length - 1);
  const current = list[i];
  const picked = current?.services || [];
  const toggle = (id) => s.setItem("site_types", i, "services", picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const offered = data.services.filter((x) => (x.is_active || picked.includes(x.id)) && visibleService(x));
  return (
    <>
      <Card
        title="Site Types"
        sub="Picked on the lead form before the services. Each type has its own Price Table and ticks its own services."
        action={<SaveBar dirty={s.dirty} busy={s.busy} onSave={s.save} onDiscard={s.discard} />}
        index={1}
        className="lm-detail"
      >
        {list.map((t, j) => (
          <div key={t.code || `new-${j}`} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
            <input className="lm-input" style={{ height: 40, maxWidth: 360 }} value={t.name} maxLength={40} onChange={(e) => s.setItem("site_types", j, "name", e.target.value)} placeholder="e.g. Building" aria-label={`Site type ${j + 1}`} />
            {list.length > 1 && (
              <Button
                size="sm"
                variant="ghost"
                icon={<FiTrash2 />}
                onClick={() => {
                  s.remove("site_types", j);
                  if (at >= j && at > 0) setAt(at - 1);
                }}
                aria-label={`Remove ${t.name}`}
              />
            )}
          </div>
        ))}
        <Button size="sm" variant="ghost" icon={<FiPlus />} onClick={() => s.add("site_types", { name: "", services: [] })}>Add site type</Button>
      </Card>

      {/* Like Segments: the services a site type ticks on the lead form (added to the segment's). */}
      {!!current && (
        <Card title="Site Types → Services" action={<SaveBar dirty={s.dirty} busy={s.busy} onSave={s.save} onDiscard={s.discard} />} index={2} className="lm-detail">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 22 }}>
            {list.map((t, j) => (
              <button key={t.code || `new-${j}`} type="button" className={`lm-seg-chip${j === i ? " on" : ""}`} onClick={() => setAt(j)}>
                <FiHome className="lm-seg-icon" aria-hidden="true" />
                <span>{t.name || `Site type ${j + 1}`}</span>
                <span className={`lm-seg-count${(t.services || []).length ? "" : " zero"}`}>{(t.services || []).length}</span>
              </button>
            ))}
          </div>
          <div className="lm-pick-panel">
            <div className="lm-pick-head">
              Services for <strong>{current.name || `Site type ${i + 1}`}</strong>
              <span className="lm-seg-count">{picked.length} picked</span>
            </div>
            <div className="lm-pick-grid">
              {offered.map((x) => {
                const on = picked.includes(x.id);
                return (
                  <button key={x.id} type="button" className={`lm-pick${on ? " on" : ""}`} aria-pressed={on} onClick={() => toggle(x.id)}>
                    <ServiceIcon name={x.name} />
                    <span className="lm-pick-text">
                      <span className="lm-pick-name">{x.name}</span>
                      {!x.rate && <span className="lm-pick-note">No price yet</span>}
                    </span>
                    <span className="lm-pick-tick" aria-hidden="true">{on && <FiCheck />}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </Card>
      )}
      <Note tone="info">On the lead form the segment's services tick first, then the site type adds its own; nothing ticked is taken away. Renaming a type keeps it on the leads that already have it.</Note>
    </>
  );
}

/* ------------------------------------------------------------ sales team discounts */

function DiscountsTab({ data, reload }) {
  const toast = useToast();
  const team = useMemo(() => data.discount_limits || [], [data.discount_limits]);
  const saved = useMemo(() => Object.fromEntries(team.map((u) => [u.user_id, u.max_discount_pct === null ? "" : String(u.max_discount_pct)])), [team]);
  const [cells, setCells] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setCells(saved), [saved]);
  const changed = team.filter((u) => saved[u.user_id] !== cells[u.user_id]);

  async function save() {
    if (busy || !changed.length) return;
    const over = changed.find((u) => cells[u.user_id] !== "" && Number(cells[u.user_id]) > 100);
    if (over) return toast(`${over.name}: the limit cannot be above 100%.`, true);
    setBusy(true);
    try {
      await savePricingDiscountLimits(changed.map((u) => ({ user_id: u.user_id, max_discount_pct: cells[u.user_id] === "" ? null : Number(cells[u.user_id]) })));
      // The fresh data first, so the button shows Saved (disabled) as the message appears.
      await reload();
      toast(`${changed.length} discount limit${changed.length > 1 ? "s" : ""} saved`);
    } catch (err) {
      toast(err.message || "Could not save the discount limits.", true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Sales Team Discounts"
      sub="The most discount each sales executive can give. Above it needs the sales manager's approval."
      action={<SaveBar dirty={!!changed.length} count={changed.length} busy={busy} onSave={save} onDiscard={() => setCells(saved)} />}
      index={1}
      flush
      className="lm-detail"
    >
      <div style={{ height: 14 }} />
      {!team.length ? (
        <Empty title="No sales executives" text="Sales executives appear here once they have a login." icon={<FiUsers />} />
      ) : (
        <div className="lm-table-wrap">
          <table className="lm-table">
            <thead><tr><th>Sales executive</th><th style={{ width: 220 }}>Discount limit</th></tr></thead>
            <tbody>
              {team.map((u, i) => {
                const v = cells[u.user_id] ?? "";
                const dirty = saved[u.user_id] !== v;
                return (
                  <tr key={u.user_id} style={{ "--i": i, cursor: "default", background: dirty ? "#fffbea" : undefined }}>
                    <td><strong>{u.name}</strong><div className="lm-hint">{v === "" ? "No discount" : `Up to ${v}%`}</div></td>
                    <td><Num unit="%" value={v} onChange={(x) => setCells((c) => ({ ...c, [u.user_id]: x }))} label={`${u.name} discount limit`} width={150} placeholder="0" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------ quotation pricing switch */

const PRICING_MODES = [
  { key: "MANUAL", label: "Manual", icon: <FiEdit3 />, text: "Sales type the plan, rate and price on every quotation, as before. The lead form has no site type, manpower or sq ft." },
  { key: "MASTER", label: "Pricing Master", icon: <FiTag />, text: "Prices come from this Price Table and Manpower: rate and price are filled in and locked. The lead form asks for site type, manpower and sq ft." },
];

/** How everyone's new quotations are priced: Manual (as before) or by the Pricing Master. Asks first. */
function QuotationPricingSwitch({ settings, reload }) {
  const toast = useToast();
  const [asking, setAsking] = useState(null); // the mode being switched to
  const [busy, setBusy] = useState(false);
  if (settings?.quotation_pricing === undefined) return null; // an older server: no switch
  const current = settings.quotation_pricing === "MASTER" ? "MASTER" : "MANUAL";
  const next = PRICING_MODES.find((m) => m.key === asking);
  async function confirm() {
    setBusy(true);
    try {
      await savePricingSettings({ ...settings, quotation_pricing: asking });
      await reload();
      toast(`Quotation pricing: ${next.label}`);
      setAsking(null);
    } catch (err) {
      toast(err.message || "Could not change the quotation pricing.", true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="lm-qp">
      <span className="lm-qp-label"><FiSliders /> Quotation pricing</span>
      <div className="lm-qp-seg" role="radiogroup" aria-label="Quotation pricing">
        {PRICING_MODES.map((m) => (
          <button key={m.key} type="button" role="radio" aria-checked={current === m.key} className={current === m.key ? "on" : ""} onClick={() => current !== m.key && setAsking(m.key)}>
            {m.icon}{m.label}
          </button>
        ))}
      </div>
      {next && (
        <Modal
          title={`Switch to ${next.label}?`}
          onClose={() => !busy && setAsking(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAsking(null)} disabled={busy}>Cancel</Button>
              <Button onClick={confirm} busy={busy}>Switch to {next.label}</Button>
            </>
          }
        >
          <p style={{ margin: 0, lineHeight: 1.55 }}>{next.text}</p>
          <p style={{ margin: "10px 0 0", lineHeight: 1.55, color: "var(--lm-muted)" }}>For everyone, on new quotations and edits. Quotations already sent keep their prices.</p>
        </Modal>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ page */

export default function PricingMaster() {
  const { persona } = useViewer();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState("segments");

  useEffect(() => {
    let alive = true;
    getPricingMaster()
      .then((d) => alive && (setData(d), setError("")))
      .catch((err) => alive && setError(err.message || "Could not load the Pricing Master."));
    return () => {
      alive = false;
    };
  }, [version]);

  if (persona !== "sales_manager") return <Navigate to={LEADS_HOME} replace />;

  // After a save: read the master again (resolves once the page shows it; a failed read keeps the old data).
  const reload = () =>
    getPricingMaster()
      .then((d) => (setData(d), setError("")))
      .catch(() => {});
  const priced = data?.services.filter((s) => s.rate).length;
  const tabs = [
    { key: "segments", label: "Segments", icon: <FiGrid /> },
    { key: "rates", label: "Price Table", icon: <FiTag />, count: priced },
    { key: "manpower", label: "Manpower", icon: <FiUsers /> },
    { key: "temperature", label: "Hot / Warm / Cold", icon: <FiSun /> },
    { key: "discounts", label: "Sales Team Discounts", icon: <FiPercent />, count: data?.discount_limits?.length },
    { key: "sites", label: "Site Types", icon: <FiHome />, count: data?.settings.site_types?.length },
    ...(SHOW_TERMITE ? [{ key: "termite", label: "Termite", icon: <GiInsectJaws /> }] : []),
  ];
  const shown = tab;
  const Tab = { rates: ServiceRatesTab, segments: SegmentsTab, manpower: ManpowerTab, termite: TermiteTab, sites: SiteTypesTab, discounts: DiscountsTab, temperature: TemperatureTab }[shown];

  return (
    <>
      <div className="lm-head">
        <div>
          <h1>Pricing Master</h1>
        </div>
        {data && <QuotationPricingSwitch settings={data.settings} reload={reload} />}
      </div>

      <Card index={0} flush>
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
      </Card>

      {error ? (
        <Card index={1} className="lm-detail">
          <Empty title="Could not load the Pricing Master" text={error} icon={<FiSliders />} action={<Button onClick={() => setVersion((v) => v + 1)}>Try again</Button>} />
        </Card>
      ) : !data ? (
        <Card index={1} className="lm-detail">
          <SkeletonRows rows={6} />
        </Card>
      ) : (
        <Tab key={shown} data={data} reload={reload} />
      )}
    </>
  );
}
