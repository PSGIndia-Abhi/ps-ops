// A saved quotation as a Word document (.doc), so it can be opened and edited in Word.
//
// It is built here in the browser from the quotation's saved details (GET .../content), in the same
// order and style as the PDF the server draws (backend/src/utils/crmQuotationDocument.js): the cover
// letter, the scope & charges (services, the price table, the total), then value added services,
// terms, our commitment and acceptance. Word cannot copy the PDF's rounded cards exactly, so they
// become plain shaded tables - the same content and colours, laid out cleanly and fully editable.
//
// The file is a single-file web page (MHTML) that Word opens as a document, with the logo inside it.
// No library is needed for this.

const COMPANY = {
  name: "Bestserve Pest Management Pvt. Ltd.",
  addressLines: ["#372/2, Lokesh Building, Hogebandi Garden, DLF New Town", "Begur, Bangalore - 560068"],
  contact: "+91 90366 66601 / 02  ·  info@bestserve.in  ·  www.bestserve.in",
  cin: "U24100KA2012PTC064496",
  email: "info@bestserve.in",
};
const SIGNATORY = { name: "Prashanth Shetty", designation: "Authorised Signatory", phone: "+91 96204 27000" };

// Page 1: the welcome page. The same wording as the PDF (backend/src/utils/crmQuotationDocument.js,
// WELCOME) - keep the two alike.
const WELCOME = {
  title: "Welcome to Bestserve",
  tagline: "Here To Complete Rather Than Compete",
  intro:
    "Thank you for considering us. We are a professionally managed pest control company that keeps commercial premises clean, safe and pest-free - with integrated pest management (IPM) planned around each site and each client.",
  stats: [
    ["14+", "Years of experience"],
    ["400+", "Corporate clients"],
    ["100+", "Trained technicians"],
  ],
  pillars: [
    {
      title: "Our values",
      items: ["Safety first for people, food and the environment", "Honest advice and transparent pricing", "On time, every visit", "Respect for your premises"],
    },
    {
      title: "Our mission",
      items: ["Pest-free premises, all year round", "Prevention, not only treatment", "Eco-friendly methods wherever possible", "A partner our clients trust"],
    },
    {
      title: "Our assurance",
      items: ["Trained, certified technicians", "Approved chemicals, used as per guidelines", "A service report after every visit", "Quick response to every complaint"],
    },
  ],
  appTitle: "Download the BestServe app",
  appText: "Your services, reports and documents - all in one place.",
  // What the customer app (client-app) offers.
  appFeatures: [
    "Track every service visit",
    "Service report after each visit",
    "Documents and certificates",
    "Before / after photos",
    "Pest audit reports",
    "Raise complaints and requests",
  ],
  // The customer app on Google Play (com.bestserve.client)
  appUrl: "https://play.google.com/store/apps/details?id=com.bestserve.client",
};
// The same logo as the PDF's (frontend/public).
const LOGO_URL = `${import.meta.env.BASE_URL || "/"}Bestserve-1-2-1024x402.png`;
// Google's official "Get it on Google Play" badge (frontend/public), linked to WELCOME.appUrl.
const PLAY_BADGE_URL = `${import.meta.env.BASE_URL || "/"}google-play-badge.png`;

const C = {
  // body: near-black for easy reading (was #3b4252)
  navy: "#0f2340", ink: "#14213d", body: "#1f2937", muted: "#5b6472", line: "#d5dbe5",
  card: "#f6f7f9", red: "#c8102e", sky: "#8cc8f5", onNavy: "#c9d3e3", headRow: "#e4e9f1", pillSoft: "#e8eef7",
};
const FONT = "'Segoe UI', Calibri, Arial, sans-serif";

const PER = { MONTHLY: " / month", YEARLY: " / year", ONE_TIME: "" };
const PER_WORD = { MONTHLY: "per month", YEARLY: "per year", ONE_TIME: "one-time" };
const ROW_COLS = [
  { key: "defense_area", label: "Defence Area", w: 24 },
  { key: "material_used", label: "Method", w: 27 },
  { key: "treatment_area", label: "Treated Area", w: 31 },
  { key: "frequency", label: "Frequency", w: 18 },
];

