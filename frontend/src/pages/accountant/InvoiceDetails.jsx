import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { FiPhone, FiPlusCircle } from "react-icons/fi";
import { Badge, DataError, EmptyRow } from "./ui";
import { money } from "./format";
import { fetchInvoice, showDate, ymd } from "./data";
import { fetchCustomerContact } from "./followups";
import ChangeHistory from "./ChangeHistory";
import ReturnCopyCard from "./ReturnCopyCard";
import BackButton from "../../components/BackButton";

const dash = (v) => (v == null || v === "" ? "—" : v);
const MODE_LABEL = { CASH: "Cash", UPI: "UPI", BANK_TRANSFER: "Bank Transfer", NEFT: "NEFT", CHEQUE: "Cheque", CARD: "Card", OTHER: "Other" };

export default function InvoiceDetails() {
  const navigate = useNavigate();
  const { invoiceId } = useParams();
  const [invoice, setInvoice] = useState(null);
  const [error, setError] = useState("");
  const [phone, setPhone] = useState(null);

  const [attempt, setAttempt] = useState(0); // bumped by "Try again" to load the invoice again

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchInvoice(invoiceId);
        if (!cancelled) {
          setInvoice(data);
          setError("");
        }
      } catch (err) {
        if (!cancelled) setError(err.message || "Could not load this invoice");
      }
    })();
    return () => { cancelled = true; };
  }, [invoiceId, attempt]);

  // The customer's phone, for the Call Customer button.
  const customerId = invoice?.customer_id || "";
  useEffect(() => {
    if (!customerId) return undefined;
    let cancelled = false;
    fetchCustomerContact(customerId)
      .then((c) => { if (!cancelled) setPhone(c?.phone || null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [customerId]);

  const total = Number(invoice?.invoice_amount) || 0;
  const paid = Number(invoice?.paid_amount) || 0;
  const pending = Number(invoice?.pending_amount) || 0;
  const status = invoice?.display_status || invoice?.status;
  const tds = invoice?.tds;

  // Payment history comes from the payments applied to this invoice.
  const payments = (invoice?.allocations || []).map((a) => ({
    id: a.id,
    date: ymd(a.payment_date),
    amount: Number(a.allocated_amount) || 0,
    tds: Number(a.tds_amount) || 0,
    mode: MODE_LABEL[a.payment_mode] || a.payment_mode,
    reference: a.reference_number || "",
    received_by: a.received_by || "",
  }));


  const info = [
    ["Invoice Date", showDate(invoice?.invoice_date)],
    ["Due Date", showDate(invoice?.due_date)],
    ["Customer", invoice?.customer_name],
    ["Site", invoice?.site_name],
    ["Invoice Amount", invoice ? money(total) : null],
    ["Remarks", invoice?.remarks],
    ["Created On", showDate(invoice?.created_at)],
  ];


  return (
    <div className="ac-page">
      <BackButton fallback="/accountant/invoices/list" label="Back to invoices" />
      <div className="ac-crumb">
        <button type="button" onClick={() => navigate("/accountant/invoices/list")}>Invoices</button>
        {" / "}{dash(invoice?.invoice_number)}
      </div>

      <DataError error={error} onRetry={() => setAttempt((n) => n + 1)} />

      <div className="ac-head">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <h2 className="ac-title">{dash(invoice?.invoice_number)}</h2>
          {invoice && <Badge value={status} />}
        </div>
        <div className="ac-actions">
          <button type="button" className="ac-btn ac-btn-primary" disabled={!invoice || pending <= 0 || status === "CANCELLED"}
            onClick={() => navigate("/accountant/payments/record", { state: { customerId: invoice.customer_id } })}>
            <FiPlusCircle /> Record Payment
          </button>
          {phone ? (
            <a className="ac-btn" href={`tel:${phone.replace(/[^\d+]/g, "")}`}><FiPhone /> Call Customer</a>
          ) : (
            <button type="button" className="ac-btn" disabled title="No phone number is saved for this customer"><FiPhone /> Call Customer</button>
          )}
        </div>
      </div>

      <div className="ac-stats">
        <div className="ac-stat blue"><div className="ac-stat-label">Invoice Amount</div><div className="ac-stat-value">{invoice ? money(total) : "—"}</div></div>
        <div className="ac-stat green"><div className="ac-stat-label">Paid Amount</div><div className="ac-stat-value">{invoice ? money(paid) : "—"}</div></div>
        <div className="ac-stat orange"><div className="ac-stat-label">Pending Amount</div><div className="ac-stat-value">{invoice ? money(pending) : "—"}</div></div>
        <div className="ac-stat red"><div className="ac-stat-label">Due Date</div><div className="ac-stat-value">{dash(showDate(invoice?.due_date))}</div></div>
      </div>

      <div className="ac-detail-grid ac-detail-grid-3">
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="ac-card">
            <h3 className="ac-card-title">Invoice Information</h3>
            <dl className="ac-kv">
              {info.map(([k, v]) => (
                <div key={k} style={{ display: "contents" }}><dt>{k}</dt><dd>{dash(v)}</dd></div>
              ))}
            </dl>
            <p className="ac-sub" style={{ marginTop: 14 }}>No invoice file attached</p>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="ac-card">
            <h3 className="ac-card-title">Payment History</h3>
            <div className="ac-table-wrap">
              <table className="ac-table ac-stack">
                <thead><tr><th>Date</th><th className="ac-num">Cash</th><th className="ac-num">TDS</th><th>Mode</th><th>UTR No</th><th>Received By</th></tr></thead>
                <tbody>
                  {payments.length ? payments.map((p) => (
                    <tr key={p.id}>
                      <td>{showDate(p.date)}</td><td className="ac-num">{money(p.amount)}</td><td className="ac-num">{money(p.tds)}</td><td>{p.mode}</td>
                      <td>{dash(p.reference)}</td><td>{dash(p.received_by)}</td>
                    </tr>
                  )) : <EmptyRow cols={6} text="No payments recorded" />}
                </tbody>
              </table>
            </div>
          </div>

          <div className="ac-card">
            <h3 className="ac-card-title">TDS Information</h3>
            {tds && tds.tds_applicable ? (
              <>
                <div className="ac-mini-stats" style={{ marginBottom: 12 }}>
                  <div><div className="ac-mini-label">TDS Rate</div><div className="ac-mini-value">{Number(tds.tds_rate)}%</div></div>
                  <div>
                    <div className="ac-mini-label">TDS On</div>
                    <div className="ac-mini-value">
                      {tds.tds_basis === "TAXABLE"
                        ? `Taxable value${invoice.taxable_amount != null ? ` (${money(invoice.taxable_amount)})` : " (amount ÷ 1.18)"}`
                        : "Invoice amount"}
                    </div>
                  </div>
                  <div><div className="ac-mini-label">Expected TDS</div><div className="ac-mini-value">{money(tds.expected_tds)}</div></div>
                  <div><div className="ac-mini-label">Deducted TDS</div><div className="ac-mini-value green">{money(tds.deducted_tds)}</div></div>
                  <div><div className="ac-mini-label">Pending TDS</div><div className="ac-mini-value red">{money(tds.pending_tds)}</div></div>
                  <div><div className="ac-mini-label">Status</div><div className="ac-mini-value"><Badge value={tds.status} /></div></div>
                </div>
                <div className="ac-table-wrap">
                  <table className="ac-table ac-stack">
                    <thead><tr><th>Date</th><th>Payment No</th><th className="ac-num">Amount</th><th>Type</th><th>Remarks</th></tr></thead>
                    <tbody>
                      {(invoice.tds_history || []).length ? invoice.tds_history.map((h) => (
                        <tr key={h.id}>
                          <td>{showDate(h.payment_date)}</td><td>{h.payment_number}</td><td className="ac-num">{money(h.tds_amount)}</td>
                          <td>{h.tds_type === "PREVIOUS" ? "Previous" : "Current"}</td><td>{dash(h.remarks)}</td>
                        </tr>
                      )) : <EmptyRow cols={5} text="No TDS deducted yet" />}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className="ac-sub">TDS is not applicable for this invoice.</p>
            )}
          </div>
        </div>

        {/* Third column, beside Payment History and TDS Information. */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {invoice && <ReturnCopyCard invoice={invoice} key={invoice.id} />}
        </div>
      </div>

      {invoice && <ChangeHistory invoiceId={invoiceId} key={`${invoiceId}-${attempt}`} />}
    </div>
  );
}
