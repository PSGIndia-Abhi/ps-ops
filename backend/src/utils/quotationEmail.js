// The quotation email: the designed HTML email (logo, greeting, attachments, About Us panel,
// certifications, client logos, signature) that goes to a lead with its quotation PDF attached.
// The company profile (13 MB) is not attached - the "View Company Profile" button links to it on
// the website, so the email stays small and quick. Sent from the company mailbox (SMTP_USER, info@bestserve.in) by
// POST /api/crm/leads/:id/quotations/:quotationId/send-email.
//
// Email clients (Gmail, Outlook) ignore most CSS, SVG and background images, so the layout is
// tables with inline styles, and the About Us panel and the certificate row are ready-made
// images (backend/assets/email). Those images are served publicly at EMAIL_ASSET_BASE_URL
// (index.js mounts /api/public/email-assets) so the client's mail app can load them.

const crypto = require("crypto");

const ASSET_BASE = (process.env.EMAIL_ASSET_BASE_URL || "https://bestserve.co.in/api/public/email-assets").replace(/\/+$/, "");
// Where the client's download links point (the public site, which forwards /api to this backend).
const PUBLIC_BASE = (process.env.PUBLIC_API_BASE_URL || "https://bestserve.co.in").replace(/\/+$/, "");
// The company profile on the website; the email's download link goes through this backend
// (GET /api/crm/public/company-profile) so it downloads instead of opening in the browser.
const PROFILE_URL = process.env.COMPANY_PROFILE_URL || "https://bestserve.co.in/BestServe_Company_Profile.pdf";
const PROFILE_DOWNLOAD_URL = `${PUBLIC_BASE}/api/crm/public/company-profile`;
// How long a quotation's download link in an email keeps working (days).
const LINK_DAYS = Number(process.env.QUOTATION_LINK_DAYS) > 0 ? Number(process.env.QUOTATION_LINK_DAYS) : 365;
const WEBSITE = "www.bestserve.in";
const COMPANY_EMAIL = "info@bestserve.in";
const COMPANY_PHONES = ["8884442625", "9620427000"];

// The client logos, in the order the company wants them shown (files in backend/assets/email/clients).
const CLIENTS = [
  ["taj-sats", "Taj SATS Air Catering"],
  ["mtr", "MTR Foods"],
  ["empire", "NKP Empire Ventures"],
  ["kitchens", "Loyal Hospitality (Kitchens@)"],
  ["swiggy", "Swiggy Kitchens"],
  ["rameshwaram", "The Rameshwaram Cafe"],
  ["makemytrip", "MakeMyTrip"],
  ["narayana-health", "Narayana Health"],
  ["narayana-nethralaya", "Narayana Nethralaya"],
  ["nimhans", "NIMHANS"],
  ["cadabams", "Cadabams"],
  ["nu-hospitals", "NU Hospitals"],
  ["kalpataru", "Kalpataru"],
  ["lsg-sky-chefs", "LSG Sky Chefs"],
  ["toit", "TOIT Brewpubs"],
  ["chai-days", "Chai Days"],
  ["dhruvatare", "Hotel Dhruvatare"],
  ["promount", "The Promont"],
  ["adarsh", "Adarsh Developers"],
  ["br-ambedkar", "Dr. B.R. Ambedkar Medical College & Hospital"],
  ["sds-rajiv-gandhi", "SDS Rajiv Gandhi Hospital"],
  ["drdo", "DRDO Chitradurga"],
  ["organic", "Organic Industries"],
  ["health-glow", "Health & Glow"],
];

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
const telHref = (phone) => `tel:${String(phone).replace(/[^\d+]/g, "")}`;

