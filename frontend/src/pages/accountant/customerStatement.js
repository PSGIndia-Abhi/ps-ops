// The customer's invoice statement: the .xlsx a customer asks for before paying, to recheck
// what they owe. Exactly the columns of the format the collection team sends:
//   Customer Name | Inv No | Invoice Date | Month of Service | Taxable Value | Tax | Inv Value
// One row per unpaid or part-paid invoice (paid and cancelled ones are left out), oldest first.

import { apiFetch } from "../../api";
import { buildXlsx } from "../taskpro/xlsx";

// Same rule as the server (services/Tds.service.js): an invoice without a saved taxable value
// is taken as 18% GST included, so taxable = amount / 1.18.
const DEFAULT_GST_RATE = 18;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2026-04-29" -> "Apr-26". Month of Service is not stored; it is the invoice date's month.
function serviceMonth(ymd) {
  const [y, m] = String(ymd || "").split("-");
  return y && m ? `${MONTHS[Number(m) - 1]}-${y.slice(2)}` : "";
}

function taxableOf(i) {
  if (i.taxable_amount != null && Number(i.taxable_amount) > 0) return round2(i.taxable_amount);
  return round2(Number(i.invoice_amount) / (1 + DEFAULT_GST_RATE / 100));
}

const COLUMNS = [
  { label: "Customer Name", width: 52 },
  { label: "Inv  No", width: 30 },
  { label: "Invoice Date", width: 15 },
  { label: "Month of Service", width: 16 },
  { label: "Taxable Value", width: 15 },
  { label: "Tax", width: 13 },
  { label: "Inv Value", width: 15 },
];

// The invoices that go in the statement: still owed something, not cancelled.
export function statementInvoices(invoices) {
  return invoices
    .filter((i) => i.status !== "CANCELLED" && Number(i.pending_amount) > 0)
    .sort((a, b) => (a.invoice_date || "").localeCompare(b.invoice_date || "")
      || String(a.invoice_number).localeCompare(String(b.invoice_number), undefined, { numeric: true }));
}

const safeFileName = (s) => String(s || "customer").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

// Builds and saves the statement. Returns the number of invoices written (0 = nothing to send).
export function downloadCustomerStatement(customerName, invoices) {
  const list = statementInvoices(invoices);
  if (!list.length) return 0;

  const rows = list.map((i) => {
    const value = round2(i.invoice_amount);
    const taxable = taxableOf(i);
    return [
      i.customer_name || customerName,
      i.invoice_number,
      i.invoice_date ? { dmy: i.invoice_date } : "",
      serviceMonth(i.invoice_date),
      { money: taxable },
      { money: round2(value - taxable) },
      { money: value },
    ];
  });

  const fileName = `Statement - ${safeFileName(customerName)}.xlsx`;
  const blob = buildXlsx([{ name: "Statement", columns: COLUMNS, rows, headStyle: "peach" }]);
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(href);

  // Recorded in the audit log like every other export. Fire and forget.
  apiFetch("/api/audit-logs/export-event", {
    method: "POST",
    body: JSON.stringify({ report: `Customer Statement - ${customerName}`, file_name: fileName, rows: rows.length, format: "XLSX" }),
  }).catch(() => {});

  return rows.length;
}
