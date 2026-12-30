const path = require("path");
const PDFDocument = require("pdfkit");
const { amountInWords } = require("./crmQuotationDocument");

// ---------------------------------------------------------------------------
// Service agreements for converted commercial leads: checking what the web form
// sent (normalizeAgreementContent) and drawing BestServe's standard agreement
// (renderAgreementPdf) - parties, recitals, clauses 1-13, signatures, and
// Annexure-1 (the services table, from the quotation's treatment rows).
// The wording is the company's standard agreement; only the highlighted parts
// (names, dates, scope, charges) come from the form.
// ---------------------------------------------------------------------------

const COMPANY = {
  name: "Bestserve Pest Management Pvt. Ltd.",
  nameCaps: "BESTSERVE PEST MANAGEMENT PVT. LTD.",
  office: "#372/2, Lokesh Building, Hogebandi Garden, DLF New Town, Begur, Bengaluru - 560068",
  noticeLines: ["#372/2, Lokesh Building, Hogebandi Garden,", "DLF New Town, Begur,", "Bangalore 560068"],
  mobile: "9036666601/02",
  email: "service@bestserve.in",
};
const LOGO = path.join(__dirname, "../../assets/quotation-logo.png");

class AgreementInputError extends Error {}

// ---- input -----------------------------------------------------------------

function text(value, label, max, { required = false, min = 1 } = {}) {
  const s = typeof value === "string" ? value.trim() : value === null || value === undefined ? "" : String(value).trim();
  if (!s) {
    if (required) throw new AgreementInputError(`Enter the ${label}`);
    return "";
  }
  if (s.length < min) throw new AgreementInputError(`The ${label} is too short`);
  if (s.length > max) throw new AgreementInputError(`The ${label} is too long (max ${max} characters)`);
  return s;
}
function isoDate(value, label) {
  const s = typeof value === "string" ? value.trim() : "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!d || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) throw new AgreementInputError(`Pick the ${label}`);
  return s;
}

/**
 * Checks and tidies the web form's body. Throws AgreementInputError (a 400) with a readable
 * message. Shape:
 * {
 *   customer: { name, shortName, industryWord, address, representative, representativeDesignation, email?, mobile?,
 *               siteName?, siteAddress? },   // the service site, when it is not the address above (optional)
 *   signatory: { name, designation },          // who signs for BestServe
 *   customerSignatory: { name, designation, date },  // the customer's side (optional - blank = by hand)
 *   termStart, termEnd, signingDate,           // YYYY-MM-DD
 *   pestsCovered, frequencySummary, servicesPhrase,
 *   monthlyCharge, months, total,              // total: the yearly / term amount (default monthly x months)
 *   services: [{ name, rows: [{ defense_area, material_used, treatment_area, frequency }] }],
 *   quotationId                                // the quotation it was made from (optional)
 * }
 */
function normalizeAgreementContent(body) {
  const b = body || {};
  const c = b.customer || {};
  const customer = {
    name: text(c.name, "customer name", 150, { required: true, min: 2 }),
    shortName: text(c.shortName, "short name", 40, { required: true }),
    industryWord: text(c.industryWord, "industry word", 40, { required: true }),
    address: text(c.address, "customer address", 400, { required: true, min: 5 }),
    representative: text(c.representative, "customer representative", 120, { required: true }),
    representativeDesignation: text(c.representativeDesignation, "representative's designation", 80),
    // For the Notice clause; left blank (a line to fill by hand) when not known.
    email: text(c.email, "customer email", 200),
    mobile: text(c.mobile, "customer mobile", 40),
    // The service site, when the service is at a different place from the address above (a group
    // company's site, say): printed as "SITE NAME - address" as the Premises. Both blank = the usual wording.
    siteName: text(c.siteName, "site name", 150),
    siteAddress: text(c.siteAddress, "service site address", 400),
  };
  if (customer.siteName && !customer.siteAddress) throw new AgreementInputError("Enter the service site address");
  if (customer.siteAddress && customer.siteAddress.length < 5) throw new AgreementInputError("The service site address looks too short");
  const s = b.signatory || {};
  const signatory = {
    name: text(s.name, "BestServe signatory", 80, { required: true }),
    designation: text(s.designation, "signatory designation", 80, { required: true }),
  };
  const cs = b.customerSignatory || {};
  const customerSignatory = {
    name: text(cs.name, "customer signatory name", 80),
    designation: text(cs.designation, "customer signatory designation", 80),
    date: cs.date ? isoDate(cs.date, "customer signing date") : "",
  };
  const termStart = isoDate(b.termStart, "term start date");
  const termEnd = isoDate(b.termEnd, "term end date");
  if (termEnd <= termStart) throw new AgreementInputError("The term must end after it starts");
  const signingDate = isoDate(b.signingDate, "signing date");

  const monthlyCharge = Number(b.monthlyCharge);
  if (!Number.isFinite(monthlyCharge) || monthlyCharge <= 0 || monthlyCharge > 99999999) {
    throw new AgreementInputError("Enter the monthly charge");
  }
  const months = Number(b.months);
  if (!Number.isInteger(months) || months < 1 || months > 60) throw new AgreementInputError("Months must be between 1 and 60");

  if (!Array.isArray(b.services) || b.services.length === 0) throw new AgreementInputError("Add at least one service to Annexure-1");
  if (b.services.length > 20) throw new AgreementInputError("Annexure-1 can have at most 20 services");
  const services = b.services.map((sv, i) => {
    const where = `Annexure-1, service ${i + 1}: `;
    try {
      const rows = Array.isArray(sv?.rows) ? sv.rows : [];
      if (rows.length === 0) throw new AgreementInputError("add at least one row");
      if (rows.length > 30) throw new AgreementInputError("at most 30 rows");
      return {
        name: text(sv?.name, "service name", 80, { required: true, min: 2 }),
        rows: rows.map((r, j) => {
          try {
            return {
              defense_area: text(r?.defense_area, "defense area", 120, { required: true }),
              material_used: text(r?.material_used, "material used", 160, { required: true }),
              treatment_area: text(r?.treatment_area, "location / treatment area", 255, { required: true }),
              frequency: text(r?.frequency, "frequency", 80, { required: true }),
            };
          } catch (err) {
            throw new AgreementInputError(`row ${j + 1} - ${err.message.toLowerCase()}`);
          }
        }),
      };
    } catch (err) {
      throw new AgreementInputError(where + err.message);
    }
  });

  const charge = Math.round(monthlyCharge * 100) / 100;
  let total = Math.round(charge * months * 100) / 100;
  if (b.total !== undefined && b.total !== null && b.total !== "") {
    total = Number(b.total);
    if (!Number.isFinite(total) || total <= 0 || total > 9999999999) throw new AgreementInputError("Enter the yearly amount");
    total = Math.round(total * 100) / 100;
  }
  return {
    customer,
    signatory,
    customerSignatory,
    termStart,
    termEnd,
    signingDate,
    pestsCovered: text(b.pestsCovered, "pests covered", 300, { required: true }),
    frequencySummary: text(b.frequencySummary, "service frequency", 400, { required: true }),
    servicesPhrase: text(b.servicesPhrase, "services description", 200, { required: true }),
    monthlyCharge: charge,
    months,
    total,
    services,
    quotationId: typeof b.quotationId === "string" && b.quotationId.length <= 36 ? b.quotationId : null,
  };
}

