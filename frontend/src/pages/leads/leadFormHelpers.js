// The commercial lead form's fixed lists and remark helpers - the web copy of the app's
// mobile/src/crm/commercialLeadForm.ts. Keep the two in step: a lead saved on one side is read
// back by the other.
//
// The server keeps one contact per lead and has no field for a typed "Other" source, so those are
// written into the remarks (notes) in a fixed shape, and read back from it when a lead is edited:
//
//   Source: <typed source>          <- first line, only when the source is Other
//   <the remarks>
//   Other contacts:                 <- last block, only when there are extra contacts
//   - Name | Designation | Phone | Alternate | Email

/** At most this many contacts besides the first. */
export const MAX_EXTRA_CONTACTS = 4;

/** The four sources a commercial lead may come from. 'referral' / 'other' are codes the server always accepts. */
const ALL_SOURCE_OPTIONS = [
  { value: "cold_call", label: "Cold call" },
  { value: "referral", label: "Referral" },
  { value: "telecall", label: "Telecall" },
  { value: "other", label: "Other" },
];
// What the form offers - "Other" is no longer offered (as in the app). A lead saved earlier with
// "Other" keeps it: the edit form adds the lead's own source to the list.
export const SOURCE_OPTIONS = ALL_SOURCE_OPTIONS.filter((o) => o.value !== "other");

const squash = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
const isColdCall = (s) => squash(s).startsWith("coldcall");
const isTelecall = (s) => squash(s).startsWith("telecall");

/** A stored source as the form's choice: one of the four, or the lead's own older source as it is. */
export function sourceChoice(stored) {
  const raw = String(stored ?? "").trim();
  if (!raw) return "";
  if (isColdCall(raw)) return "cold_call";
  if (isTelecall(raw)) return "telecall";
  if (squash(raw) === "referral") return "referral";
  if (squash(raw) === "other") return "other";
  return raw;
}

/**
 * What is sent for a choice. Cold call / Telecall must be names in the lead source master: the
 * master's own spelling is used when it has one ("Cold Call", "Tele-calling").
 */
export function sourceToSave(choice, masterNames = []) {
  if (choice === "cold_call") return masterNames.find(isColdCall) ?? "Cold call";
  if (choice === "telecall") return masterNames.find(isTelecall) ?? "Telecall";
  return choice;
}

/** The dropdown value for a stored designation: a listed one, or "Other" with the text typed (`listed` null: as saved). */
export function splitDesignation(stored, listed) {
  const raw = String(stored ?? "").trim();
  if (!raw) return { designation: "", designationOther: "" };
  // No list given: any saved title is kept as it is (the dropdown adds it to its options).
  const hit = listed ? listed.find((d) => d.toLowerCase() === raw.toLowerCase()) : raw;
  return hit ? { designation: hit, designationOther: "" } : { designation: "Other", designationOther: raw };
}

/** What is saved for a designation choice. */
export const designationText = (designation, other) => String(designation === "Other" ? other : designation || "").trim();

export const emptyContact = () => ({ name: "", designation: "", designationOther: "", phone: "", alternatePhone: "", email: "" });

const SOURCE_PREFIX = "Source: ";
const CONTACTS_HEAD = "Other contacts:";

/** The notes as saved: the typed source, the remarks, then the extra contacts. */
export function composeRemarks(remarks, sourceOther, contacts) {
  const parts = [];
  if (sourceOther.trim()) parts.push(`${SOURCE_PREFIX}${sourceOther.trim()}`);
  if (remarks.trim()) parts.push(remarks.trim());
  if (contacts.length) {
    const clean = (s) => String(s || "").replace(/[|\n]/g, " ").trim();
    parts.push(
      [
        CONTACTS_HEAD,
        ...contacts.map((c) => `- ${[c.name, designationText(c.designation, c.designationOther), c.phone, c.alternatePhone, c.email].map(clean).join(" | ")}`),
      ].join("\n"),
    );
  }
  return parts.join("\n");
}

/** The other way round, for editing a saved lead. `listed`: the designation master's titles. */
export function splitRemarks(notes, sourceIsOther, listed) {
  let text = String(notes ?? "").replace(/\r/g, "");
  let sourceOther = "";
  const contacts = [];

  if (sourceIsOther && text.startsWith(SOURCE_PREFIX)) {
    const end = text.indexOf("\n");
    sourceOther = (end < 0 ? text : text.slice(0, end)).slice(SOURCE_PREFIX.length).trim();
    text = end < 0 ? "" : text.slice(end + 1);
  }

  const at = text.startsWith(CONTACTS_HEAD) ? 0 : text.lastIndexOf(`\n${CONTACTS_HEAD}`);
  if (at >= 0) {
    const block = text.slice(at).replace(/^\n/, "").split("\n").slice(1);
    const rows = block.filter((l) => l.startsWith("- "));
    // Only taken apart when every line has the saved shape; otherwise the text stays in the remarks.
    if (rows.length && rows.length === block.filter((l) => l.trim()).length) {
      for (const row of rows) {
        const [name = "", designation = "", phone = "", alternatePhone = "", email = ""] = row.slice(2).split(" | ");
        contacts.push({ name, ...splitDesignation(designation, listed), phone, alternatePhone, email });
      }
      text = text.slice(0, at);
    }
  }
  return { remarks: text.trim(), sourceOther, contacts };
}

const GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** A GST number as typed: capitals, no spaces, at most 15 characters. */
export const cleanGst = (v) => String(v ?? "").replace(/[^0-9a-z]/gi, "").toUpperCase().slice(0, 15);
/** What is wrong with a GST number, or "" when it is fine or empty (it is optional). The server checks the same. */
export function gstProblem(v) {
  if (!v) return "";
  if (v.length !== 15) return "A GST number has 15 characters.";
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const n = GST_CHARS.indexOf(v[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(n / 36) + (n % 36);
  }
  const ok = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][0-9A-Z][0-9A-Z]$/.test(v) && GST_CHARS[(36 - (sum % 36)) % 36] === v[14];
  return ok ? "" : "This GST number is not correct - check it.";
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const phoneProblem = (v) => (!v ? "Enter the phone number." : v.length !== 10 ? "Enter a 10-digit number." : !/^[6-9]/.test(v) ? "Mobile numbers start with 6, 7, 8 or 9." : "");

/** An extra contact: name and phone are needed; email is optional. */
const DUPLICATE_PHONE = "This number is already used for another contact on this lead.";
const phoneKey = (v) => String(v || "").replace(/\D/g, "").slice(-10);

/** `taken`: numbers already on the lead (the main contact's and the contacts above) - each may appear once. */
export function extraContactProblems(c, taken = []) {
  const found = {};
  const used = new Set(taken.map(phoneKey).filter(Boolean));
  if (c.name.trim().length < 2) found.name = "Enter the contact person's name.";
  if (phoneProblem(c.phone)) found.phone = phoneProblem(c.phone);
  else if (used.has(phoneKey(c.phone))) found.phone = DUPLICATE_PHONE;
  if (c.alternatePhone) {
    if (phoneProblem(c.alternatePhone)) found.alternatePhone = phoneProblem(c.alternatePhone);
    else if (phoneKey(c.alternatePhone) === phoneKey(c.phone)) found.alternatePhone = "This is the same as the phone number.";
    else if (used.has(phoneKey(c.alternatePhone))) found.alternatePhone = DUPLICATE_PHONE;
  }
  if (c.designation === "Other" && !c.designationOther.trim()) found.designationOther = "Type the designation.";
  if (c.email.trim() && !EMAIL.test(c.email.trim())) found.email = "That email looks incomplete.";
  return found;
}
