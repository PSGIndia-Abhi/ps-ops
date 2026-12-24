const path = require("path");
const PDFDocument = require("pdfkit");
const { CLIENTS } = require("./quotationEmail");

// ---------------------------------------------------------------------------
// Quotations built from the quotation master: checking what the builder sent
// (normalizeQuotationContent) and drawing the customer-facing PDF
// (renderQuotationPdf). The company block, signatory and standard wording are
// fixed here; everything else comes from the request.
// ---------------------------------------------------------------------------

const COMPANY = {
  name: "Bestserve Pest Management Pvt. Ltd.",
  addressLines: ["#372/2, Lokesh Building, Hogebandi Garden, DLF New Town", "Begur, Bangalore - 560068"],
  contact: "+91 90366 66601 / 02  |  info@bestserve.in  |  www.bestserve.in",
  cin: "U24100KA2012PTC064496",
  regdOffice: "#372/2, Lokesh Building, Begur, Bangalore - 560068",
  email: "info@bestserve.in",
};
const SIGNATORY = { name: "Prashanth Shetty", title: "Authorised Signatory", phone: "+91 96204 27000" };

// The page's wording, from the "BestServe Welcome Quote" format. Change it here (and in the Word
// copies, frontend/src/pages/leads/quotationWord.js and mobile/src/leads/quotationWord.ts - keep the three alike).
const WELCOME = {
  headline: "YOUR PREMISES. OUR COMMITMENT.",
  // by the proposal type picked in the builder (PEST / GENERAL)
  subline: { PEST: "A customised pest-management plan is ready for your review.", GENERAL: "A customised service plan is ready for your review." },
  letter:
    "Thank you for choosing to move forward with Bestserve. We have prepared the service plan below around your premises and requirements. Our focus is simple: dependable service, responsible treatment and clear reporting after every visit.",
  // [figure, what it is]
  stats: [
    ["14+", "Years of experience"],
    ["400+", "Corporate clients"],
    ["100+", "Trained technicians"],
  ],
  deliver: ["Trained technicians", "Approved chemicals used as per guidelines", "Service report after every visit", "Responsive support"],
  nextStep: "Choose an option below. Our team will connect with you to confirm the next step and schedule the first service.",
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
const PROPOSAL_TYPES = ["PEST", "GENERAL"];
const LOGO = path.join(__dirname, "../../assets/quotation-logo.png"); // transparent background
const LOGO_RATIO = 800 / 314; // the logo's width : height
// Google's official "Get it on Google Play" badge (trimmed of its padding), linked to WELCOME.appUrl.
const PLAY_BADGE = path.join(__dirname, "../../assets/google-play-badge.png");
const PLAY_BADGE_RATIO = 564 / 168;
// The clients' logos - the same files and order as the quotation email's.
const CLIENT_LOGOS = CLIENTS.map(([file]) => path.join(__dirname, "../../assets/email/clients", `${file}.png`));
// White icons for the three figures (the quotation email's); the third (trained technicians) is drawn.
const STAT_ICONS = ["stat-years", "stat-clients", null].map((f) => (f ? path.join(__dirname, "../../assets/email/icons", `${f}.png`) : null));

class QuotationInputError extends Error {}

// ---- input -----------------------------------------------------------------

function text(value, label, max, { required = false, min = 1 } = {}) {
  const s = typeof value === "string" ? value.trim() : value === null || value === undefined ? "" : String(value).trim();
  if (!s) {
    if (required) throw new QuotationInputError(`Enter the ${label}`);
    return "";
  }
  if (s.length < min) throw new QuotationInputError(`The ${label} is too short`);
  if (s.length > max) throw new QuotationInputError(`The ${label} is too long (max ${max} characters)`);
  return s;
}
function int(value, label, min, max, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new QuotationInputError(`${label} must be between ${min} and ${max}`);
  return n;
}
function amount(value, label) {
  const n = Number(value);
  if (value === "" || value === null || value === undefined || !Number.isFinite(n) || n < 0 || n > 99999999) {
    throw new QuotationInputError(`Enter a valid ${label}`);
  }
  return Math.round(n * 100) / 100;
}
// ONE_TIME: a single charge. MONTHLY: per month. YEARLY: AMC, one amount per year.
const BILLINGS = ["ONE_TIME", "MONTHLY", "YEARLY"];
function billing(value) {
  if (!BILLINGS.includes(value)) throw new QuotationInputError("Billing must be ONE_TIME, MONTHLY or YEARLY");
  return value;
}
// "Contract Period" on the PDF: the builder's text for a one-time / fixed service, else the months.
const DEFAULT_ONE_TIME_TEXT = "One-time Service";
function contractPeriodLabel(q) {
  if (q.oneTimeService) return q.contractPeriodText || DEFAULT_ONE_TIME_TEXT;
  return `${q.contractMonths} Month${q.contractMonths > 1 ? "s" : ""}`;
}
// What kind of contract the quotation is for - asked when it is saved, shown on the lead (not on the PDF).
const CONTRACT_TYPES = ["ONE_TIME", "AMC"];
function contractType(value) {
  if (value === undefined || value === null || value === "") return null;
  if (!CONTRACT_TYPES.includes(value)) throw new QuotationInputError("Choose One-time or AMC");
  return value;
}
function clauseList(list, label) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > 25) throw new QuotationInputError(`Too many ${label}`);
  return list.map((c) => text(c, `${label} line`, 500, { min: 3 })).filter(Boolean);
}

/**
 * The salesperson's own price table (optional - some clients want the price laid out their way):
 * rows of cells, the first row the headings, the last row the total - a label in the first cell and
 * the amount in the last, which becomes the package price. -> { header, body, totalLabel, total } or null.
 */
function priceTable(t) {
  if (t === undefined || t === null || t === false) return null;
  const rows = Array.isArray(t?.rows) ? t.rows : null;
  if (!rows || rows.length < 2 || rows.length > 20) throw new QuotationInputError("The price table needs 2 to 20 rows");
  const cols = Array.isArray(rows[0]) ? rows[0].length : 0;
  if (cols < 2 || cols > 6) throw new QuotationInputError("The price table needs 2 to 6 columns");
  const clean = rows.map((r, i) => {
    if (!Array.isArray(r) || r.length !== cols) throw new QuotationInputError(`Price table row ${i + 1} has the wrong number of cells`);
    // A cell can hold several lines (points like "1. ... / 2. ..."): tidy the line breaks, drop blank
    // lines at the ends. Headings take up to 300 characters, the other cells up to 5000 (a row too
    // tall for one page carries on to the next).
    return r.map((c) => {
      const lines = typeof c === "string" ? c.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, "")) : null;
      const value = lines ? lines.join("\n").replace(/\n{3,}/g, "\n\n") : c;
      return text(value, `price table cell (row ${i + 1})`, i === 0 ? 300 : 5000);
    });
  });
  if (!clean[0].some(Boolean)) throw new QuotationInputError("Fill in the headings (first row) of the price table");
  const last = clean[clean.length - 1];
  // The total adds up the Amount column (the last one); amounts print with thousands separators.
  const toNumber = (v) => {
    const raw = String(v || "").replace(/[₹,\s]/g, "");
    return raw && /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : null;
  };
  const body = clean.slice(1, -1).map((r) => {
    const n = toNumber(r[cols - 1]);
    return n === null ? r : [...r.slice(0, -1), inr0.format(n)];
  });
  const sum = clean.slice(1, -1).reduce((t, r) => t + (toNumber(r[cols - 1]) || 0), 0);
  // A table saved before the total added itself up: its typed total.
  const total = Math.round((sum > 0 ? sum : toNumber(last[cols - 1]) || 0) * 100) / 100;
  if (total <= 0) throw new QuotationInputError("Enter the amounts in the last column of the price table");
  if (total > 99999999) throw new QuotationInputError("The price table total is too large");
  // The heading printed above the table (older tables have none: the default).
  const title = text(t.title, "price table heading", 80) || "Price details";
  return { title, header: clean[0], body, totalLabel: last[0] || "Total", total, widths: columnWidths(t.widths, cols) };
}

/**
 * The column widths the salesperson set by dragging (percent of the table, one per column), tidied to
 * add up to 100 with every column at least 3%. null when none were set (or they do not fit the table):
 * the PDF then sizes the columns from their text.
 */
function columnWidths(widths, cols) {
  if (!Array.isArray(widths) || widths.length !== cols) return null;
  const nums = widths.map(Number);
  if (nums.some((w) => !Number.isFinite(w) || w <= 0)) return null;
  const floor = nums.map((w) => Math.max(w, 3));
  const sum = floor.reduce((a, w) => a + w, 0);
  return floor.map((w) => Math.round((w / sum) * 1000) / 10);
}

