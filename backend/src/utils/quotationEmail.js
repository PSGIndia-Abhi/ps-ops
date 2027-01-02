// The quotation email: the designed HTML email (logo, greeting, attachments, About Us panel,
// certifications, client logos, signature) that goes to a lead with its quotation PDF attached.
// The company profile (13 MB) is not attached - the "View Company Profile" button links to it on
// the website, so the email stays small and quick. Sent from the company mailbox (SMTP_USER, info@bestserve.in) by
// POST /api/crm/leads/:id/quotations/:quotationId/send-email.
//
// Email clients (Gmail, Outlook) ignore most CSS, SVG and background images, so the layout is
// tables and blocks with inline styles only - no <style> rules, which Gmail deletes when the
// email is forwarded (see "the layout" below). The pictures (backend/assets/email) are served
// publicly at EMAIL_ASSET_BASE_URL (index.js mounts /api/public/email-assets) so the client's
// mail app can load them.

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

// A picture clicked in the email opens the website (otherwise Gmail opens the picture itself).
const SITE_URL = `https://${"www.bestserve.in"}`;
const toSite = (html) => `<a href="${SITE_URL}" target="_blank" style="text-decoration:none;border:0;">${html}</a>`;

// ---- the layout --------------------------------------------------------------------------------
// Gmail deletes an email's <style> block when someone forwards it, so nothing here depends on CSS
// rules or media queries: every style is inline, and a row that must differ between a laptop and a
// phone is "fluid" - blocks side by side, each with a max-width, that wrap onto new lines when the
// screen is narrow. The original and a forwarded copy therefore lay out the same on any screen:
// the laptop layout on a laptop, the phone layout on a phone. Outlook for Windows ignores
// max-width, so it gets the same blocks as a fixed table row (the <!--[if mso]> parts).

/**
 * Blocks side by side that wrap on a narrow screen. `widths`: each block's max width in px (one
 * number for all). `rtl`: the first block shows on the right on a wide screen but on top on a phone.
 * Text inside a block must set its own font-size (the wrapper sets 0 to remove gaps between blocks).
 */
function fluid(blocks, widths, { align = "center", valign = "top", rtl = false, cls = "", width = "100%" } = {}) {
  const widthOf = (i) => (Array.isArray(widths) ? widths[i] : widths);
  const cells = blocks
    .map(
      (html, i) =>
        `<!--[if mso]><td width="${widthOf(i)}" valign="${valign}"><![endif]-->` +
        `<div${rtl ? ' dir="ltr"' : ""}${cls ? ` class="${cls}"` : ""} style="display:inline-block;width:${width};max-width:${widthOf(i)}px;vertical-align:${valign};">${html}</div>` +
        `<!--[if mso]></td><![endif]-->`
    )
    .join("");
  return (
    `<div${rtl ? ' dir="rtl"' : ""} style="font-size:0;line-height:0;text-align:${align};">` +
    `<!--[if mso]><table role="presentation" align="${align}" cellpadding="0" cellspacing="0" border="0"${rtl ? ' dir="rtl"' : ""}><tr><![endif]-->` +
    cells +
    `<!--[if mso]></tr></table><![endif]-->` +
    `</div>`
  );
}

/** A full-width table holding one cell, the building block inside a fluid block. */
const box = (html, style = "", attrs = "") =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td${attrs} style="${style}">${html}</td></tr></table>`;

/** The client logos: 8 to a row on a laptop; on a phone each tile takes a quarter of the width, so 4 a row. */
function clientGrid() {
  return fluid(
    CLIENTS.map(([file, name]) =>
      box(
        box(
          toSite(`<img src="${ASSET_BASE}/clients/${file}.png" alt="${esc(name)}" class="cl-logo" width="66" style="display:block;width:66px;max-width:100%;height:auto;max-height:34px;border:0;outline:none;text-decoration:none;margin:0 auto;">`),
          "height:50px;border:1px solid #E6EBF2;border-radius:10px;background:#FFFFFF;padding:6px;",
          ' class="cl-box" align="center" valign="middle" height="50"'
        ),
        "padding:4px;"
      )
    ),
    86,
    { cls: "cl-tile", width: "25%" }
  );
}

/** "Trusted by India's leading businesses" and the three figures: one row on a laptop, title above on a phone. */
function statsCard() {
  const stat = (icon, num, label, first) =>
    `<td width="33.33%" align="center" valign="top" style="padding:4px 6px;${first ? "" : "border-left:1px solid #3D5878;"}">` +
    `<img src="${ASSET_BASE}/icons/${icon}.png" alt="" class="st-icon" width="30" height="30" style="display:block;width:30px;height:30px;border:0;margin:0 auto 6px;">` +
    `<div class="st-num" style="font-size:28px;line-height:1.1;font-weight:800;color:#FFFFFF;">${num}</div>` +
    `<div class="st-label" style="font-size:13px;line-height:1.35;color:#C9D8E6;padding-top:4px;">${label}</div></td>`;
  const title = box(
    `<span class="st-title">Trusted by India&#39;s leading <span style="color:#FF6B5E;">businesses</span></span>`,
    "padding:10px 12px;font-size:21px;line-height:1.3;font-weight:800;color:#FFFFFF;text-align:center;"
  );
  const figures =
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
    stat("stat-years", "14+", "Years experience", true) +
    stat("stat-clients", "400+", "Corporate clients") +
    stat("stat-technicians", "100+", "Technicians") +
    `</tr></table>`;
  return box(fluid([title, figures], [250, 420], { valign: "middle" }), "padding:18px 14px;background:#13325A;border-radius:16px;", ' bgcolor="#13325A"');
}

