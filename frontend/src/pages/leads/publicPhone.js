/** A 10-digit Indian mobile number (a +91 / 0 in front is fine) - the server checks it the same way. */
export function validPhone(value) {
  const d = String(value || "").replace(/\D/g, "");
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d.length === 11 && d.startsWith("0") ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(ten);
}