/**
 * The date printed at the top of the quotation, chosen in the builder: 'YYYY-MM-DD', or null (not
 * chosen - older apps): the PDF then shows the day it is made. Any real calendar date is accepted.
 * Only the printed date - "Valid Until" and the record's own created/sent times are not changed.
 */
function quotationDate(value) {
  if (value === undefined || value === null || value === "") return null;
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  if (!d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3] || +m[1] < 2000 || +m[1] > 2100) {
    throw new QuotationInputError("Quotation date must be a valid date");
  }
  return String(value);
}

/**
 * Checks and tidies the builder's request body. Throws QuotationInputError
 * (a 400) with a readable message. Returns the content plus its totals:
 * { ..., totals: { monthly, yearly, oneTime, primary, primaryBilling, discount, final } }.
 * `primary` is the main total before the discount; `final` = primary - discount.
 */
function normalizeQuotationContent(body) {
  const b = body || {};
  const c = b.customer || {};
  const customer = {
    name: text(c.name, "customer name", 150, { required: true, min: 2 }),
    address: text(c.address, "customer address", 400),
    attention: text(c.attention, "contact person", 100),
    phone: text(c.phone, "customer phone", 30),
  };
  const subject = text(b.subject, "subject", 500, { required: true, min: 5 });
  // The customer's own specific request (optional), printed above the services.
  const specificRequest = text(b.specificRequest, "specific request", 1000);

  if (!Array.isArray(b.services) || b.services.length === 0) throw new QuotationInputError("Pick at least one service");
  if (b.services.length > 20) throw new QuotationInputError("A quotation can have at most 20 services");

  // A price table sets one package price: its total.
  const table = priceTable(b.priceTable);
  const mode = table || b.pricing?.mode === "PACKAGE" ? "PACKAGE" : "PER_SERVICE";
  const services = b.services.map((s, i) => {
    const where = `Service ${i + 1}: `;
    try {
      const rows = Array.isArray(s?.rows) ? s.rows : [];
      if (rows.length === 0) throw new QuotationInputError("add at least one treatment row");
      if (rows.length > 30) throw new QuotationInputError("at most 30 treatment rows");
      return {
        name: text(s?.name, "service name", 80, { required: true, min: 2 }),
        plan: text(s?.plan, "plan", 60),
        billing: billing(s?.billing || "MONTHLY"),
        price: mode === "PER_SERVICE" ? amount(s?.price, "price") : null,
        // How the builder worked the price out: visits (the Frequency - services in the plan's
        // period) x unitPrice (one service, from the master). Kept so Edit / Duplicate can show them
        // again; not printed. Older quotations and app builds send neither.
        ...(s?.visits !== undefined && s?.visits !== null && s?.visits !== "" ? { visits: int(s.visits, "frequency", 1, 1000) } : {}),
        ...(s?.unitPrice !== undefined && s?.unitPrice !== null && s?.unitPrice !== "" ? { unitPrice: amount(s.unitPrice, "price per service") } : {}),
        rows: rows.map((r, j) => {
          try {
            return {
              defense_area: text(r?.defense_area, "defense area", 120, { required: true }),
              material_used: text(r?.material_used, "material used", 160, { required: true }),
              treatment_area: text(r?.treatment_area, "location / treatment area", 255, { required: true }),
              frequency: text(r?.frequency, "frequency", 60, { required: true }),
            };
          } catch (err) {
            throw new QuotationInputError(`row ${j + 1} - ${err.message.toLowerCase()}`);
          }
        }),
      };
    } catch (err) {
      throw new QuotationInputError(where + err.message);
    }
  });

  let pricing;
  let totals;
  if (mode === "PACKAGE") {
    const p = b.pricing || {};
    const pkgAmount = table ? table.total : amount(p.amount, "package amount");
    if (pkgAmount <= 0) throw new QuotationInputError("Enter the package amount");
    pricing = {
      mode,
      amount: pkgAmount,
      billing: billing(p.billing || "MONTHLY"),
      description: text(p.description, "package description", 200) || `Pest management services ${services.length > 1 ? `1 to ${services.length}` : "1"} as per scope above`,
      planLabel: text(p.planLabel, "package plan", 80),
    };
    totals = {
      monthly: pricing.billing === "MONTHLY" ? pkgAmount : 0,
      yearly: pricing.billing === "YEARLY" ? pkgAmount : 0,
      oneTime: pricing.billing === "ONE_TIME" ? pkgAmount : 0,
    };
  } else {
    pricing = { mode };
    const sum = (b) => services.filter((s) => s.billing === b).reduce((total, s) => total + s.price, 0);
    totals = { monthly: sum("MONTHLY"), yearly: sum("YEARLY"), oneTime: sum("ONE_TIME") };
  }
  totals.monthly = Math.round(totals.monthly * 100) / 100;
  totals.yearly = Math.round(totals.yearly * 100) / 100;
  totals.oneTime = Math.round(totals.oneTime * 100) / 100;
  // The figure saved as the quotation's total_amount (and offered as the deal amount at
  // conversion): the recurring charge if there is one (monthly first, then the AMC), else one-time.
  totals.primaryBilling = totals.monthly > 0 ? "MONTHLY" : totals.yearly > 0 ? "YEARLY" : "ONE_TIME";
  totals.primary = { MONTHLY: totals.monthly, YEARLY: totals.yearly, ONE_TIME: totals.oneTime }[totals.primaryBilling];
  if (totals.primary <= 0) throw new QuotationInputError("The quotation total must be more than zero");

  // Special discount (a rupee amount typed by the salesperson) comes off the main total above.
  // `final` is what the customer pays and what is saved as the quotation's total.
  const discount = b.discount === undefined || b.discount === null || b.discount === "" ? 0 : amount(b.discount, "discount");
  if (discount >= totals.primary) throw new QuotationInputError("The discount must be less than the total");
  totals.discount = discount;
  totals.final = Math.round((totals.primary - discount) * 100) / 100;

  return {
    customer,
    subject,
    ...(specificRequest ? { specificRequest } : {}),
    // "PEST" -> "Pest Control Services Proposal", "GENERAL" -> "General Services Proposal"
    proposalType: PROPOSAL_TYPES.includes(b.proposalType) ? b.proposalType : "PEST",
    revised: Boolean(b.revised),
    quotationDate: quotationDate(b.quotationDate),
    validDays: int(b.validDays, "Valid for (days)", 1, 180, 30),
    contractMonths: int(b.contractMonths, "Contract period (months)", 1, 60, 12),
    // A one-time / fixed number of services: the PDF shows contractPeriodText instead of the months.
    ...(b.oneTimeService
      ? { oneTimeService: true, contractPeriodText: text(b.contractPeriodText, "contract period text", 30) || DEFAULT_ONE_TIME_TEXT }
      : {}),
    services,
    pricing,
    priceTable: table,
    // The price is for one outlet (a client with several branches pays it for each).
    perOutlet: Boolean(b.perOutlet),
    contractType: contractType(b.contractType),
    valueAdded: clauseList(b.valueAdded, "value added services"),
    terms: clauseList(b.terms, "terms and conditions"),
    totals,
  };
}

// ---- formatting --------------------------------------------------------------

const inr = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n) => inr.format(Number(n) || 0);
const longDate = (d) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
  "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function twoDigits(n) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}
function threeDigits(n) {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? twoDigits(rest) : ""].filter(Boolean).join(" ");
}
/** 158000 -> "One Lakh Fifty Eight Thousand"; Indian grouping (crore, lakh, thousand). */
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

// ---- drawing -----------------------------------------------------------------
//
// The "BestServe Welcome Quote" layout, top to bottom: dark header band with the logo, a QUOTATION
// tag and the date, the headline and a short letter, three figures, the particulars (number, valid
// until, contract, prepared for), the customer's request, the service plan (one table + a package box
// for a package price; one card per service + the price box for separate prices), what we will
// deliver, value added / terms, the LET'S GO AHEAD / NEED MORE INFO buttons, the clients' logos, the
// customer app with the Google Play badge, and a contact band at the foot of the last page.
// Set in Plus Jakarta Sans (assets/fonts, SIL Open Font License), which also prints the rupee sign.

const FONT_DIR = path.join(__dirname, "../../assets/fonts");
const FONTS = {
  R: "PlusJakartaSans-Regular.ttf",
  SB: "PlusJakartaSans-SemiBold.ttf",
  B: "PlusJakartaSans-Bold.ttf",
  XB: "PlusJakartaSans-ExtraBold.ttf",
};