// ---- small helpers -------------------------------------------------------------

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const inr0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const rupees = (n) => `₹${inr0.format(Number(n) || 0)}`;
const pad2 = (n) => String(n).padStart(2, "0");
// "A", "A and B", "A, B and C"
const joinNames = (names) => (names.length <= 1 ? names[0] || "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
const longDate = (d) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" });

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
  "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const twoDigits = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`);
function threeDigits(n) {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? twoDigits(rest) : ""].filter(Boolean).join(" ");
}
/** 158000 -> "One Lakh Fifty Eight Thousand" (the same wording as the PDF). */
function rupeesInWords(value) {
  let n = Math.floor(Number(value) || 0);
  if (n === 0) return "Zero";
  const parts = [];
  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${threeDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (n) parts.push(threeDigits(n));
  return parts.join(" ");
}
function amountInWords(value) {
  const paise = Math.round((Number(value) - Math.floor(Number(value))) * 100);
  return `Rupees ${rupeesInWords(value)}${paise ? ` and ${twoDigits(paise)} Paise` : ""} Only`;
}

// Bytes -> base64, wrapped at 76 characters as e-mail style files expect.
function base64Lines(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/.{76}/g, "$&\r\n");
}

async function loadImage(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null; // the document is still made, without the picture
  }
}

// A cell's text: each line its own paragraph; a numbered point ("1. ...") hangs its text after the
// number, as Word's own numbered lists do.
const POINT_RE = /^(\d{1,3}[.)])(?!\d)\s*(.*)$/;
function cellHtml(value, { align = "left", bold = false, size = 10, color = C.ink, points = true } = {}) {
  const lines = String(value ?? "").split("\n");
  const base = `margin:0;text-align:${align};font-size:${size}pt;color:${color};${bold ? "font-weight:bold;" : ""}`;
  return lines
    .map((line) => {
      const m = points ? POINT_RE.exec(line.trim()) : null;
      if (m) return `<p style="${base}margin-left:18pt;text-indent:-18pt">${esc(m[1])}<span style="mso-tab-count:1">&nbsp;&nbsp;</span>${esc(m[2])}</p>`;
      return `<p style="${base}">${esc(line) || "&nbsp;"}</p>`;
    })
    .join("");
}

const p = (html, style = "") => `<p style="margin:0 0 8pt 0;font-size:10.5pt;color:${C.body};line-height:1.4;${style}">${html}</p>`;
const eyebrow = (text, color = C.red) =>
  `<p style="margin:0 0 4pt 0;font-size:7.5pt;font-weight:bold;letter-spacing:1.5pt;color:${color};text-transform:uppercase">${esc(text)}</p>`;
const spacer = (pt) => `<p style="margin:0;font-size:${pt}pt;line-height:${pt}pt">&nbsp;</p>`;
const pageBreak = `<br clear="all" style="page-break-before:always;mso-break-type:page-break">`;
const td = (html, style = "") => `<td style="padding:6pt 8pt;vertical-align:top;${style}">${html}</td>`;

// The price table's column widths (percent) from its text, so a short column like "Sl No" stays narrow.
function priceTableWidths(t) {
  const all = [t.header, ...t.body];
  const cols = t.header.length;
  const want = Array.from({ length: cols }, (_, c) =>
    Math.max(
      String(t.header[c] || "").length + 4,
      ...all.map((r) => Math.min(70, Math.max(...String(r[c] || "").split("\n").map((l) => l.length)))),
      4
    )
  );
  const sum = want.reduce((a, w) => a + w, 0);
  return want.map((w) => Math.round((w / sum) * 1000) / 10);
}

// ---- the document ----------------------------------------------------------------

