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

// A picture clicked in the email opens the website (otherwise Gmail opens the picture itself).
const SITE_URL = `https://${"www.bestserve.in"}`;
const toSite = (html) => `<a href="${SITE_URL}" target="_blank" style="text-decoration:none;border:0;">${html}</a>`;

/** The client logos as table rows, 8 to a row (4 to a row on a phone). */
function clientRows() {
  const rows = [];
  for (let i = 0; i < CLIENTS.length; i += 8) {
    const cells = CLIENTS.slice(i, i + 8)
      .map(
        ([file, name]) =>
          `<td class="cl" width="12.5%" align="center" valign="middle" style="padding:4px;">` +
          `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
          `<td align="center" valign="middle" height="50" style="height:50px;border:1px solid #E6EBF2;border-radius:10px;background:#FFFFFF;padding:6px;">` +
          toSite(`<img src="${ASSET_BASE}/clients/${file}.png" alt="${esc(name)}" width="66" style="display:block;width:66px;max-width:100%;height:auto;max-height:34px;border:0;outline:none;text-decoration:none;margin:0 auto;">`) +
          `</td></tr></table></td>`
      )
      .join("");
    rows.push(`<tr>${cells}</tr>`);
  }
  return rows.join("");
}

/**
 * A wide image for laptops and its phone version (<name>.jpg / <name>-m.jpg): the phone one is
 * hidden until the phone media query swaps them. Mail apps without media queries show the wide one.
 */
function pair(name, width, alt, extra = "") {
  return toSite(
    `<img class="dsk" src="${ASSET_BASE}/${name}.jpg" alt="${esc(alt)}" width="${width}" style="display:block;width:100%;max-width:${width}px;height:auto;border:0;${extra}">` +
    `<!--[if !mso]><!--><img class="mob" src="${ASSET_BASE}/${name}-m.jpg" alt="${esc(alt)}" width="${width}" style="display:none;max-height:0;overflow:hidden;width:0;height:0;border:0;${extra}"><!--<![endif]-->`
  );
}

/** A short code different in every email (hidden): stops Gmail folding a repeated footer as quoted text. */
const uniqueRef = () => `${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;

// The registered office, as printed on the quotation PDF (utils/crmQuotationDocument.js).
const OFFICE_ADDRESS = "#372/2, Lokesh Building, Hogebandi Garden, DLF New Town, Begur, Bengaluru - 560068";

// "Industries we serve": icon file (assets/email/icons) and label.
const INDUSTRIES = [
  ["ind-health", "Healthcare"],
  ["ind-hospitality", "Hospitality"],
  ["ind-food", "Food Processing"],
  ["ind-aviation", "Aviation"],
  ["ind-retail", "Retail"],
  ["ind-manufacturing", "Manufacturing"],
];

/** The industries as one row of cells with dividers (3 to a row on a phone). */
function industryCells() {
  return INDUSTRIES.map(
    ([file, label], i) =>
      `<td class="ind" width="16.66%" align="center" valign="top" style="padding:8px 2px;${i ? "border-left:1px solid #E3EAF3;" : ""}">` +
      toSite(`<img class="ind-img" src="${ASSET_BASE}/icons/${file}.png" alt="" width="34" height="34" style="display:block;width:34px;height:34px;border:0;margin:0 auto;">`) +
      `<div class="ind-txt" style="font-size:13px;color:#2B3440;padding-top:8px;line-height:1.3;">${label}</div></td>`
  ).join("");
}

/** One contact item in the signature: a small icon and its text. */
function contactCell(icon, html, width, colspan = 1) {
  return (
    `<td class="ci" width="${width}"${colspan > 1 ? ` colspan="${colspan}"` : ""} valign="top" style="padding:5px 10px 5px 0;font-size:13.5px;line-height:1.45;color:#1B2430;">` +
    `<img src="${ASSET_BASE}/icons/${icon}.png" alt="" width="16" height="16" style="display:inline-block;width:16px;height:16px;border:0;vertical-align:-3px;margin-right:8px;">${html}</td>`
  );
}

// The certifications in the left half of the certificates & clients card.
const CERTS = [
  ["iso-9001", "ISO 9001:2015", "Quality Management"],
  ["iso-14001", "ISO 14001:2015", "Environmental Management"],
  ["iso-45001", "ISO 45001:2018", "Occupational Health &amp; Safety"],
  ["ipca", "IPCA Member", "Indian Pest Control Association"],
  ["envu", "Envu Alliance", "Pest Expert Alliance 2026"],
];

/** The certifications as one row of cells with dividers (3 to a row on a phone). */
function certRows() {
  const cells = CERTS.map(([file, title, sub], i) => {
    const img =
      file === "envu"
        ? `<img src="${ASSET_BASE}/icons/envu.png" alt="Envu" width="78" class="ct-envu" style="display:block;width:78px;height:auto;border:0;margin:19px auto;">`
        : `<img src="${ASSET_BASE}/icons/${file}.png" alt="${esc(title)}" width="58" height="58" class="ct-img" style="display:block;width:58px;height:58px;border:0;margin:0 auto;">`;
    return (
      `<td class="ct" width="20%" align="center" valign="top" style="padding:6px 4px 8px;${i ? "border-left:1px solid #E3EAF3;" : ""}">` +
      `${toSite(img)}<div style="font-size:12px;font-weight:bold;color:#0E2A47;padding-top:8px;line-height:1.3;">${title}</div>` +
      `<div class="ct-sub" style="font-size:11px;color:#5B6472;padding-top:2px;line-height:1.35;">${sub}</div></td>`
    );
  });
  return `<tr>${cells.join("")}</tr>`;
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
  // Shown as the client's name only: "ABC_Foods_Pvt_Ltd_PROPOSAL_2026.pdf" -> "ABC Foods Pvt Ltd"
  // (the card already says "Your quotation"). The attachment itself keeps its real file name.
  const name = esc(
    String(fileName || "")
      .replace(/\.pdf$/i, "")
      .replace(/_\d{4}$/, "")
      .replace(/_PROPOSAL$/i, "")
      .replace(/_+/g, " ")
      .trim()
  );
  const open = href ? `<a href="${esc(href)}" target="_blank" style="text-decoration:none;color:#0E2A47;">` : "";
  const close = href ? "</a>" : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#FFF6F5" style="background:#FFF6F5;border:1.5px solid #F3C4BE;border-radius:14px;">
<tr>
<td class="fc-icon" width="62" valign="middle" style="padding:16px 0 16px 18px;">${open}<img src="${ASSET_BASE}/icons/pdf.png" alt="PDF" width="44" height="44" style="display:block;width:44px;height:44px;border:0;">${close}</td>
<td class="fc-name" valign="middle" style="padding:16px 14px;">
<div style="font-size:11px;font-weight:bold;color:#D92D20;letter-spacing:1px;padding-bottom:3px;">YOUR QUOTATION</div>
${open}<span style="font-size:16px;font-weight:bold;color:#0E2A47;line-height:1.35;">${name}</span>${close}
<div class="fc-cap" style="font-size:12.5px;color:#5B6472;padding-top:3px;">PDF &middot; also attached to this email</div>
</td>
${href ? `<td class="fc-dl dsk-cell" width="1" align="right" valign="middle" style="padding:16px 18px 16px 0;white-space:nowrap;">${downloadButton(href, false)}</td>` : ""}
</tr>
${
  // On a phone the button gets its own full-width row under the name (hidden elsewhere).
  href
    ? `<!--[if !mso]><!--><tr class="mob-row" style="display:none;mso-hide:all;"><td colspan="2" style="padding:0 14px 14px;">${downloadButton(href, true)}</td></tr><!--<![endif]-->`
    : ""
}
</table>`;
}

/** The red Download button for the quotation (`full`: as wide as the card, for phones). */
function downloadButton(href, full) {
  return `<table role="presentation"${full ? ' width="100%"' : ""} cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#D92D20" style="background:#D92D20;border-radius:10px;">
<a href="${esc(href)}" target="_blank" style="display:${full ? "block" : "inline-block"};padding:12px 20px;font-size:15px;font-weight:bold;color:#FFFFFF;text-decoration:none;border-radius:10px;white-space:nowrap;text-align:center;">${full ? "" : `<img src="${ASSET_BASE}/icons/dl-white.png" alt="" width="18" height="18" style="display:inline-block;width:18px;height:18px;border:0;vertical-align:middle;margin-right:8px;">`}<span style="vertical-align:middle;">Download</span></a>
</td></tr></table>`;
}

/** The company profile: a quieter outlined button under the quotation, centred. */
function profileButton(href) {
  return `<table class="pf" role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:16px auto 0;"><tr>
<td align="center" bgcolor="#FFFFFF" style="background:#FFFFFF;border:1.5px solid #0E2A47;border-radius:10px;">
<a class="pf-a" href="${esc(href)}" target="_blank" style="display:inline-block;padding:10px 22px;font-size:14px;font-weight:bold;color:#0E2A47;text-decoration:none;border-radius:10px;white-space:nowrap;"><img src="${ASSET_BASE}/icons/file-navy.png" alt="" width="18" height="18" style="display:inline-block;width:18px;height:18px;border:0;vertical-align:middle;margin-right:8px;"><span style="vertical-align:middle;">Download Company Profile</span></a>
</td>
</tr></table>`;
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
    .card-pad { padding:18px 14px !important; }
    .ct { display:inline-block !important; width:33.33% !important; box-sizing:border-box; border-left:0 !important; padding:8px 2px !important; }
    .cl { display:inline-block !important; width:25% !important; box-sizing:border-box; }
    .fc-icon { padding-left:14px !important; width:52px !important; }
    .fc-name { padding-left:10px !important; padding-right:8px !important; }
    .dsk-cell { display:none !important; }
    .mob-row { display:table-row !important; }
    .fc-name { padding-right:14px !important; }
    .pf { width:100% !important; }
    .pf-a { display:block !important; text-align:center !important; }
    .ct-tbl, .ct-tbl tbody, .ct-tbl tr { display:block !important; width:100% !important; text-align:center !important; }
    .ind { display:inline-block !important; width:33.33% !important; box-sizing:border-box; border-left:0 !important; padding:6px 2px !important; }
    .ind-img { width:24px !important; height:24px !important; }
    .ind-h { font-size:16px !important; padding:0 10px !important; }
    .ind-txt { font-size:11.5px !important; padding-top:4px !important; }
    .ci { display:block !important; width:100% !important; padding:4px 0 !important; }
    .ft-pad { padding:16px 18px !important; }
    .ft-logo { width:96px !important; padding-right:12px !important; }
    .ft-logo img { width:84px !important; }
    .ft-logo td { padding:5px 7px !important; }
    .ft-txt { padding-left:12px !important; font-size:13px !important; }
    .ft-call { display:none !important; }
    .mob-only { display:block !important; max-height:none !important; overflow:visible !important; font-size:12px !important; padding-top:0 !important; }
    .ft-desk { display:none !important; }
    .fc-cap { display:none !important; }
    .ct-img { width:42px !important; height:42px !important; }
    .ct-envu { width:58px !important; margin:13px auto !important; }
    .ct-sub { display:none !important; }
    .ct-tbl td { padding:6px 2px !important; }
    .dsk { display:none !important; }
    .mob { display:block !important; max-height:none !important; width:100% !important; height:auto !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:#F1F3F6;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your pest control proposal from Bestserve Pest Management Pvt. Ltd. is attached.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F1F3F6;">
<tr><td align="center" style="padding:24px 10px;">
<table role="presentation" class="wrap" width="760" cellpadding="0" cellspacing="0" border="0" style="width:760px;max-width:760px;background:#FFFFFF;border:1px solid #E3E6EB;border-radius:12px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#1B2430;">

<tr><td style="padding:0;font-size:0;line-height:0;">
${pair("hero", 760, "Bestserve Pest Management Pvt. Ltd. - Integrated Pest Management for a Safer, Healthier Environment. Protecting India's leading businesses from pests.")}
</td></tr>

<tr><td class="px" style="padding:30px 36px 6px;font-size:16px;line-height:1.7;color:#2B3440;">
<p style="margin:0 0 14px;font-size:18px;font-weight:bold;color:#0E2A47;">Dear Sir/Madam,</p>
<p style="margin:0 0 14px;">Greetings from <strong style="color:#0E2A47;">Bestserve Pest Management Pvt. Ltd.</strong></p>
<p style="margin:0;">Please find attached our <strong>pest control proposal</strong>${forClient}. You can also download it, along with our <strong>company profile</strong>, below.</p>
</td></tr>

<tr><td class="px" style="padding:16px 36px 32px;">
${quotationCard({ fileName, href: quotationUrl })}
${profileButton(PROFILE_DOWNLOAD_URL)}
</td></tr>

<tr><td class="px" style="padding:0 36px;">
${pair("stats", 688, "Trusted by India's leading businesses: 14+ years of experience, 400+ corporate clients, 7 industries served.", "border-radius:16px;")}
</td></tr>

<tr><td class="px" style="padding:26px 36px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle"><div style="height:2px;background:#D92D20;font-size:0;line-height:0;">&nbsp;</div></td>
<td class="ind-h" width="1" align="center" valign="middle" style="padding:0 16px;white-space:nowrap;font-size:20px;font-weight:bold;color:#0E2A47;">Industries we serve</td>
<td valign="middle"><div style="height:2px;background:#D92D20;font-size:0;line-height:0;">&nbsp;</div></td>
</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:12px;"><tr>${industryCells()}</tr></table>
</td></tr>

<tr><td class="px" style="padding:24px 36px 6px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#F5F8FC" style="background:#F5F8FC;border:1px solid #E3EAF3;border-radius:16px;">
<tr><td class="card-pad" style="padding:22px 20px;">
<div style="font-size:17px;font-weight:bold;color:#0E2A47;padding:0 4px 14px;">Certified &amp; Accredited</div>
<table class="ct-tbl" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${certRows()}</table>
<div style="height:1px;background:#D7E0EC;margin:20px 4px;font-size:0;line-height:0;">&nbsp;</div>
<div style="font-size:17px;font-weight:bold;color:#0E2A47;padding:0 4px 12px;">Our Valued Clients</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${clientRows()}</table>
<div style="font-size:12px;color:#5B6472;text-align:center;padding:10px 0 0;">&hellip;and 400+ more organisations across South India</div>
</td></tr>
</table>
</td></tr>

<tr><td class="px" style="padding:26px 36px 0;font-size:16px;line-height:1.6;color:#2B3440;">
<p style="margin:0 0 4px;">Looking forward to working together.</p>
<p style="margin:0;">Best Regards,</p>
</td></tr>

<tr><td class="px" style="padding:14px 36px 28px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="border-left:3px solid #D92D20;padding:2px 0 2px 14px;line-height:1.45;">
${name ? `<div style="font-size:18px;font-weight:bold;color:#0E2A47;">${esc(name)}</div>` : ""}
${designation ? `<div style="font-size:14px;font-weight:bold;color:#0B6FB8;">${esc(designation)}</div>` : ""}
<div style="font-size:14px;font-weight:bold;color:#1B2430;">Bestserve Pest Management Pvt. Ltd.</div>
</td>
</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;">
<tr>
${contactCell("sig-phone", phone ? `<a href="${esc(telHref(phone))}" style="color:#1B2430;text-decoration:none;">${esc(phone)}</a>` : COMPANY_PHONES.map((p) => `<a href="${telHref(p)}" style="color:#1B2430;text-decoration:none;">${p}</a>`).join(" / "), "36%")}
${contactCell("sig-mail", `<a href="mailto:${COMPANY_EMAIL}" style="color:#1B2430;text-decoration:none;">${COMPANY_EMAIL}</a>`, "34%")}
${contactCell("sig-web", `<a href="https://${WEBSITE}" style="color:#1B2430;text-decoration:none;">${WEBSITE}</a>`, "30%")}
</tr>
<tr>${contactCell("sig-pin", esc(OFFICE_ADDRESS), "100%", 3)}</tr>
</table>
</td></tr>

<tr><td class="ft-pad" bgcolor="#0E2A47" style="background:#0E2A47;padding:22px 36px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="ft-logo" width="190" valign="middle" style="padding-right:20px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;border-radius:10px;padding:8px 12px;">
${toSite(`<img src="${ASSET_BASE}/logo.png" alt="Bestserve" width="150" style="display:block;width:150px;height:auto;border:0;">`)}
</td></tr></table>
</td>
<td class="ft-txt" valign="middle" style="border-left:1px solid rgba(255,255,255,0.35);padding-left:20px;color:#FFFFFF;font-size:15px;line-height:1.5;">
<div class="ft-desk" style="font-weight:bold;">Bestserve Pest Management Pvt. Ltd.</div>
<div class="ft-desk" style="color:#C9D8E6;font-size:13px;">Bengaluru, India</div>
<!--[if !mso]><!--><div class="mob-only" style="display:none;max-height:0;overflow:hidden;mso-hide:all;color:#FFFFFF;font-size:12px;padding-top:2px;white-space:nowrap;"><img src="${ASSET_BASE}/icons/phone-white.png" alt="" width="12" height="12" style="display:inline-block;width:12px;height:12px;border:0;vertical-align:-1px;margin-right:6px;">${COMPANY_PHONES.join(" / ")}</div><!--<![endif]-->
</td>
<td class="ft-call" align="right" valign="middle" style="color:#FFFFFF;font-size:13px;line-height:1.6;">
<div style="color:#C9D8E6;">Call us 24/7</div>
<div style="font-weight:bold;">${COMPANY_PHONES.map((p) => `<a href="${telHref(p)}" style="color:#FFFFFF;text-decoration:none;">${p}</a>`).join(" / ")}</div>
</td>
</tr></table>
</td></tr>
<tr><td height="5" bgcolor="#D92D20" style="height:5px;background:#D92D20;font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td align="center" style="padding:16px 36px;font-size:12px;line-height:1.6;color:#6B7480;">
This email and its attachments are intended for the addressee only.
<span style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Ref ${uniqueRef()}</span>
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