const C = {
  // body: near-black for easy reading (was #3b4252)
  navy: "#0f2340", ink: "#14213d", body: "#1f2937", muted: "#5b6472", line: "#e6e9ef",
  card: "#f6f7f9", red: "#c8102e", blue: "#0a7fd6", green: "#16a34a", sky: "#8cc8f5", onNavy: "#c9d3e3", pillSoft: "#e8eef7",
};
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const L = 48;
const R = PAGE_W - 48;
const W = R - L;
const BOTTOM = PAGE_H - 54; // content stops here on ordinary pages
const BAND_H = 92; // contact band at the foot of the last page

const PER = { MONTHLY: " / month", YEARLY: " / year", ONE_TIME: "" };
const PER_WORD = { MONTHLY: "per month", YEARLY: "per year", ONE_TIME: "one-time" };
const BILLING_LABEL = { MONTHLY: "Monthly", YEARLY: "AMC (Yearly)", ONE_TIME: "One-time" };
const ROW_COLS = [
  { key: "defense_area", label: "Defence Area", f: 0.24 },
  { key: "material_used", label: "Method", f: 0.27 },
  { key: "treatment_area", label: "Treated Area", f: 0.31 },
  { key: "frequency", label: "Frequency", f: 0.18 },
];

const inr0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const rupees = (n) => `₹${inr0.format(Number(n) || 0)}`;
const pad2 = (n) => String(n).padStart(2, "0");

/**
 * Draws the quotation. `meta`: { number, date (Date), leadNumber, draft, preparedBy: { name, designation, phone } }.
 * A draft (preview) looks the same as the saved quotation, only without a quotation number.
 * Resolves with the PDF as a Buffer.
 */