function documentHtml(q, meta, logoSrc, badgeSrc = "") {
  const date = meta.date;
  const validUntil = new Date(date.getTime() + (q.validDays || 30) * 86400000);
  const by = q.preparedBy?.name ? q.preparedBy : SIGNATORY;
  const docLabel = meta.number ? `Quotation ${meta.number}` : "Quotation";
  const services = q.services || [];
  const out = [];

  // The dark-blue header band with the logo (on a white tile) and the company's details (page 1 and
  // the cover letter), the red / blue line under it - as on the PDF.
  const header = `
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:${C.navy}">
  <tr>
    <td style="padding:14pt 0 14pt 14pt;vertical-align:middle;width:45%">
      <table cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr><td style="background:#ffffff;padding:6pt 10pt">
      ${logoSrc ? `<img src="${logoSrc}" width="150" height="59" alt="Bestserve">` : `<p style="margin:0;font-size:14pt;font-weight:bold;color:${C.ink}">BESTSERVE</p>`}
      </td></tr></table>
    </td>
    <td style="padding:14pt 14pt 14pt 0;vertical-align:middle;text-align:right">
      <p style="margin:0;font-size:11pt;font-weight:bold;color:#ffffff">${esc(COMPANY.name)}</p>
      <p style="margin:2pt 0 0 0;font-size:7.5pt;color:#c9d3e3">CIN: ${esc(COMPANY.cin)}</p>
      <p style="margin:0;font-size:7.5pt;color:#c9d3e3">${esc(COMPANY.addressLines[0])}</p>
      <p style="margin:0;font-size:7.5pt;color:#c9d3e3">${esc(COMPANY.addressLines[1])}</p>
      <p style="margin:0;font-size:7.5pt;color:#c9d3e3">${esc(COMPANY.contact)}</p>
    </td>
  </tr>
</table>
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr>
  <td style="width:72%;height:3pt;background:${C.red};font-size:2pt;line-height:2pt">&nbsp;</td>
  <td style="width:28%;height:3pt;background:#0a7fd6;font-size:2pt;line-height:2pt">&nbsp;</td>
</tr></table>`;

  // ================= 0. welcome page (same wording as the PDF) =================
  out.push(header);
  out.push(spacer(16));
  out.push(`<p style="margin:0 0 4pt 0;font-size:24pt;font-weight:bold;color:${C.ink}">${esc(WELCOME.title)}</p>`);
  out.push(`<p style="margin:0 0 10pt 0;font-size:11pt;font-weight:bold;color:#0a7fd6;border-left:3pt solid ${C.red};padding-left:6pt">${esc(WELCOME.tagline)}</p>`);
  out.push(p(esc(WELCOME.intro), "margin-bottom:12pt"));
  // the figures
  out.push(`
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:0"><tr>${WELCOME.stats
    .map(
      ([fig, label], i) =>
        `${i ? '<td style="width:2%">&nbsp;</td>' : ""}<td style="width:32%;background:${C.card};border:1px solid #e6e9ef;border-left:3pt solid ${i === 1 ? "#0a7fd6" : C.red};padding:8pt 12pt">
      <p style="margin:0;font-size:20pt;font-weight:bold;color:${C.navy}">${esc(fig)}</p>
      <p style="margin:0;font-size:8.8pt;color:${C.muted}">${esc(label)}</p></td>`
    )
    .join("")}</tr></table>`);
  out.push(spacer(10));
  const ticks = (items) => items.map((t) => `<p style="margin:0 0 4pt 0;font-size:9pt;color:${C.body}"><span style="color:#0a7fd6;font-weight:bold">&#10003;</span>&nbsp; ${esc(t)}</p>`).join("");
  const boxTitle = (t) => `<p style="margin:0 0 6pt 0;font-size:11.5pt;font-weight:bold;color:${C.ink}">${esc(t)}</p>`;
  const tops = [C.red, "#0a7fd6", C.navy];
  out.push(`
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:separate;border-spacing:0"><tr>${WELCOME.pillars
    .map(
      (pl, i) =>
        `${i ? '<td style="width:2%">&nbsp;</td>' : ""}<td style="width:32%;vertical-align:top;border:1px solid #e6e9ef;border-top:3pt solid ${tops[i]};padding:10pt 12pt">${boxTitle(pl.title)}${ticks(pl.items)}</td>`
    )
    .join("")}</tr></table>`);
  out.push(spacer(12));
  // the customer app, with the Google Play badge
  out.push(`
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:#0a7fd6"><tr>
  <td style="padding:12pt 16pt 4pt 16pt">
    <p style="margin:0;font-size:7.5pt;font-weight:bold;letter-spacing:1.5pt;color:#cfe6fb">CLIENT APP</p>
    <p style="margin:2pt 0 0 0;font-size:14pt;font-weight:bold;color:#ffffff">${esc(WELCOME.appTitle)}</p>
    <p style="margin:2pt 0 0 0;font-size:9pt;color:#e3f0fc">${esc(WELCOME.appText)}</p>
  </td>
</tr><tr><td style="padding:4pt 16pt 4pt 16pt">
  <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse">${[0, 2, 4]
    .map(
      (start) =>
        `<tr>${WELCOME.appFeatures
          .slice(start, start + 2)
          .map((t) => `<td style="width:50%;padding:3pt 6pt 0 0;font-size:8.6pt;font-weight:bold;color:#ffffff"><span style="color:#ffffff">&#10003;</span>&nbsp; ${esc(t)}</td>`)
          .join("")}</tr>`
    )
    .join("")}</table>
</td></tr><tr><td style="padding:8pt 16pt 12pt 16pt">
  <a href="${esc(WELCOME.appUrl)}">${
    badgeSrc
      ? `<img src="${badgeSrc}" width="113" height="34" alt="Get it on Google Play" border="0">`
      : `<span style="background:#000000;color:#ffffff;font-size:9.6pt;font-weight:bold;padding:4pt 12pt">&nbsp;GET IT ON Google Play&nbsp;</span>`
  }</a>
  <span style="font-size:8pt;color:#e3f0fc">&nbsp;&nbsp; Available for Android phones</span>
</td></tr></table>`);

  // ================= 1. cover letter =================
  out.push(pageBreak);
  out.push(header);
  out.push(spacer(14));

  // tag + date
  out.push(`
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr>
  <td style="vertical-align:middle"><span style="background:${C.red};color:#ffffff;font-size:8pt;font-weight:bold;letter-spacing:1.6pt;padding:3pt 10pt">&nbsp;${q.revised ? "REVISED QUOTATION" : "QUOTATION"}&nbsp;</span></td>
  <td style="vertical-align:middle;text-align:right;font-size:10pt;font-weight:bold;color:${C.ink}">${esc(longDate(date))}</td>
</tr></table>`);
  out.push(spacer(8));

  // particulars
  const particulars = [
    ...(meta.number ? [["Quotation No", meta.number]] : []),
    ["Valid Until", longDate(validUntil)],
    ["Contract Period", q.oneTimeService ? q.contractPeriodText || "One-time Service" : `${q.contractMonths || 12} Month${(q.contractMonths || 12) > 1 ? "s" : ""}`],
    ...(meta.leadNumber ? [["Reference", meta.leadNumber]] : []),
  ];
  out.push(`
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:${C.card};border:1px solid #e6e9ef"><tr>
  ${particulars
    .map(
      ([k, v], i) => `<td style="padding:8pt 12pt;vertical-align:top;${i > 0 ? "border-left:1px solid #e6e9ef;" : ""}">
      <p style="margin:0;font-size:6.8pt;font-weight:bold;letter-spacing:1pt;color:${C.muted};text-transform:uppercase">${esc(k)}</p>
      <p style="margin:2pt 0 0 0;font-size:9.6pt;font-weight:bold;color:${C.ink}">${esc(v)}</p></td>`
    )
    .join("")}
</tr></table>`);
  out.push(spacer(14));

  // prepared for
  out.push(eyebrow("Prepared for", C.muted));
  out.push(`<p style="margin:0 0 3pt 0;font-size:17pt;font-weight:bold;color:${C.ink}">${esc(q.customer?.name)}</p>`);
  for (const line of [q.customer?.address, q.customer?.phone].filter(Boolean)) {
    out.push(`<p style="margin:0;font-size:9.6pt;color:${C.muted}">${esc(line)}</p>`);
  }
  out.push(`<p style="margin:12pt 0 16pt 0;border-bottom:1px solid #e6e9ef;font-size:2pt">&nbsp;</p>`);

  // title + subject
  // the proposal title, in bold - nothing under it (the subject is not printed)
  out.push(`<p style="margin:0 0 4pt 0;font-size:22pt;font-weight:bold;color:${C.ink}">${esc(q.proposalType === "GENERAL" ? "Proposal for General Services" : "Proposal for Pest Control Services")}</p>`);
  // the services picked, on a second line in regular weight
  out.push(`<p style="margin:0 0 16pt 0;font-size:12pt;font-weight:normal;color:${C.body}">${esc(`Proposal for ${joinNames(services.map((s) => s.name))}`)}</p>`);

  // letter
  out.push(p("Dear Sir / Madam,"));
  out.push(p("Thank you for your interest in our pest control services."));
  out.push(p("We would be glad to serve your premises with an eco-friendly approach to pest control, creating a healthy environment for your staff and customers."));
  out.push(p("Please find our proposal and treatment method on the following pages for your consideration. Feel free to contact us for any further information."));
  out.push(p("We look forward to your favourable reply and to working together towards a pest-free environment.", "margin-bottom:14pt"));
  // signed off by the company only - no name or designation (as on the PDF)
  out.push(p("Yours faithfully,", "margin-bottom:6pt"));
  out.push(`<p style="margin:0;font-size:12pt;font-weight:bold;color:${C.ink}">${esc(COMPANY.name)}</p>`);

  // ================= 2. scope & charges =================
  out.push(pageBreak);
  out.push(eyebrow("Scope of work & charges"));
  // no count in the heading ("Services for your premises", not "2 services ...")
  out.push(`<p style="margin:0 0 4pt 0;font-size:20pt;font-weight:bold;color:${C.ink}">${esc(services.length === 1 ? services[0].name : "Services for your premises")}</p>`);
  out.push(p(esc(`Treatment plan and charges for ${q.customer?.name || ""}.`), `color:${C.muted};margin-bottom:14pt`));
  // the customer's specific request, above the services (as on the PDF)
  if (q.specificRequest) {
    out.push(`<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:${C.card};border:1px solid #e6e9ef;margin-bottom:12pt"><tr><td style="padding:10pt 14pt">`);
    out.push(eyebrow("Your specific request"));
    out.push(p(esc(q.specificRequest).replace(/\n/g, "<br>"), "margin:0"));
    out.push(`</td></tr></table>`);
  }

  const card = (no, title, pill, dark, inner) => `
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:${C.card};border:1px solid #e6e9ef">
  <tr><td style="padding:10pt 12pt 6pt 12pt">
    <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr>
      <td style="width:26pt;background:${C.navy};text-align:center;vertical-align:middle;padding:5pt 0"><span style="font-size:10.5pt;font-weight:bold;color:${C.sky}">${pad2(no)}</span></td>
      <td style="padding-left:10pt;vertical-align:middle"><span style="font-size:14pt;font-weight:bold;color:${C.ink}">${esc(title)}</span></td>
      <td style="text-align:right;vertical-align:middle"><span style="background:${dark ? C.navy : C.pillSoft};color:${dark ? "#ffffff" : C.ink};font-size:9.6pt;font-weight:bold;padding:3pt 10pt">&nbsp;${esc(pill)}&nbsp;</span></td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:4pt 8pt 10pt 8pt">${inner}</td></tr>
</table>`;
  const ruled = `border:1px solid ${C.line};`;

  services.forEach((s, si) => {
    const pkg = q.pricing?.mode === "PACKAGE";
    const pill = pkg ? "Included in package" : `${rupees(s.price)} + GST${PER[s.billing] || ""}`;
    const table = `
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:#ffffff">
  <tr>${ROW_COLS.map((c) => td(`<p style="margin:0;font-size:7.6pt;font-weight:bold;letter-spacing:0.9pt;color:${C.ink};text-transform:uppercase">${esc(c.label)}</p>`, `width:${c.w}%;background:${C.headRow};${ruled}`)).join("")}</tr>
  ${(s.rows || [])
    .map((r) => `<tr>${ROW_COLS.map((c) => td(cellHtml(r[c.key], { size: 9 }), ruled)).join("")}</tr>`)
    .join("")}
</table>`;
    out.push(card(si + 1, s.name, pill, !pkg, table));
    out.push(spacer(8));
  });

  // the salesperson's own price table
  const t = q.priceTable;
  if (t?.header) {
    const cols = t.header.length;
    // The widths set by dragging in the editor, else automatic from the text.
    const widths = Array.isArray(t.widths) && t.widths.length === cols ? t.widths : priceTableWidths(t);
    const bodyRows = (t.body || []).filter((cells) => cells.some((c) => String(c || "").trim()));
    const lastAlign = (c) => (c === cols - 1 && cols > 1 ? "right" : "left");
    const table = `
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:#ffffff">
  <tr>${t.header
    .map((h, c) => td(`<p style="margin:0;text-align:${lastAlign(c)};font-size:7.6pt;font-weight:bold;letter-spacing:0.9pt;color:${C.ink};text-transform:uppercase">${esc(h)}</p>`, `width:${widths[c]}%;background:${C.headRow};white-space:nowrap;${ruled}`))
    .join("")}</tr>
  ${bodyRows
    .map((cells) => `<tr>${cells.map((v, c) => td(cellHtml(v, { align: lastAlign(c), size: 9.4, points: c !== cols - 1 }), ruled)).join("")}</tr>`)
    .join("")}
  <tr>${Array.from({ length: cols }, (_, c) => {
    const v = c === 0 ? t.totalLabel || "Total" : c === cols - 1 ? rupees(t.total) : "";
    return td(cellHtml(v, { align: lastAlign(c), size: 10.5, bold: true, color: c === cols - 1 ? C.navy : C.ink, points: false }), `background:${C.pillSoft};${ruled}`);
  }).join("")}</tr>
</table>`;
    out.push(card(services.length + 1, t.title || "Price details", `Total ${rupees(t.total)}`, true, table));
    out.push(spacer(8));
  }

  // ---- the price: the earlier light box with a thin blue border, the amount in regular weight
  // (not bold) - as on the PDF. The special discount shows only when one is given.
  // a small grey note above the box (as on the PDF): the default wording becomes a note about the
  // services numbered above; text the salesperson typed is shown as it is
  if (q.pricing?.mode === "PACKAGE" && !t?.header) {
    const nums = services.length > 1 ? `01 – ${pad2(services.length)}` : "01";
    const note = /^Pest management services .* as per scope above$/.test(q.pricing.description || "")
      ? `The price below covers all the services listed above (${nums}).`
      : q.pricing.description || "";
    out.push(p(esc(`${note}${q.pricing.planLabel ? `  ·  ${q.pricing.planLabel}` : ""}`), `font-size:9pt;color:${C.muted}`));
  }
  const totals = q.totals || {};
  const main = totals.primaryBilling || "ONE_TIME";
  const others = [
    ...(totals.monthly > 0 && main !== "MONTHLY" ? [`Monthly: ${rupees(totals.monthly)} + GST`] : []),
    ...(totals.yearly > 0 && main !== "YEARLY" ? [`AMC: ${rupees(totals.yearly)} + GST / year`] : []),
    ...(totals.oneTime > 0 && main !== "ONE_TIME" ? [`One-time: ${rupees(totals.oneTime)} + GST`] : []),
  ];
  const totalLabel = { MONTHLY: "Combined monthly charges", YEARLY: "Combined yearly charges (AMC)", ONE_TIME: "Total charges" }[main];
  const countText = q.pricing?.mode === "PACKAGE" ? "One package price for all services" : `${services.length} service${services.length > 1 ? "s" : ""}`;
  const discount = totals.discount || 0;
  const final = totals.final ?? totals.primary;
  const perWord = `${PER_WORD[main]}${q.perOutlet ? " + per outlet" : ""}`;
  const right = discount > 0
    ? `<p style="margin:0;text-align:right;font-size:9.4pt;color:${C.body}">Subtotal&nbsp;&nbsp;${esc(rupees(totals.primary))} + GST</p>
       <p style="margin:2pt 0;text-align:right;font-size:9.4pt;color:${C.body}">Special discount&nbsp;&nbsp;- ${esc(rupees(discount))}</p>
       <p style="margin:6pt 0 0 0;text-align:right;font-size:9.4pt;color:${C.ink}">Final amount</p>`
    : `<p style="margin:0;text-align:right;font-size:9.4pt;color:${C.ink}">Final amount</p>`;
  out.push(`
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:${C.card};border:1px solid #0a7fd6;page-break-inside:avoid"><tr>
  <td style="padding:14pt 16pt;vertical-align:top">
    <p style="margin:0;font-size:7.6pt;font-weight:bold;letter-spacing:1.5pt;color:#0a7fd6;text-transform:uppercase">${esc(totalLabel)}</p>
    <p style="margin:3pt 0 0 0;font-size:9.4pt;color:${C.muted}">${esc(countText)}</p>
    ${others.length ? `<p style="margin:3pt 0 0 0;font-size:8.6pt;color:${C.body}">${esc(others.join("   ·   "))}</p>` : ""}
  </td>
  <td style="padding:14pt 16pt;vertical-align:top;text-align:right">
    ${right}
    <p style="margin:0;text-align:right;font-size:9.4pt;font-weight:normal;color:${C.ink}">${esc(rupees(final))} + GST</p>
    <p style="margin:0;text-align:right;font-size:8.6pt;color:${C.muted}">${esc(perWord)}</p>
  </td>
</tr></table>`);
  const words = `${amountInWords(final)}${main === "MONTHLY" ? " per month" : main === "YEARLY" ? " per year" : ""}${q.perOutlet ? " + per outlet" : ""}.`;
  out.push(p(esc(`All charges are exclusive of GST.  ${words}`), `margin-top:6pt;font-size:8.4pt;color:${C.muted}`));

  // ================= 3. closing =================
  const lists = [
    ...((q.valueAdded || []).length ? [["Value added services", q.valueAdded]] : []),
    ...((q.terms || []).length ? [["Terms & conditions", q.terms]] : []),
  ];
  if (lists.length) {
    out.push(spacer(10));
    out.push(`
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr>
  ${lists
    .map(
      ([title, items], li) => `<td style="width:${100 / lists.length}%;vertical-align:top;background:${C.card};border:1px solid #e6e9ef;padding:12pt 14pt;${li > 0 ? "border-left:8pt solid #ffffff;" : ""}">
      ${eyebrow(title)}
      ${items
        .map((it) => `<p style="margin:0 0 5pt 14pt;text-indent:-14pt;font-size:9.2pt;color:${C.body}"><span style="color:#0a7fd6;font-weight:bold">✓</span>&nbsp;&nbsp;${esc(it)}</p>`)
        .join("")}
    </td>`
    )
    .join("")}
</tr></table>`);
  }

  // our commitment
  out.push(spacer(16));
  out.push(eyebrow("Our commitment"));
  out.push(`<p style="margin:0 0 8pt 0;font-size:17pt;font-weight:bold;color:${C.ink}">A plan built around your premises</p>`);
  out.push(
    p(
      `This quotation is customised for <b style="color:${C.ink}">${esc(q.customer?.name)}</b> and can be adjusted further to your requirements. ` +
        "We do not work from standard rates or packages: our in-house team of experts shapes each service around the client's needs."
    )
  );

  // acceptance
  out.push(`<p style="margin:14pt 0 14pt 0;border-bottom:1px solid #e6e9ef;font-size:2pt">&nbsp;</p>`);
  out.push(eyebrow("Acceptance"));
  out.push(spacer(6));
  const acceptBtn = `<span style="background:#16a34a;color:#ffffff;font-size:9.5pt;font-weight:bold;padding:4pt 12pt">&nbsp;Accept Quotation&nbsp;</span>`;
  out.push(spacer(14));
  out.push(`
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr>
  <td style="vertical-align:middle">&nbsp;</td>
  <td style="vertical-align:middle;white-space:nowrap;width:150pt;text-align:right">${
    meta.acceptUrl ? `<a href="${esc(meta.acceptUrl)}" style="text-decoration:none">${acceptBtn}</a>` : acceptBtn
  }
  </td>
</tr></table>`);

  // contact band
  out.push(spacer(24));
  out.push(`
<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:${C.card};border-top:3px solid ${C.red}">
  <tr>${[["Call", by.phone || "+91 90366 66601 / 02"], ["Email", COMPANY.email], ["Web", "www.bestserve.in"]]
    .map(
      ([k, v]) => `<td style="padding:12pt 16pt 6pt 16pt;vertical-align:top">
      <p style="margin:0;font-size:7.5pt;font-weight:bold;letter-spacing:1.5pt;color:#0a7fd6;text-transform:uppercase">${esc(k)}</p>
      <p style="margin:2pt 0 0 0;font-size:10pt;font-weight:bold;color:${C.ink}">${esc(v)}</p></td>`
    )
    .join("")}</tr>
  <tr><td colspan="3" style="padding:6pt 16pt 12pt 16pt;border-top:1px solid #e6e9ef">
    <p style="margin:0;font-size:7.8pt;color:${C.muted}">Looking forward to a pest-free partnership.  ·  CIN: ${esc(COMPANY.cin)}</p>
  </td></tr>
</table>`);

  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<title>${esc(`${docLabel} - ${q.customer?.name || ""}`)}</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>
  @page Section1 { size: 595.3pt 841.9pt; margin: 36pt 40pt 36pt 40pt; }
  div.Section1 { page: Section1; }
  body { font-family: ${FONT}; font-size: 10.5pt; color: ${C.body}; }
  p { font-family: ${FONT}; }
  td { font-family: ${FONT}; border: none; }
</style>
</head>
<body><div class="Section1">
${out.join("\n")}
</div></body></html>`;
}

/**
 * Builds the quotation's Word file and saves it to the user's computer.
 *   content: the saved quotation details (getQuotationContent)
 *   meta: { number, sentAt, leadNumber, fileName, acceptUrl } - acceptUrl: the customer's online Accept link
 */
export async function downloadQuotationWord(content, meta) {
  const date = meta.sentAt ? new Date(String(meta.sentAt).slice(0, 10) + "T00:00:00") : new Date();
  const [logo, badge] = await Promise.all([loadImage(LOGO_URL), loadImage(PLAY_BADGE_URL)]);
  const logoLocation = "file:///C:/bestserve-quotation/logo.png";
  const badgeLocation = "file:///C:/bestserve-quotation/google-play.png";
  const html = documentHtml(
    content,
    { number: meta.number, leadNumber: meta.leadNumber, acceptUrl: meta.acceptUrl, date: Number.isNaN(date.getTime()) ? new Date() : date },
    logo ? logoLocation : "",
    badge ? badgeLocation : "",
  );

  const boundary = "----=_BestserveQuotation";
  const parts = [
    "MIME-Version: 1.0",
    `Content-Type: multipart/related; boundary="${boundary}"; type="text/html"`,
    "",
    `--${boundary}`,
    "Content-Type: text/html; charset=\"utf-8\"",
    "Content-Transfer-Encoding: base64",
    "Content-Location: file:///C:/bestserve-quotation/quotation.htm",
    "",
    base64Lines(new TextEncoder().encode(html)),
    "",
  ];
  if (logo) {
    parts.push(`--${boundary}`, "Content-Type: image/png", "Content-Transfer-Encoding: base64", `Content-Location: ${logoLocation}`, "", base64Lines(logo), "");
  }
  if (badge) {
    parts.push(`--${boundary}`, "Content-Type: image/png", "Content-Transfer-Encoding: base64", `Content-Location: ${badgeLocation}`, "", base64Lines(badge), "");
  }
  parts.push(`--${boundary}--`, "");

  const blob = new Blob([parts.join("\r\n")], { type: "application/msword" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = (meta.fileName || "Quotation.pdf").replace(/\.pdf$/i, "") + ".doc";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