/** A short code different in every email (hidden): stops Gmail folding a repeated footer as quoted text. */
const uniqueRef = () => `${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;

// The registered office, as printed on the quotation PDF (utils/crmQuotationDocument.js).
const OFFICE_ADDRESS = "#372/2, Lokesh Building, Hogebandi Garden, DLF New Town, Begur, Bengaluru - 560068";

// The certifications in the left half of the certificates & clients card.
const CERTS = [
  ["iso-9001", "ISO 9001:2015", "Quality Management"],
  ["iso-14001", "ISO 14001:2015", "Environmental Management"],
  ["iso-45001", "ISO 45001:2018", "Occupational Health &amp; Safety"],
  ["ipca", "IPCA Member", "Indian Pest Control Association"],
  ["envu", "Envu Alliance", "Pest Expert Alliance 2026"],
];

/** The certifications: 5 in a row on a laptop, 3 to a row on a phone. */
function certGrid() {
  return fluid(
    CERTS.map(([file, title, sub]) => {
      const img =
        file === "envu"
          ? `<img src="${ASSET_BASE}/icons/envu.png" alt="Envu" width="78" style="display:block;width:78px;max-width:100%;height:auto;border:0;margin:19px auto;">`
          : `<img src="${ASSET_BASE}/icons/${file}.png" alt="${esc(title)}" width="58" height="58" style="display:block;width:58px;height:58px;border:0;margin:0 auto;">`;
      return box(
        `${toSite(img)}<div style="font-size:12px;font-weight:bold;color:#0E2A47;padding-top:8px;line-height:1.3;">${title}</div>` +
          `<div style="font-size:11px;color:#5B6472;padding-top:2px;line-height:1.35;">${sub}</div>`,
        "padding:6px 3px 10px;",
        ' align="center" valign="top"'
      );
    }),
    92,
    { width: "33.33%" }
  );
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

/**
 * The quotation as a file card: PDF icon, its file name, "Quotation · PDF Attachment", and a
 * download icon behind a divider. With no link (a preview) the card shows without the icon.
 */
function quotationCard({ fileName, href }) {
  return fileCard({ fileName, href, label: "YOUR QUOTATION" });
}

/** The attached PDF as a file card (quotation or agreement): icon, name, label and Download. */
function fileCard({ fileName, href, label }) {
  // Shown as the client's name only: "ABC_Foods_Pvt_Ltd_PROPOSAL_2026.pdf" -> "ABC Foods Pvt Ltd"
  // (the card already says "Your quotation"). The attachment itself keeps its real file name.
  const name = esc(
    String(fileName || "")
      .replace(/\.pdf$/i, "")
      .replace(/_\d{4}$/, "")
      .replace(/_PROPOSAL$/i, "")
      .replace(/_AGREEMENT(_SIGNED)?$/i, "")
      .replace(/_+/g, " ")
      .trim()
  );
  const open = href ? `<a href="${esc(href)}" target="_blank" style="text-decoration:none;color:#0E2A47;">` : "";
  const close = href ? "</a>" : "";
  const file = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="58" valign="middle" style="padding:16px 0 16px 16px;">${open}<img src="${ASSET_BASE}/icons/pdf.png" alt="PDF" width="44" height="44" style="display:block;width:44px;height:44px;border:0;">${close}</td>
<td valign="middle" style="padding:16px 14px;text-align:left;">
<div style="font-size:11px;line-height:1.4;font-weight:bold;color:#D92D20;letter-spacing:1px;padding-bottom:3px;">${esc(label)}</div>
${open}<span style="font-size:16px;font-weight:bold;color:#0E2A47;line-height:1.35;">${name}</span>${close}
<div style="font-size:12.5px;line-height:1.4;color:#5B6472;padding-top:3px;">PDF &middot; also attached to this email</div>
</td>
</tr></table>`;
  // The Download button sits right of the name on a laptop and wraps under it on a phone.
  const body = href ? fluid([file, box(downloadButton(href), "padding:8px 16px 16px;")], [460, 200], { valign: "middle" }) : file;
  return box(body, "background:#FFF6F5;border:1.5px solid #F3C4BE;border-radius:14px;", ' bgcolor="#FFF6F5"');
}

