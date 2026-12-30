export interface LeadFormValues {
  customerName: string;
  phone: string;
  email: string;
  houseType: string | null;
  service: string | null;
  plan: string | null;
  /** Kept as text while editing; parsed on save. */
  amount: string;
  location: string;
  referenceBy: string;
  notes: string;
}

export type LeadFormErrors = Partial<Record<keyof LeadFormValues, string>>;

export function parseAmount(text: string): number {
  const cleaned = text.replace(/[^0-9.]/g, '');
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : 0;
}

/** Digits only, so "98765 43210" and "9876543210" are the same phone number. */
export function normalizePhone(text: string): string {
  return text.replace(/\D/g, '');
}

/**
 * What the phone field keeps as the user types or pastes: digits only, at most 10.
 * "+91 98765 43210" and "098765 43210" (as they come from contacts or WhatsApp) become "9876543210".
 */
export function cleanPhoneInput(text: string): string {
  let digits = normalizePhone(text);
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.slice(0, 10);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function phoneError(text: string): string | undefined {
  const phone = normalizePhone(text);
  if (!phone) return "Enter the customer's mobile number.";
  if (phone.length !== 10) return 'Enter a valid 10-digit mobile number.';
  if (!/^[6-9]/.test(phone)) return 'Mobile numbers start with 6, 7, 8 or 9.';
  return undefined;
}

/** Required: name, phone, house type, service, plan, and a positive amount. */
export function validateLead(values: LeadFormValues): LeadFormErrors {
  const errors: LeadFormErrors = {};

  if (values.customerName.trim().length < 2) {
    errors.customerName = "Enter the customer's name.";
  }

  const phone = phoneError(values.phone);
  if (phone) errors.phone = phone;

  const email = values.email.trim();
  if (email && !EMAIL_PATTERN.test(email)) {
    errors.email = 'That email looks incomplete - check it (e.g. name@gmail.com).';
  }

  if (!values.houseType) errors.houseType = 'Select a house type.';
  if (!values.service) errors.service = 'Select a service.';
  if (!values.plan) errors.plan = 'Select a plan.';

  // The amount must be more than 0.
  if (parseAmount(values.amount) <= 0) {
    errors.amount = 'Enter an amount more than 0.';
  }

  return errors;
}

/** The commercial lead form: a business enquiry with an approximate quote and no payment. */
export interface CommercialLeadFormValues {
  industryType: string | null;
  companyName: string;
  /** Typed by hand only when the phone's location could not be read. */
  address: string;
  /** The contact person. */
  customerName: string;
  /** One of DESIGNATIONS' labels, 'Other', or a lead's own older text. */
  designation: string;
  /** Typed when the designation is 'Other'. */
  designationOther: string;
  phone: string;
  alternatePhone: string;
  email: string;
  /** The customer's GST number (optional). */
  gstNumber: string;
  /** Cold call / Referral / Telecall / Other (see the form's source options). */
  source: string | null;
  /** Typed when the source is 'Other' - saved at the start of the remarks (the server has no field). */
  sourceOther: string;
  referenceBy: string;
  /** One or more of the commercial services. */
  services: string[];
  /** When the customer is expected to close, 'YYYY-MM-DD' (new leads): decides Hot / Warm / Cold. */
  expectedClosingDate: string;
  /** Pricing Master: the site type's code (or MANPOWER_SITE), the number of manpower, and sq ft per service id (as typed). */
  siteType: string;
  manpower: string;
  serviceAreas: Record<string, string>;
  /** Approximate quote - no longer asked (as on the web); kept so an edit saves the lead's own amount. */
  amount: string;
  /** The customer's 6-digit pincode - required (as on the web); fills in from the address. */
  pincode: string;
  notes: string;
}

/** A 6-digit pincode written in an address ("... Bengaluru, Karnataka 560001, India"), or "". */
export function pincodeIn(text: string | null | undefined): string {
  return (String(text ?? '').match(/(?:^|\D)([1-9]\d{5})(?!\d)/) || [])[1] || '';
}

/** What is wrong with a pincode, or null when it is fine (6 digits, not starting with 0). */
export function pincodeError(pin: string): string | null {
  if (!pin) return 'Enter the pincode.';
  return /^[1-9]\d{5}$/.test(pin) ? null : 'A pincode has 6 digits.';
}

const GST_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** A GST number as typed: capitals, no spaces, at most 15 characters. */
export const cleanGst = (v: string | null | undefined) => String(v ?? '').replace(/[^0-9a-z]/gi, '').toUpperCase().slice(0, 15);
/** What is wrong with a GST number, or null when it is fine or empty (it is optional). The server checks the same. */
export function gstError(v: string): string | null {
  if (!v) return null;
  if (v.length !== 15) return 'A GST number has 15 characters.';
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const n = GST_CHARS.indexOf(v[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(n / 36) + (n % 36);
  }
  const ok = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z][0-9A-Z][0-9A-Z]$/.test(v) && GST_CHARS[(36 - (sum % 36)) % 36] === v[14];
  return ok ? null : 'This GST number is not correct - check it.';
}

/** A further contact person on a commercial lead (saved in the remarks - the server keeps one contact). */
export interface ExtraContact {
  name: string;
  designation: string;
  designationOther: string;
  phone: string;
  alternatePhone: string;
  email: string;
}

export type ExtraContactErrors = Partial<Record<keyof ExtraContact, string>>;

const DUPLICATE_PHONE = 'This number is already used for another contact on this lead.';

/**
 * Name and phone are needed; email is optional for an extra contact. `taken`: numbers already on the
 * lead (the main contact's and the contacts above this one) - a number may appear only once.
 */
export function validateExtraContact(c: ExtraContact, taken: string[] = []): ExtraContactErrors {
  const errors: ExtraContactErrors = {};
  if (c.name.trim().length < 2) errors.name = "Enter the contact person's name.";
  // Last 10 digits, so "+91 98765 43210" and "9876543210" count as the same number.
  const key = (p: string) => normalizePhone(p).slice(-10);
  const used = new Set(taken.map(key).filter(Boolean));
  const phone = phoneError(c.phone);
  if (phone) errors.phone = phone;
  else if (used.has(key(c.phone))) errors.phone = DUPLICATE_PHONE;
  if (normalizePhone(c.alternatePhone)) {
    const alternate = phoneError(c.alternatePhone);
    if (alternate) errors.alternatePhone = alternate;
    else if (key(c.alternatePhone) === key(c.phone)) errors.alternatePhone = 'This is the same as the phone number.';
    else if (used.has(key(c.alternatePhone))) errors.alternatePhone = DUPLICATE_PHONE;
  }
  if (c.designation === 'Other' && !c.designationOther.trim()) errors.designationOther = 'Type the designation.';
  const email = c.email.trim();
  if (email && !EMAIL_PATTERN.test(email)) errors.email = 'That email looks incomplete - check it (e.g. name@company.com).';
  return errors;
}

/** Form-level keys that are not plain values: the competitor's contract end date and the photos. */
export type CommercialErrorKey = keyof CommercialLeadFormValues | 'competitorEnd' | 'photos';
export type CommercialLeadFormErrors = Partial<Record<CommercialErrorKey, string>>;

/** The Site Type choice that asks for a number of manpower instead of the sq ft (form only, never saved as a site type). */
export const MANPOWER_SITE = '__manpower__';
export const manpowerPicked = (v: Pick<CommercialLeadFormValues, 'siteType' | 'manpower'>): boolean =>
  v.siteType === MANPOWER_SITE || (!v.siteType && Number(v.manpower) > 0);

// The sq ft is typed once for the whole site and saved for each service: { service id: sq ft }.
type Areas = Record<string, string | number> | null | undefined;
/** The site's sq ft ("" when none). An older lead with a different one per service: the largest. */
export const siteArea = (areas: Areas): string => {
  const n = Math.max(0, ...Object.values(areas ?? {}).map(a => Number(a) || 0));
  return n > 0 ? String(n) : '';
};
/** One service's sq ft: its own (an older lead), else the site's. */
export const areaOf = (areas: Areas, id: string): string => (Number(areas?.[id]) > 0 ? String(areas?.[id]) : siteArea(areas));
/** What was typed as the site's sq ft, for each of these services. */
export const areasFor = (text: string, ids: string[]): Record<string, string> => {
  const n = Number(text.replace(/\D/g, '').slice(0, 9));
  return n > 0 ? Object.fromEntries(ids.map(id => [id, String(n)])) : {};
};

/**
 * Required: industry type, company, contact person, phone, pincode, source and at least one
 * service - plus where the business is: the phone's location (`hasLocation`) or, when that could not
 * be read, a typed address. `extra`: the
 * competitor's contract end date once a service provider is named.
 */
export function validateCommercialLead(
  values: CommercialLeadFormValues,
  hasLocation = false,
  extra: {
    competitorName?: string;
    competitorEnd?: string | null;
    /** An existing customer ("Existing > Customer"): no source of lead is asked. */
    noSource?: boolean;
    /** A new lead: how many photos it has - at least one is needed. Not given: not checked. */
    photoCount?: number;
    /** A new lead: today, 'YYYY-MM-DD' - the closing date is needed, today or later. Not given: not checked. */
    closingFrom?: string;
    /**
     * A new lead: whether a site type is asked, and the ticked services priced by the site's sq ft. Both are
     * needed unless Manpower is chosen. Not given (an edit, or no Pricing Master): not checked.
     */
    site?: { hasTypes: boolean; areaFor: string[] };
    /** The Site Type choices are on the form: with Manpower chosen, its number is needed (edits too). */
    manpowerAsked?: boolean;
    /** A Cold lead: its services and site are not asked yet (added when it warms up). */
    servicesOptional?: boolean;
  } = {},
): CommercialLeadFormErrors {
  const errors: CommercialLeadFormErrors = {};

  if (!values.industryType) errors.industryType = 'Select the segment.';
  if (values.companyName.trim().length < 2) errors.companyName = 'Enter the company / business name.';
  if (!hasLocation && !values.address.trim()) {
    errors.address = "Type the lead's address.";
  }
  if (values.customerName.trim().length < 2) errors.customerName = "Enter the contact person's name.";

  const phone = phoneError(values.phone);
  if (phone) errors.phone = phone;

  if (normalizePhone(values.alternatePhone)) {
    const alternate = phoneError(values.alternatePhone);
    if (alternate) errors.alternatePhone = alternate;
    else if (normalizePhone(values.alternatePhone) === normalizePhone(values.phone)) {
      errors.alternatePhone = 'This is the same as the phone number.';
    }
  }

  if (values.designation === 'Other' && !values.designationOther.trim()) {
    errors.designationOther = 'Type the designation.';
  }

  // Email is needed (the quotation is emailed to it) and must look like one.
  const email = values.email.trim();
  if (!email) {
    errors.email = 'Enter the email address.';
  } else if (!EMAIL_PATTERN.test(email)) {
    errors.email = 'That email looks incomplete - check it (e.g. name@company.com).';
  }

  const gst = gstError(values.gstNumber);
  if (gst) errors.gstNumber = gst;

  const pincode = pincodeError(values.pincode.trim());
  if (pincode) errors.pincode = pincode;

  if (extra.noSource) {
    // an existing customer: saved with source "other", nothing to check
  } else if (!values.source) errors.source = 'Select where this lead came from.';
  else if (values.source === 'other' && !values.sourceOther.trim()) errors.sourceOther = 'Type where this lead came from.';
  if (!extra.servicesOptional && values.services.length === 0) errors.services = 'Select at least one service.';
  if (extra.competitorName?.trim() && !extra.competitorEnd) {
    errors.competitorEnd = 'Pick the date their contract ends.';
  }
  if (extra.servicesOptional) {
    // a Cold lead: no site details needed yet
  } else if (manpowerPicked(values)) {
    if (extra.manpowerAsked && !(Number(values.manpower) > 0)) errors.manpower = 'Enter the number of manpower.';
  } else if (extra.site) {
    if (extra.site.hasTypes && !values.siteType) errors.siteType = 'Choose the site type.';
    if (extra.site.areaFor.length > 0 && !siteArea(values.serviceAreas)) errors.serviceAreas = 'Enter the area (sq ft).';
  }
  if (extra.closingFrom) {
    if (!values.expectedClosingDate) errors.expectedClosingDate = 'Pick the expected closing date.';
    else if (values.expectedClosingDate < extra.closingFrom) errors.expectedClosingDate = 'The closing date must be today or later.';
  }
  if (extra.photoCount === 0) errors.photos = 'Add at least 1 photo.';
  // The approximate quote is no longer asked for (as on the web).

  return errors;
}
