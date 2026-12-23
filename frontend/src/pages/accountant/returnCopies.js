// Invoice return copies (the customer's signed / stamped copy of an invoice) - API helpers for the
// Accountant Panel. Backend: backend/src/routes/return-copies.routes.js. Phase 1: optional, it
// never blocks a payment.
import { apiFetch, safeJson } from "../../api";

export const MAX_RETURN_COPY_NOTE = 300;
// Ids go in the URL, so keep each /status call short: 500 UUIDs make an ~18.5 KB URL, which the
// server rejects (431). 100 is ~3.7 KB, safe behind a proxy too. The server allows up to 500.
const STATUS_BATCH = 100;
const MAX_SIDE = 1600; // photos are shrunk to this many pixels on the longer side before upload

// An Error that also carries the server's code (and, for ALREADY_ADDED, the invoices).
async function request(url, options) {
  const res = await apiFetch(url, options);
  if (!res) throw new Error("You need to log in again");
  const data = await safeJson(res);
  if (!res.ok) {
    // A 404 with no code of ours: the server doesn't have return copies yet (backend not updated).
    const fallback = res.status === 404 && !data?.code
      ? "Return copies aren't available on the server yet. The backend needs to be updated."
      : "The server could not do this. Please try again.";
    const err = new Error(data?.error || fallback);
    err.code = data?.code || null;
    err.invoices = data?.invoices || null;
    throw err;
  }
  return data;
}

// { [invoiceId]: { added, return_copy_id, received_on, required } } for any number of ids.
// at (optional, ISO date-time): the answer for that moment, e.g. when a payment was recorded.
export async function fetchReturnCopyStatus(invoiceIds, at) {
  const ids = [...new Set((invoiceIds || []).filter(Boolean))];
  const out = {};
  for (let i = 0; i < ids.length; i += STATUS_BATCH) {
    const part = ids.slice(i, i + STATUS_BATCH);
    const q = `invoice_ids=${part.map(encodeURIComponent).join(",")}${at ? `&at=${encodeURIComponent(at)}` : ""}`;
    const data = await request(`/api/return-copies/status?${q}`);
    Object.assign(out, data.status || {});
  }
  return out;
}

// The active return copy of one invoice, or null.
export async function fetchInvoiceReturnCopy(invoiceId) {
  const data = await request(`/api/return-copies?invoice_id=${encodeURIComponent(invoiceId)}`);
  return (data.return_copies || [])[0] || null;
}

// Uploads one return copy for invoices of ONE customer record.
export async function uploadReturnCopy({ invoiceIds, receivedOn, note, photos }) {
  const form = new FormData();
  form.append("invoice_ids", JSON.stringify(invoiceIds));
  form.append("received_on", receivedOn);
  if (note) form.append("note", note);
  for (const p of photos) form.append("photos", p, p.name);
  const data = await request("/api/return-copies", { method: "POST", body: form });
  return data.return_copy;
}

export const removeReturnCopy = (id, reason) =>
  request(`/api/return-copies/${encodeURIComponent(id)}/remove`, { method: "POST", body: JSON.stringify({ reason }) });

// The file name a downloaded return copy photo gets, e.g. "BSPMPL26-27-961-return-copy-1.jpg".
export function returnCopyFileName(invoiceNumber, index, fileType) {
  const ext = { "image/png": "png", "image/webp": "webp" }[fileType] || "jpg";
  const base = String(invoiceNumber || "invoice").replace(/[^\w.-]+/g, "-");
  return `${base}-return-copy-${index + 1}.${ext}`;
}

// Saves one photo to the computer (the browser's Downloads).
export async function downloadPhoto(path, fileName) {
  const url = await photoObjectUrl(path);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Saves every photo of the invoice's current return copy. Returns how many were saved.
export async function downloadInvoiceReturnCopy(invoiceId, invoiceNumber) {
  const copy = await fetchInvoiceReturnCopy(invoiceId);
  if (!copy || !copy.photos?.length) throw new Error("This invoice has no return copy now.");
  for (const [i, p] of copy.photos.entries()) {
    await downloadPhoto(p.path, returnCopyFileName(invoiceNumber, i, p.file_type));
  }
  return copy.photos.length;
}

// A photo path (/api/return-copies/files/<id>) as an object URL the page can show; the image
// needs the login token, so it cannot be put straight into <img src>. Revoke it when done.
export async function photoObjectUrl(path) {
  const res = await apiFetch(path);
  if (!res || !res.ok) throw new Error("Could not load the photo");
  return URL.createObjectURL(await res.blob());
}

// Shrinks a photo in the browser to at most 1600 px on its longer side, as JPEG. Keeps the
// original when it is already small enough or the browser cannot read it (the server then
// checks the type).
export async function shrinkPhoto(file) {
  const kind = (file.type || "").toLowerCase();
  if (!/^image\/(jpeg|png|webp)$/.test(kind) && kind !== "") return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024) {
    bitmap.close?.();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // PNG transparency becomes white, not black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  if (!blob || blob.size >= file.size) return file;
  const base = String(file.name || "return-copy").replace(/\.[^.]+$/, "") || "return-copy";
  return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
}

// "2026-12-15T11:20:00+05:30" -> "15/12/2026, 11:20 am"
export function showDateTime(isoText) {
  if (!isoText) return "";
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" });
}
