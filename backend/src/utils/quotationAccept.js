const crypto = require("crypto");

// ---------------------------------------------------------------------------
// The customer's "Accept quotation" link, printed as a button in the quotation PDF and its email.
// It opens the web app's public page /quotation/accept/<quotationId>?s=<signature> (no login).
//
// The link carries its own proof: an HMAC of the quotation id, keyed from QUOTATION_LINK_SECRET (or
// JWT_SECRET) - the same secret as the email's download links, with its own purpose string. Nothing
// is stored; a link cannot be guessed or moved to another quotation. It has no expiry of its own
// (a PDF is kept for a long time): the page refuses a cancelled quotation and one past its validity.
// ---------------------------------------------------------------------------

// The web app's address (the same host as the email's download links).
const WEB_BASE = (process.env.QUOTATION_ACCEPT_BASE_URL || process.env.FRONTEND_URL || process.env.PUBLIC_API_BASE_URL || "https://bestserve.co.in").replace(/\/+$/, "");

function acceptKey() {
  const secret = process.env.QUOTATION_LINK_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");
  return crypto.createHmac("sha256", secret).update("crm-quotation-accept-link").digest();
}
const acceptSignature = (quotationId) => crypto.createHmac("sha256", acceptKey()).update(String(quotationId)).digest("base64url");

/** The public Accept link for a quotation. */
function quotationAcceptUrl(quotationId) {
  return `${WEB_BASE}/quotation/accept/${encodeURIComponent(quotationId)}?s=${acceptSignature(quotationId)}`;
}

/** True when `s` from an Accept link is genuine for this quotation. */
function verifyAcceptLink(quotationId, s) {
  if (typeof s !== "string" || !s) return false;
  const want = Buffer.from(acceptSignature(quotationId));
  const got = Buffer.from(s);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

module.exports = { quotationAcceptUrl, verifyAcceptLink };
