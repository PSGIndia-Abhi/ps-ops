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
  designation: string;
  phone: string;
  alternatePhone: string;
  email: string;
  source: string | null;
  referenceBy: string;
  /** One or more of the commercial services. */
  services: string[];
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

export type CommercialLeadFormErrors = Partial<Record<keyof CommercialLeadFormValues, string>>;

/**
 * Required: industry type, company, contact person, phone, pincode, source and at least one service
 * - plus where the business is: the phone's location (`hasLocation`) or, when that could not be
 * read, a typed address.
 */
export function validateCommercialLead(
  values: CommercialLeadFormValues,
  hasLocation = false,
): CommercialLeadFormErrors {
  const errors: CommercialLeadFormErrors = {};

  if (!values.industryType) errors.industryType = 'Select the industry type.';
  if (values.companyName.trim().length < 2) errors.companyName = 'Enter the company / business name.';
  if (!hasLocation && !values.address.trim()) {
    errors.address = 'Your location could not be read - type the address, or try again.';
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

  const email = values.email.trim();
  if (email && !EMAIL_PATTERN.test(email)) {
    errors.email = 'That email looks incomplete - check it (e.g. name@company.com).';
  }

  const pincode = pincodeError(values.pincode.trim());
  if (pincode) errors.pincode = pincode;

  if (!values.source) errors.source = 'Select where this lead came from.';
  if (values.services.length === 0) errors.services = 'Select at least one service.';
  // The approximate quote is no longer asked for (as on the web).

  return errors;
}
