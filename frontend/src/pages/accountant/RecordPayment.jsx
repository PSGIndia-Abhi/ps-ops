import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  FiAlertCircle, FiAlertTriangle, FiCalendar, FiCheck, FiCheckCircle, FiClock, FiCreditCard, FiDollarSign, FiEdit2, FiFileText, FiHash,
  FiDownload, FiEye, FiInfo, FiList, FiMessageSquare, FiPaperclip, FiPieChart, FiPlus, FiShield, FiUser, FiX,
} from "react-icons/fi";
import { Badge, DataError, EmptyRow } from "./ui";
import { money } from "./format";
import { daysOverdue, fetchTdsSettings, groupByCustomer, saveTdsSettingsForRow, savePayment, showDate, todayYmd, useAccountantData } from "./data";
import { rescheduleFollowUp, showDue } from "./followups";
import DateInput from "../../components/accountant/DateInput";
import BrandLoader from "../../components/BrandLoader";
import ReturnCopyDialog from "../../components/accountant/ReturnCopyDialog";
import ReturnCopyViewer from "../../components/accountant/ReturnCopyViewer";
import { downloadInvoiceReturnCopy, fetchReturnCopyStatus } from "./returnCopies";

const MODES = [
  ["CASH", "Cash"],
  ["UPI", "UPI"],
  ["BANK_TRANSFER", "Bank Transfer"],
  ["NEFT", "NEFT"],
  ["CHEQUE", "Cheque"],
  ["CARD", "Card"],
  ["OTHER", "Other"],
];
const MODE_LABEL = Object.fromEntries(MODES);

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const amt = (v) => Number(v) || 0;
// Shown rounded off to the nearest rupee; the amounts typed and saved stay exact.
const inr = (n) => (Math.round(Number(n || 0)) || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });

// An invoice with a balance takes cash and TDS. A fully paid invoice can only take its pending ("previous") TDS.
const isOpen = (inv) => inv.pending_amount > 0;
const canPick = (inv) => isOpen(inv) || (inv.tds_applicable && inv.pending_tds > 0);

