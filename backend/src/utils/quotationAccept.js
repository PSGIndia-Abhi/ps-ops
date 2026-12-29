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

// The web app's address, where the public Accept / Need More Info pages are: bestserve.co.in (the
// same host as the email's download links). Not FRONTEND_URL - on the server that is the company
// website (www.bestserve.in, without https://), which has no such pages, so the links failed there.
// QUOTATION_ACCEPT_BASE_URL can point them elsewhere; a missing https:// is added.
// On a developer's machine (FRONTEND_URL is a localhost address, e.g. http://localhost:5173) the
// links open the local web app instead, so Accept / Need More Info can be tried end to end locally.
// The live server's FRONTEND_URL is the company website, never localhost, so it keeps bestserve.co.in.
const LOCAL_WEB = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(String(process.env.FRONTEND_URL || "").trim())
  ? String(process.env.FRONTEND_URL).trim()
  : "";
const WEB_BASE = (() => {
  const raw = String(process.env.QUOTATION_ACCEPT_BASE_URL || (LOCAL_WEB ? LOCAL_WEB : "https://bestserve.co.in")).trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
})();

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

// The NEED MORE INFO button: the same kind of signed link to /quotation/more-info/<quotationId>, with
// its own purpose string (an Accept link cannot be used as a more-info link, or the other way round).
function infoKey() {
  const secret = process.env.QUOTATION_LINK_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");
  return crypto.createHmac("sha256", secret).update("crm-quotation-more-info-link").digest();
}
const infoSignature = (quotationId) => crypto.createHmac("sha256", infoKey()).update(String(quotationId)).digest("base64url");

/** The public "Need more info" link for a quotation. */
function quotationInfoUrl(quotationId) {
  return `${WEB_BASE}/quotation/more-info/${encodeURIComponent(quotationId)}?s=${infoSignature(quotationId)}`;
}

/** True when `s` from a "Need more info" link is genuine for this quotation. */
function verifyInfoLink(quotationId, s) {
  if (typeof s !== "string" || !s) return false;
  const want = Buffer.from(infoSignature(quotationId));
  const got = Buffer.from(s);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// The service agreement's own ACCEPT AGREEMENT / NEED MORE INFO buttons (in its email): the same kind
// of signed link, to /agreement/accept/<agreementId> and /agreement/more-info/<agreementId>, each
// with its own purpose string (a quotation link never opens an agreement, nor the other way round).
function signer(purpose) {
  return (id) => {
    const secret = process.env.QUOTATION_LINK_SECRET || process.env.JWT_SECRET;
    if (!secret) throw new Error("JWT_SECRET is not set");
    const key = crypto.createHmac("sha256", secret).update(purpose).digest();
    return crypto.createHmac("sha256", key).update(String(id)).digest("base64url");
  };
}
const agreementAcceptSignature = signer("crm-agreement-accept-link");
const agreementInfoSignature = signer("crm-agreement-more-info-link");
const same = (want, s) => {
  if (typeof s !== "string" || !s) return false;
  const a = Buffer.from(want);
  const b = Buffer.from(s);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/** The public Accept link for a service agreement. */
const agreementAcceptUrl = (agreementId) =>
  `${WEB_BASE}/agreement/accept/${encodeURIComponent(agreementId)}?s=${agreementAcceptSignature(agreementId)}`;
/** True when `s` from an agreement's Accept link is genuine for this agreement. */
const verifyAgreementAcceptLink = (agreementId, s) => same(agreementAcceptSignature(agreementId), s);
/** The public "Need more info" link for a service agreement. */
const agreementInfoUrl = (agreementId) =>
  `${WEB_BASE}/agreement/more-info/${encodeURIComponent(agreementId)}?s=${agreementInfoSignature(agreementId)}`;
/** True when `s` from an agreement's "Need more info" link is genuine for this agreement. */
const verifyAgreementInfoLink = (agreementId, s) => same(agreementInfoSignature(agreementId), s);

module.exports = {
  quotationAcceptUrl, verifyAcceptLink, quotationInfoUrl, verifyInfoLink,
  agreementAcceptUrl, verifyAgreementAcceptLink, agreementInfoUrl, verifyAgreementInfoLink,
};