/** The red Download button for the quotation, as wide as its space. */
function downloadButton(href) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#D92D20" style="background:#D92D20;border-radius:10px;">
<a href="${esc(href)}" target="_blank" style="display:block;padding:12px 16px;font-size:15px;font-weight:bold;color:#FFFFFF;text-decoration:none;border-radius:10px;white-space:nowrap;text-align:center;"><img src="${ASSET_BASE}/icons/dl-white.png" alt="" width="18" height="18" style="display:inline-block;width:18px;height:18px;border:0;vertical-align:middle;margin-right:8px;"><span style="vertical-align:middle;">Download</span></a>
</td></tr></table>`;
}

/**
 * "Happy with the proposal?" with two buttons: Accept Quotation (solid navy - the public page where
 * the customer accepts the quotation online) and Need More Info (navy outline - the page where they
 * send their question); see utils/quotationAccept.js. Not shown once it is accepted. Side by side on
 * a laptop; on a phone each button takes the full width, one under the other.
 */
function acceptBlock(href, infoHref = null, { title = "Happy with the proposal?", acceptLabel = "Accept Quotation" } = {}) {
  const button = (url, label, solid) =>
    box(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="${solid ? "#16A34A" : "#FFFFFF"}" style="background:${solid ? "#16A34A" : "#FFFFFF"};border:1.5px solid ${solid ? "#16A34A" : "#CBD5E1"};border-radius:10px;">
<a href="${esc(url)}" target="_blank" style="display:block;padding:13px 18px;font-size:15px;line-height:20px;font-weight:bold;color:${solid ? "#FFFFFF" : "#334155"};text-decoration:none;border-radius:10px;text-align:center;white-space:nowrap;">${label}</a>
</td></tr></table>`,
      "padding:6px;"
    );
  const buttons = [button(href, acceptLabel, true), ...(infoHref ? [button(infoHref, "Need More Info", false)] : [])];
  // a gap above it (margins on table cells are not reliable in email apps)
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="height:16px;line-height:16px;font-size:1px;">&nbsp;</td></tr></table>` + box(
    `<div style="font-size:17px;line-height:1.4;font-weight:bold;color:#0E2A47;text-align:center;padding-bottom:10px;">${title}</div>
${fluid(buttons, 240, { valign: "middle" })}`,
    "padding:18px 14px 14px;background:#F0FDF4;border:1px solid #BBF7D0;border-radius:14px;",
    ' bgcolor="#F0FDF4"'
  );
}

/** The company profile: a quieter outlined button under the quotation, centred. */
function profileButton(href) {
  return `<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:16px auto 0;"><tr>
<td align="center" bgcolor="#FFFFFF" style="background:#FFFFFF;border:1.5px solid #0E2A47;border-radius:10px;">
<a href="${esc(href)}" target="_blank" style="display:inline-block;padding:10px 22px;font-size:14px;font-weight:bold;color:#0E2A47;text-decoration:none;border-radius:10px;white-space:nowrap;"><img src="${ASSET_BASE}/icons/file-navy.png" alt="" width="18" height="18" style="display:inline-block;width:18px;height:18px;border:0;vertical-align:middle;margin-right:8px;"><span style="vertical-align:middle;">Download Company Profile</span></a>
</td>
</tr></table>`;
}

/** One contact line in the blue signature band: a white icon and white text. */
function bandContact(icon, html) {
  return box(
    `<img src="${ASSET_BASE}/icons/${icon}-white.png" alt="" width="16" height="16" style="display:inline-block;width:16px;height:16px;border:0;vertical-align:-3px;margin-right:8px;">${html}`,
    "padding:5px 10px 5px 0;font-size:13.5px;line-height:1.45;color:#FFFFFF;text-align:left;",
    ' valign="top"'
  );
}

/**
 * The closing line and the sender's signature on a navy band: closing, "Best Regards,", name,
 * designation and company, then the phone, email, website and office address in white.
 */
function signatureBand({ closing, name, designation, phone }) {
  const white = "color:#FFFFFF;text-decoration:none;";
  const phones = phone
    ? `<a href="${esc(telHref(phone))}" style="${white}">${esc(phone)}</a>`
    : COMPANY_PHONES.map((p) => `<a href="${telHref(p)}" style="${white}">${p}</a>`).join(" / ");
  return box(
    `<div style="font-size:15.5px;line-height:1.6;color:#DCE6F2;">${esc(closing)}<br>Best Regards,</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;"><tr>