function renderQuotationPdf(content, meta) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 0,
      bufferPages: true,
      info: { Title: `${meta.draft ? "Quotation" : `Quotation ${meta.number}`} - ${content.customer.name}`, Author: COMPANY.name, Subject: content.subject },
    });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    try {
      for (const [name, file] of Object.entries(FONTS)) doc.registerFont(name, path.join(FONT_DIR, file));
      draw(doc, content, meta);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function draw(doc, q, meta) {
  const validUntil = new Date(meta.date.getTime() + q.validDays * 86400000);
  // Who made the quotation (signs the letter and the acceptance); falls back to the company signatory.
  const by = meta.preparedBy?.name ? meta.preparedBy : { name: SIGNATORY.name, designation: SIGNATORY.title, phone: SIGNATORY.phone };
  let y = 0;

  const font = (name, size, color = C.body) => doc.font(name).fontSize(size).fillColor(color);
  const hLine = (yy, color = C.line, width = 0.7, x1 = L, x2 = R) => doc.moveTo(x1, yy).lineTo(x2, yy).lineWidth(width).strokeColor(color).stroke();
  const eyebrow = (text, x, yy, color = C.red) => font("B", 7.6, color).text(text.toUpperCase(), x, yy, { characterSpacing: 1.6, lineBreak: false });
  const accentBar = (yy, h) => {
    doc.rect(0, yy, PAGE_W * 0.72, h).fill(C.red);
    doc.rect(PAGE_W * 0.72, yy, PAGE_W * 0.28, h).fill(C.blue);
  };

  // ---------------- page furniture
  // A slim dark-blue band with the red / blue line under it, on every page after the first two.
  function slimHeader() {
    doc.rect(0, 0, PAGE_W, 44).fill(C.navy);
    accentBar(44, 3);
    font("B", 10, "#ffffff").text(COMPANY.name, L, 16, { lineBreak: false });
    const tag = `QUOTATION  ·  ${q.customer.name.toUpperCase()}`.slice(0, 60);
    font("B", 7.4, C.sky).text(tag, R - 300, 18, { width: 300, align: "right", characterSpacing: 1.3, lineBreak: false });
    return 47;
  }
  function newPage() {
    doc.addPage();
    y = slimHeader() + 30;
  }
  function ensure(h) {
    if (y + h > BOTTOM) {
      newPage();
      return true;
    }
    return false;
  }
  function paragraph(str, { fontName = "R", size = 10.5, color = C.body, width = W, x = L, after = 8, gap = 3 } = {}) {
    font(fontName, size, color);
    const h = doc.heightOfString(str, { width, lineGap: gap });
    // A new page draws its header in other colours: set the font and colour again after it.
    if (ensure(h + 2)) font(fontName, size, color);
    doc.text(str, x, y, { width, lineGap: gap });
    y += h + after;
  }
  // Text with some phrases in bold (the company's name in the terms).
  function richText(str, boldPatterns, x, yy, { size, color = C.body, width, gap = 2 }) {
    const re = new RegExp(`(${boldPatterns.join("|")})`, "gi");
    const parts = str.split(re).filter((p) => p !== "" && p !== undefined);
    parts.forEach((p, idx) => {
      const bold = new RegExp(`^(${boldPatterns.join("|")})$`, "i").test(p);
      font(bold ? "B" : "R", size, bold ? C.ink : color);
      const opts = { width, lineGap: gap, continued: idx < parts.length - 1 };
      if (idx === 0) doc.text(p, x, yy, opts);
      else doc.text(p, opts);
    });
  }
  const COMPANY_RE = "Bestserve Pest Management Pvt\\.? Ltd\\.?";
  function check(x, yy, color = C.blue) {
    doc.moveTo(x, yy + 4).lineTo(x + 3, yy + 7).lineTo(x + 8.5, yy + 0.5).lineWidth(1.5).strokeColor(color).stroke();
  }

  // The tall dark-blue header band with the logo (on a white tile) and the company's details
  // (the first page), the red / blue line under it.
  function bigHeader() {
    doc.rect(0, 0, PAGE_W, 112).fill(C.navy);
    accentBar(112, 4);
    const logoH = 44;
    const logoW = logoH * LOGO_RATIO;
    doc.roundedRect(L, 28, logoW + 26, logoH + 16, 12).fill("#ffffff");
    doc.image(LOGO, L + 13, 36, { height: logoH });
    font("B", 11, "#ffffff").text(COMPANY.name, R - 320, 28, { width: 320, align: "right" });
    font("R", 7.8, C.onNavy);
    doc.text(`CIN: ${COMPANY.cin}`, R - 320, 45, { width: 320, align: "right" });
    doc.text(COMPANY.addressLines[0], R - 320, 57, { width: 320, align: "right" });
    doc.text(COMPANY.addressLines[1], R - 320, 68, { width: 320, align: "right" });
    doc.text(COMPANY.contact.replace(/\s*\|\s*/g, "  ·  "), R - 320, 81, { width: 320, align: "right" });
  }

  // the customer app: a bright blue card (a gradient, so it stands apart from the dark header) - what
  // it does, the Google Play badge, and a phone on the right. Drawn under the three figures.
  // The badge and the whole card open the app on Google Play.
  function appCard() {
    const h = 160;
    ensure(h + 8);
    const top = y;
    const phoneW = 88;
    const phoneH = 170;
    const textW = W - phoneW - 70;
    const grad = doc.linearGradient(L, top, R, top + h);
    grad.stop(0, "#0a7fd6").stop(1, "#0b4fa3");
    doc.roundedRect(L, top, W, h, 16).fill(grad);
    // soft rings behind the phone
    doc.save();
    doc.roundedRect(L, top, W, h, 16).clip();
    doc.circle(R - 66, top + h / 2, 92).fillOpacity(0.1).fill("#ffffff");
    doc.circle(R - 66, top + h / 2, 60).fillOpacity(0.12).fill("#ffffff");
    doc.restore();
    doc.fillOpacity(1);

    eyebrow("Client app", L + 24, top + 20, "#cfe6fb");
    font("XB", 15, "#ffffff").text(WELCOME.appTitle, L + 24, top + 33, { width: textW, lineBreak: false });
    font("R", 9, "#e3f0fc").text(WELCOME.appText, L + 24, top + 54, { width: textW, lineBreak: false });
    const colW = textW / 2;
    WELCOME.appFeatures.forEach((t, i) => {
      const x = L + 24 + (i % 2) * colW;
      const fy = top + 72 + Math.floor(i / 2) * 15;
      check(x, fy + 1.5, "#ffffff");
      font("SB", 8.3, "#ffffff").text(t, x + 14, fy, { width: colW - 18, lineBreak: false, ellipsis: true });
    });
    // Get it on Google Play
    const badgeH = 28;
    const badgeW = badgeH * PLAY_BADGE_RATIO;
    const by2 = top + h - badgeH - 16;
    doc.image(PLAY_BADGE, L + 24, by2, { height: badgeH });
    font("R", 7.8, "#e3f0fc").text("Available for Android phones", L + 24 + badgeW + 12, by2 + 11, { lineBreak: false });

    // the phone: dark body, white screen with the logo and a few service cards
    const px = R - 66 - phoneW / 2;
    const py = top + h / 2 - phoneH / 2 - 6;
    doc.roundedRect(px, py, phoneW, phoneH, 15).fill("#0b1220");
    doc.roundedRect(px + 4, py + 4, phoneW - 8, phoneH - 8, 11.5).fill("#ffffff");
    doc.roundedRect(px + phoneW / 2 - 12, py + 8, 24, 5, 2.5).fill("#0b1220"); // camera notch
    const sx = px + 11;
    const sw = phoneW - 22;
    doc.image(LOGO, sx, py + 20, { height: 13 });
    doc.roundedRect(sx, py + 40, sw, 26, 6).fill(C.blue);
    doc.roundedRect(sx + 7, py + 47, sw * 0.45, 4, 2).fill("#ffffff");
    doc.roundedRect(sx + 7, py + 55, sw * 0.3, 3.5, 1.75).fillOpacity(0.7).fill("#ffffff");
    doc.fillOpacity(1);
    for (let i = 0; i < 3; i += 1) {
      const cy = py + 74 + i * 24;
      doc.roundedRect(sx, cy, sw, 19, 5).fill(C.card);
      doc.circle(sx + 8, cy + 9.5, 4).fill(i === 1 ? C.red : C.blue);
      doc.roundedRect(sx + 16, cy + 5, sw * 0.5, 3.5, 1.75).fill("#c3cad6");
      doc.roundedRect(sx + 16, cy + 11, sw * 0.32, 3, 1.5).fill("#dde2ea");
    }
    // the bottom navigation
    doc.moveTo(sx - 4, py + phoneH - 26).lineTo(sx + sw + 4, py + phoneH - 26).lineWidth(0.6).strokeColor(C.line).stroke();
    [0, 1, 2, 3].forEach((i) => doc.circle(sx + 8 + i * ((sw - 16) / 3), py + phoneH - 16, 3).fill(i === 0 ? C.blue : "#c3cad6"));

    doc.link(L + 24, by2, badgeW, badgeH, WELCOME.appUrl);
    doc.link(L, top, W, h, WELCOME.appUrl);
    y = top + h;
  }

  // ================= the quotation =================
  // In the order of the "BestServe Welcome Quote" format: the header, the headline and a short letter,
  // the three figures, the customer app (Google Play), the proposal's particulars, the customer's request, the service plan and its
  // price, what we will deliver, value added / terms, the two buttons (go ahead / need more info),
  // and the clients we serve, with the contact band at the foot of the last page.
  bigHeader();

  // Page 1: tag and date, headline, the proposal's particulars, the letter, the three figures and the
  // client app; the service plan starts on page 2. The room left over is shared between the gaps (up to 40 pt
  // each), so page 1 is filled evenly instead of ending in a large empty space.
  font("B", 10.5);
  const dearH = doc.heightOfString("Dear Sir / Madam,", { width: W, lineGap: 3 });
  font("R", 10.4);
  const letterH = doc.heightOfString(WELCOME.letter, { width: W, lineGap: 3.5 });
  const page1End = 140 + 40 + 64 + (14 + 48 + 20) + (dearH + 8) + (letterH + 20) + 98 + 160;
  const spread = Math.max(0, Math.min(40, (BOTTOM - 14 - page1End) / 5));

  // tag + date (a preview looks exactly like the saved quotation - no "draft" marking)
  y = 140;
  const tagText = q.revised ? "REVISED QUOTATION" : "QUOTATION";
  font("B", 8, "#ffffff");
  const tagW = doc.widthOfString(tagText, { characterSpacing: 1.8 }) + 30;
  doc.roundedRect(L, y, tagW, 22, 11).fill(C.red);
  font("B", 8, "#ffffff").text(tagText, L, y + 7, { width: tagW, align: "center", characterSpacing: 1.8, lineBreak: false });
  // the date chosen in the builder (noon IST, so it prints as that day), else the day it is made
  const shownDate = q.quotationDate ? new Date(`${q.quotationDate}T12:00:00+05:30`) : meta.date;
  font("B", 10, C.ink).text(longDate(shownDate), R - 200, y + 5, { width: 200, align: "right", lineBreak: false });
  y += 40 + spread;

  // the headline, and the line under it
  font("XB", 24, C.ink).text(WELCOME.headline, L, y, { width: W, lineBreak: false });
  y += 34;
  doc.rect(L, y + 1, 3, 13).fill(C.red);
  font("SB", 11, C.blue).text(WELCOME.subline[q.proposalType] || WELCOME.subline.PEST, L + 11, y, { width: W - 11, lineBreak: false });
  y += 30 + spread;

  // your service proposal: the particulars in a light card (a preview has no quotation number yet, so it is left out)
  eyebrow("Your service proposal", L, y);
  y += 14;
  const particulars = [
    ...(meta.draft ? [] : [["Quotation No", meta.number]]),
    ["Valid Until", longDate(validUntil)],
    ["Contract", contractPeriodLabel(q)],
    ["Prepared For", q.customer.name],
  ];
  doc.roundedRect(L, y, W, 48, 10).fillAndStroke(C.card, C.line);
  const pw = (W - 36) / particulars.length;
  particulars.forEach(([k, v], i) => {
    const px = L + 18 + i * pw;
    if (i > 0) doc.moveTo(px - 12, y + 11).lineTo(px - 12, y + 37).lineWidth(0.7).strokeColor(C.line).stroke();
    font("B", 6.8, C.muted).text(k.toUpperCase(), px, y + 12, { characterSpacing: 1.1, lineBreak: false });
    font("B", 9.6, C.ink).text(v, px, y + 25, { width: pw - 16, height: 12, ellipsis: true });
  });
  y += 48 + 20 + spread;

  // the letter
  paragraph("Dear Sir / Madam,", { fontName: "B", size: 10.5, color: C.ink, after: 8 });
  paragraph(WELCOME.letter, { size: 10.4, gap: 3.5, after: 20 + spread });

  // the figures: three white tiles in a row, each with a coloured icon badge and a thin colour line at the foot
  {
    const n = WELCOME.stats.length;
    const gap = 12;
    const tw = (W - gap * (n - 1)) / n;
    const th = 64;
    const looks = [
      ["#e0313f", C.red],
      [C.blue, "#0b4fa3"],
      [C.navy, "#1e3a68"],
    ];
    WELCOME.stats.forEach(([fig, label], i) => {
      const x = L + i * (tw + gap);
      const [c1, c2] = looks[i % looks.length];
      doc.roundedRect(x, y, tw, th, 12).fillAndStroke("#ffffff", C.line);
      // the colour line at the foot, inside the rounded card
      doc.save();
      doc.roundedRect(x, y, tw, th, 12).clip();
      doc.rect(x, y + th - 3, tw, 3).fill(c1);
      doc.restore();
      // the icon badge
      const bs = 34;
      const bx = x + 14;
      const by = y + (th - 3 - bs) / 2;
      const g = doc.linearGradient(bx, by, bx + bs, by + bs);
      g.stop(0, c1).stop(1, c2);
      doc.roundedRect(bx, by, bs, bs, 10).fill(g);
      if (STAT_ICONS[i]) doc.image(STAT_ICONS[i], bx + 8, by + 8, { width: bs - 16, height: bs - 16 });
      else {
        // a shield with a tick (trained technicians)
        const cx = bx + bs / 2;
        const top = by + 8;
        doc.moveTo(cx, top).lineTo(cx + 8, top + 3).lineTo(cx + 8, top + 9)
          .bezierCurveTo(cx + 8, top + 14, cx + 4, top + 17, cx, top + 19)
          .bezierCurveTo(cx - 4, top + 17, cx - 8, top + 14, cx - 8, top + 9)
          .lineTo(cx - 8, top + 3).closePath().lineWidth(1.6).lineJoin("round").strokeColor("#ffffff").stroke();
        doc.moveTo(cx - 3.6, top + 9.6).lineTo(cx - 0.8, top + 12.4).lineTo(cx + 4, top + 7).lineWidth(1.6).lineCap("round").strokeColor("#ffffff").stroke();
        doc.lineCap("butt").lineJoin("miter");
      }
      const tx = bx + bs + 12;
      font("XB", 20, C.navy).text(fig, tx, y + 12, { width: x + tw - tx - 10, lineBreak: false });
      font("SB", 8.6, C.muted).text(label, tx, y + 37, { width: x + tw - tx - 8, lineBreak: false, ellipsis: true });
    });
    y += th + 34 + spread; // room for the phone, which stands a little above the app card
  }

  // the customer app, straight under the figures - the end of page 1
  appCard();
  newPage();

  // the customer's specific request, in a light card above the services
  if (q.specificRequest) {
    font("R", 10);
    const reqH = doc.heightOfString(q.specificRequest, { width: W - 40, lineGap: 3 });
    ensure(reqH + 56);
    doc.roundedRect(L, y, W, reqH + 46, 12).fillAndStroke(C.card, C.line);
    eyebrow("Your specific request", L + 20, y + 16);
    font("R", 10, C.body).text(q.specificRequest, L + 20, y + 32, { width: W - 40, lineGap: 3 });
    y += reqH + 46 + 16;
  }

  // ---- the service plan
  // A package price (one price for everything): one table of all the services' treatments with the
  // package box joined under it, as in the format. Separate prices per service, or the salesperson's
  // own price table: the service cards and the price box as before.
  const planTable = q.pricing.mode === "PACKAGE" && !q.priceTable;
  if (!planTable) {
    ensure(90);
    eyebrow("Service plan", L, y);
    y += 16;
  }

  const inner = W - 32;
  const colX = [];
  ROW_COLS.reduce((x, c) => (colX.push(x), x + c.f * inner), L + 16);
  const rowH = (r) => {
    font("SB", 9);
    return Math.max(...ROW_COLS.map((c) => doc.heightOfString(r[c.key], { width: c.f * inner - 14, lineGap: 1 }))) + 14;
  };
  const HEAD_H = 60; // badge, service name, price, divider
  const LABELS_H = 22; // the table's heading row

  (planTable ? [] : q.services).forEach((s, si) => {
    const heights = s.rows.map(rowH);
    const whole = HEAD_H + LABELS_H + heights.reduce((a, b) => a + b, 0) + 14;
    // Keep a card together when it fits on a page; a very long one runs on with its column labels repeated.
    if (whole <= BOTTOM - 120 && y + whole > BOTTOM) newPage();

    let i = 0;
    let first = true;
    while (i < s.rows.length) {
      const top = y;
      const headH = first ? HEAD_H : 12;
      let used = 0;
      let j = i;
      while (j < s.rows.length && y + headH + LABELS_H + used + heights[j] + 14 <= BOTTOM) used += heights[j++];
      if (j === i) {
        if (y > 120) {
          newPage();
          continue;
        }
        used += heights[j++]; // a single row taller than the page: draw it anyway
      }
      const segH = headH + LABELS_H + used + 14;
      doc.roundedRect(L, top, W, segH, 12).fillAndStroke(C.card, C.line);

      if (first) {
        // number badge (dark blue) and service name, side by side and centred on each other
        doc.roundedRect(L + 16, top + 15, 30, 30, 8).fill(C.navy);
        font("XB", 10.5, C.sky).text(pad2(si + 1), L + 16, top + 25, { width: 30, align: "center", lineBreak: false });
        font("XB", 14, C.ink).text(s.name, L + 58, top + 22, { width: W - 250, lineBreak: false });

        // price on a dark-blue pill (or a light "included" pill when one package price covers everything)
        const pillText = q.pricing.mode === "PACKAGE" ? "Included in package" : `${rupees(s.price)} + GST${PER[s.billing]}`;
        const dark = q.pricing.mode !== "PACKAGE";
        font("B", 9.6);
        const pillW = doc.widthOfString(pillText) + 28;
        doc.roundedRect(R - 16 - pillW, top + 17.5, pillW, 25, 12.5).fill(dark ? C.navy : C.pillSoft);
        font("B", 9.6, dark ? "#ffffff" : C.navy).text(pillText, R - 16 - pillW, top + 25, { width: pillW, align: "center", lineBreak: false });
      }

      // the treatment rows as a ruled table: white box, grey heading row, column and row lines
      const tx1 = L + 10;
      const tx2 = R - 10;
      const tTop = top + headH;
      const tBottom = tTop + LABELS_H + used;
      const rule = "#d5dbe5";
      doc.roundedRect(tx1, tTop, tx2 - tx1, tBottom - tTop, 6).fill("#ffffff");
      doc.save();
      doc.roundedRect(tx1, tTop, tx2 - tx1, tBottom - tTop, 6).clip();
      doc.rect(tx1, tTop, tx2 - tx1, LABELS_H).fill("#e4e9f1");
      doc.restore();
      ROW_COLS.forEach((c, ci) => font("B", 7.6, C.ink).text(c.label.toUpperCase(), colX[ci], tTop + 8, { characterSpacing: 0.9, lineBreak: false }));
      let ry = tTop + LABELS_H;
      for (let k = i; k < j; k++) {
        hLine(ry, rule, 0.7, tx1, tx2);
        ROW_COLS.forEach((c, ci) => font("SB", 9, C.ink).text(s.rows[k][c.key], colX[ci], ry + 7, { width: c.f * inner - 14, lineGap: 1 }));
        ry += heights[k];
      }
      for (let ci = 1; ci < ROW_COLS.length; ci++) {
        doc.moveTo(colX[ci] - 7, tTop).lineTo(colX[ci] - 7, tBottom).lineWidth(0.7).strokeColor(rule).stroke();
      }
      doc.roundedRect(tx1, tTop, tx2 - tx1, tBottom - tTop, 6).lineWidth(0.8).strokeColor(rule).stroke();

      y = top + segH + 12;
      i = j;
      first = false;
      if (i < s.rows.length) newPage();
    }
  });

  // the salesperson's own price table, as a card like the service cards above it: a numbered navy badge with
  // the table's heading and its total on a pill, then the table - white box, grey heading row, ruled
  // lines, the total row tinted at the bottom, the amount column on the right. Empty rows are left
  // out. A long table runs on to the next page with its heading row again.
  if (q.priceTable) {
    const t = q.priceTable;
    const cols = t.header.length;
    const HEAD_H = 60; // the card's heading band (badge, title, pill)
    const tx1 = L + 10;
    const tx2 = R - 10;
    const TW = tx2 - tx1;
    const body = t.body.filter((cells) => cells.some((c) => String(c || "").trim()));
    let rows = [
      { kind: "head", cells: t.header.map((h) => String(h || "").toUpperCase()) },
      ...body.map((cells) => ({ kind: "body", cells })),
      { kind: "total", cells: [t.totalLabel, ...Array(cols - 2).fill(""), rupees(t.total)] },
    ];
    const style = {
      head: { name: "B", size: 7.6, spacing: 0.9 },
      body: { name: "SB", size: 9.4, spacing: 0 },
      total: { name: "XB", size: 10.5, spacing: 0 },
    };
    const PAD = 18; // a cell's left + right padding
    const SLACK = 3; // spare room so text measured to fit exactly is not wrapped by rounding

    // A cell is one or more lines; a line starting "1." / "2)" is a numbered point, printed with its
    // text indented after the number so a long point wraps neatly under its own text, as in Word.
    // ("1.5 kg" is not a point: the number must not run on into another digit.)
    const POINT_RE = /^(\d{1,3}[.)])(?!\d)\s*(.*)$/;
    const isAmountCol = (c) => c === cols - 1;
    const cellParts = (v, c) =>
      String(v || "").split("\n").map((line) => {
        const m = isAmountCol(c) ? null : POINT_RE.exec(line.trim());
        return m ? { marker: m[1], text: m[2] } : { marker: "", text: line };
      });
    const markerW = (parts, st) => {
      font(st.name, st.size);
      const w = Math.max(0, ...parts.filter((p) => p.marker).map((p) => doc.widthOfString(p.marker, { characterSpacing: st.spacing })));
      return w ? w + 4 : 0;
    };

    // Column widths from what is typed in them: each column gets at least its longest word, a short
    // column (e.g. "Sl No" holding "1") stays narrow, and the spare width goes to the columns with
    // the longest text.
    const minW = Array(cols).fill(0); // longest single word (+ number indent)
    const wantW = Array(cols).fill(0); // longest line, unwrapped
    rows.forEach((r) => {
      const st = style[r.kind];
      r.cells.forEach((v, c) => {
        const parts = cellParts(v, c);
        const ind = markerW(parts, st);
        font(st.name, st.size);
        const opt = { characterSpacing: st.spacing };
        for (const p of parts) {
          const words = p.text.split(/\s+/).filter(Boolean);
          // A heading stays on one line when it is short (e.g. "SL NO"); other text may wrap between words.
          const longest = r.kind === "head" ? Math.min(doc.widthOfString(p.text, opt), 150) : Math.max(0, ...words.map((w) => doc.widthOfString(w, opt)));
          minW[c] = Math.max(minW[c], longest + (p.marker ? ind : 0) + PAD + SLACK);
          wantW[c] = Math.max(wantW[c], doc.widthOfString(p.text, opt) + (p.marker ? ind : 0) + PAD + SLACK);
        }
      });
    });
    const floor = minW.map((w) => Math.max(w, 44));
    const want = wantW.map((w, c) => Math.max(w, floor[c]));
    let cw;
    const wantSum = want.reduce((a, w) => a + w, 0);
    const floorSum = floor.reduce((a, w) => a + w, 0);
    if (wantSum <= TW) {
      // Everything fits on one line: spread the spare width in proportion to each column's text.
      cw = want.map((w) => w + (TW - wantSum) * (w / wantSum));
    } else if (floorSum <= TW) {
      // Some text wraps: each column keeps its longest word; the rest goes to the columns that need it.
      const need = want.map((w, c) => w - floor[c]);
      const needSum = need.reduce((a, w) => a + w, 0) || 1;
      cw = floor.map((w, c) => w + (TW - floorSum) * (need[c] / needSum));
    } else {
      cw = floor.map((w) => (w / floorSum) * TW); // very long words: scale down to fit
    }
    // Widths the salesperson set by dragging the columns in the editor are used exactly.
    // Each column still gets at least its longest word (so "Total" or "SL NO" never breaks mid-word);
    // the others give up that room in proportion to their size.
    if (Array.isArray(t.widths) && t.widths.length === cols) {
      const set = t.widths.map((w) => (w / 100) * TW);
      const need = set.map((w, c) => Math.max(w, Math.min(minW[c], TW / cols)));
      const extra = need.reduce((a, w) => a + w, 0) - TW;
      const give = need.map((w, c) => (w > set[c] ? 0 : w - Math.min(minW[c], TW / cols)));
      const giveSum = give.reduce((a, w) => a + w, 0) || 1;
      cw = need.map((w, c) => w - Math.max(0, extra) * (give[c] / giveSum));
    }
    const cx = [];
    cw.reduce((x, w) => (cx.push(x), x + w), tx1);

    // Height of one cell, and drawing it, line by line with numbered points indented.
    const cellHeight = (v, c, st) => {
      const parts = cellParts(v, c);
      const ind = markerW(parts, st);
      font(st.name, st.size);
      const opt = (w) => ({ width: w, lineGap: 1, characterSpacing: st.spacing });
      return parts.reduce((h, p) => h + doc.heightOfString(p.text || " ", opt(cw[c] - PAD - (p.marker ? ind : 0))), 0);
    };
    const drawCell = (v, c, x, yy, st, color, align) => {
      const parts = cellParts(v, c);
      const ind = markerW(parts, st);
      let ly = yy;
      for (const p of parts) {
        const w = cw[c] - PAD - (p.marker ? ind : 0);
        const opt = { width: w, align, lineGap: 1, characterSpacing: st.spacing };
        font(st.name, st.size, color);
        if (p.marker) doc.text(p.marker, x, ly, { lineBreak: false, characterSpacing: st.spacing });
        doc.text(p.text || " ", x + (p.marker ? ind : 0), ly, opt);
        ly += doc.heightOfString(p.text || " ", opt);
      }
    };
    const heightOf = (r) => {
      const st = style[r.kind];
      const h = Math.max(...r.cells.map((v, k) => cellHeight(v, k, st)));
      return h + (r.kind === "head" ? 16 : 18);
    };

    // A row too tall for one page is cut into pieces that each fit a page; its text carries on in the
    // next piece (lines kept whole where possible, else split between words).
    const pageRoom = BOTTOM - (47 + 30) - HEAD_H - heightOf(rows[0]) - 14 - 18 - 6;
    const splitCell = (v, c, st) => {
      const fits = (s) => cellHeight(s, c, st) <= pageRoom;
      if (fits(v)) return [v];
      const out = [];
      let cur = "";
      for (const line of String(v).split("\n")) {
        const joined = cur ? `${cur}\n${line}` : line;
        if (fits(joined)) {
          cur = joined;
          continue;
        }
        if (cur) out.push(cur);
        cur = "";
        if (fits(line)) {
          cur = line;
          continue;
        }
        let part = "";
        for (const word of line.split(" ")) {
          const next = part ? `${part} ${word}` : word;
          if (!part || fits(next)) part = next;
          else {
            out.push(part);
            part = word;
          }
        }
        cur = part;
      }
      if (cur) out.push(cur);
      return out.length ? out : [v];
    };
    rows = rows.flatMap((r) => {
      if (r.kind !== "body" || heightOf(r) <= pageRoom) return [r];
      const pieces = r.cells.map((v, c) => splitCell(v, c, style.body));
      const n = Math.max(...pieces.map((p) => p.length));
      return Array.from({ length: n }, (_, k) => ({ kind: "body", cells: pieces.map((p) => p[k] || "") }));
    });
    const heights = rows.map(heightOf);
    const whole = heights.reduce((a, h) => a + h, 0);
    // Keep the heading band with at least the first rows; move the whole card on when it fits a page.
    if (y + HEAD_H + heights[0] + (heights[1] || 0) + 20 > BOTTOM) newPage();
    else if (HEAD_H + whole + 14 <= BOTTOM - 140 && y + HEAD_H + whole + 14 > BOTTOM) newPage();

    const rule = "#d5dbe5";
    let i = 0;
    let first = true;
    while (i < rows.length) {
      const headH = first ? HEAD_H : 14;
      // the rows that fit on this page; after a page break the heading row comes again
      const seg = i === 0 ? [] : [0];
      let used = i === 0 ? 0 : heights[0];
      let j = i;
      while (j < rows.length && y + headH + used + heights[j] + 14 <= BOTTOM) used += heights[j], seg.push(j++);
      if (j === i) {
        // Even on a fresh page it does not fit (should not happen after the split): draw it anyway
        // rather than turning pages forever.
        if (y > 90) {
          newPage();
          continue;
        }
        used += heights[j];
        seg.push(j++);
      }
      const top = y;
      const segH = headH + used + 14;
      doc.roundedRect(L, top, W, segH, 12).fillAndStroke(C.card, C.line);

      if (first) {
        // numbered on from the service cards (01, 02 ... then the table), whatever its heading says;
        // the total on a dark-blue pill
        doc.roundedRect(L + 16, top + 15, 30, 30, 8).fill(C.navy);
        font("XB", 10.5, C.sky).text(pad2(q.services.length + 1), L + 16, top + 25, { width: 30, align: "center", lineBreak: false });
        font("XB", 14, C.ink).text(t.title || "Price details", L + 58, top + 22, { width: W - 250, lineBreak: false });
        const pillText = `Total ${rupees(t.total)}`;
        font("B", 9.6);
        const pillW = doc.widthOfString(pillText) + 28;
        doc.roundedRect(R - 16 - pillW, top + 17.5, pillW, 25, 12.5).fill(C.navy);
        font("B", 9.6, "#ffffff").text(pillText, R - 16 - pillW, top + 25, { width: pillW, align: "center", lineBreak: false });
      }

      const tTop = top + headH;
      const tBottom = tTop + used;
      doc.roundedRect(tx1, tTop, TW, used, 6).fill("#ffffff");
      doc.save();
      doc.roundedRect(tx1, tTop, TW, used, 6).clip();
      let ry = tTop;
      seg.forEach((k) => {
        const r = rows[k];
        if (r.kind === "head") doc.rect(tx1, ry, TW, heights[k]).fill("#e4e9f1");
        if (r.kind === "total") doc.rect(tx1, ry, TW, heights[k]).fill(C.pillSoft);
        ry += heights[k];
      });
      doc.restore();
      ry = tTop;
      seg.forEach((k, n) => {
        const r = rows[k];
        const st = style[r.kind];
        if (n > 0) hLine(ry, rule, 0.7, tx1, tx2);
        r.cells.forEach((v, c) => {
          const last = c === cols - 1;
          const color = r.kind === "total" && last ? C.navy : C.ink;
          drawCell(v, c, cx[c] + 9, ry + (r.kind === "head" ? 8 : 9), st, color, last && cols > 1 ? "right" : "left");
        });
        ry += heights[k];
      });
      for (let c = 1; c < cols; c++) doc.moveTo(cx[c], tTop).lineTo(cx[c], tBottom).lineWidth(0.7).strokeColor(rule).stroke();
      doc.roundedRect(tx1, tTop, TW, used, 6).lineWidth(0.8).strokeColor(rule).stroke();

      y = top + segH + 12;
      i = j;
      first = false;
      if (i < rows.length) newPage();
    }
  }

  // the plan table (package quotes): a proper grid - Service | Defence area | Treatment method |
  // Coverage area | Frequency - with a navy heading row and a row per treatment. Each service's name
  // sits in one shaded cell down the left, spanning all its rows (numbered 01, 02...); column and row
  // lines throughout, a darker line where the next service starts. A long table runs on with its
  // heading again, and a service cut by the page shows its name again ("contd.").
  if (planTable) {
    const PCOLS = [
      { label: "Service", f: 0.21 },
      { label: "Defence area", f: 0.19 },
      { label: "Treatment method", f: 0.21 },
      { label: "Coverage area", f: 0.25 },
      { label: "Frequency", f: 0.14 },
    ];
    const pX = [];
    PCOLS.reduce((x, c) => (pX.push(x), x + c.f * W), L);
    const colW = (ci) => PCOLS[ci].f * W;
    const tw = (ci) => colW(ci) - 16; // text width inside a cell
    const PHEAD = 26;
    const GRID = "#dde2ea";
    const GROUP = "#b9c2d0";
    const TINT = "#f3f6fa";
    const rows = q.services.flatMap((s, si) =>
      s.rows.map((r, k) => ({ si, k, last: k === s.rows.length - 1, name: s.name, cells: [r.defense_area || "-", r.material_used, r.treatment_area, r.frequency] }))
    );
    const nameText = (row, contd) => `${row.name}${contd ? " (contd.)" : ""}`;
    // the service cell's height: its number and name (only on the row that shows them)
    const nameH = (row, contd) => {
      font("B", 9, C.ink);
      return 12 + doc.heightOfString(nameText(row, contd), { width: tw(0), lineGap: 1 });
    };
    const rowH = (row, showName, contd) => {
      font("R", 8.8);
      const cells = Math.max(...row.cells.map((c, ci) => doc.heightOfString(c, { width: tw(ci + 1), lineGap: 1.5 })));
      return Math.max(cells, showName ? nameH(row, contd) : 0) + 16;
    };
    const head = () => {
      doc.roundedRect(L, y, W, PHEAD, 7).fill(C.navy);
      doc.rect(L, y + PHEAD / 2, W, PHEAD / 2).fill(C.navy);
      PCOLS.forEach((c, ci) => {
        if (ci > 0) doc.moveTo(pX[ci], y + 6).lineTo(pX[ci], y + PHEAD - 6).lineWidth(0.6).strokeColor("#2c4166").stroke();
        font("B", 7, "#ffffff").text(c.label.toUpperCase(), pX[ci] + 8, y + 10, { width: colW(ci) - 12, characterSpacing: 0.8, lineBreak: false });
      });
      y += PHEAD;
    };
    // The heading, the table and the package box start on this page when they all fit, or when there
    // is a fair amount of room (the table then runs on); else on the next. The last row stays with
    // the package box.
    const tableH = PHEAD + rows.reduce((sum, r) => sum + rowH(r, r.k === 0, false), 0);
    const pkgH = q.totals.discount > 0 ? 84 : 72;
    const room = BOTTOM - y;
    if (16 + tableH + pkgH > room && room < 200) newPage();
    eyebrow("Service plan", L, y);
    y += 16;
    head();
    let onPage = true; // false right after a page break: the next row shows the service again
    rows.forEach((row, ri) => {
      let showName = row.k === 0;
      let contd = false;
      let h = rowH(row, showName, contd);
      if (y + h + (ri === rows.length - 1 ? pkgH : 0) > BOTTOM) {
        hLine(y, GROUP, 0.9); // close the table on this page
        newPage();
        head();
        onPage = false;
      }
      if (!onPage && !showName) {
        showName = true;
        contd = true;
        h = rowH(row, true, true);
      }
      onPage = true;
      // the service cell (shaded) and the white treatment cells
      doc.rect(L, y, colW(0), h).fill(TINT);
      doc.rect(pX[1], y, W - colW(0), h).fill("#ffffff");
      // lines: a darker one across where a service starts, a light one between its treatments (not
      // through the service cell, which spans them)
      if (row.k === 0 && ri > 0) hLine(y, GROUP, 0.9);
      else if (row.k > 0 && !contd) hLine(y, GRID, 0.6, pX[1], R);
      PCOLS.forEach((_, ci) => {
        if (ci > 0) doc.moveTo(pX[ci], y).lineTo(pX[ci], y + h).lineWidth(0.6).strokeColor(ci === 1 ? GROUP : GRID).stroke();
      });
      doc.moveTo(L, y).lineTo(L, y + h).moveTo(R, y).lineTo(R, y + h).lineWidth(0.8).strokeColor(GROUP).stroke();
      if (showName) {
        font("B", 7, C.blue).text(pad2(row.si + 1), pX[0] + 8, y + 9, { lineBreak: false, characterSpacing: 0.6 });
        font("B", 9, C.ink).text(nameText(row, contd), pX[0] + 8, y + 20, { width: tw(0), lineGap: 1 });
      }
      row.cells.forEach((c, ci) =>
        font(ci === 0 ? "SB" : "R", 8.8, c === "-" ? C.muted : ci === 0 ? C.ink : C.body).text(c, pX[ci + 1] + 8, y + 9, { width: tw(ci + 1), lineGap: 1.5 })
      );
      y += h;
    });
  }

  // ---- the price: the earlier light box with a thin blue border, the amount in regular weight
  // (not bold) so it does not stand out too much. The special discount shows only when one is given.
  // package line (one price for everything) - a price table already says it
  // A small grey note above the box. The default wording ("Pest management services 1 to N as per
  // scope above") reads as a note about the services numbered above; text the salesperson typed is shown as it is.
  const nums = q.services.length > 1 ? `01 – ${pad2(q.services.length)}` : "01";
  const isDefaultDescription = /^Pest management services .* as per scope above$/.test(q.pricing.description || "");
  const packageNote = isDefaultDescription ? `The price below covers all the services listed above (${nums}).` : q.pricing.description || "";
  const packageLine =
    q.pricing.mode === "PACKAGE" && !q.priceTable ? `${packageNote}${q.pricing.planLabel ? `  ·  ${q.pricing.planLabel}` : ""}` : "";
  const { monthly, yearly, oneTime } = q.totals;
  const main = q.totals.primaryBilling;
  const others = [
    ...(monthly > 0 && main !== "MONTHLY" ? [`Monthly: ${rupees(monthly)} + GST`] : []),
    ...(yearly > 0 && main !== "YEARLY" ? [`AMC: ${rupees(yearly)} + GST / year`] : []),
    ...(oneTime > 0 && main !== "ONE_TIME" ? [`One-time: ${rupees(oneTime)} + GST`] : []),
  ];
  const totalLabel = { MONTHLY: "Combined monthly charges", YEARLY: "Combined yearly charges (AMC)", ONE_TIME: "Total charges" }[main];
  const countText = q.pricing.mode === "PACKAGE" ? "One package price for all services" : `${q.services.length} service${q.services.length > 1 ? "s" : ""}`;
  const discount = q.totals.discount || 0;
  const final = q.totals.final ?? q.totals.primary;
  const perWord = `${PER_WORD[main]}${q.perOutlet ? " + per outlet" : ""}`;
  const words = `${amountInWords(final)}${main === "MONTHLY" ? " per month" : main === "YEARLY" ? " per year" : ""}${q.perOutlet ? " + per outlet" : ""}.`;

  if (planTable) {
    // the package box, joined under the table: the package on navy at the left, the price on blue at the right
    const boxH = discount > 0 ? 84 : 72;
    if (y + boxH > BOTTOM) newPage();
    const split = L + W * 0.55;
    doc.save();
    doc.rect(L, y, W, boxH).clip();
    doc.roundedRect(L, y - 12, W, boxH + 12, 8).clip();
    doc.rect(L, y, split - L, boxH).fill(C.navy);
    doc.rect(split, y, R - split, boxH).fill(C.blue);
    doc.restore();
    const pkgName = { MONTHLY: "One combined monthly package", YEARLY: "One combined yearly package (AMC)", ONE_TIME: "One combined package" }[main];
    font("B", 8.4, "#ffffff").text(pkgName.toUpperCase(), L + 18, y + 20, { width: split - L - 36, characterSpacing: 1.2, lineBreak: false });
    const pkgSub = [isDefaultDescription ? "All listed services included" : q.pricing.description, q.pricing.planLabel, q.perOutlet ? "Per outlet" : ""]
      .filter(Boolean)
      .join("  ·  ");
    font("R", 9.6, C.onNavy).text(pkgSub, L + 18, y + 36, { width: split - L - 36, height: boxH - 42, lineGap: 1.5, ellipsis: true });
    const aw = R - split - 36;
    let ay = y + 13;
    if (discount > 0) {
      font("R", 8.4, "#dbeafe").text(`${rupees(q.totals.primary)}  -  ${rupees(discount)} special discount`, split + 18, ay, { width: aw, align: "right", lineBreak: false });
      ay += 14;
    }
    font("XB", 22, "#ffffff").text(rupees(final), split + 18, ay, { width: aw, align: "right", lineBreak: false });
    font("B", 8.4, "#e3f0fc").text(`+ GST${PER[main]}${q.perOutlet ? " / outlet" : ""}`, split + 18, ay + 31, { width: aw, align: "right", lineBreak: false });
    y += boxH + 12;
  } else {
  const cardH = (discount > 0 ? 100 : 76) + (others.length ? 12 : 0);
  font("R", 9);
  const packageH = packageLine ? doc.heightOfString(packageLine, { width: W, lineGap: 3 }) + 8 : 0;
  // the note, the box and the line under it stay together on one page
  ensure(packageH + cardH + 16 + 30);
  if (packageLine) paragraph(packageLine, { fontName: "R", size: 9, color: C.muted, after: 8 });
  y += 4;
  doc.roundedRect(L, y, W, cardH, 14).lineWidth(1).fillAndStroke(C.card, C.blue);
  eyebrow(totalLabel, L + 22, y + 22, C.blue);
  font("R", 9.4, C.muted).text(countText, L + 22, y + 37, { lineBreak: false });
  if (others.length) font("R", 8.6, C.body).text(others.join("   ·   "), L + 22, y + 54, { width: W * 0.45, lineBreak: false });
  const rx = R - 22 - 262; // the amounts, on the right
  const rw = 262;
  if (discount > 0) {
    font("R", 9.4, C.body).text("Subtotal", rx, y + 20, { lineBreak: false });
    font("R", 9.8, C.body).text(`${rupees(q.totals.primary)} + GST`, rx, y + 19, { width: rw, align: "right", lineBreak: false });
    font("R", 9.4, C.body).text("Special discount", rx, y + 38, { lineBreak: false });
    font("R", 9.8, C.body).text(`- ${rupees(discount)}`, rx, y + 37, { width: rw, align: "right", lineBreak: false });
    doc.moveTo(rx, y + 56).lineTo(rx + rw, y + 56).lineWidth(0.7).strokeColor(C.line).stroke();
    // Final amount in the same size as the Subtotal line above it (ink colour so it still reads as the total)
    font("R", 9.4, C.ink).text("Final amount", rx, y + 66, { lineBreak: false });
    font("R", 9.8, C.ink).text(`${rupees(final)} + GST`, rx, y + 65, { width: rw, align: "right", lineBreak: false });
    font("R", 8.6, C.muted).text(perWord, rx, y + 80, { width: rw, align: "right", lineBreak: false });
  } else {
    // no discount: one "Final amount" line, the same size and layout as the lines above
    font("R", 9.4, C.ink).text("Final amount", rx, y + 26, { lineBreak: false });
    font("R", 9.8, C.ink).text(`${rupees(final)} + GST`, rx, y + 25, { width: rw, align: "right", lineBreak: false });
    font("R", 8.6, C.muted).text(perWord, rx, y + 40, { width: rw, align: "right", lineBreak: false });
  }
  y += cardH + 12;
  }
  paragraph(`All charges are exclusive of GST.  ${words}`, { size: 8.4, color: C.muted, after: 6 });

  // ---- what we will deliver: the ticks in two columns, each point on one line, in a light card
  {
    const cols = 2;
    const colW = (W - 28) / cols;
    const rowsN = Math.ceil(WELCOME.deliver.length / cols);
    const lineH = 18;
    const h = 38 + rowsN * lineH + 8;
    y += 12;
    ensure(h);
    doc.roundedRect(L, y, W, h, 12).fillAndStroke(C.card, C.line);
    eyebrow("What we will deliver", L + 14, y + 15);
    WELCOME.deliver.forEach((item, i) => {
      const x = L + 14 + (i % cols) * colW;
      const iy = y + 34 + Math.floor(i / cols) * lineH;
      check(x, iy + 2);
      font("SB", 9.4, C.ink).text(item, x + 15, iy, { width: colW - 24, lineBreak: false, ellipsis: true });
    });
    y += h;
  }

  // ================= 3. closing =================
  // value added + terms, side by side when both are there
  const lists = [
    ...(q.valueAdded.length ? [["Value added services", q.valueAdded]] : []),
    ...(q.terms.length ? [["Terms & conditions", q.terms]] : []),
  ];
  if (lists.length) {
    const gap = 14;
    const colW = lists.length === 2 ? (W - gap) / 2 : W;
    const listH = (items) => {
      font("R", 9.2);
      return items.reduce((s, t) => s + doc.heightOfString(t, { width: colW - 52, lineGap: 2 }) + 7, 0);
    };
    const boxH = Math.max(...lists.map(([, items]) => listH(items))) + 52;
    y += 18;
    if (boxH < BOTTOM - 140) ensure(boxH);
    lists.forEach(([title, items], li) => {
      const x = L + li * (colW + gap);
      doc.roundedRect(x, y, colW, boxH, 12).fillAndStroke(C.card, C.line);
      eyebrow(title, x + 20, y + 20);
      let iy = y + 40;
      for (const t of items) {
        check(x + 20, iy + 2);
        font("R", 9.2);
        const h = doc.heightOfString(t, { width: colW - 52, lineGap: 2 });
        richText(t, [COMPANY_RE], x + 36, iy, { size: 9.2, width: colW - 52 });
        iy += h + 7;
      }
    });
    y += boxH;
  }

  // ---- your next step: the two buttons. LET'S GO AHEAD opens the online Accept page (meta.acceptUrl),
  // NEED MORE INFO the page where the customer asks for more information (meta.infoUrl); a preview
  // shows them without links.
  {
    font("R", 10);
    const th = doc.heightOfString(WELCOME.nextStep, { width: W, lineGap: 3 });
    const bh = 40;
    y += 26;
    ensure(15 + th + 14 + bh);
    eyebrow("Your next step", L, y);
    y += 15;
    font("R", 10, C.body).text(WELCOME.nextStep, L, y, { width: W, lineGap: 3 });
    y += th + 14;
    const gap = 12;
    const bw = (W - gap) / 2;
    [["Let's go ahead", C.green, meta.acceptUrl], ["Need more info", C.red, meta.infoUrl]].forEach(([label, color, url], i) => {
      const bx = L + i * (bw + gap);
      doc.roundedRect(bx, y, bw, bh, 8).fill(color);
      font("B", 10, "#ffffff").text(label.toUpperCase(), bx, y + bh / 2 - 6, { width: bw, align: "center", characterSpacing: 1.4, lineBreak: false });
      if (url) doc.link(bx, y, bw, bh, url);
    });
    y += bh;
  }

  // ---- the clients we serve: their logos, six to a row, in a white card
  {
    const per = 6;
    const cellW = (W - 24) / per;
    const cellH = 44;
    const h = 40 + Math.ceil(CLIENT_LOGOS.length / per) * cellH + 8;
    y += 26;
    ensure(h);
    doc.roundedRect(L, y, W, h, 12).fillAndStroke("#ffffff", C.line);
    eyebrow("Our valued clients", L + 16, y + 16);
    CLIENT_LOGOS.forEach((file, i) => {
      const cx = L + 12 + (i % per) * cellW;
      const cy = y + 38 + Math.floor(i / per) * cellH;
      doc.image(file, cx + 8, cy + 6, { fit: [cellW - 16, cellH - 12], align: "center", valign: "center" });
    });
    y += h;
  }

  y += 16;

  // the contact band needs the foot of the last page
  if (y > PAGE_H - BAND_H - 16) newPage();

  // ---------------- footers: a line on every page, the contact band on the last
  const range = doc.bufferedPageRange();
  const total = range.count;
  for (let i = 0; i < total; i++) {
    doc.switchToPage(range.start + i);
    const pageNo = `${pad2(i + 1)} / ${pad2(total)}`;
    if (i < total - 1) {
      font("R", 7.6, C.muted).text(`Bestserve Pest Management  ·  Quotation for ${q.customer.name}`, L, PAGE_H - 34, { width: W - 80, lineBreak: false });
      font("B", 8, C.red).text(pageNo, R - 80, PAGE_H - 34, { width: 80, align: "right", lineBreak: false });
      continue;
    }
    const bandY = PAGE_H - BAND_H;
    // the contact band: light grey with the red / blue line on top, dark text
    doc.rect(0, bandY, PAGE_W, BAND_H).fill(C.card);
    accentBar(bandY, 3);
    [["Call", by.phone || "+91 90366 66601 / 02"], ["Email", COMPANY.email], ["Web", "www.bestserve.in"]].forEach(([k, v], ci) => {
      const x = L + ci * (W / 3);
      eyebrow(k, x, bandY + 20, C.blue);
      font("B", 10, C.ink).text(v, x, bandY + 33, { lineBreak: false });
    });
    hLine(bandY + 56, C.line, 0.7, L, R);
    font("R", 7.8, C.muted).text(`Looking forward to a pest-free partnership.  ·  CIN: ${COMPANY.cin}`, L, bandY + 66, { width: W - 80, lineBreak: false });
    font("B", 8, C.red).text(pageNo, R - 80, bandY + 66, { width: 80, align: "right", lineBreak: false });
  }
}

module.exports = { normalizeQuotationContent, renderQuotationPdf, QuotationInputError, amountInWords };
