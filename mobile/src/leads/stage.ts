import type { Tone } from '../crm/ui/StatusBadge';
import type { LeadPersona, PipelineLead, PipelineStage } from './types';

/**
 * Pipeline rules for the lead screens. Pure (no React, no network) so the
 * decisions - which stage shows as what, which actions a person is offered -
 * can be unit-tested. These only decide what the UI offers; the server
 * (crm-lead-*.routes.js) re-checks every one of them.
 */

export const STAGE_META: Record<PipelineStage, { label: string; tone: Tone }> = {
  NEW: { label: 'New', tone: 'info' },
  TO_CALL: { label: 'To call', tone: 'warning' },
  NEED_MORE_INFO: { label: 'Need more info', tone: 'warning' },
  QUALIFIED: { label: 'Qualified', tone: 'success' },
  MEETING_SCHEDULED: { label: 'Follow-up scheduled', tone: 'accent' },
  VISIT_COMPLETED: { label: 'Visit completed', tone: 'accent' },
  QUOTATION_SENT: { label: 'Quotation sent', tone: 'accent' },
  WON: { label: 'Won', tone: 'success' },
  CONVERTED: { label: 'Converted', tone: 'success' },
  NOT_GENUINE: { label: 'Not genuine', tone: 'danger' },
  LOST: { label: 'Lost', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

const TERMINAL: PipelineStage[] = ['WON', 'CONVERTED', 'NOT_GENUINE', 'LOST', 'CANCELLED'];
export const isTerminal = (stage: PipelineStage) => TERMINAL.includes(stage);

const AGREEMENT_STATUS: Record<'SENT' | 'INFO' | 'ACCEPTED', { label: string; tone: Tone }> = {
  ACCEPTED: { label: 'Agreement accepted', tone: 'success' },
  INFO: { label: 'Agreement: more info asked', tone: 'warning' },
  SENT: { label: 'Agreement sent', tone: 'info' },
};

/**
 * What an open lead's status shows: where the customer stands on the quotation / agreement
 * (accepted online, agreement sent, ...) in place of the stage, which the acceptance does not change.
 * A closed lead (customer, lost, ...) shows its stage. Same order as the web's StageBadge.
 */
export function leadStatus(lead: Pick<PipelineLead, 'stage' | 'agreementPending' | 'quotationAccepted' | 'agreementStatus'>): { label: string; tone: Tone } {
  if (!isTerminal(lead.stage)) {
    if (lead.agreementStatus && AGREEMENT_STATUS[lead.agreementStatus]) return AGREEMENT_STATUS[lead.agreementStatus];
    if (lead.agreementPending || lead.quotationAccepted) return { label: 'Quotation accepted', tone: 'success' };
  }
  return STAGE_META[lead.stage] ?? { label: lead.stage, tone: 'neutral' };
}
/** The lead became a customer (WON is the older name of the same stage). */
export const isConvertedStage = (stage: PipelineStage) => stage === 'WON' || stage === 'CONVERTED';

/** The buckets the home tiles and the list filter use. */
export type StageGroup = 'all' | 'new' | 'to_call' | 'qualified' | 'meeting' | 'quoted' | 'won' | 'closed';

export const STAGE_GROUPS: Record<StageGroup, { label: string; stages: PipelineStage[] | null }> = {
  all: { label: 'All', stages: null },
  new: { label: 'New', stages: ['NEW'] },
  to_call: { label: 'To call', stages: ['TO_CALL', 'NEED_MORE_INFO'] },
  qualified: { label: 'Qualified', stages: ['QUALIFIED'] },
  meeting: { label: 'Follow-ups', stages: ['MEETING_SCHEDULED', 'VISIT_COMPLETED'] },
  quoted: { label: 'Quoted', stages: ['QUOTATION_SENT'] },
  won: { label: 'Converted', stages: ['WON', 'CONVERTED'] },
  closed: { label: 'Deal Lost', stages: ['NOT_GENUINE', 'LOST', 'CANCELLED'] },
};

export const STAGE_GROUP_ORDER: StageGroup[] = ['all', 'new', 'to_call', 'qualified', 'meeting', 'quoted', 'won', 'closed'];

export function inGroup(lead: Pick<PipelineLead, 'stage'>, group: StageGroup): boolean {
  const stages = STAGE_GROUPS[group].stages;
  return stages === null || stages.includes(lead.stage);
}

export function countByGroup(leads: Pick<PipelineLead, 'stage'>[]): Record<StageGroup, number> {
  const counts = { all: 0, new: 0, to_call: 0, qualified: 0, meeting: 0, quoted: 0, won: 0, closed: 0 };
  for (const lead of leads) {
    for (const group of STAGE_GROUP_ORDER) {
      if (inGroup(lead, group)) counts[group] += 1;
    }
  }
  return counts;
}

/** Created it, calling it, or visiting it - the server's own "own lead" rule. */
export function isOwnLead(lead: Pick<PipelineLead, 'createdById' | 'telecallerId' | 'salesEmployeeId'>, myId: string): boolean {
  return lead.createdById === myId || lead.telecallerId === myId || lead.salesEmployeeId === myId;
}

export type LeadAction =
  | 'claim'
  | 'call'
  | 'genuine'
  | 'needInfo'
  | 'reject'
  | 'meeting'
  | 'followUp'
  | 'quote'
  | 'lost'
  | 'convert'
  | 'feedback';

/**
 * What to offer on a lead, in display order.
 *
 * - A NEW lead has to be claimed for verification first: the server only
 *   qualifies TO_CALL / NEED_MORE_INFO leads, and claiming is what moves
 *   NEW -> TO_CALL.
 * - Everything else needs the lead to be yours, or the sales manager's
 *   MANAGE_LEADS (a telecaller's VIEW_ALL_LEADS lets them see every lead but
 *   not act on someone else's).
 * - Quotations and converting are sales work: not offered to telecallers
 *   (they hold no CONVERT_LEAD), nor before the lead is verified.
 */
/**
 * Cold today: closing too far away, or not closed in time. A Cold lead gets no quotation: no Create
 * Quotation, no "Quotation provided" visit outcome, no "Send quotation" tag, until a nearer closing
 * date is given. The server checks the same.
 */
export function isCold(lead: Pick<PipelineLead, 'temperature'>): boolean {
  return lead.temperature === 'COLD';
}

export function leadActions(lead: PipelineLead, persona: LeadPersona, myId: string): LeadAction[] {
  // A customer still gets follow-ups (renewals, add-on services) from whoever owns the lead or the
  // sales manager, and a (revised) quotation from the heads of sales - the sales manager, and the
  // Managing Director / Personal Assistant who work leads as one. The server checks the same.
  if (isConvertedStage(lead.stage)) {
    const customerActions: LeadAction[] = [];
    if (persona === 'sales_manager' || isOwnLead(lead, myId)) customerActions.push('followUp');
    if (persona === 'sales_manager') customerActions.push('quote');
    return customerActions;
  }
  if (isTerminal(lead.stage)) return [];
  const canManage = persona === 'sales_manager' || isOwnLead(lead, myId);
  const actions: LeadAction[] = [];

  if (lead.stage === 'NEW') {
    if (persona !== 'sales') actions.push('claim');
    if (canManage) actions.push('call', 'followUp');
  } else if (!canManage) {
    return [];
  } else if (lead.stage === 'TO_CALL' || lead.stage === 'NEED_MORE_INFO') {
    actions.push('call', 'genuine');
    if (lead.stage === 'TO_CALL') actions.push('needInfo');
    actions.push('followUp', 'reject');
  } else {
    actions.push('meeting', 'call', 'followUp');
    if (persona === 'telecaller') actions.push('reject');
    else actions.push(...(isCold(lead) ? [] : (['quote'] as LeadAction[])), 'convert', 'lost');
  }

  if (canManage && lead.providerId) actions.push('feedback');
  return actions;
}

/**
 * The lead roles that get the lead screens as their whole app. "Sales Executive" (the org-hierarchy
 * role, which also has Task Management) is the commercial sales executive; the residential "sales"
 * and "marketing" roles keep the CRM app.
 */
export function leadPersonaForRole(role: string | null | undefined): LeadPersona | null {
  const r = (role || '').toLowerCase().trim();
  if (r === 'telecaller') return 'telecaller';
  // The Tender Executive works leads exactly as a Sales Executive (beside their Tenders app).
  if (r === 'sales executive' || r === 'tender executive') return 'sales';
  if (r === 'sales_manager') return 'sales_manager';
  // Managing Director / Personal Assistant work the Commercial and Residential apps as a sales manager.
  if (r === 'managing director' || r === 'personal assistant') return 'sales_manager';
  return null;
}

/** "CALL_LOGGED" -> "Call logged". */
export function actionLabel(action: string): string {
  const text = action.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const SOURCE_LABELS: Record<string, string> = {
  google: 'Google',
  website: 'Website',
  referral: 'Referral',
  social_media: 'Social media',
  other: 'Other',
};
export const sourceLabel = (source: string | null) => (source ? SOURCE_LABELS[source] ?? source : '-');

/** What should happen to this lead next, in a few words - shown on each row of the lead list. */
export function nextStepLabel(stage: PipelineStage): string {
  switch (stage) {
    case 'NEW':
      return 'Call to verify';
    case 'TO_CALL':
      return 'Call today';
    case 'NEED_MORE_INFO':
      return 'Call again';
    case 'QUALIFIED':
      return 'Schedule follow-up';
    case 'MEETING_SCHEDULED':
      return 'Visit customer';
    case 'VISIT_COMPLETED':
      return 'Send quotation';
    case 'QUOTATION_SENT':
      return 'Wait for response';
    case 'WON':
    case 'CONVERTED':
      return 'Converted to customer';
    default:
      return 'Closed';
  }
}

/**
 * The outcomes offered when a visit is finished. The server stores the outcome
 * as text only, so the chosen label leads the outcome note; `next` is the
 * screen the sales person is taken to straight afterwards.
 */
export type VisitNext = 'quote' | 'followUp' | 'convert' | 'lost' | null;
export const VISIT_OUTCOMES: { key: string; label: string; next: VisitNext }[] = [
  { key: 'quotation', label: 'Quotation provided', next: 'quote' },
  { key: 'interested', label: 'Customer interested', next: null },
  { key: 'not_interested', label: 'Customer not interested', next: 'lost' },
  { key: 'follow_up', label: 'Need follow-up', next: 'followUp' },
  { key: 'close', label: 'Close deal', next: 'convert' },
  { key: 'cancel', label: 'Cancel lead', next: 'lost' },
];

/** "Quotation provided: will send revised rates" - what is saved as the visit's outcome. */
export function visitOutcomeText(label: string, notes: string): string {
  const extra = notes.trim();
  return extra ? `${label}: ${extra}` : label;
}