<td style="border-left:3px solid #D92D20;padding:2px 0 2px 14px;line-height:1.45;">
${name ? `<div style="font-size:19px;font-weight:bold;color:#FFFFFF;">${esc(name)}</div>` : ""}
${designation ? `<div style="font-size:14px;font-weight:bold;color:#8CC4F0;">${esc(designation)}</div>` : ""}
<div style="font-size:14px;font-weight:bold;color:#FFFFFF;">Bestserve Pest Management Pvt. Ltd.</div>
</td>
</tr></table>
<div style="height:1px;background:#2E4A6E;margin:16px 0 10px;font-size:0;line-height:0;">&nbsp;</div>
${fluid(
  [
    bandContact("sig-phone", phones),
    bandContact("sig-mail", `<a href="mailto:${COMPANY_EMAIL}" style="${white}">${COMPANY_EMAIL}</a>`),
    bandContact("sig-web", `<a href="https://${WEBSITE}" style="${white}">${WEBSITE}</a>`),
  ],
  [250, 240, 220],
  { align: "left" }
)}${bandContact("sig-pin", `<span style="color:#DCE6F2;">${esc(OFFICE_ADDRESS)}</span>`)}`,
    "padding:22px 22px 18px;background:#0E2A47;border-radius:16px;",
    ' bgcolor="#0E2A47"'
  );
}

/**
 * The designed email every client email uses, in this order: the greeting and body
 * (`intro`), the attached file(s) (`main`), "Trusted by", our clients, certifications, and a navy
 * band with the closing line and the sender's signature. `intro` and `main` are ready HTML.
 */
function renderEmail({ subject, preheader, intro, main, closing, sender }) {
  const name = sender?.name?.trim() || "";
  const designation = sender?.designation?.trim() || "";
  const phone = sender?.phone?.trim() || "";
  return `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>${esc(subject)}</title>
