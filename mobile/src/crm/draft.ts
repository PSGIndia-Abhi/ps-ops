import { kvGet, kvRemove, kvSet } from './secureKv';
import type { LeadStatus, LocalLeadPhoto, PaymentMethod, PaymentStatus } from './types';
import type { CommercialLeadFormValues, ExtraContact, LeadFormValues } from './validation';

const KEY = 'leadDraft';

export interface LeadDraft {
  values: LeadFormValues;
  source: string | null;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  leadStatus: LeadStatus;
}

/** True when nothing has been typed or chosen yet - such a draft is not worth keeping or restoring. */
export function isDraftEmpty(draft: LeadDraft): boolean {
  const v = draft.values;
  return !(
    v.customerName.trim() ||
    v.phone.trim() ||
    v.email.trim() ||
    v.houseType ||
    v.service ||
    v.plan ||
    v.location.trim() ||
    v.referenceBy.trim() ||
    v.notes.trim()
  );
}

export const loadDraft = (scope: string) => kvGet<LeadDraft>(scope, KEY);
export const saveDraft = (scope: string, draft: LeadDraft) =>
  kvSet(scope, KEY, draft);
export const clearDraft = (scope: string) => kvRemove(scope, KEY);

/**
 * An unfinished new commercial lead, kept on the phone while it is typed, so closing the app (or
 * Android closing it while the camera is open) does not lose it. Offered back as Continue / Start
 * over the next time the form opens; removed once the lead is saved.
 */
export interface CommercialDraft {
  values: CommercialLeadFormValues;
  contacts: ExtraContact[];
  competitor: { name: string; amount: string; contractEnd: string | null; notes: string };
  /** True: the lead is where the executive is (its address is the fetched one). */
  sameAsMine: boolean;
  photos: LocalLeadPhoto[];
  assignTo: string | null;
  leadDate: string;
  /** "Existing > Customer" (sales manager / MD / PA): the customer this lead is for, or null. */
  customer?: { companyId: string; name: string; address: string; pincode: string } | null;
  /** When it was last written (ISO). */
  savedAt: string;
}
const COMMERCIAL_KEY = 'commercialLeadDraft';

/** True when nothing worth keeping was typed: the address, segment and source fill in by themselves. */
export function isCommercialDraftEmpty(d: CommercialDraft): boolean {
  const v = d.values;
  return !(
    v.companyName.trim() ||
    v.customerName.trim() ||
    v.phone.trim() ||
    v.alternatePhone.trim() ||
    v.email.trim() ||
    v.gstNumber || // not in drafts from before it was asked
    v.notes.trim() ||
    v.referenceBy.trim() ||
    v.services.length ||
    v.expectedClosingDate || // not in drafts from before it was asked
    (!d.sameAsMine && v.address.trim()) ||
    d.contacts.length ||
    d.photos.length ||
    d.competitor.name.trim() ||
    d.competitor.amount ||
    d.competitor.notes.trim()
  );
}
export const loadCommercialDraft = (scope: string) => kvGet<CommercialDraft>(scope, COMMERCIAL_KEY);
export const saveCommercialDraft = (scope: string, draft: CommercialDraft) => kvSet(scope, COMMERCIAL_KEY, draft);
export const clearCommercialDraft = (scope: string) => kvRemove(scope, COMMERCIAL_KEY);

const SOURCE_KEY = 'lastLeadSource';
export const loadLastSource = (scope: string) =>
  kvGet<string>(scope, SOURCE_KEY);
export const saveLastSource = (scope: string, source: string) =>
  kvSet(scope, SOURCE_KEY, source);

/**
 * The last value picked in each dropdown of the lead forms, so the next new lead opens with it
 * already chosen (it can still be changed). Residential: house type, service, plan (the lead source
 * keeps its own key above). Commercial: nothing - the segment and lead source are chosen each time.
 */
export type LastChoices = Partial<
  Record<'houseType' | 'service' | 'plan', string>
>;
const CHOICES_KEY = 'lastLeadChoices';
export const loadLastChoices = async (scope: string): Promise<LastChoices> =>
  (await kvGet<LastChoices>(scope, CHOICES_KEY)) ?? {};
export async function saveLastChoices(scope: string, patch: LastChoices): Promise<void> {
  const current = await loadLastChoices(scope);
  const next: LastChoices = { ...current };
  for (const [key, value] of Object.entries(patch) as [keyof LastChoices, string | undefined][]) {
    if (value) next[key] = value;
  }
  await kvSet(scope, CHOICES_KEY, next);
}