/** The client logos as table rows, 8 to a row (4 on a phone, where the mail app allows it). */
function clientRows() {
  const rows = [];
  for (let i = 0; i < CLIENTS.length; i += 8) {
    const cells = CLIENTS.slice(i, i + 8)
      .map(
        ([file, name]) =>
          `<td class="cl" width="12.5%" align="center" valign="middle" style="padding:4px;">` +
          `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
          `<td align="center" valign="middle" height="52" style="height:52px;border:1px solid #ECEEF1;border-radius:6px;background:#FFFFFF;padding:6px;">` +
          `<img src="${ASSET_BASE}/clients/${file}.png" alt="${esc(name)}" width="70" style="display:block;width:70px;max-width:100%;height:auto;max-height:40px;border:0;outline:none;text-decoration:none;">` +
          `</td></tr></table></td>`
      )
      .join("");
    rows.push(`<tr>${cells}</tr>`);
  }
  return rows.join("");
}

/**
 * The email's subject, HTML and plain-text bodies.
 * @param {{ clientName: string, fileName: string, sender: { name?: string, designation?: string, phone?: string } | null }} p
 */
// ---- the quotation's download link ------------------------------------------------------------
// The client has no login, so the link carries its own proof: an expiry time and an HMAC of the
// quotation id + expiry, keyed from JWT_SECRET (or QUOTATION_LINK_SECRET). Nothing is stored; a
// link cannot be guessed or changed to another quotation, and stops working after LINK_DAYS.
function linkKey() {
  const secret = process.env.QUOTATION_LINK_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");
  return crypto.createHmac("sha256", secret).update("crm-quotation-download-link").digest();
}
const linkSignature = (quotationId, expires) =>
  crypto.createHmac("sha256", linkKey()).update(`${quotationId}.${expires}`).digest("base64url");

/** The public download link for a quotation's PDF, valid for LINK_DAYS. */
function quotationDownloadUrl(quotationId) {
  const expires = Math.floor(Date.now() / 1000) + LINK_DAYS * 24 * 60 * 60;
  const sig = linkSignature(quotationId, expires);
  return `${PUBLIC_BASE}/api/crm/public/quotations/${encodeURIComponent(quotationId)}/pdf?e=${expires}&s=${sig}`;
}

/** True when `e` / `s` from a download link are genuine for this quotation and not expired. */
function verifyQuotationLink(quotationId, e, s) {
  const expires = Number(e);
  if (!Number.isInteger(expires) || expires < Math.floor(Date.now() / 1000) || typeof s !== "string") return false;
  const want = Buffer.from(linkSignature(String(quotationId), expires));
  const got = Buffer.from(s);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/** One downloadable file in the email: a PDF badge, its name, and a Download button. */
function fileRow({ title, caption, href }) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #ECEEF1;border-radius:10px;margin-top:12px;">
<tr>
<td width="56" valign="middle" style="padding:14px 0 14px 16px;">
<a href="${esc(href)}" target="_blank" style="text-decoration:none;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="40" height="48" align="center" valign="middle" bgcolor="#BD2727" style="width:40px;height:48px;background:#BD2727;border-radius:4px;color:#FFFFFF;font-size:11px;font-weight:bold;">PDF</td></tr></table></a>
</td>
<td valign="middle" style="padding:14px 12px;">
<a href="${esc(href)}" target="_blank" style="font-size:14px;font-weight:bold;color:#1B2430;text-decoration:none;">${esc(title)}</a>
<div style="font-size:12px;color:#5B6472;padding-top:2px;">${caption}</div>
</td>
<td width="1" valign="middle" align="right" style="padding:14px 16px 14px 0;white-space:nowrap;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="#0070A8" style="border-radius:8px;background:#0070A8;">
<a href="${esc(href)}" target="_blank" style="display:inline-block;padding:10px 16px;font-size:13px;font-weight:bold;color:#FFFFFF;text-decoration:none;border-radius:8px;">Download</a>
</td>
</tr></table>
</td>
</tr>
</table>`;
}

/**
 * The email's subject, HTML and plain-text bodies. `quotationId` makes the quotation's download link.
 * @param {{ quotationId?: string, clientName: string, fileName: string, sender: { name?: string, designation?: string, phone?: string } | null }} p
 */
function buildQuotationEmail({ quotationId, clientName, fileName, sender }) {
  const quotationUrl = quotationId ? quotationDownloadUrl(quotationId) : null;
  const client = String(clientName || "").trim();
  const name = sender?.name?.trim() || "";
  const designation = sender?.designation?.trim() || "";
  const phone = sender?.phone?.trim() || "";
  const subject = `Pest Control Proposal${client ? ` - ${client}` : ""} - Bestserve Pest Management Pvt. Ltd.`;
  const forClient = client ? ` for <strong>${esc(client)}</strong>` : "";

  const html = `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>${esc(subject)}</title>
<style>
  body { margin:0; padding:0; }
  a { color:#0070A8; }
  @media only screen and (max-width:780px) {
    .wrap { width:100% !important; }
    .px { padding-left:20px !important; padding-right:20px !important; }
    .cl { display:inline-block !important; width:25% !important; box-sizing:border-box; }
    .btn { display:block !important; width:100% !important; }
    .btn-gap { display:block !important; height:10px !important; width:auto !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:#F1F3F6;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your pest control proposal from Bestserve Pest Management Pvt. Ltd. is attached.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F1F3F6;">
<tr><td align="center" style="padding:24px 10px;">
<table role="presentation" class="wrap" width="760" cellpadding="0" cellspacing="0" border="0" style="width:760px;max-width:760px;background:#FFFFFF;border:1px solid #E3E6EB;border-radius:10px;font-family:Arial,Helvetica,sans-serif;color:#1B2430;">

<tr><td style="padding:0;font-size:0;line-height:0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="50%" height="4" bgcolor="#BD2727" style="height:4px;background:#BD2727;font-size:0;line-height:0;">&nbsp;</td>
<td width="50%" height="4" bgcolor="#008DD2" style="height:4px;background:#008DD2;font-size:0;line-height:0;">&nbsp;</td>
</tr></table>
</td></tr>

<tr><td class="px" style="padding:22px 36px;border-bottom:1px solid #ECEEF1;">
<img src="${ASSET_BASE}/logo.png" alt="Bestserve Pest Management Pvt. Ltd." width="250" style="display:block;width:250px;max-width:100%;height:auto;border:0;">
</td></tr>

<tr><td class="px" style="padding:30px 36px 6px;font-size:16px;line-height:1.7;color:#2B3440;">
<p style="margin:0 0 14px;font-weight:bold;color:#1B2430;">Dear Sir/Madam,</p>
<p style="margin:0 0 14px;">Greetings from Bestserve Pest Management Pvt. Ltd.</p>
<p style="margin:0;">Please find attached our <strong>pest control proposal</strong>${forClient}. You can also download it, along with our <strong>company profile</strong>, below.</p>
</td></tr>

<tr><td class="px" style="padding:12px 36px 30px;">
${quotationUrl ? fileRow({ title: client ? `Quotation - ${client}` : "Quotation", caption: "PDF &middot; tap to download", href: quotationUrl }) : ""}
${fileRow({ title: "Company Profile", caption: "PDF &middot; tap to download", href: PROFILE_DOWNLOAD_URL })}
</td></tr>

<tr><td class="px" style="padding:0 36px;">
<img src="${ASSET_BASE}/about.jpg" alt="About Bestserve: 14+ years of experience, 400+ corporate clients, 7 industries served - healthcare, hospitality, food processing, aviation catering, retail, corporate offices and manufacturing." width="688" style="display:block;width:100%;max-width:688px;height:auto;border:0;border-radius:12px;">
</td></tr>

<tr><td class="px" style="padding:28px 36px 0;">
<div style="font-size:12px;font-weight:bold;color:#5B6472;letter-spacing:1.2px;padding-bottom:12px;border-bottom:1px solid #ECEEF1;">CERTIFIED &amp; ACCREDITED</div>
<img src="${ASSET_BASE}/certs.png" alt="ISO 9001:2015, ISO 14001:2015, ISO 45001:2018, Member of the Indian Pest Control Association, Envu Pest Expert Alliance 2026" width="688" style="display:block;width:100%;max-width:688px;height:auto;border:0;margin-top:14px;">
</td></tr>

<tr><td class="px" style="padding:30px 32px 6px;">
<div style="font-size:12px;font-weight:bold;color:#5B6472;letter-spacing:1.2px;padding:0 4px 12px;margin-bottom:8px;border-bottom:1px solid #ECEEF1;">OUR VALUED CLIENTS</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${clientRows()}</table>
<div style="font-size:12px;color:#5B6472;text-align:center;padding:10px 0 0;">&hellip;and 400+ more organisations across South India</div>
</td></tr>

<tr><td class="px" style="padding:26px 36px 0;font-size:16px;line-height:1.6;color:#2B3440;">
<p style="margin:0 0 14px;">Looking forward to working together.</p>
<p style="margin:0;">Best Regards,</p>
</td></tr>

<tr><td class="px" style="padding:18px 36px 30px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #ECEEF1;"><tr>
<td style="padding-top:18px;border-left:3px solid #BD2727;padding-left:16px;font-size:13px;line-height:1.7;color:#3A4553;">
${name ? `<div style="font-size:17px;font-weight:bold;color:#1B2430;">${esc(name)}</div>` : ""}
${designation ? `<div style="font-size:13px;font-weight:bold;color:#0070A8;">${esc(designation)}</div>` : ""}
${phone ? `<div>Mobile: <a href="${esc(telHref(phone))}" style="color:#0070A8;text-decoration:none;">${esc(phone)}</a></div>` : ""}
<div style="font-weight:bold;color:#1B2430;padding-top:8px;">Bestserve Pest Management Pvt. Ltd.</div>
<div>Call us: ${COMPANY_PHONES.map((p) => `<a href="${telHref(p)}" style="color:#0070A8;text-decoration:none;">${p}</a>`).join(" / ")}</div>
<div>Email: <a href="mailto:${COMPANY_EMAIL}" style="color:#0070A8;text-decoration:none;">${COMPANY_EMAIL}</a></div>
<div>Web: <a href="https://${WEBSITE}" style="color:#0070A8;text-decoration:none;">${WEBSITE}</a></div>
<div style="font-size:12px;color:#5B6472;">Open Mon&ndash;Sun, 24 hrs</div>
</td>
</tr></table>
</td></tr>

<tr><td align="center" style="background:#F7F8FA;border-top:1px solid #ECEEF1;padding:16px 36px;font-size:11px;line-height:1.6;color:#6B7480;border-radius:0 0 10px 10px;">
Bestserve Pest Management Pvt. Ltd. &middot; Bangalore &middot; <a href="https://${WEBSITE}" style="color:#6B7480;">${WEBSITE}</a><br>
This email and its attachments are intended for the addressee only.
</td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    "Dear Sir/Madam,",
    "",
    "Greetings from Bestserve Pest Management Pvt. Ltd.",
    "",
    `Please find attached our pest control proposal${client ? ` for ${client}` : ""}.`,
    ...(quotationUrl ? [`Download the quotation: ${quotationUrl}`] : []),
    `Download our company profile: ${PROFILE_DOWNLOAD_URL}`,
    "",
    "About us: 14+ years of experience, 400+ corporate clients, integrated pest management (IPM) for healthcare, hospitality, food processing, aviation catering, retail, corporate offices and manufacturing.",
    "Certified: ISO 9001:2015, ISO 14001:2015, ISO 45001:2018. Member, Indian Pest Control Association. Envu Pest Expert Alliance 2026.",
    "",
    "Looking forward to working together.",
    "",
    "Best Regards,",
    ...(name ? [name] : []),
    ...(designation ? [designation] : []),
    ...(phone ? [`Mobile: ${phone}`] : []),
    "",
    "Bestserve Pest Management Pvt. Ltd.",
    `Call us: ${COMPANY_PHONES.join(" / ")}`,
    `Email: ${COMPANY_EMAIL}`,
    `Web: ${WEBSITE}`,
  ].join("\n");

  return { subject, html, text };
}

module.exports = { buildQuotationEmail, verifyQuotationLink, PROFILE_URL };