<style>
  body { margin:0; padding:0; }
  a { color:#0070A8; }
  @media only screen and (max-width:480px) {
    .cl-tile { max-width:25% !important; }
    .cl-box { height:40px !important; padding:3px !important; }
    .cl-logo { width:50px !important; max-height:28px !important; }
    .st-icon { width:22px !important; height:22px !important; margin-bottom:4px !important; }
    .st-num { font-size:21px !important; }
    .st-label { font-size:11px !important; }
    .st-title { font-size:18px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:#F1F3F6;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F1F3F6" style="background:#F1F3F6;">
<tr><td align="center" style="padding:16px 6px;">
<!--[if mso]><table role="presentation" width="760" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFFFFF" style="width:100%;max-width:760px;margin:0 auto;background:#FFFFFF;border:1px solid #E3E6EB;border-radius:12px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#1B2430;">

<tr><td style="padding:28px 20px 6px;font-size:16px;line-height:1.7;color:#2B3440;">
${intro}
</td></tr>

<tr><td style="padding:16px 20px 30px;">
${main}
</td></tr>

<tr><td style="padding:0 20px;">
${statsCard()}
</td></tr>

<tr><td style="padding:24px 20px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F5F8FC" style="background:#F5F8FC;border:1px solid #E3EAF3;border-radius:16px;">
<tr><td style="padding:20px 12px;">
<div style="font-size:17px;font-weight:bold;color:#0E2A47;padding:0 6px 10px;">Our Valued Clients</div>
${clientGrid()}
<div style="font-size:12px;color:#5B6472;text-align:center;padding:10px 0 0;">&hellip;and 400+ more organisations across South India</div>
</td></tr>
</table>
</td></tr>

<tr><td style="padding:20px 20px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F5F8FC" style="background:#F5F8FC;border:1px solid #E3EAF3;border-radius:16px;">
<tr><td style="padding:20px 12px;">
<div style="font-size:17px;font-weight:bold;color:#0E2A47;padding:0 6px 12px;">Certified &amp; Accredited</div>
${certGrid()}
</td></tr>
</table>
</td></tr>

<tr><td style="padding:24px 20px 4px;">
${signatureBand({ closing, name, designation, phone })}
</td></tr>

<tr><td align="center" style="padding:16px 20px;font-size:12px;line-height:1.6;color:#6B7480;">
This email and its attachments are intended for the addressee only.
<span style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Ref ${uniqueRef()}</span>
</td></tr>

</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

/** The sender's signature lines and the company's, for a plain-text body. */
function textSignature(sender) {
  const name = sender?.name?.trim() || "";
  const designation = sender?.designation?.trim() || "";
  const phone = sender?.phone?.trim() || "";
  return [
    "Best Regards,",
    ...(name ? [name] : []),
    ...(designation ? [designation] : []),
    ...(phone ? [`Mobile: ${phone}`] : []),
    "",
    "Bestserve Pest Management Pvt. Ltd.",
    `Call us: ${COMPANY_PHONES.join(" / ")}`,
    `Email: ${COMPANY_EMAIL}`,
    `Web: ${WEBSITE}`,
  ];
}

// The quotation email's opening line, after "Dear Sir/Madam,".
const THANK_YOU =
  "Thank you for choosing to move forward with Bestserve. We have prepared the service plan below around your premises and requirements. Our focus is simple: dependable service, responsible treatment and clear reporting after every visit.";

const ABOUT_TEXT = [
  "About us: 14+ years of experience, 400+ corporate clients, integrated pest management (IPM) for healthcare, hospitality, food processing, aviation catering, retail, corporate offices and manufacturing.",
  "Certified: ISO 9001:2015, ISO 14001:2015, ISO 45001:2018. Member, Indian Pest Control Association. Envu Pest Expert Alliance 2026.",
];

/**
 * The email's subject, HTML and plain-text bodies. `quotationId` makes the quotation's download link.
 * @param {{ quotationId?: string, clientName: string, fileName: string, sender: { name?: string, designation?: string, phone?: string } | null }} p
 */
function buildQuotationEmail({ quotationId, clientName, fileName, sender, acceptUrl = null, infoUrl = null }) {
  const quotationUrl = quotationId ? quotationDownloadUrl(quotationId) : null;
  const client = String(clientName || "").trim();
  const subject = `Pest Control Proposal${client ? ` - ${client}` : ""} - Bestserve Pest Management Pvt. Ltd.`;
  const forClient = client ? ` for <strong>${esc(client)}</strong>` : "";

  const html = renderEmail({
    subject,
    preheader: "Your pest control proposal from Bestserve Pest Management Pvt. Ltd. is attached.",
    intro: `<p style="margin:0 0 14px;font-size:18px;font-weight:bold;color:#0E2A47;">Dear Sir/Madam,</p>
<p style="margin:0 0 14px;">${esc(THANK_YOU)}</p>
<p style="margin:0;">Please find attached our <strong>pest control proposal</strong>${forClient}. You can also download it, along with our <strong>company profile</strong>, below.</p>`,
    main: `${quotationCard({ fileName, href: quotationUrl })}
${acceptUrl ? acceptBlock(acceptUrl, infoUrl) : ""}
${profileButton(PROFILE_DOWNLOAD_URL)}`,
    closing: "Looking forward to working together.",
    sender,
  });

  const text = [
    "Dear Sir/Madam,",
    "",
    THANK_YOU,
    "",
    `Please find attached our pest control proposal${client ? ` for ${client}` : ""}.`,
    ...(quotationUrl ? [`Download the quotation: ${quotationUrl}`] : []),
    ...(acceptUrl ? [`Happy with the proposal? Accept it online: ${acceptUrl}`] : []),
    ...(acceptUrl && infoUrl ? [`Have a question? Ask for more information: ${infoUrl}`] : []),
    `Download our company profile: ${PROFILE_DOWNLOAD_URL}`,
    "",
    ...ABOUT_TEXT,
    "",
    "Looking forward to working together.",
    "",
    ...textSignature(sender),
  ].join("\n");

  return { subject, html, text };
}

// ---- the service agreement email ---------------------------------------------------------------

/** The public download link for an agreement's PDF (`kind` "signed": the signed copy), valid for LINK_DAYS. */
function agreementDownloadUrl(agreementId, kind) {
  const expires = Math.floor(Date.now() / 1000) + LINK_DAYS * 24 * 60 * 60;
  const sig = linkSignature(`agreement:${agreementId}:${kind}`, expires);
  return `${PUBLIC_BASE}/api/crm/public/agreements/${encodeURIComponent(agreementId)}/pdf?k=${kind}&e=${expires}&s=${sig}`;
}

/** True when `e` / `s` from an agreement download link are genuine for this agreement and kind, and not expired. */
function verifyAgreementLink(agreementId, kind, e, s) {
  return verifyQuotationLink(`agreement:${agreementId}:${kind}`, e, s);
}

/**
 * The service agreement email: the same design as the quotation email, with its own wording.
 *   stage "review"   - sent by itself once the customer accepted the quotation online: the agreement
 *                      to review, with ACCEPT AGREEMENT / NEED MORE INFO (acceptUrl / infoUrl)
 *   stage "accepted" - the final copy, after the customer accepted the agreement online
 *   signed: true     - the customer's signed copy, for their records
 *   otherwise        - sent by hand from the lead: the agreement to sign and send back
 */
function buildAgreementEmail({ agreementId, clientName, fileName, sender, signed = false, stage = null, acceptUrl = null, infoUrl = null, acceptedName = "", acceptedAt = "" }) {
  const kind = signed ? "signed" : "agreement";
  const url = agreementId ? agreementDownloadUrl(agreementId, kind) : null;
  const client = String(clientName || "").trim();
  const review = !signed && stage === "review";
  const accepted = !signed && stage === "accepted";
  const what = signed ? "Signed Service Agreement" : accepted ? "Service Agreement Accepted" : "Service Agreement";
  const subject = `${what}${client ? ` - ${client}` : ""} - Bestserve Pest Management Pvt. Ltd.`;
  const forClient = client ? ` for <strong>${esc(client)}</strong>` : "";
  const dear = `<p style="margin:0 0 14px;font-size:18px;font-weight:bold;color:#0E2A47;">Dear Sir/Madam,</p>`;
  const when = istDateTime(acceptedAt);
  const lines = review
    ? [
        "Thank you for accepting our quotation. We are glad to have you with us.",
        `Please find attached the <strong>service agreement</strong>${forClient}, prepared from the quotation you accepted. You can also download it below.`,
        "Kindly review it and accept it online with the button below, so that we can schedule your first service.",
        "When you accept, please keep ready the <strong>name and designation of the person authorised to sign</strong> for your company and your <strong>GST number</strong>. The signatory is printed in the final agreement.",
      ]
    : accepted
      ? [
          `Thank you for accepting the <strong>service agreement</strong>${forClient}${acceptedName ? ` (accepted online by <strong>${esc(acceptedName)}</strong>${when ? ` on ${esc(when)}` : ""})` : ""}.`,
          "Please find attached the final copy for your records. You can also download it below.",
          "Our team will call you shortly to schedule the first service.",
        ]
      : signed
        ? ["Thank you for choosing us for your pest management needs.", `Please find attached the <strong>signed service agreement</strong>${forClient} for your records. You can also download it below.`]
        : [
            "Thank you for choosing us for your pest management needs.",
            `Please find attached the <strong>service agreement</strong>${forClient}. You can also download it below.`,
            "Kindly review it, sign with your company seal, and share the signed copy with us by replying to this email, so that we can begin the services as scheduled.",
          ];
  const intro = dear + lines.map((l, i) => `<p style="margin:0${i < lines.length - 1 ? " 0 14px" : ""};">${l}</p>`).join("\n");

  const html = renderEmail({
    subject,
    preheader: review
      ? "Your service agreement from Bestserve Pest Management Pvt. Ltd. is ready to accept."
      : accepted
        ? "Your service agreement with Bestserve Pest Management Pvt. Ltd. is accepted - your copy is attached."
        : signed
          ? "Your signed service agreement with Bestserve Pest Management Pvt. Ltd. is attached."
          : "Your service agreement from Bestserve Pest Management Pvt. Ltd. is attached.",
    intro,
    main:
      fileCard({ fileName, href: url, label: signed ? "SIGNED AGREEMENT" : accepted ? "YOUR AGREEMENT - FINAL COPY" : "YOUR SERVICE AGREEMENT" }) +
      (review && acceptUrl ? acceptBlock(acceptUrl, infoUrl, { title: "Happy with the agreement?", acceptLabel: "Accept Agreement" }) : ""),
    closing: "Looking forward to a long association.",
    sender,
  });

  const plain = (h) => h.replace(/<[^>]+>/g, "");
  const text = [
    "Dear Sir/Madam,",
    "",
    ...lines.map(plain),
    ...(url ? ["", `Download the agreement: ${url}`] : []),
    ...(review && acceptUrl ? [`Happy with the agreement? Accept it online: ${acceptUrl}`] : []),
    ...(review && acceptUrl && infoUrl ? [`Have a question? Ask for more information: ${infoUrl}`] : []),
    "",
    ...ABOUT_TEXT,
    "",
    "Looking forward to a long association.",
    "",
    ...textSignature(sender),
  ].join("\n");

  return { subject, html, text };
}

// ---- the "quotation accepted" confirmation email ---------------------------------------------

const PER_BILLING = { MONTHLY: "per month", YEARLY: "per year", ONE_TIME: "one-time" };
const inrAmount = (n) => `Rs. ${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(Number(n) || 0)}`;

/** "2026-12-24 14:05:09" (India time, as stored) -> "24 December 2026, 2:05 pm". */
function istDateTime(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(value || ""));
  if (!m) return "";
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const h = Number(m[4]);
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${m[1]}, ${h % 12 || 12}:${m[5]} ${h < 12 ? "am" : "pm"}`;
}

/** One label / value row of the confirmation card. */
const detailRow = (label, valueHtml, last = false, divider = "#DCEFE2") =>
  `<tr><td valign="top" style="padding:10px 12px 10px 0;width:38%;font-size:13.5px;line-height:1.45;color:#5B6472;${last ? "" : `border-bottom:1px solid ${divider};`}">${label}</td>` +
  `<td valign="top" style="padding:10px 0;font-size:14.5px;line-height:1.45;font-weight:bold;color:#0E2A47;${last ? "" : `border-bottom:1px solid ${divider};`}">${valueHtml}</td></tr>`;

/**
 * The confirmation sent to the customer right after they accept a quotation online: the same design
 * as the quotation email, with what was accepted, by whom and when, and what happens next.
 * @param {{ quotationId?: string, quotationNumber: string, clientName: string, total: number, billing?: string|null,
 *           services?: {name: string, plan?: string}[], acceptedName: string, acceptedDesignation?: string|null,
 *           acceptedAt: string, sender: { name?: string, designation?: string, phone?: string } | null }} p
 */
function buildAcceptanceEmail({ quotationId, quotationNumber, clientName, total, billing = null, services = [], acceptedName, acceptedDesignation = null, acceptedAt, sender }) {
  const client = String(clientName || "").trim();
  const number = String(quotationNumber || "").trim();
  const quotationUrl = quotationId ? quotationDownloadUrl(quotationId) : null;
  const per = billing && PER_BILLING[billing] ? ` ${PER_BILLING[billing]}` : "";
  const amount = `${inrAmount(total)} + GST${per}`;
  const when = istDateTime(acceptedAt);
  const by = `${String(acceptedName || "").trim()}${acceptedDesignation ? ` (${String(acceptedDesignation).trim()})` : ""}`;
  const serviceNames = (services || []).map((x) => String(x?.name || "").trim()).filter(Boolean);
  const contactName = sender?.name?.trim() || "";
  const contactPhone = sender?.phone?.trim() || "";
  const subject = `Quotation Accepted${number ? ` - ${number}` : ""}${client ? ` - ${client}` : ""} - Bestserve Pest Management Pvt. Ltd.`;

  const rows = [
    ["Quotation", esc(number || "-")],
    ...(client ? [["For", esc(client)]] : []),
    ...(serviceNames.length ? [["Services", serviceNames.map(esc).join("<br>")]] : []),
    ["Amount", esc(amount)],
    ["Accepted by", esc(by)],
    ...(when ? [["Accepted on", esc(when)]] : []),
  ];
  const card = box(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:18px 18px 4px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="40" valign="middle"><div style="width:34px;height:34px;line-height:34px;border-radius:17px;background:#16A34A;color:#FFFFFF;font-size:19px;font-weight:bold;text-align:center;">&#10003;</div></td>
<td valign="middle" style="padding-left:10px;"><div style="font-size:11px;font-weight:bold;letter-spacing:1px;color:#15803D;">CONFIRMED</div><div style="font-size:17px;font-weight:bold;color:#0E2A47;line-height:1.3;">Your acceptance has been received</div></td>
</tr></table>
</td></tr><tr><td style="padding:8px 18px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.map(([l, v], i) => detailRow(l, v, i === rows.length - 1)).join("")}</table>
</td></tr>${quotationUrl ? `<tr><td style="padding:0 18px 18px;">${downloadButton(quotationUrl)}</td></tr>` : ""}</table>`,
    "background:#F0FAF3;border:1.5px solid #B7E4C7;border-radius:14px;",
    ' bgcolor="#F0FAF3"'
  );
  const next = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="height:16px;line-height:16px;font-size:1px;">&nbsp;</td></tr></table>` + box(
    `<div style="font-size:16px;font-weight:bold;color:#0E2A47;padding-bottom:8px;">What happens next</div>
<div style="font-size:14px;line-height:1.6;color:#2B3440;">${contactName ? `<strong>${esc(contactName)}</strong>` : "Our team"} will call you to confirm the details and schedule the first service.</div>
<div style="font-size:14px;line-height:1.6;color:#2B3440;padding-top:8px;">Questions? Call ${contactPhone ? `<a href="${esc(telHref(contactPhone))}" style="color:#0070A8;text-decoration:none;font-weight:bold;">${esc(contactPhone)}</a>` : COMPANY_PHONES.map((p) => `<a href="${telHref(p)}" style="color:#0070A8;text-decoration:none;font-weight:bold;">${p}</a>`).join(" / ")} or reply to this email.</div>`,
    "padding:16px 18px;background:#F5F8FC;border:1px solid #E3EAF3;border-radius:14px;",
    ' bgcolor="#F5F8FC"'
  );

  const html = renderEmail({
    subject,
    preheader: `Thank you - we have received your acceptance of quotation ${number}.`,
    intro: `<p style="margin:0 0 14px;font-size:18px;font-weight:bold;color:#0E2A47;">Dear ${esc(String(acceptedName || "").trim() || "Sir/Madam")},</p>
<p style="margin:0 0 14px;">Greetings from <strong style="color:#0E2A47;">Bestserve Pest Management Pvt. Ltd.</strong></p>
<p style="margin:0;">Thank you for accepting our quotation${client ? ` for <strong>${esc(client)}</strong>` : ""}. This email confirms what was accepted.</p>`,
    main: card + next,
    closing: "Thank you for choosing Bestserve. We look forward to serving you.",
    sender,
  });

  const text = [
    `Dear ${String(acceptedName || "").trim() || "Sir/Madam"},`,
    "",
    "Greetings from Bestserve Pest Management Pvt. Ltd.",
    "",
    `Thank you for accepting our quotation${client ? ` for ${client}` : ""}. This email confirms what was accepted.`,
    "",
    `Quotation: ${number || "-"}`,
    ...(client ? [`For: ${client}`] : []),
    ...(serviceNames.length ? [`Services: ${serviceNames.join(", ")}`] : []),
    `Amount: ${amount}`,
    `Accepted by: ${by}`,
    ...(when ? [`Accepted on: ${when}`] : []),
    ...(quotationUrl ? [`Download the quotation: ${quotationUrl}`] : []),
    "",
    "What happens next:",
    `${contactName || "Our team"} will call you to confirm the details and schedule the first service.`,
    `Questions? Call ${contactPhone || COMPANY_PHONES.join(" / ")} or reply to this email.`,
    "",
    "Thank you for choosing Bestserve. We look forward to serving you.",
    "",
    ...textSignature(sender),
  ].join("\n");

  return { subject, html, text };
}

// ---- the "need more info" confirmation email --------------------------------------------------

/**
 * Sent to the customer right after they tap NEED MORE INFO and send their question: we have it, and
 * who will call them. The same design as the quotation email.
 * @param {{ quotationId?: string, quotationNumber: string, clientName: string, askedName: string, question?: string|null,
 *           askedAt: string, sender: { name?: string, designation?: string, phone?: string } | null }} p
 */
function buildInfoRequestEmail({ quotationId, quotationNumber, clientName, askedName, question = null, askedAt, sender }) {
  const client = String(clientName || "").trim();
  const number = String(quotationNumber || "").trim();
  const who = String(askedName || "").trim();
  const asked = String(question || "").trim();
  const quotationUrl = quotationId ? quotationDownloadUrl(quotationId) : null;
  const when = istDateTime(askedAt);
  const contactName = sender?.name?.trim() || "";
  const contactPhone = sender?.phone?.trim() || "";
  const subject = `We received your question${number ? ` - ${number}` : ""}${client ? ` - ${client}` : ""} - Bestserve Pest Management Pvt. Ltd.`;

  const rows = [
    ["Quotation", esc(number || "-")],
    ...(client ? [["For", esc(client)]] : []),
    ["Asked by", esc(who || "-")],
    ...(asked ? [["Your question", esc(asked).replace(/\r?\n/g, "<br>")]] : []),
    ...(when ? [["Received on", esc(when)]] : []),
  ];
  const card = box(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:18px 18px 4px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="40" valign="middle"><div style="width:34px;height:34px;line-height:34px;border-radius:17px;background:#0A7FD6;color:#FFFFFF;font-size:18px;font-weight:bold;text-align:center;">?</div></td>
<td valign="middle" style="padding-left:10px;"><div style="font-size:11px;font-weight:bold;letter-spacing:1px;color:#0A6AB8;">REQUEST RECEIVED</div><div style="font-size:17px;font-weight:bold;color:#0E2A47;line-height:1.3;">We will call you with the details</div></td>
</tr></table>
</td></tr><tr><td style="padding:8px 18px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.map(([l, v], i) => detailRow(l, v, i === rows.length - 1, "#D6E8F7")).join("")}</table>
</td></tr>${quotationUrl ? `<tr><td style="padding:0 18px 18px;">${downloadButton(quotationUrl)}</td></tr>` : ""}</table>`,
    "background:#F0F7FD;border:1.5px solid #BFDDF5;border-radius:14px;",
    ' bgcolor="#F0F7FD"'
  );
  const phones = contactPhone
    ? `<a href="${esc(telHref(contactPhone))}" style="color:#0070A8;text-decoration:none;font-weight:bold;">${esc(contactPhone)}</a>`
    : COMPANY_PHONES.map((p) => `<a href="${telHref(p)}" style="color:#0070A8;text-decoration:none;font-weight:bold;">${p}</a>`).join(" / ");
  const next = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="height:16px;line-height:16px;font-size:1px;">&nbsp;</td></tr></table>` + box(
    `<div style="font-size:16px;font-weight:bold;color:#0E2A47;padding-bottom:8px;">What happens next</div>
<div style="font-size:14px;line-height:1.6;color:#2B3440;">${contactName ? `<strong>${esc(contactName)}</strong>` : "Our team"} will call you shortly with the information you need.</div>
<div style="font-size:14px;line-height:1.6;color:#2B3440;padding-top:8px;">Need it sooner? Call ${phones} or reply to this email.</div>`,
    "padding:16px 18px;background:#F5F8FC;border:1px solid #E3EAF3;border-radius:14px;",
    ' bgcolor="#F5F8FC"'
  );

  const html = renderEmail({
    subject,
    preheader: `Thank you - we have received your question on quotation ${number}. Our team will call you shortly.`,
    intro: `<p style="margin:0 0 14px;font-size:18px;font-weight:bold;color:#0E2A47;">Dear ${esc(who || "Sir/Madam")},</p>
<p style="margin:0 0 14px;">Greetings from <strong style="color:#0E2A47;">Bestserve Pest Management Pvt. Ltd.</strong></p>
<p style="margin:0;">Thank you for your interest in our quotation${client ? ` for <strong>${esc(client)}</strong>` : ""}. We have received your request for more information.</p>`,
    main: card + next,
    closing: "Thank you for considering Bestserve. We look forward to speaking with you.",
    sender,
  });

  const text = [
    `Dear ${who || "Sir/Madam"},`,
    "",
    "Greetings from Bestserve Pest Management Pvt. Ltd.",
    "",
    `Thank you for your interest in our quotation${client ? ` for ${client}` : ""}. We have received your request for more information.`,
    "",
    `Quotation: ${number || "-"}`,
    ...(client ? [`For: ${client}`] : []),
    `Asked by: ${who || "-"}`,
    ...(asked ? [`Your question: ${asked}`] : []),
    ...(when ? [`Received on: ${when}`] : []),
    ...(quotationUrl ? [`Download the quotation: ${quotationUrl}`] : []),
    "",
    "What happens next:",
    `${contactName || "Our team"} will call you shortly with the information you need.`,
    `Need it sooner? Call ${contactPhone || COMPANY_PHONES.join(" / ")} or reply to this email.`,
    "",
    "Thank you for considering Bestserve. We look forward to speaking with you.",
    "",
    ...textSignature(sender),
  ].join("\n");

  return { subject, html, text };
}

module.exports = { buildQuotationEmail, buildAgreementEmail, buildAcceptanceEmail, buildInfoRequestEmail, verifyQuotationLink, verifyAgreementLink, PROFILE_URL, CLIENTS };