// ---- formatting --------------------------------------------------------------

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const parts = (iso) => iso.split("-").map(Number);
const ordinal = (n) => {
  const v = n % 100;
  return `${n}${v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;
};
/** "2026-10-01" -> "1st October 2026" */
const longDate = (iso) => {
  const [y, m, d] = parts(iso);
  return `${ordinal(d)} ${MONTH_NAMES[m - 1]} ${y}`;
};
/** "2026-10-01" -> "01/10/2026" */
const shortDate = (iso) => {
  const [y, m, d] = parts(iso);
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
};
const inr0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const rs = (n) => `Rs. ${inr0.format(Number(n) || 0)}/-`;
const SMALL = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty"];
const numberWord = (n) => (n < 20 ? SMALL[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${SMALL[n % 10]}` : ""}`);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** 12 -> "One year", 24 -> "Two years", 6 -> "Six months" */
// "Rupees Sixteen Thousand Only" (the agreement's order; the quotation keeps "Sixteen Thousand Rupees Only").
const rupeesInWords = (n) => amountInWords(n).replace(/^(.+?) Rupees( and .+?)? Only$/, "Rupees $1$2 Only");
const BLANK = "______________________"; // a line to fill in by hand
const periodWords = (months) =>
  months % 12 === 0 ? `${cap(numberWord(months / 12))} year${months === 12 ? "" : "s"}` : `${cap(numberWord(months))} month${months === 1 ? "" : "s"}`;

// ---- the wording -------------------------------------------------------------
//
// Blocks drawn in order. Text may mark bold with **...**. `S` = the customer's short name,
// `IND` = its industry word (in place of the old template's "Society").

/**
 * "Ramesh, Facility Manager": the customer's representative, then their designation. The designation
 * may be typed in its own field or as "Ramesh (Facility Manager)"; brackets around it are dropped.
 */
function representedBy(c) {
  let who = c.representative;
  let role = (c.representativeDesignation || "").replace(/^\((.*)\)$/, "$1").trim();
  const m = /^(.+?)\s*\((.+)\)\s*$/.exec(who);
  if (m) {
    who = m[1];
    if (!role) role = m[2].trim();
  }
  return role ? `${who}, ${role}` : who;
}

/** The service site as printed ("SITE NAME - address"), or "" when the service is at the customer's address. */
function serviceSite(customer) {
  const address = (customer?.siteAddress || "").trim();
  if (!address) return "";
  const name = (customer.siteName || "").trim();
  return name ? `${name} - ${address}` : address;
}

function agreementBlocks(a, meta) {
  const SITE = serviceSite(a.customer);
  const S = a.customer.shortName;
  const IND = a.customer.industryWord;
  const start = longDate(a.termStart);
  const end = longDate(a.termEnd);
  const B = "Bestserve";
  return [
    { t: "para", text: "This Agreement is executed on the day and month as set forth in the signature portion of this Agreement below, by and between" },
    {
      t: "party",
      text:
        `**${COMPANY.nameCaps}**, a company incorporated under the Companies Act 1956, having its office at ${COMPANY.office}, ` +
        `represented herein by its ${a.signatory.designation}, ${a.signatory.name} (hereinafter referred to as the “**${B}**”, which ` +
        "expression shall unless repugnant to the meaning or context thereof be deemed to mean and include its successors in interest " +
        "and permitted assigns) of the **FIRST PART**.",
    },
    { t: "and" },
    {
      t: "party",
      text:
        `**${a.customer.name.toUpperCase()}**, located at ${a.customer.address}, and represented herein by ${representedBy(a.customer)} ` +
        `(hereinafter referred to as the “**${S}**”, which expression shall unless repugnant to the meaning or context thereof be deemed ` +
        "to mean and include its successors in interest and permitted assigns) of the **OTHER PART**.",
    },
    { t: "para", text: `(The ${B} and ${S}, wherever the context so requires or permits, are hereinafter individually referred to as “**Party**” and jointly as “**Parties**”.)` },

    { t: "label", text: "WHEREAS:" },
    { t: "item", no: "A.", text: `The ${B} is in the business of providing General Pest Control and Rodent Control Service.` },
    { t: "item", no: "B.", text: `The ${B} has offered to provide “**Pest Management Services**” (as defined hereinafter) by representing to the ${S} that:` },
    { t: "item", no: "a.", level: 2, text: `The ${B} has the experience, expertise and necessary infrastructure to meet the requirement, in providing support and catering to any requests/requirements made by the ${IND}.` },
    { t: "item", no: "b.", level: 2, text: `The ${B} will render the Pest Management Services during the term of this Agreement and any extended period thereof, without any interruption whatsoever to the ${IND}.` },
    { t: "item", no: "c.", level: 2, text: `Relying on the representations of the ${B}, the ${IND} has agreed to accept the Pest Management Services offered by the ${B} on the terms and subject to the conditions specified hereunder for ${SITE ? `their premises at ${SITE} (the “**Premises**”)` : "their above-mentioned office"}.` },

    { t: "label", text: "NOW THIS AGREEMENT WITNESSES AS FOLLOWS:" },
    { t: "heading", no: "1", title: "Definitions and Interpretation" },
    { t: "para", text: "Unless the context otherwise requires, when used in this Agreement:", indent: 1 },
    { t: "item", no: "1.1", text: "“**Agreement**” shall mean this agreement, including any subsequent written modifications and amendments thereto in terms hereof." },
    { t: "item", no: "1.2", text: `“**Confidential Information**” shall mean and include all information, data related to the ${S} during the term of this agreement.` },
    { t: "item", no: "1.3", text: `“**Pest Management Services**” shall mean and include the maintenance services agreed to be rendered by the ${B} to the ${S} in terms hereof.` },
    { t: "item", no: "1.4", text: "“**Month**” shall mean the calendar month of the year." },
    { t: "item", no: "1.5", text: `“**Term**” shall mean the tenure of this Agreement commencing from **${start}** and ending on **${end}**.` },
    {
      t: "item",
      no: "1.6",
      text:
        (IND && IND !== S ? `“**${IND}**” shall mean the ${S}, and ` : "") +
        `“**Service Provider**” shall mean the ${B}, wherever ${IND && IND !== S ? "those words are" : "that word is"} used in this Agreement.`,
    },
    ...(SITE ? [{ t: "item", no: "1.7", text: `“**Premises**” shall mean the ${S}’s site at **${SITE}**, where the Pest Management Services are rendered.` }] : []),

    { t: "heading", no: "2", title: "Agreement" },
    {
      t: "para",
      indent: 1,
      text:
        `In consideration of the charges hereinafter reserved and agreed to be paid by the ${S} as set out in this Agreement and the Parties ` +
        `agreeing to comply with the covenants and conditions mentioned herein, the ${B} hereby agrees to provide Pest Management Services to ` +
        `the ${S}, for a period of ${periodWords(a.months)} commencing with effect from **${start}** and ending on **${end}**. Notwithstanding ` +
        "any provision to the contrary, the Parties shall not be entitled to terminate this Agreement during the Term except in accordance " +
        "with Clause 10 herein below.",
    },

    { t: "heading", no: "3", title: `Pest Management Services and Scope thereof for ${a.customer.name}` },
    { t: "item", no: "3.1", text: `The Pest Management Services${SITE ? " at the Premises" : ""} will cover and provide **${a.pestsCovered}** and as detailed in **Annexure-1** of this Agreement. The ${B} shall bear the cost of the materials and labour used for these services, which is included in the Charges.` },
    { t: "item", no: "3.2", text: `The ${B} shall ensure to provide **${a.frequencySummary}**.` },
    { t: "item", no: "3.3", text: `In case any additional service is requested by the ${S} to the ${B}, the same may be provided at an additional cost agreed in writing before the work is done, and shall be invoiced and paid in accordance with Clause 4.` },
    { t: "item", no: "3.4", text: `After each visit the ${B} shall submit a service report to the ${S}’s representative at the premises for signature. A visit shall be treated as satisfactorily completed if the report is signed, or if no written complaint is received within 3 (three) days after the report is submitted.` },
    { t: "item", no: "3.5", text: `If a scheduled visit cannot be carried out because the ${S} does not give access or the premises are not ready, the ${B} shall offer one alternative date in the same Month. If that visit is also not possible for the same reason, the visit shall be treated as completed and the Charges shall remain payable in full.` },

    { t: "heading", no: "4", title: "Charges" },
    {
      t: "item",
      no: "4.1",
      text:
        `In consideration of the ${B} providing Pest Management Services for the ${a.servicesPhrase}, the ${S} shall pay ` +
        `**${rs(a.monthlyCharge)} (${rupeesInWords(a.monthlyCharge)})** per month as charges (“**Charges**”) for a term of ` +
        `${periodWords(a.months).toLowerCase()}, **Total ${rs(a.total)} (${rupeesInWords(a.total)})**. All taxes are extra as applicable. ` +
        `Supporting documents will be submitted by the ${B} along with the bill.`,
    },
    { t: "item", no: "4.2", text: `The payment of Charges would be subject to deduction of income tax and other taxes and cesses as may be required to be made under any other applicable law. The ${S} shall deposit the tax so deducted and give the ${B} the tax deduction certificate within the time allowed by law. No other deduction, set-off or withholding shall be made from the Charges, except for an amount disputed under Clause 4.4.` },
    { t: "item", no: "4.3", text: `The ${B} shall raise its invoice at the end of each Month. The ${S} shall pay each invoice in full, by bank transfer, within 15 (fifteen) days from the invoice date (“**Due Date**”).` },
    { t: "item", no: "4.4", text: `Any objection to an invoice shall be sent to the ${B} in writing, with reasons, within 7 (seven) days after the invoice is received, failing which the invoice shall be treated as accepted. The undisputed part of the invoice shall still be paid by the Due Date.` },
    { t: "item", no: "4.5", text: "Any amount not paid by the Due Date shall carry interest at 18% (eighteen per cent) per annum from the day after the Due Date until payment, or at the rate payable under the Micro, Small and Medium Enterprises Development Act, 2006 (“**MSMED Act**”), where that Act applies and its rate is higher." },
    { t: "item", no: "4.6", text: `If any undisputed amount remains unpaid for more than 15 (fifteen) days after the Due Date, the ${B} may suspend the services by giving 7 (seven) days’ written notice, until all overdue amounts and interest are paid. Such suspension shall not be a breach of this Agreement, no Charges shall accrue for the period of suspension, and the ${B} shall not be liable for any pest activity or loss arising during that period.` },
    { t: "item", no: "4.7", text: `The ${S} shall reimburse the reasonable costs, including legal fees, incurred by the ${B} in recovering overdue amounts.` },
    { t: "item", no: "4.8", text: "On each renewal of this Agreement the Charges shall increase by 10% (ten per cent), unless the Parties agree a different rate in writing." },

    { t: "heading", no: "5", title: `Obligations of the ${B}` },
    { t: "item", no: "5.1", text: `The ${B} is ready to sign a Non-Disclosure Agreement with the ${IND} to ensure that the Confidentiality clause shall be strictly adhered to. For security reasons, the personnel duly authorised by the ${B} to render services at the premises of the ${S} are also ready to sign a Non-Disclosure Agreement.` },
    { t: "item", no: "5.2", text: `The ${B} shall ensure that the personnel deputed by the ${B} are well trained and will not cause unnecessary hindrance to the ${S} or its employees.` },
    { t: "item", no: "5.3", text: `The ${S} acknowledges that pest management controls and reduces pest activity but cannot guarantee its complete elimination. If pest activity covered by this Agreement is reported between scheduled visits, the ${B} shall carry out a re-treatment within 3 (three) working days at no extra cost.` },

    { t: "heading", no: "6", title: `Obligations of the ${S}` },
    { t: "item", no: "6.1", text: `The ${S} shall ensure that during the contracted period, they will not engage any other person or agency who is not authorised by the ${B} to attend to the Pest Management related tasks.` },
    { t: "item", no: "6.2", text: `The ${S} shall give the ${B}’s personnel safe access to all treatment areas at the agreed times and shall nominate a representative to be present and to sign the service report.` },
    { t: "item", no: "6.3", text: `Before each treatment the ${S} shall remove or cover all food, utensils and food-contact surfaces, and after treatment it shall follow the safety, re-entry and cleaning instructions given by the ${B}.` },
    { t: "item", no: "6.4", text: `The ${S} shall maintain proper hygiene and waste disposal, and shall carry out the repairs and proofing recommended by the ${B} in writing. The ${B} shall not be responsible for pest activity or loss to the extent caused by a failure to comply with this Clause 6.` },

    { t: "heading", no: "7", title: "Confidentiality" },
    { t: "item", no: "7.1", text: `The ${B} undertakes and agrees that any information or data which the ${B} or its personnel may have access to during the term of this Agreement whilst providing services to the ${S} (“**Confidential Information**”), which has been furnished to the ${B} by the ${S}, will be kept confidential.` },
    { t: "item", no: "7.2", text: `The ${B} shall implement reasonable procedures to prohibit the disclosure, unauthorised duplication or misuse of the Confidential Information to any third party.` },
    { t: "item", no: "7.3", text: `Clause 7 shall not apply to information that is publicly available or that must be disclosed by law, and shall not prevent the ${B} from producing this Agreement, its invoices, service reports and related correspondence to its professional advisers or to any court, arbitrator or authority in order to recover its dues.` },

    { t: "heading", no: "8", title: "Force Majeure" },
    {
      t: "para",
      indent: 1,
      text:
        "Neither Party shall be liable for any failure of performance hereunder due to causes beyond its reasonable control, including, but not " +
        "limited to, acts of God, fire, explosion, storms or other similar catastrophes; any law, order, regulation, direction, action of any " +
        "government, including state and local governments having jurisdiction over either of the Parties, or of any department, agency, " +
        "commission, court, bureau, corporation or other instrumentality of any one or more of said governments, or of any civil or military " +
        "authority; national emergencies; acts of terrorism, insurrections, riots, wars, or strikes, lockouts, work stoppages or other labour " +
        "disputes or difficulties. This Clause shall not excuse or delay the payment of any amount due for services already rendered.",
    },

    { t: "heading", no: "9", title: "Right to Audit" },
    {
      t: "para",
      indent: 1,
      text:
        `The ${IND} entering into this Agreement reserves the right to audit the services and verify the operating environment and other areas ` +
        `of service of the ${B}, the ${B}’s representatives and any other identified individuals in respect of the information held by them on ` +
        `the ${S} data, the ${S} client’s data, performance data, equipment provided etc., to ensure that the ${B} is maintaining adequate ` +
        `controls and security measures, that the ${B}’s billings to the ${S} are correct, and that reports relating to the Service ` +
        `Provider’s performance are accurate. Any audit shall be carried out during working hours after at least 7 (seven) days’ written ` +
        "notice, not more than once in six months, and shall be limited to records relating to the services under this Agreement. If an " +
        `audit finds a shortcoming, the ${S} shall inform the ${B} in writing and allow it 15 (fifteen) days to respond and correct it ` +
        "before taking any legal action. A pending audit shall not delay payment of any invoice.",
    },

    { t: "heading", no: "10", title: "Renewal and Termination" },
    { t: "item", no: "10.1", text: `This Agreement shall remain in force for the entire tenure of the Term. The Agreement shall automatically renew at the end of the initial Term and any subsequent term for a renewal period of one year, unless either Party has given the other Party written notice of its intention not to renew, at least 30 (thirty) days before the end of the current term.` },
    { t: "item", no: "10.2", text: "Either Party to this Agreement shall be entitled to terminate this Agreement before the expiry of the Term by giving one calendar month’s written notice to the other Party without assigning any reasons." },
    { t: "item", no: "10.3", text: `If any undisputed amount remains unpaid for more than 30 (thirty) days after the Due Date, the ${B} may terminate this Agreement by giving 7 (seven) days’ written notice, unless all overdue amounts and interest are paid within that notice period.` },
    { t: "item", no: "10.4", text: `On expiry or termination for any reason, the ${S} shall, within 7 (seven) days, pay all Charges up to the date on which the Agreement ends, including the notice period, together with all overdue amounts and interest, and shall allow the ${B} to collect its equipment and materials from the premises.` },

    { t: "heading", no: "11", title: "Arbitration" },
    {
      t: "para",
      indent: 1,
      text:
        "The Parties shall first try to resolve any dispute through discussion within 15 (fifteen) days after one Party notifies the other in " +
        "writing. If it is not so resolved, all disputes or differences whatsoever arising between the Parties out of or relating to the " +
        "construction, meaning and operation or effect of this contract or the breach thereof shall be settled by arbitration by a sole " +
        "arbitrator appointed jointly by the Parties, under the Arbitration and Conciliation Act, 1996. The seat and venue shall be Bengaluru, " +
        "the language shall be English, and the award made in pursuance thereof shall be binding on both the Parties. Nothing in this Clause " +
        `shall prevent the ${B} from making a claim for delayed payment before the Micro and Small Enterprises Facilitation Council under ` +
        "the MSMED Act, where that Act applies.",
    },

    { t: "heading", no: "12", title: "Jurisdiction" },
    { t: "para", indent: 1, text: "Subject to the arbitration herein above, this Agreement shall be construed in accordance with the laws of India and be subject to the exclusive jurisdiction of the competent Courts in the city of Bangalore, in the State of Karnataka, India. All disputes arising between the Parties in relation to this Agreement shall be subject to the jurisdiction of the courts at Bangalore, Karnataka." },

    { t: "heading", no: "13", title: "General" },
    { t: "sub", no: "13.1", title: "Waiver and Amendment" },
    { t: "para", indent: 2, text: "No modification, amendment or waiver of any provision of this Agreement shall be effective unless in writing and signed by both the Parties. No failure or delay by either Party in exercising any right, power or remedy under this Agreement, except as specifically provided herein, shall operate as a waiver of any such right, power or remedy." },
    { t: "sub", no: "13.2", title: "Notice" },
    { t: "para", indent: 2, text: "All notices or other communications required or permitted to be delivered or given hereunder shall be in writing and shall be delivered by hand or sent by mail, prepaid telex, or by registered, certified or express mail, or reputable courier service, and shall be deemed delivered or given when so delivered by hand, facsimile, telex or cable, or if mailed, 3 (three) business days after mailing and 2 (two) business days in the case of express mail or courier service, at the addresses specified below. A notice or invoice may also be sent by email to the email addresses given below, and shall be deemed delivered on the next business day after it is sent, provided no delivery failure message is received." },
    {
      t: "para",
      indent: 2,
      text: `**${a.customer.name}**: ${a.customer.address}. Email: ${a.customer.email || BLANK}. Mobile: ${a.customer.mobile || BLANK}.`,
    },
    { t: "address" },
    { t: "sub", no: "13.3", title: "Assignment" },
    { t: "para", indent: 2, text: `The ${B} shall not assign or otherwise transfer any of its rights or obligations under this Agreement without the prior written consent of the ${S}.` },
    { t: "sub", no: "13.4", title: "Taxes" },
    { t: "para", indent: 2, text: `Each Party agrees to pay, and to indemnify and hold the other Party harmless from, any taxes, duty or cesses not based on each Party’s net income, including any penalties and interest, as well as any costs associated with the collection or withholding thereof, and all governmental permit fees, licence fees and similar fees levied upon the provision by the ${B} of the Pest Management Services. For clarity, GST on the Charges shall be paid by the ${S} in addition to the Charges.` },
    { t: "sub", no: "13.5", title: "Severability" },
    { t: "para", indent: 2, text: `In the event that any provision contained in this Agreement, or the application of any such provision to either the ${B} or the ${IND}, is held to be contrary to any law or otherwise unenforceable, such provision shall be amended by the Parties in writing so as to best accomplish the objectives of the original provision to the fullest extent allowed by law, and the remaining provisions of this Agreement will remain in full force and effect.` },
    { t: "sub", no: "13.6", title: "No Third Party Beneficiaries" },
    { t: "para", indent: 2, text: "This Agreement inures to the benefit of both the Parties only and no third party shall have any rights hereunder." },
    { t: "sub", no: "13.7", title: "Limitation of Liability" },
    { t: "para", indent: 2, text: `Neither Party shall be liable to the other for any indirect or consequential loss, including loss of profit, business or reputation. The ${B}’s total liability under this Agreement in any period of twelve months shall not exceed three Months’ Charges. These limits shall not apply to death or bodily injury, fraud, wilful misconduct or gross negligence, or to any liability that cannot be limited by law, and shall not reduce the ${S}’s obligation to pay the Charges and interest.` },
    { t: "sub", no: "13.8", title: "Survival" },
    { t: "para", indent: 2, text: "Clauses 4, 7, 10.4, 11, 12 and 13 shall continue to apply after this Agreement expires or is terminated." },

    { t: "signatures", withDate: true, intro: "IN WITNESS WHEREOF THE PARTIES HAVE EXECUTED THIS AGREEMENT ON THE DATE, MONTH AND YEAR MENTIONED BELOW" },
    { t: "annexure" },
    { t: "signatures", withDate: false },
  ];
}

// ---- drawing -----------------------------------------------------------------

const FONT_DIR = path.join(__dirname, "../../assets/fonts");
const FONTS = {
  R: "PlusJakartaSans-Regular.ttf",
  SB: "PlusJakartaSans-SemiBold.ttf",
  B: "PlusJakartaSans-Bold.ttf",
  XB: "PlusJakartaSans-ExtraBold.ttf",
};
const C = {
  navy: "#0f2340", ink: "#14213d", body: "#2f3746", muted: "#6b7280", line: "#dfe3ea",
  card: "#f6f7f9", red: "#c8102e", blue: "#0a7fd6", head: "#e9eef6", soft: "#f3f6fb",
};
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const L = 56;
const R = PAGE_W - 56;
const W = R - L;
const TOP = 86; // content starts below the page header
const BOTTOM = PAGE_H - 62; // and stops above the footer
// Letterhead version (meta.letterhead): no header / footer of ours - the company's printed letterhead
// has its logo at the top (to ~3.2 cm) and its address block from ~25.9 cm, so text runs 4.0-25.2 cm.
const CM = 72 / 2.54;
const LETTERHEAD_TOP = 4.0 * CM;
const LETTERHEAD_BOTTOM = 25.2 * CM;
const LETTERHEAD_PAGE_NO_Y = 25.4 * CM; // a 7.6pt line, ending ~25.7 cm - clear of the footer line
const SIZE = 9.6;
const GAP = 3.2;
const INDENT = [0, 26, 52];

/**
 * Draws the agreement. `meta`: { number, draft }. A draft (preview) has no number yet.
 * Resolves with the PDF as a Buffer.
 */
function renderAgreementPdf(content, meta) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 0,
      bufferPages: true,
      info: { Title: `Service Agreement${meta.draft ? "" : ` ${meta.number}`} - ${content.customer.name}`, Author: COMPANY.name },
    });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      for (const [name, file] of Object.entries(FONTS)) doc.registerFont(name, path.join(FONT_DIR, file));
      // These faces have a very narrow space (~0.17em); widen the gaps between words in every plain
      // text run (tables, address box, signature block...) to ~0.27em, the same as the body text in
      // layout(). Measuring gets the same spacing, so wrapped cells still size correctly.
      const wide = (o) => ({ wordSpacing: doc._fontSize * 0.1, ...o });
      const plainText = doc.text.bind(doc);
      const plainHeight = doc.heightOfString.bind(doc);
      doc.text = (str, x, y, o) => plainText(str, x, y, wide(o));
      doc.heightOfString = (str, o) => plainHeight(str, wide(o));
      draw(doc, content, meta);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function draw(doc, a, meta) {
  const pageTop = meta.letterhead ? LETTERHEAD_TOP : TOP;
  const pageBottom = meta.letterhead ? LETTERHEAD_BOTTOM : BOTTOM;
  let y = pageTop;
  const font = (name, size, color = C.body) => doc.font(name).fontSize(size).fillColor(color);
  const hLine = (yy, color = C.line, width = 0.7, x1 = L, x2 = R) => doc.moveTo(x1, yy).lineTo(x2, yy).lineWidth(width).strokeColor(color).stroke();

  function newPage() {
    doc.addPage();
    y = pageTop;
  }
  function ensure(h) {
    if (y + h > pageBottom) {
      newPage();
      return true;
    }
    return false;
  }

  // Text with **bold** parts, laid out word by word: each word is measured in its own face and
  // placed exactly, so there is never a stray gap where bold meets normal text, and lines can be
  // justified (the last line of a paragraph stays left-aligned).
  function words(str) {
    const out = [];
    let cur = [];
    str.split("**").forEach((run, i) => {
      const bold = i % 2 === 1;
      for (const part of run.split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
          if (cur.length) out.push(cur);
          cur = [];
        } else cur.push({ t: part, bold });
      }
    });
    if (cur.length) out.push(cur);
    return out;
  }
  function layout(str, width, size) {
    const list = words(str).map((segs) => ({
      segs,
      w: segs.reduce((sum, g) => {
        font(g.bold ? "B" : "R", size);
        return sum + doc.widthOfString(g.t);
      }, 0),
    }));
    font("R", size);
    // This face's own space is very narrow (~0.17em), which made unjustified lines (single lines,
    // the last line of a paragraph) look squashed next to justified ones - so never go below 0.27em.
    const space = Math.max(doc.widthOfString(" "), size * 0.27);
    const lh = doc.currentLineHeight(true) + GAP;
    const lines = [];
    let line = [];
    let lw = 0;
    for (const wd of list) {
      const add = line.length ? space + wd.w : wd.w;
      if (line.length && lw + add > width) {
        lines.push({ words: line, w: lw });
        line = [wd];
        lw = wd.w;
      } else {
        line.push(wd);
        lw += add;
      }
    }
    if (line.length) lines.push({ words: line, w: lw });
    return { lines, space, lh, h: lines.length * lh };
  }
  function rich(str, x, yy, width, { size = SIZE, align = "justify", color = C.body } = {}) {
    const { lines, space, lh } = layout(str, width, size);
    lines.forEach((ln, i) => {
      const gaps = ln.words.length - 1;
      let extra = align === "justify" && i < lines.length - 1 && gaps > 0 ? (width - ln.w) / gaps : 0;
      if (extra > space * 3) extra = 0; // a nearly empty line reads better left-aligned
      let cx = x + (align === "center" ? (width - ln.w) / 2 : 0);
      for (const wd of ln.words) {
        for (const g of wd.segs) {
          font(g.bold ? "B" : "R", size, g.bold ? C.ink : color);
          doc.text(g.t, cx, yy + i * lh, { lineBreak: false });
          cx += doc.widthOfString(g.t);
        }
        cx += space + extra;
      }
    });
  }
  const measure = (str, width, size = SIZE) => layout(str, width, size).h;

  // ---------------- page 1 title block
  function titleBlock() {
    font("XB", 22, C.ink).text("SERVICE AGREEMENT", L, y, { width: W, align: "center", characterSpacing: 2.5 });
    y += 32;
    const accent = 70;
    doc.rect(PAGE_W / 2 - accent / 2, y, accent * 0.72, 2.6).fill(C.red);
    doc.rect(PAGE_W / 2 - accent / 2 + accent * 0.72, y, accent * 0.28, 2.6).fill(C.blue);
    y += 30;
  }

  // ---------------- blocks
  function para(b) {
    const x = L + INDENT[b.indent || 0];
    const w = R - x;
    const h = measure(b.text, w);
    ensure(h);
    rich(b.text, x, y, w);
    y += h + 8;
  }
  function item(b) {
    const level = b.level || 1;
    const numX = L + INDENT[level - 1];
    const x = L + INDENT[level];
    const w = R - x;
    const h = measure(b.text, w);
    ensure(h);
    font(level === 1 ? "B" : "SB", SIZE, C.ink).text(b.no, numX, y, { width: x - numX - 4, lineBreak: false });
    rich(b.text, x, y, w);
    y += h + 7;
  }
  // Headings, sub-headings and labels: `keep` is the room for themselves plus what follows them
  // (worked out in the run below), so a title never sits alone at the foot of a page.
  function heading(b, keep = 78) {
    ensure(keep);
    y += 6;
    font("XB", 10.4, C.navy).text(b.no, L, y, { width: INDENT[1] - 4, lineBreak: false });
    font("XB", 10.4, C.navy).text(b.title.toUpperCase(), L + INDENT[1], y, { width: W - INDENT[1], characterSpacing: 0.6 });
    y += doc.heightOfString(b.title.toUpperCase(), { width: W - INDENT[1], characterSpacing: 0.6 }) + 3;
    hLine(y, C.line, 0.7, L + INDENT[1], R);
    y += 8;
  }
  function sub(b, keep = 40) {
    ensure(keep);
    font("B", SIZE, C.ink).text(b.no, L + INDENT[1], y, { lineBreak: false });
    font("B", SIZE, C.ink).text(b.title, L + INDENT[2], y, { lineBreak: false });
    y += 15;
  }
  function label(b, keep = 40) {
    ensure(keep);
    y += 4;
    font("XB", 9.8, C.ink).text(b.text, L, y, { width: W, characterSpacing: 0.5 });
    y += 18;
  }
  // A party: a plain justified paragraph that starts with its name in bold.
  function party(b) {
    const h = measure(b.text, W);
    ensure(h);
    rich(b.text, L, y, W);
    y += h + 6;
  }
  // "AND" between the parties, centred between two thin rules.
  function and() {
    ensure(30);
    y += 4;
    font("XB", 9.4, C.ink);
    const label = "AND";
    const lw = doc.widthOfString(label, { characterSpacing: 2.4 });
    const mid = L + W / 2;
    hLine(y + 6, C.line, 0.8, mid - 90, mid - lw / 2 - 12);
    hLine(y + 6, C.line, 0.8, mid + lw / 2 + 12, mid + 90);
    doc.text(label, mid - lw / 2, y, { characterSpacing: 2.4, lineBreak: false });
    y += 24;
  }
  function address() {
    const lines = [COMPANY.name, ...COMPANY.noticeLines, `Mob: ${COMPANY.mobile}`, `Email: ${COMPANY.email}`];
    const x = L + INDENT[2];
    const h = lines.length * 13.5 + 18;
    ensure(h);
    doc.roundedRect(x, y, 230, h, 7).fillAndStroke(C.card, C.line);
    lines.forEach((ln, i) => {
      font(i === 0 ? "B" : "R", 9, i === 0 ? C.ink : C.body).text(ln, x + 12, y + 9 + i * 13.5, { width: 210, lineBreak: false });
    });
    y += h + 10;
  }

  // Two-column signature table: BestServe filled in; the customer's side as entered on the form
  // (anything left empty stays blank to fill by hand).
  function signatures(b) {
    const rowH = 30;
    const sealH = 92;
    const introH = b.intro ? measure(b.intro, W, 9.4) + 12 : 0;
    const cs = a.customerSignatory || {};
    const rows = [
      ["Name", a.signatory.name, cs.name || ""],
      ["Title / Designation", a.signatory.designation, cs.designation || ""],
      ...(b.withDate ? [["Date", shortDate(a.signingDate), cs.date ? shortDate(cs.date) : ""]] : []),
    ];
    const half = W / 2;
    // heading row: tall enough for the longer party name (a long customer name wraps), never under 34
    const names = [COMPANY.nameCaps, a.customer.name.toUpperCase()];
    const nameOpts = { width: half - 24, lineGap: 1.5 };
    font("B", 8.6);
    const nameH = names.map((n) => doc.heightOfString(n, nameOpts));
    const headH = Math.max(34, Math.max(...nameH) + 22);
    const tableH = headH + rows.length * rowH + sealH;
    ensure(introH + tableH + 10);
    y += 8;
    if (b.intro) {
      font("XB", 9.4, C.ink).text(b.intro, L, y, { width: W, lineGap: 2 });
      y += introH;
    }
    const top = y;
    doc.rect(L, top, W, headH).fill(C.navy);
    names.forEach((n, i) => {
      font("B", 8.6, "#ffffff").text(n, L + i * half + 12, top + (headH - nameH[i]) / 2, nameOpts);
    });
    let ry = top + headH;
    rows.forEach(([k, ours, theirs]) => {
      font("B", 6.8, C.muted).text(k.toUpperCase(), L + 12, ry + 7, { characterSpacing: 0.8, lineBreak: false });
      font("B", 9.6, C.ink).text(ours, L + 12, ry + 16, { width: half - 24, lineBreak: false });
      font("B", 6.8, C.muted).text(k.toUpperCase(), L + half + 12, ry + 7, { characterSpacing: 0.8, lineBreak: false });
      if (theirs) font("B", 9.6, C.ink).text(theirs, L + half + 12, ry + 16, { width: half - 24, lineBreak: false, ellipsis: true });
      ry += rowH;
      hLine(ry, C.line, 0.7);
    });
    font("B", 6.8, C.muted).text("SIGNATURE WITH COMPANY SEAL", L + 12, ry + 8, { characterSpacing: 0.8, lineBreak: false });
    font("B", 6.8, C.muted).text("SIGNATURE WITH COMPANY SEAL", L + half + 12, ry + 8, { characterSpacing: 0.8, lineBreak: false });
    // BestServe's side: the signature of whoever created the agreement, if they uploaded one
    // (meta.signature). Centred in the box, at most 56pt tall. The customer's side stays blank.
    if (Buffer.isBuffer(meta?.signature)) {
      try {
        doc.image(meta.signature, L + 12, ry + 22, { fit: [half - 24, sealH - 30], align: "center", valign: "center" });
      } catch (err) {
        console.error("Agreement signature could not be drawn:", err?.message || err);
      }
    }
    // The customer's side, once they accepted the agreement online (content.acceptance, set by the
    // public Accept Agreement page): who accepted it and when, in place of a seal.
    const ok = a.acceptance;
    if (ok?.name) {
      const x = L + half + 12;
      const w = half - 24;
      font("XB", 9.4, "#15803d").text("ACCEPTED ONLINE", x, ry + 24, { width: w, characterSpacing: 0.8, lineBreak: false });
      font("B", 9.2, C.ink).text(`${ok.name}${ok.designation ? ` (${ok.designation})` : ""}`, x, ry + 40, { width: w, lineBreak: false, ellipsis: true });
      font("R", 8.4, C.muted).text(ok.at_text || "", x, ry + 54, { width: w, lineBreak: false, ellipsis: true });
    }
    ry += sealH;
    doc.rect(L, top, W, ry - top).lineWidth(0.9).strokeColor("#c5ccd8").stroke();
    doc.moveTo(L + half, top).lineTo(L + half, ry).lineWidth(0.9).strokeColor("#c5ccd8").stroke();
    y = ry + 16;
  }

  // Annexure-1: the services table. The service cell spans its rows; a run of equal
  // frequencies inside a service is one merged cell. A long table continues on the next
  // page with its heading row again.
  function annexure() {
    newPage();
    font("XB", 13, C.ink).text("ANNEXURE-1", L, y, { characterSpacing: 1.5 });
    y += 20;
    const title = `CHARGES FOR PEST CONTROL SERVICES AT ${a.customer.name.toUpperCase()} PREMISES`;
    font("B", 9.4, C.red).text(title, L, y, { width: W, characterSpacing: 0.4 });
    const site = serviceSite(a.customer);
    if (site) {
      y += doc.heightOfString(title, { width: W, characterSpacing: 0.4 }) + 5;
      const siteLine = `Service address: ${site}`;
      font("SB", 9, C.ink).text(siteLine, L, y, { width: W });
      y += doc.heightOfString(siteLine, { width: W }) + 12;
    } else {
      y += doc.heightOfString(title, { width: W, characterSpacing: 0.4 }) + 12;
    }

    const cols = [
      { label: "Sl. No", w: 0.06, align: "center" },
      { label: "Service Recommended", w: 0.18 },
      { label: "Defense Area", w: 0.15 },
      { label: "Material Used", w: 0.18 },
      { label: "Location / Treatment Area", w: 0.27 },
      { label: "Frequency Required", w: 0.16 },
    ];
    const cw = cols.map((c) => c.w * W);
    const cx = [];
    cw.reduce((x, w) => (cx.push(x), x + w), L);
    const PADX = 6;
    const PADY = 7;
    const CS = 8.6;
    const cellH = (s, k, f = "R") => {
      font(f, CS);
      return doc.heightOfString(s || " ", { width: cw[k] - PADX * 2, lineGap: 1.5 });
    };
    const rule = "#c9d0dc";

    function headerRow() {
      font("B", 7.4);
      const h = Math.max(...cols.map((c, k) => doc.heightOfString(c.label.toUpperCase(), { width: cw[k] - PADX * 2, characterSpacing: 0.5 }))) + 14;
      doc.rect(L, y, W, h).fill(C.navy);
      cols.forEach((c, k) => {
        font("B", 7.4, "#ffffff").text(c.label.toUpperCase(), cx[k] + PADX, y + 7, { width: cw[k] - PADX * 2, align: c.align || "left", characterSpacing: 0.5 });
      });
      y += h;
    }

    headerRow();
    a.services.forEach((svc, si) => {
      // each row's height: the tallest of its own cells (defense, material, area, frequency)
      const heights = svc.rows.map((r) => Math.max(cellH(r.defense_area, 2), cellH(r.material_used, 3), cellH(r.treatment_area, 4), cellH(r.frequency, 5)) + PADY * 2);
      const nameH = cellH(svc.name, 1, "SB") + PADY * 2;
      let i = 0;
      let first = true;
      while (i < svc.rows.length) {
        // the rows of this service that fit on the page (at least one; the name cell needs room)
        let used = 0;
        let j = i;
        while (j < svc.rows.length && y + used + heights[j] <= pageBottom) used += heights[j++];
        if (j === i || (first && y + Math.max(used, nameH) > pageBottom)) {
          newPage();
          headerRow();
          continue;
        }
        const segH = Math.max(used, first ? nameH : 0);
        const top = y;
        if (si % 2 === 1) doc.rect(L, top, W, segH).fill(C.soft);
        // number + service name, spanning the segment
        font("B", CS, C.ink).text(String(si + 1), cx[0] + PADX, top + PADY, { width: cw[0] - PADX * 2, align: "center" });
        font("SB", CS, C.ink).text(first ? svc.name : `${svc.name} (contd.)`, cx[1] + PADX, top + PADY, { width: cw[1] - PADX * 2, lineGap: 1.5 });
        // rows
        let ry = top;
        for (let k = i; k < j; k += 1) {
          const r = svc.rows[k];
          const rh = k === j - 1 ? segH - (ry - top) : heights[k];
          [[r.defense_area, 2], [r.material_used, 3], [r.treatment_area, 4]].forEach(([v, c]) => {
            font("R", CS, C.body).text(v, cx[c] + PADX, ry + PADY, { width: cw[c] - PADX * 2, lineGap: 1.5 });
          });
          if (k > i) doc.moveTo(cx[2], ry).lineTo(k > i && r.frequency === svc.rows[k - 1].frequency ? cx[5] : R, ry).lineWidth(0.6).strokeColor(rule).stroke();
          ry += rh;
        }
        // frequency: one cell per run of equal values
        let k = i;
        let fy = top;
        while (k < j) {
          let m = k;
          let h = 0;
          while (m < j && svc.rows[m].frequency === svc.rows[k].frequency) {
            h += m === j - 1 ? segH - (fy + h - top) : heights[m];
            m += 1;
          }
          const fh = cellH(svc.rows[k].frequency, 5);
          font("SB", CS, C.ink).text(svc.rows[k].frequency, cx[5] + PADX, fy + Math.max(PADY, (h - fh) / 2), { width: cw[5] - PADX * 2, align: "center", lineGap: 1.5 });
          fy += h;
          k = m;
        }
        // grid
        doc.rect(L, top, W, segH).lineWidth(0.8).strokeColor(rule).stroke();
        for (let c = 1; c < cols.length; c += 1) doc.moveTo(cx[c], top).lineTo(cx[c], top + segH).lineWidth(0.6).strokeColor(rule).stroke();
        y = top + segH;
        i = j;
        first = false;
        if (i < svc.rows.length) {
          newPage();
          headerRow();
        }
      }
    });
    y += 14;
  }

  // ---------------- run
  titleBlock();
  const run = { para, item, heading, sub, label, party, and, address, signatures, annexure };
  const blocks = agreementBlocks(a, meta);
  // How tall a title draws, and how tall what follows it is (a paragraph moves to a new page whole).
  const titleH = (b) => {
    if (b.t === "heading") {
      font("XB", 10.4);
      return 6 + doc.heightOfString(b.title.toUpperCase(), { width: W - INDENT[1], characterSpacing: 0.6 }) + 11;
    }
    return b.t === "label" ? 22 : 15;
  };
  const blockH = (b) => {
    if (b.t === "para") return measure(b.text, R - (L + INDENT[b.indent || 0])) + 8;
    if (b.t === "item") return measure(b.text, R - (L + INDENT[b.level || 1])) + 7;
    if (b.t === "party") return measure(b.text, W) + 6;
    return 40; // anything else (a table, the address box...) brings its own page check
  };
  const isTitle = (b) => b && (b.t === "heading" || b.t === "sub" || b.t === "label");
  // a title keeps with the next block; a run of titles keeps together with the block after them
  const keepOf = (i) => (isTitle(blocks[i]) ? titleH(blocks[i]) + keepOf(i + 1) : blocks[i] ? blockH(blocks[i]) : 0);
  blocks.forEach((b, i) => (isTitle(b) ? run[b.t](b, Math.min(keepOf(i), pageBottom - pageTop)) : run[b.t](b)));

  const range = doc.bufferedPageRange();
  const total = range.count;
  // ---------------- letterhead: only "Page 1 of 7" on the right, in the gap between our text
  // (to 25.2 cm) and the letterhead's printed footer line (~25.9 cm)
  if (meta.letterhead) {
    for (let p = 0; p < total; p += 1) {
      doc.switchToPage(range.start + p);
      font("B", 7.6, C.ink).text(`Page ${p + 1} of ${total}`, L, LETTERHEAD_PAGE_NO_Y, { width: W, align: "right", lineBreak: false });
    }
    return;
  }
  // ---------------- page header + footer on every page
  for (let p = 0; p < total; p += 1) {
    doc.switchToPage(range.start + p);
    // header: logo left, document name + number right, a thin rule
    doc.image(LOGO, L, 26, { height: 30 });
    font("B", 7.2, C.muted).text("SERVICE AGREEMENT", R - 260, 30, { width: 260, align: "right", characterSpacing: 1.4, lineBreak: false });
    font("B", 8.6, C.ink).text(meta.draft ? a.customer.name : `${meta.number}  ·  ${a.customer.name}`, R - 260, 42, { width: 260, align: "right", lineBreak: false, ellipsis: true });
    doc.rect(L, 64, W * 0.72, 1.6).fill(C.red);
    doc.rect(L + W * 0.72, 64, W * 0.28, 1.6).fill(C.blue);
    // footer
    hLine(PAGE_H - 44, C.line, 0.7);
    font("R", 7.6, C.muted).text(COMPANY.name, L, PAGE_H - 34, { lineBreak: false });
    font("B", 7.6, C.ink).text(`Page ${p + 1} of ${total}`, R - 120, PAGE_H - 34, { width: 120, align: "right", lineBreak: false });
  }
}

module.exports = { normalizeAgreementContent, renderAgreementPdf, AgreementInputError };
