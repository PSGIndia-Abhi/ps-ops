import { kvGet, kvRemove, kvSet } from '../crm/secureKv';
import type { Billing, TreatmentRow } from './quotation';
import type { PriceTable } from './PriceTableEditor';

/**
 * An unfinished quotation kept on the phone (encrypted, per user), so a call or the app closing
 * does not lose what was typed. One per lead and per way it was opened: a new quotation, or an
 * edit / duplicate of a saved one - so they never mix. Cleared once the quotation is saved.
 */
export type QuoteDraft = {
  savedAt: number;
  customer: { name: string; address: string; phone: string };
  order: string[];
  /** visits: the Frequency typed (missing in drafts saved before it was asked). */
  picks: Record<string, { planId: string; visits?: string; rate?: string; price: string; planText?: string; rows: TreatmentRow[]; open: boolean }>;
  mode: 'PER_SERVICE' | 'PACKAGE';
  pkg: { amount: string; billing: Billing; planLabel: string; description: string };
  table: PriceTable | null;
  perOutlet: boolean;
  subject: string;
  subjectEdited: boolean;
  /** Added later: older drafts on the phone do not have these. */
  specificRequest?: string;
  proposalType?: 'PEST' | 'GENERAL';
  pkgEdited?: boolean;
  billingEdited?: boolean;
  validDays: string;
  contractMonths: string;
  oneTimeService: boolean;
  contractPeriodText: string;
  revised: boolean;
  quotationDate: string;
  discount: string;
  /** What the Pricing Master prices were worked out from (not in drafts from before it). */
  calcIn?: { technicians: string; infestation: string; areas: Record<string, string>; siteType?: string };
};

export const quoteDraftKey = (leadId: string, fromId?: string, mode?: string) =>
  `quoteDraft.${leadId}.${fromId ? `${mode === 'edit' ? 'edit' : 'copy'}.${fromId}` : 'new'}`;

export const loadQuoteDraft = (scope: string, key: string) => kvGet<QuoteDraft>(scope, key);
export const saveQuoteDraft = (scope: string, key: string, draft: QuoteDraft) => kvSet(scope, key, draft);
export const clearQuoteDraft = (scope: string, key: string) => kvRemove(scope, key);