export default function RecordPayment() {
  const navigate = useNavigate();
  const location = useLocation();
  const { invoices, payments, followUps, loading, error, reload } = useAccountantData();

  // Coming from an invoice or customer screen pre-selects that customer.
  const [customerId, setCustomerId] = useState(location.state?.customerId || "");
  const [showPaid, setShowPaid] = useState(false);
  const [selected, setSelected] = useState([]); // invoice ids, in the order they were ticked
  const [cash, setCash] = useState({}); // { [invoiceId]: string }
  const [tds, setTds] = useState({}); // { [invoiceId]: string } -- the TDS column: how much TDS is being deducted on this row
  const [prevOpen, setPrevOpen] = useState(false);
  const [tdsEditOpen, setTdsEditOpen] = useState(false); // the "Set TDS" dialog for the selected customer
  const [tdsNotice, setTdsNotice] = useState("");
  const [form, setForm] = useState({ date: todayYmd(), mode: "NEFT", reference: "", received: "", remarks: "" });
  // The payment date is locked to today unless "Payment received on an earlier date" is ticked
  // (for a payment that came in earlier but is only being recorded now).
  const [earlierDate, setEarlierDate] = useState(false);
  const toggleEarlierDate = (e) => {
    const on = e.target.checked;
    setEarlierDate(on);
    if (!on) setForm((f) => ({ ...f, date: todayYmd() }));
  };
  const daysBack = earlierDate ? daysOverdue(form.date) : null; // how many days before today the chosen date is
  const [confirmDate, setConfirmDate] = useState(false); // the "Confirm payment date" popup before saving
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false); // true once a payment has been saved; stays on this page until the accountant chooses what to do next
  // The invoices of the payment just saved, as they were before it (set together with `saved`).
  // The page reloads after a save, so their pending amounts already have this payment taken off;
  // working the table out from the reloaded invoices would take it off a second time.
  const [savedInvoices, setSavedInvoices] = useState(null);
  const [savedCount, setSavedCount] = useState(1); // how many payments the last save made (one per customer record)

  // Customers the accountant can record payments for: the ones that have invoices in their branch.
  // Records with the same display name (e.g. one per outlet) are one customer here.
  const customers = useMemo(
    () => groupByCustomer(invoices, payments, { byName: true }).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [invoices, payments]
  );
  // customerId is a name key from the dropdown, or a customer id when another screen opened this page.
  const customer = customers.find((c) => c.id === customerId || c.ids.includes(customerId)) || null;
  const ids = useMemo(() => customer?.ids || [], [customer]);

  // Opened from a payment reminder: after a part payment the reminder is still open (the server
  // only completes it once its outstanding is cleared), so the accountant is asked when to be
  // reminded next. `reminderOwed` is what that reminder is still chasing, read from the invoices.
  const reminder = followUps.find((f) => f.id === location.state?.followUpId && f.active && ids.includes(f.customer_id)) || null;
  const reminderOwed = !reminder ? 0
    : reminder.scope === "INVOICE" ? amt(invoices.find((i) => i.id === reminder.invoice_id)?.pending_amount)
    : r2(invoices.filter((i) => i.customer_id === reminder.customer_id && i.status !== "CANCELLED").reduce((s, i) => s + i.pending_amount, 0));

  // The customer's invoices (from all its records), oldest first.
  const allInvoices = useMemo(
    () =>
      invoices
        .filter((i) => ids.includes(i.customer_id) && i.status !== "CANCELLED")
        .sort((a, b) => (a.due_date || a.invoice_date).localeCompare(b.due_date || b.invoice_date)),
    [invoices, ids]
  );
  // After a save the table shows just the invoices that were paid, with the amounts as entered
  // and each one's new status; it cannot be edited until "Record Another Payment".
  const paidRows = saved && savedInvoices
    ? savedInvoices.map((inv) => ({ ...inv, status: allInvoices.find((i) => i.id === inv.id)?.status || inv.status }))
    : null;
  const visibleInvoices = paidRows || allInvoices.filter((i) => showPaid || isOpen(i));
  const history = payments.filter((p) => ids.includes(p.customer_id) && p.status !== "CANCELLED").slice(0, 5);

  // The customer's TDS setting, read from their newest invoice that has TDS.
  const tdsInvoice = [...allInvoices].reverse().find((i) => i.tds_applicable);
  const tdsOn = Boolean(tdsInvoice); // the TDS columns only show for customers with TDS
  const previousCandidates = allInvoices.filter((i) => !isOpen(i) && i.tds_applicable && i.pending_tds > 0);

  const received = amt(form.received);
  const selectedInvoices = paidRows || selected.map((id) => allInvoices.find((i) => i.id === id)).filter(Boolean);
  const cashTotal = r2(selectedInvoices.reduce((s, i) => s + amt(cash[i.id]), 0));
  const tdsTotal = r2(selectedInvoices.reduce((s, i) => s + amt(tds[i.id]), 0));
  const balanceTotal = r2(selectedInvoices.reduce((s, i) => s + (Number(i.pending_amount) - amt(tds[i.id]) - amt(cash[i.id])), 0));
  const settlement = r2(cashTotal + tdsTotal);
  const unallocated = r2(received - cashTotal);
  const allocatedCount = selectedInvoices.filter((i) => amt(cash[i.id]) + amt(tds[i.id]) > 0).length;

  // Invoice return copies (the customer's signed/stamped copy of the invoice). Optional: a payment
  // saves without one; the page only shows which picked invoices have one and offers to add it.
  const [rcStatus, setRcStatus] = useState({}); // { [invoiceId]: { added, received_on, ... } }
  const [rcKey, setRcKey] = useState(0); // bumped to load the status again
  const [rcAdding, setRcAdding] = useState(null); // the invoice whose "Attach" dialog is open
  const [rcNotice, setRcNotice] = useState("");
  const [rcFailed, setRcFailed] = useState(false); // the status could not be loaded
  const [rcViewing, setRcViewing] = useState(null); // the invoice whose return copy is open large
  const [rcSaving, setRcSaving] = useState(null); // id of the invoice whose return copy is downloading
  async function downloadCopy(inv) {
    setRcSaving(inv.id);
    setRcNotice("");
    try {
      await downloadInvoiceReturnCopy(inv.id, inv.invoice_number);
    } catch (err) {
      window.alert(err.message || "Could not download the return copy.");
    } finally {
      setRcSaving(null);
    }
  }
  const rcIds = allInvoices.map((i) => i.id).join(",");
  useEffect(() => {
    setRcFailed(false);
    if (!rcIds) {
      setRcStatus({});
      return undefined;
    }
    let live = true;
    fetchReturnCopyStatus(rcIds.split(","))
      .then((s) => live && setRcStatus(s))
      .catch(() => {
        if (!live) return;
        setRcStatus({});
        setRcFailed(true);
      });
    return () => { live = false; };
  }, [rcIds, rcKey]);
  const rcKnown = (inv) => Boolean(rcStatus[inv.id]);
  // Picked invoices known to have no return copy (for the chips and the reminder line).
  const rcMissing = selectedInvoices.filter((i) => rcKnown(i) && !rcStatus[i.id].added);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  // Typing (or clearing) a per-invoice Cash Amount box keeps Cash Received in exact step with it: Cash
  // Received always mirrors the sum of what is currently in the Cash Amount boxes of the ticked invoices,
  // whether that total just went up or down. This only runs from the box itself, not when ticking an
  // invoice pre-fills its amount — so typing one total up front and ticking several invoices to auto-split
  // it across them (see toggleInvoice/toggleAll) still works.
  // `cap` (when given) is the most this row can take before its Balance would go
  // negative -- typing more than that is simply not accepted, it's held at the cap.
  function changeCashAmount(invId, value, cap) {
    const capped = cap != null && amt(value) > cap ? (cap > 0 ? String(cap) : "") : value;
    const nextCash = { ...cash, [invId]: capped };
    setCash(nextCash);
    const total = r2(selectedInvoices.reduce((s, i) => s + amt(nextCash[i.id]), 0));
    setForm((f) => ({ ...f, received: total ? String(total) : "" }));
  }

  // The other direction: once the user finishes typing Cash Received (leaves the box, or presses Enter),
  // the Cash Amount boxes of the ticked invoices are recalculated to fit inside it, oldest first, replacing
  // whatever was there before — so reducing or clearing Cash Received reduces or clears them too, not just
  // raises them. This runs on blur, not on every keystroke, so a partly typed number (e.g. "5" on the way
  // to "5000") never gets allocated as if it were the final amount.
  function fillCashFromReceived() {
    let room = received;
    const next = {};
    for (const inv of selectedInvoices) {
      if (!isOpen(inv)) { next[inv.id] = ""; continue; } // a fully paid invoice never takes cash, only previous TDS
      const roomForThis = Math.max(0, r2(inv.pending_amount - amt(tds[inv.id])));
      const give = Math.min(roomForThis, Math.max(0, room));
      next[inv.id] = give ? String(give) : "";
      room = r2(room - give);
    }
    setCash((s) => ({ ...s, ...next }));
  }

  // The customer's TDS was just changed from the "Set TDS" dialog. The invoices are reloaded so their
  // TDS (rate and pending TDS) is the new one, and the ticked rows are cleared because the TDS and
  // amounts pre-filled in them were worked out from the old setting -- ticking them again uses the new one.
  async function afterTdsSaved(message) {
    setTdsEditOpen(false);
    await reload();
    setSelected([]);
    setCash({});
    setTds({});
    setSaveError("");
    setTdsNotice(message);
  }

  function changeCustomer(id) {
    setTdsNotice("");
    setCustomerId(id);
    setSelected([]);
    setCash({});
    setTds({});
    setSaveError("");
    setSaved(false);
    setSavedInvoices(null);
    setRcNotice("");
  }

  // Typing a TDS amount for a row recalculates that row's Amount Received to
  // whatever is left of the pending amount (pending - TDS) -- e.g. a 10,000
  // invoice with 200 TDS suggests 9,800 received. The accountant can still
  // type over that suggestion (a partial payment); Balance is always just
  // whatever that leaves unpaid (pending - TDS - Amount Received), so it
  // never needs to be typed by hand.
  function changeTdsAmount(inv, value) {
    const tdsCap = Math.max(0, r2(Math.min(inv.pending_tds, inv.pending_amount)));
    const capped = amt(value) > tdsCap ? (tdsCap > 0 ? String(tdsCap) : "") : value;
    setTds((s) => ({ ...s, [inv.id]: capped }));
    const suggestedCash = Math.max(0, r2(inv.pending_amount - amt(capped)));
    changeCashAmount(inv.id, suggestedCash ? String(suggestedCash) : "");
  }

  // Suggested cash and TDS for an invoice: the customer's usual TDS, then as much cash as is left.
  function suggest(inv, room) {
    if (!isOpen(inv)) return { cash: 0, tds: inv.pending_tds };
    const t = inv.tds_applicable ? Math.min(inv.pending_tds, inv.pending_amount) : 0;
    return { cash: Math.min(r2(inv.pending_amount - t), Math.max(0, room)), tds: t };
  }

  function toggleInvoice(inv) {
    if (selected.includes(inv.id)) {
      setSelected((s) => s.filter((id) => id !== inv.id));
      setCash((c) => ({ ...c, [inv.id]: "" }));
      setTds((t) => ({ ...t, [inv.id]: "" }));
      return;
    }
    const s = suggest(inv, received - cashTotal);
    setSelected((list) => [...list, inv.id]);
    setCash((c) => ({ ...c, [inv.id]: s.cash ? String(s.cash) : "" }));
    setTds((t) => ({ ...t, [inv.id]: s.tds ? String(s.tds) : "" }));
  }

  const pickable = visibleInvoices.filter(canPick);
  function toggleAll() {
    if (pickable.length && pickable.every((i) => selected.includes(i.id))) {
      setSelected([]);
      setCash({});
      setTds({});
      return;
    }
    let room = received;
    const nextCash = {};
    const nextTds = {};
    pickable.forEach((inv) => {
      const s = suggest(inv, room);
      nextCash[inv.id] = s.cash ? String(s.cash) : "";
      nextTds[inv.id] = s.tds ? String(s.tds) : "";
      room -= s.cash;
    });
    setSelected(pickable.map((i) => i.id));
    setCash(nextCash);
    setTds(nextTds);
  }

  // "Add Previous TDS" dialog: adds TDS for already-paid invoices to this payment.
  function applyPrevious(entries) {
    setSelected((list) => [...list, ...entries.map((e) => e.id).filter((id) => !list.includes(id))]);
    setCash((c) => ({ ...c, ...Object.fromEntries(entries.map((e) => [e.id, ""])) }));
    setTds((t) => ({ ...t, ...Object.fromEntries(entries.map((e) => [e.id, String(e.amount)])) }));
    setPrevOpen(false);
  }

  const step1Done = Boolean(form.date && form.mode && received > 0);
  const step2Done = step1Done && allocatedCount > 0;
  const steps = [
    { label: "Payment Details", done: step1Done, active: !step1Done },
    { label: "Allocate Invoices", done: step2Done, active: step1Done && !step2Done },
    { label: "Confirm", done: false, active: step2Done },
  ];

  // Checks the form and returns a message for the first problem found.
  function problem() {
    if (!customer) return "Please select a customer.";
    if (!form.date) return "Please choose the payment date.";
    if (earlierDate && form.date > todayYmd()) return "The payment date can't be in the future.";
    if (!(received > 0)) return "Please enter the cash received.";
    if (!allocatedCount) return "Tick at least one invoice and enter an amount.";
    if (cashTotal > received + 0.005) return "The cash allocated is more than the cash received.";
    for (const inv of selectedInvoices) {
      const c = amt(cash[inv.id]);
      const t = amt(tds[inv.id]);
      if (c < 0 || t < 0) return "Amounts cannot be negative.";
      if (isOpen(inv)) {
        if (c + t > inv.pending_amount + 0.005) return `Cash plus TDS for ${inv.invoice_number} is more than its pending amount.`;
      } else {
        if (c > 0) return `${inv.invoice_number} is already paid. Only TDS can be added to it.`;
        if (t > inv.pending_tds + 0.005) return `The TDS for ${inv.invoice_number} is more than its pending TDS.`;
      }
      if (t > 0 && !inv.tds_applicable) return `TDS is not applicable for ${inv.invoice_number}.`;
    }
    const tdsOnly = paymentParts().find((p) => !(p.cash > 0));
    if (tdsOnly) {
      return `${tdsOnly.invoices.map((i) => i.invoice_number).join(", ")} only has TDS in this payment and belongs to a separate customer record, so it can't be saved with it. Put some cash on it, or untick it.`;
    }
    return "";
  }

  // The invoices can come from several customer records with the same name, but the server takes one
  // record per payment. So one payment is saved per record, all with the same date, mode, UTR and remarks.
  // Each one takes the cash allocated to its own invoices; cash left unallocated goes on the first one.
  function paymentParts() {
    const parts = new Map();
    for (const inv of selectedInvoices) {
      const c = amt(cash[inv.id]);
      const t = amt(tds[inv.id]);
      if (c + t <= 0) continue;
      if (!parts.has(inv.customer_id)) parts.set(inv.customer_id, { customer_id: inv.customer_id, cash: 0, invoices: [], allocations: [] });
      const p = parts.get(inv.customer_id);
      p.cash = r2(p.cash + c);
      p.invoices.push(inv);
      p.allocations.push({ invoice_id: inv.id, cash_amount: c, tds_amount: t, tds_type: isOpen(inv) ? "CURRENT" : "PREVIOUS" });
    }
    const list = [...parts.values()].sort((a, b) => b.cash - a.cash);
    if (list.length === 1) list[0].cash = received;
    else if (list.length) list[0].cash = r2(list[0].cash + Math.max(0, received - cashTotal));
    return list;
  }

  // confirmed = the accountant has already said yes to a payment date that isn't today.
  async function save(confirmed = false) {
    const message = problem();
    if (message) {
      setSaveError(message);
      return;
    }
    if (!confirmed && earlierDate && form.date < todayYmd()) {
      setConfirmDate(true);
      return;
    }
    setConfirmDate(false);
    setSaving(true);
    setSaveError("");
    const parts = paymentParts();
    const done = []; // invoices whose payment was saved
    let failure = null;
    for (const part of parts) {
      try {
        await savePayment({
          customer_id: part.customer_id,
          // Not ticked: today's date at the moment of saving (correct even if the page was left open overnight).
          payment_date: earlierDate ? form.date : todayYmd(),
          received_amount: part.cash,
          payment_mode: form.mode,
          reference_number: form.reference.trim() || null,
          remarks: form.remarks.trim() || null,
          allocations: part.allocations,
        });
        done.push(...part.invoices);
      } catch (err) {
        failure = err;
        break;
      }
    }
    try {
      if (done.length) {
        // Stay on this page -- no automatic redirect. The accountant chooses what to
        // do next from the confirmation below (record another, or go to Payment List).
        await reload();
        setSavedInvoices(done);
        setSavedCount(parts.length);
        setSaved(true);
      }
      if (failure) {
        const msg = failure.message || "The payment could not be saved. Please try again.";
        setSaveError(done.length
          ? `Only part of this payment was saved (${done.map((i) => i.invoice_number).join(", ")}). The rest was not saved: ${msg} Record the rest as a new payment.`
          : msg);
      }
    } finally {
      setSaving(false);
    }
  }

  // Clears everything so the accountant can record a fresh payment on this same page.
  function recordAnother() {
    setCustomerId("");
    setSelected([]);
    setCash({});
    setTds({});
    setForm({ date: todayYmd(), mode: "NEFT", reference: "", received: "", remarks: "" });
    setEarlierDate(false);
    setSaveError("");
    setSaved(false);
    setSavedInvoices(null);
    setRcNotice("");
  }

  return (
    <div className="ac-page">
      <div className="ac-head">
        <div>
          <h2 className="ac-title ac-title-icon"><FiCreditCard /> Record Payment</h2>
          <p className="ac-sub">Select customer, allocate payment to invoices and record TDS (if applicable)</p>
        </div>
      </div>

      <DataError error={error} onRetry={reload} />

      {saved && (
        <div className="ac-info ok" style={{ marginBottom: 16, justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
          <span><FiCheckCircle style={{ marginRight: 6 }} />{savedCount > 1 ? `Payment saved as ${savedCount} payments, one for each customer record.` : "Payment saved successfully."}</span>
          <div className="ac-actions">
            {location.state?.followUpId && (
              <button type="button" className="ac-btn" onClick={() => navigate(`/accountant/follow-ups/${location.state.followUpId}`)}>Back to Reminder</button>
            )}
            <button type="button" className="ac-btn" onClick={recordAnother}>Record Another Payment</button>
            <button type="button" className="ac-btn" onClick={() => navigate("/accountant/tasks")}>Go to Tasks &amp; Reminders</button>
            <button type="button" className="ac-btn ac-btn-primary" onClick={() => navigate("/accountant/payments/list")}>Go to Payment List</button>
          </div>
        </div>
      )}

      {saved && reminder && reminderOwed > 0.005 && (
        <NextReminderPrompt key={reminder.id} reminder={reminder} owed={reminderOwed} onSaved={reload} />
      )}

      {/* 1. Customer */}
      <div className="ac-card">
        <div className="ac-rp-top">
          <div>
            <h3 className="ac-section-title"><span className="ac-sec-ic"><FiUser /></span>1. Select Customer</h3>
            <select className="ac-select" value={customer?.id || ""} onChange={(e) => changeCustomer(e.target.value)}>
              <option value="">{loading ? "Loading customers…" : "Select customer"}</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.code && c.ids.length === 1 ? ` (${c.code})` : ""}</option>)}
            </select>
          </div>

          <div>
            <div className="ac-head" style={{ marginBottom: 0 }}>
              <div className="ac-mini-label" style={{ fontWeight: 600, color: "#0f172a" }}><span className="ac-lab-ic"><FiUser /></span>Customer Details</div>
              {customer && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span className={`ac-badge ${tdsInvoice ? "paid" : "cancelled"}`}>
                    <FiShield style={{ verticalAlign: "-2px" }} /> {tdsInvoice ? `TDS Applicable (${tdsInvoice.tds_rate}%)` : "TDS not applicable"}
                  </span>
                  <button type="button" className="ac-btn" style={{ padding: "4px 8px", fontSize: 13 }} disabled={saved}
                    title={tdsInvoice ? "Change TDS" : "Set TDS"} aria-label={tdsInvoice ? "Change TDS" : "Set TDS"}
                    onClick={() => { setTdsNotice(""); setTdsEditOpen(true); }}>
                    <FiEdit2 />
                  </button>
                </span>
              )}
            </div>
            {customer && tdsNotice && <div className="ac-note ok" style={{ marginTop: 6 }}><FiCheckCircle /> {tdsNotice}</div>}
            {customer ? (
              <>
                <div style={{ fontSize: 17, fontWeight: 700, marginTop: 4 }}>{customer.name}</div>
                <div className="ac-cust-line">Unpaid invoices: {customer.unpaid_count}</div>
                {ids.length > 1 && <div className="ac-cust-line">Includes {ids.length} customer records with this name</div>}
              </>
            ) : (
              <p className="ac-sub" style={{ marginTop: 6 }}>Select a customer to see their details</p>
            )}
          </div>

          <div className="ac-mini-stats">
            <div><div className="ac-mini-label"><span className="ac-lab-ic"><FiFileText /></span>Total Invoiced</div><div className="ac-mini-value">{customer ? money(customer.total_invoiced) : "—"}</div></div>
            <div><div className="ac-mini-label"><span className="ac-lab-ic"><FiCheckCircle /></span>Total Paid</div><div className="ac-mini-value green">{customer ? money(customer.total_paid) : "—"}</div></div>
            <div><div className="ac-mini-label"><span className="ac-lab-ic"><FiClock /></span>Outstanding</div><div className="ac-mini-value red">{customer ? money(customer.outstanding) : "—"}</div></div>
            <div><div className="ac-mini-label"><span className="ac-lab-ic"><FiCalendar /></span>Oldest Due</div><div className="ac-mini-value red">{customer ? showDate(customer.oldest_due) || "—" : "—"}</div></div>
            <div><div className="ac-mini-label"><span className="ac-lab-ic"><FiList /></span>Total Invoices</div><div className="ac-mini-value">{customer?.invoice_count ?? "—"}</div></div>
            <div><div className="ac-mini-label"><span className="ac-lab-ic"><FiAlertTriangle /></span>Overdue Invoices</div><div className="ac-mini-value red">{customer?.overdue_count ?? "—"}</div></div>
          </div>
        </div>
      </div>

      <div className="ac-rp-main">
        {/* 3. Invoices -- placed second visually (order: 2 below), so Payment Details comes first */}
        <div className="ac-card ac-grow" style={{ minWidth: 0, order: 2 }}>
          <h3 className="ac-section-title"><span className="ac-sec-ic"><FiFileText /></span>3. Select Invoices to Apply Payment</h3>
          <div className="ac-rp-tools">
            <span className="ac-note"><FiInfo /> Invoices are listed from oldest to newest. You can edit cash and TDS for each invoice.</span>
            <div className="ac-rp-tools-row">
              <label className="ac-checkline">
                <input type="checkbox" checked={showPaid} disabled={saved} onChange={(e) => setShowPaid(e.target.checked)} /> Show fully paid invoices
              </label>
              <button type="button" className="ac-btn ac-btn-primary ac-prev-tds" disabled={!tdsOn || saved} onClick={() => setPrevOpen(true)}
                title={tdsOn ? "" : "TDS is not applicable for this customer"}>
                <FiPlus /> Add Previous TDS
              </button>
            </div>
            {rcNotice && <span className="ac-note ok"><FiCheckCircle /> {rcNotice}</span>}
            {rcFailed && (
              <span className="ac-note rc-rp-soft">
                <FiAlertTriangle /> Return copy status couldn&apos;t be loaded.
                <button type="button" className="ac-link" onClick={() => setRcKey((k) => k + 1)}>Try again</button>
              </span>
            )}
          </div>
          <div className="ac-table-wrap">
            <table className="ac-table ac-stack">
              <thead>
                <tr>
                  <th><input type="checkbox" aria-label="Select all" disabled={saved}
                    checked={pickable.length > 0 && pickable.every((i) => selected.includes(i.id))} onChange={toggleAll} /></th>
                  <th>Invoice No</th><th className="ac-col-lo">Invoice Date</th><th>Due Date</th>
                  <th className="ac-num">Invoice Amount</th><th className="ac-num">Pending Amount</th>
                  {tdsOn && <><th className="ac-num ac-col-lo">TDS Rate</th><th className="ac-num">TDS</th></>}
                  <th className="ac-num">Amount Received</th>
                  <th className="ac-num">Balance</th>
                  {tdsOn && <th className="ac-num ac-col-lo">Total Allocation</th>}
                  <th className="ac-col-lo">Status</th>
                  <th>Return Copy</th>
                </tr>
              </thead>
              <tbody>
                {visibleInvoices.length ? visibleInvoices.map((inv) => {
                  const on = selected.includes(inv.id);
                  const c = amt(cash[inv.id]);
                  const t = amt(tds[inv.id]);
                  return (
                    <tr key={inv.id}>
                      <td>
                        <input type="checkbox" aria-label={`Select ${inv.invoice_number}`} checked={on}
                          disabled={saved || !canPick(inv)} onChange={() => toggleInvoice(inv)} />
                      </td>
                      <td>
                        {inv.invoice_number}{ids.length > 1 && inv.site_name && <div className="ac-sub">{inv.site_name}</div>}
                      </td>
                      <td className="ac-col-lo">{showDate(inv.invoice_date)}</td>
                      <td className={inv.status === "OVERDUE" ? "ac-money-red" : ""}>{showDate(inv.due_date) || "—"}</td>
                      <td className="ac-num">{money(inv.invoice_amount)}</td>
                      <td className={`ac-num ${inv.pending_amount > 0 ? "ac-money-red" : ""}`}>{money(inv.pending_amount)}</td>
                      {tdsOn && (
                        <>
                          <td className="ac-num ac-col-lo">{inv.tds_applicable ? `${inv.tds_rate}%` : "—"}</td>
                          <td className="ac-num">
                            {inv.tds_applicable ? (
                              <input className="ac-alloc-input" type="number" min="0" aria-label={`TDS for ${inv.invoice_number}`}
                                disabled={saved || !on} value={on ? tds[inv.id] ?? "" : ""}
                                onChange={(e) => changeTdsAmount(inv, e.target.value)} />
                            ) : "—"}
                          </td>
                        </>
                      )}
                      <td className="ac-num">
                        <input className="ac-alloc-input" type="number" min="0" aria-label={`Amount received for ${inv.invoice_number}`}
                          disabled={saved || !on || !isOpen(inv)} value={on ? cash[inv.id] ?? "" : ""}
                          onChange={(e) => changeCashAmount(inv.id, e.target.value, Math.max(0, r2(inv.pending_amount - t)))} />
                      </td>
                      {/* Balance is never typed -- it's just what's left of the invoice once TDS (when the
                          customer has TDS) and the amount received are taken out (pending - TDS - Amount Received). */}
                      <td className={`ac-num ${r2(inv.pending_amount - t - c) < -0.005 ? "ac-money-red" : ""}`}>
                        {money(r2(inv.pending_amount - t - c))}
                      </td>
                      {tdsOn && <td className="ac-num ac-col-lo">{on ? inr(r2(c + t)) : "0"}</td>}
                      <td className="ac-col-lo"><Badge value={inv.status} /></td>
                      <td>
                        {rcStatus[inv.id]?.added ? (
                          <span className="rc-chip added rc-chip-actions" title={`Return copy added, received ${showDate(rcStatus[inv.id].received_on)}`}>
                            <FiCheck /> {showDate(rcStatus[inv.id].received_on)}
                            <button type="button" className="rc-chip-btn" onClick={() => setRcViewing(inv)}
                              title="View return copy" aria-label={`View return copy of ${inv.invoice_number}`}>
                              <FiEye />
                            </button>
                            <button type="button" className="rc-chip-btn" onClick={() => downloadCopy(inv)} disabled={rcSaving === inv.id}
                              title="Download return copy" aria-label={`Download return copy of ${inv.invoice_number}`}>
                              <FiDownload />
                            </button>
                          </span>
                        ) : (rcKnown(inv) || rcFailed) && (
                          <button type="button" className="ac-btn rc-attach" onClick={() => { setRcNotice(""); setRcAdding(inv); }}
                            title="Attach the customer's return copy of this invoice" aria-label={`Attach return copy for ${inv.invoice_number}`}>
                            <FiPaperclip /> Attach
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                }) : <EmptyRow cols={tdsOn ? 13 : 10} text={customer ? "No invoices to show" : "Select a customer to see their invoices"} />}
                {selectedInvoices.length > 0 && (
                  <tr>
                    <td colSpan={2} style={{ fontWeight: 700 }}>Total ({selectedInvoices.length} selected)</td>
                    <td className="ac-col-lo" />
                    <td />
                    <td />
                    <td />
                    {tdsOn && (
                      <>
                        <td className="ac-col-lo" />
                        <td className="ac-num" style={{ fontWeight: 700 }}>{money(tdsTotal)}</td>
                      </>
                    )}
                    <td className="ac-num" style={{ fontWeight: 700 }}>{money(cashTotal)}</td>
                    <td className={`ac-num ${balanceTotal < -0.005 ? "ac-money-red" : ""}`} style={{ fontWeight: 700 }}>{money(balanceTotal)}</td>
                    {tdsOn && <td className="ac-num ac-col-lo" style={{ fontWeight: 700 }}>{money(settlement)}</td>}
                    <td className="ac-col-lo" />
                    <td />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* 2. Payment details -- placed first visually (order: 1) */}
        <div className="ac-card" style={{ order: 1 }}>
          <h3 className="ac-section-title"><span className="ac-sec-ic"><FiCreditCard /></span>2. Payment Details</h3>
          <div className="ac-fields-3" style={{ marginBottom: 14 }}>
            <div className="ac-field">
              <label><span className="ac-lab-ic"><FiCalendar /></span>Payment Date *</label>
              <DateInput ariaLabel="Payment date" value={form.date} max={todayYmd()} disabled={!earlierDate}
                style={earlierDate && daysBack > 0 ? { "--date-border": "#f59e0b" } : undefined}
                onChange={(v) => setForm((f) => ({ ...f, date: v }))} />
              <label className="ac-checkline ac-earlier-date">
                <input type="checkbox" checked={earlierDate} onChange={toggleEarlierDate} />
                Payment received on an earlier date
              </label>
              {earlierDate && form.date && (
                form.date > todayYmd()
                  ? <span className="ac-earlier-note bad">Can't be a future date</span>
                  : daysBack > 0 && <span className="ac-earlier-note"><FiAlertTriangle /> Not today: received {daysBack} day{daysBack === 1 ? "" : "s"} ago ({showDate(form.date)})</span>
              )}
            </div>
            <div className="ac-field">
              <label><span className="ac-lab-ic"><FiCreditCard /></span>Payment Mode *</label>
              <select className="ac-select" value={form.mode} onChange={set("mode")}>
                {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="ac-field"><label><span className="ac-lab-ic"><FiHash /></span>UTR No</label><input className="ac-input" value={form.reference} onChange={set("reference")} placeholder="Enter UTR number" /></div>
          </div>
          <div className="ac-grid-2" style={{ alignItems: "end", marginBottom: 14 }}>
            <div className="ac-field">
              <label><span className="ac-lab-ic"><FiDollarSign /></span>Amount Received (₹) *</label>
              <input className="ac-input" type="number" min="0" value={form.received} disabled={saved} onChange={set("received")}
                onBlur={fillCashFromReceived} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} placeholder="0" />
            </div>
            {received > 0 && (
              <div className="ac-note ok">
                <FiCheckCircle /> Net payable after TDS: {money(settlement)} (allocated: {money(cashTotal)} cash + {money(tdsTotal)} TDS)
              </div>
            )}
          </div>
          <div className="ac-field">
            <label><span className="ac-lab-ic"><FiMessageSquare /></span>Remarks</label>
            <textarea className="ac-textarea" value={form.remarks} onChange={set("remarks")} placeholder="Add a remark for this payment" />
          </div>
          {unallocated < 0 && (
            <div className="ac-note" style={{ color: "#b91c1c", marginTop: 8 }}>
              <FiAlertTriangle /> The cash allocated is more than the cash received.
            </div>
          )}
          {saveError && (
            <div className="ac-info error" style={{ marginTop: 12 }} role="alert">
              <FiAlertCircle style={{ flexShrink: 0, marginTop: 2 }} /><span>{saveError}</span>
            </div>
          )}
          {rcMissing.length > 0 && (
            <div className="ac-note rc-rp-soft" style={{ marginTop: 12 }}>
              <FiInfo /> {rcMissing.length === 1 ? "1 invoice has" : `${rcMissing.length} invoices have`} no return copy
              ({rcMissing.slice(0, 3).map((i) => i.invoice_number).join(", ")}{rcMissing.length > 3 ? ", …" : ""}).
              {!saved && " You can still save this payment."}
            </div>
          )}
          <div className="ac-rp-foot">
            <button type="button" className="ac-btn" onClick={() => navigate("/accountant/payments/list")} disabled={saving}>Cancel</button>
            <button type="button" className="ac-btn ac-btn-primary" onClick={() => save()} disabled={saving || saved}><FiCheck /> {saving ? "Saving…" : saved ? "Saved" : "Save Payment"}</button>
          </div>
          {rcViewing && <ReturnCopyViewer invoice={rcViewing} onClose={() => setRcViewing(null)} />}
          {rcAdding && (
            <ReturnCopyDialog
              invoices={[{ id: rcAdding.id, invoice_number: rcAdding.invoice_number, customer_id: rcAdding.customer_id }]}
              onClose={() => { setRcAdding(null); setRcKey((k) => k + 1); }}
              onSaved={(copies) => {
                const number = copies[0]?.invoices?.[0]?.invoice_number || rcAdding.invoice_number;
                setRcAdding(null);
                setRcKey((k) => k + 1);
                setRcNotice(`Return copy attached to ${number}.`);
              }}
            />
          )}
          {confirmDate && (
            <div className="ac-overlay" onMouseDown={() => setConfirmDate(false)}>
              <div className="ac-modal ac-date-confirm" role="alertdialog" aria-labelledby="ac-date-confirm-title" onMouseDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.key === "Escape" && setConfirmDate(false)}>
                <h3 id="ac-date-confirm-title"><FiAlertTriangle /> Confirm payment date</h3>
                <p>
                  This payment will be recorded as received on <strong>{showDate(form.date)}</strong>
                  {daysBack > 0 && <> ({daysBack} day{daysBack === 1 ? "" : "s"} ago)</>}, not today.
                </p>
                {form.date.slice(0, 7) < todayYmd().slice(0, 7) && (
                  <p className="ac-date-confirm-month">
                    This is in a previous month ({new Date(`${form.date}T00:00:00`).toLocaleString("en-IN", { month: "long", year: "numeric" })}).
                  </p>
                )}
                <div className="ac-modal-foot">
                  <button type="button" className="ac-btn" onClick={() => {
                    setConfirmDate(false);
                    setTimeout(() => document.querySelector('input[aria-label="Payment date"]')?.focus(), 0);
                  }}>Change date</button>
                  <button type="button" className="ac-btn ac-btn-primary" autoFocus onClick={() => save(true)}><FiCheck /> Yes, save</button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 4. Summary */}
      <div className="ac-card">
        <h3 className="ac-section-title"><span className="ac-sec-ic"><FiPieChart /></span>4. Payment Summary</h3>
        <div className="ac-steps">
          {steps.map((s, i) => (
            <div key={s.label} className={`ac-step ${s.done ? "done" : ""} ${s.active ? "active" : ""}`}>
              <span className="ac-step-dot">{s.done ? "✓" : i + 1}</span>{s.label}
            </div>
          ))}
        </div>
        <div className="ac-sum-grid">
          <div><div className="ac-mini-label"><span className="ac-lab-ic"><FiDollarSign /></span>Amount Received</div><div className="ac-sum-value">{money(received)}</div></div>
          <div><div className="ac-mini-label"><span className="ac-lab-ic"><FiShield /></span>Total TDS Deducted</div><div className="ac-sum-value">{money(tdsTotal)}</div></div>
          <div><div className="ac-mini-label"><span className="ac-lab-ic"><FiCheckCircle /></span>Total Settlement</div><div className="ac-sum-value">{money(settlement)}</div></div>
          <div><div className="ac-mini-label"><span className="ac-lab-ic"><FiFileText /></span>Invoices Allocated</div><div className="ac-sum-value">{allocatedCount}</div></div>
        </div>
        <div className="ac-note info" style={{ marginTop: 12 }}>
          <FiInfo /> TDS is recorded against each invoice at the rate saved when the invoice was created. You can adjust the TDS amount, and add TDS from earlier invoices with Add Previous TDS.
        </div>
      </div>

      {/* 5. Recent payments */}
      <div className="ac-card">
        <div className="ac-card-head">
          <h3 className="ac-section-title" style={{ margin: 0 }}><span className="ac-sec-ic"><FiClock /></span>5. Recent Payments for this Customer</h3>
          <button type="button" className="ac-link" onClick={() => navigate("/accountant/payments/list")}>View All Payments &rsaquo;</button>
        </div>
        <div className="ac-table-wrap">
          <table className="ac-table ac-stack">
            <thead>
              <tr><th>Date</th><th>UTR No</th><th className="ac-num">Cash (₹)</th><th className="ac-num">TDS (₹)</th><th>Mode</th><th className="ac-num">Allocated Cash (₹)</th><th>Remarks</th><th>Created By</th></tr>
            </thead>
            <tbody>
              {history.length ? history.map((p) => (
                <tr key={p.id}>
                  <td>{showDate(p.payment_date)}</td><td>{p.reference_number || "—"}</td>
                  <td className="ac-num">{inr(p.received_amount)}</td>
                  <td className="ac-num">{inr(p.tds_amount)}</td>
                  <td>{MODE_LABEL[p.payment_mode] || p.payment_mode}</td>
                  <td className="ac-num">{inr(p.allocated_amount)}</td>
                  <td>{p.remarks || "—"}</td><td>{p.created_by || "—"}</td>
                </tr>
              )) : <EmptyRow cols={8} text={customer ? "No payments recorded for this customer" : "Select a customer to see their payments"} />}
            </tbody>
          </table>
        </div>
      </div>

      {prevOpen && <PreviousTdsModal invoices={previousCandidates} current={tds} onClose={() => setPrevOpen(false)} onApply={applyPrevious} />}
      {tdsEditOpen && customer && (
        <CustomerTdsModal customer={customer} onClose={() => setTdsEditOpen(false)} onSaved={afterTdsSaved} />
      )}
    </div>
  );
}

const TDS_BASES = [
  { key: "TAXABLE", label: "Taxable TDS", hint: "On the taxable value (before GST)" },
  { key: "INVOICE", label: "Invoice TDS", hint: "On the full invoice amount (incl. GST)" },
];

// Sets the customer's TDS (applicable, rate, basis) without leaving Record Payment -- the same
// setting and the same save as the TDS Settings page, for every record of this customer.
// "Apply to existing invoices" is ticked by default here, since the point is usually to get TDS
// onto the invoices being paid right now (only invoices with no TDS deducted yet are changed).
function CustomerTdsModal({ customer, onClose, onSaved }) {
  const [form, setForm] = useState(null); // { applicable, rate, basis, existing } once the current setting is loaded
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    fetchTdsSettings()
      .then((rows) => {
        if (!live) return;
        const mine = rows.filter((r) => customer.ids.includes(r.id));
        const on = mine.find((r) => r.tds_applicable);
        setForm({
          applicable: true, // opened to set TDS, so it starts ticked; untick it to switch TDS off
          rate: on?.tds_rate ?? "",
          basis: on?.tds_basis || "INVOICE",
          existing: true,
        });
      })
      .catch((err) => live && setLoadError(err.message || "Could not load this customer's TDS setting."));
    return () => { live = false; };
  }, [customer]);

  async function save() {
    const rate = Number(form.rate);
    if (form.applicable && !(rate > 0 && rate <= 100)) return setError("Enter a TDS rate between 0 and 100.");
    setSaving(true);
    setError("");
    try {
      const res = await saveTdsSettingsForRow(customer.ids, {
        tds_applicable: form.applicable,
        tds_rate: form.applicable ? rate : null,
        tds_basis: form.basis,
        apply_to_existing: form.existing,
      });
      const updated = res?.updated_invoices || 0;
      await onSaved(
        `TDS ${form.applicable ? `set to ${rate}%` : "switched off"} for ${customer.name}.${form.existing ? ` ${updated} invoice(s) updated.` : ""}`
      );
    } catch (err) {
      setError(err.message || "The TDS setting could not be saved.");
      setSaving(false);
    }
  }

  const patch = (change) => setForm((f) => ({ ...f, ...change }));

  return (
    <div className="ac-overlay" onMouseDown={() => !saving && onClose()}>
      <div className="ac-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="ac-head" style={{ marginBottom: 4 }}>
          <h3 style={{ margin: 0 }}>TDS for {customer.name}</h3>
          <button type="button" className="ac-link" aria-label="Close" onClick={onClose} disabled={saving}><FiX /></button>
        </div>
        {customer.ids.length > 1 && (
          <p className="ac-sub" style={{ fontSize: 14, marginTop: 0 }}>Saved for all {customer.ids.length} customer records with this name.</p>
        )}
        {loadError && <div className="ac-info error" role="alert"><FiAlertCircle /><span>{loadError}</span></div>}
        {!form && !loadError && <BrandLoader variant="compact" label="Loading" />}
        {form && (
          <>
            <label className="ac-checkline" style={{ marginBottom: 12 }}>
              <input type="checkbox" checked={form.applicable} onChange={(e) => patch({ applicable: e.target.checked })} /> TDS applicable
            </label>
            <div className="ac-field" style={{ marginBottom: 12 }}>
              <label>Calculate TDS on</label>
              <div className="tds-basis-options" role="radiogroup" aria-label="Calculate TDS on">
                {TDS_BASES.map((b) => (
                  <label key={b.key} className={`tds-basis-option ${form.basis === b.key ? "selected" : ""} ${form.applicable ? "" : "disabled"}`}>
                    <input type="radio" name="rp-tds-basis" value={b.key} checked={form.basis === b.key} disabled={!form.applicable}
                      onChange={() => patch({ basis: b.key })} />
                    <span><strong>{b.label}</strong><small>{b.hint}</small></span>
                  </label>
                ))}
              </div>
            </div>
            <div className="ac-field">
              <label>TDS Rate (%)</label>
              <input className="ac-input" type="number" min="0" max="100" step="0.01" disabled={!form.applicable} value={form.rate}
                onChange={(e) => patch({ rate: e.target.value })} />
            </div>
            <label className="ac-checkline" style={{ marginTop: 12 }}>
              <input type="checkbox" checked={form.existing} onChange={(e) => patch({ existing: e.target.checked })} />
              Also apply to existing invoices that have no TDS deducted yet
            </label>
          </>
        )}
        {error && <div className="ac-info error" style={{ marginTop: 12 }} role="alert"><FiAlertCircle /><span>{error}</span></div>}
        <div className="ac-modal-foot">
          <button type="button" className="ac-btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="ac-btn ac-btn-primary" onClick={save} disabled={saving || !form}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}

// Shown after a part payment recorded from a reminder: the reminder stays open, and this asks
// when to be reminded for the rest. Saving moves that same reminder to the new date and time
// (a reschedule, so its track shows Rescheduled); nothing new is created.
function NextReminderPrompt({ reminder, owed, onSaved }) {
  const [date, setDate] = useState("");
  const [time, setTime] = useState(reminder.due_time || "10:00");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [movedTo, setMovedTo] = useState(""); // set once the reminder has been rescheduled

  async function save(e) {
    e.preventDefault();
    if (!date) return setError("Please choose the next reminder date.");
    if (date < todayYmd()) return setError("The reminder date can't be in the past.");
    if (!time) return setError("Please choose a time.");
    setSaving(true);
    setError("");
    try {
      await rescheduleFollowUp(reminder.id, date, time, `Part payment received, ${money(owed)} still outstanding`);
      setMovedTo(showDue(date, time));
      await onSaved?.();
    } catch (err) {
      setError(err.message || "The reminder could not be rescheduled. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (movedTo) {
    return (
      <div className="ac-info ok" style={{ marginBottom: 16 }} role="status">
        <FiCheckCircle style={{ flexShrink: 0, marginTop: 2 }} /><span>Reminder rescheduled to {movedTo} for the remaining {money(owed)}.</span>
      </div>
    );
  }

  return (
    <form className="ac-info" style={{ marginBottom: 16, flexDirection: "column", gap: 12 }} onSubmit={save} noValidate>
      <span>
        <FiClock style={{ marginRight: 6, verticalAlign: "-2px" }} />
        Part payment recorded. <strong>{money(owed)}</strong> is still outstanding
        {reminder.scope === "INVOICE" ? ` on invoice ${reminder.invoice_number}` : " for this customer"}, so the reminder stays open.
        Choose when to be reminded next.
      </span>
      {error && <div className="ac-info error" role="alert"><FiAlertCircle style={{ flexShrink: 0, marginTop: 2 }} /><span>{error}</span></div>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <div className="ac-field">
          <label>Next Reminder Date *</label>
          <DateInput ariaLabel="Next reminder date" value={date} onChange={setDate} />
        </div>
        <div className="ac-field">
          <label>Time *</label>
          <input className="ac-input" type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Next reminder time" />
        </div>
        <button type="submit" className="ac-btn ac-btn-primary" disabled={saving}>{saving ? "Saving…" : "Reschedule Reminder"}</button>
      </div>
    </form>
  );
}

// Lists paid invoices that still have TDS pending, so the accountant can include it in this payment.
function PreviousTdsModal({ invoices, current, onClose, onApply }) {
  const [rows, setRows] = useState(() =>
    Object.fromEntries(invoices.map((i) => [i.id, { on: amt(current[i.id]) > 0, amount: current[i.id] || String(i.pending_tds) }]))
  );
  const [error, setError] = useState("");

  const chosen = invoices.filter((i) => rows[i.id]?.on);
  const total = r2(chosen.reduce((s, i) => s + amt(rows[i.id].amount), 0));
  const patch = (id, change) => setRows((r) => ({ ...r, [id]: { ...r[id], ...change } }));

  function apply() {
    for (const inv of chosen) {
      const a = amt(rows[inv.id].amount);
      if (!(a > 0)) return setError(`Enter the amount to deduct for ${inv.invoice_number}.`);
      if (a > inv.pending_tds + 0.005) return setError(`The amount for ${inv.invoice_number} is more than its pending TDS.`);
    }
    if (!chosen.length) return setError(invoices.length ? "Tick at least one invoice." : "This customer has no earlier invoice with pending TDS yet.");
    onApply(chosen.map((i) => ({ id: i.id, amount: amt(rows[i.id].amount) })));
  }

  return (
    <div className="ac-overlay" onMouseDown={onClose}>
      <div className="ac-modal" style={{ maxWidth: 560 }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="ac-head" style={{ marginBottom: 4 }}>
          <h3 style={{ margin: 0 }}>Add Previous TDS</h3>
          <button type="button" className="ac-link" aria-label="Close" onClick={onClose}><FiX /></button>
        </div>
        <p className="ac-sub" style={{ marginBottom: 12 }}>Select invoices with pending TDS to include in this payment.</p>
        <div className="ac-table-wrap">
          <table className="ac-table">
            <thead><tr><th /><th>Invoice No</th><th>Invoice Date</th><th className="ac-num">Pending TDS</th><th className="ac-num">Amount to Deduct</th></tr></thead>
            <tbody>
              {invoices.length ? invoices.map((inv) => (
                <tr key={inv.id}>
                  <td><input type="checkbox" aria-label={`Select ${inv.invoice_number}`} checked={Boolean(rows[inv.id]?.on)} onChange={(e) => patch(inv.id, { on: e.target.checked })} /></td>
                  <td>{inv.invoice_number}</td>
                  <td>{showDate(inv.invoice_date)}</td>
                  <td className="ac-num ac-money-red">{money(inv.pending_tds)}</td>
                  <td className="ac-num">
                    <input className="ac-alloc-input" type="number" min="0" max={inv.pending_tds} disabled={!rows[inv.id]?.on}
                      value={rows[inv.id]?.amount ?? ""} onChange={(e) => patch(inv.id, { amount: e.target.value })} />
                  </td>
                </tr>
              )) : <EmptyRow cols={5} text="This customer has no earlier invoice with pending TDS yet." />}
              {invoices.length > 0 && (
                <tr><td colSpan={4} style={{ fontWeight: 700 }}>Total Previous TDS</td><td className="ac-num" style={{ fontWeight: 700 }}>{money(total)}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {error && <div className="ac-info error" style={{ marginTop: 12 }} role="alert"><FiAlertCircle /><span>{error}</span></div>}
        <div className="ac-modal-foot">
          <button type="button" className="ac-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="ac-btn ac-btn-primary" disabled={!invoices.length} onClick={apply}>Apply</button>
        </div>
      </div>
    </div>
  );
}
