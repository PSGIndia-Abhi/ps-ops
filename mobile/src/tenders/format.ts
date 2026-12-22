import type { Tone } from '../crm/ui/StatusBadge';
import type { DocCategory, TenderStage } from './types';

/** Each stage's label and colour - the same everywhere in the app. */
export const STAGE_META: Record<TenderStage, { label: string; tone: Tone }> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  WITH_PA: { label: 'Received', tone: 'info' },
  PREPARING: { label: 'Preparing', tone: 'warning' },
  SUBMITTED: { label: 'Submitted', tone: 'accent' },
  IN_REVIEW: { label: 'In Review', tone: 'accent' },
  WON: { label: 'Won', tone: 'success' },
  LOST: { label: 'Lost', tone: 'danger' },
  NOT_BIDDING: { label: 'Not Bidding', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export const FINAL_STAGES: TenderStage[] = ['WON', 'LOST', 'NOT_BIDDING', 'CANCELLED'];
export const isFinal = (s: TenderStage) => FINAL_STAGES.includes(s);

/** The main road a tender travels, for the progress bar on its detail screen. */
export const STAGE_STEPS: { key: TenderStage; label: string }[] = [
  { key: 'WITH_PA', label: 'Received' },
  { key: 'PREPARING', label: 'Preparing' },
  { key: 'SUBMITTED', label: 'Submitted' },
  { key: 'IN_REVIEW', label: 'In Review' },
  { key: 'WON', label: 'Result' },
];
export function stepIndex(stage: TenderStage): number {
  if (stage === 'DRAFT') return -1;
  if (isFinal(stage)) return STAGE_STEPS.length - 1;
  return STAGE_STEPS.findIndex((s) => s.key === stage);
}

/** Where the PA may move a tender from each stage (the server checks the same list). */
export const NEXT_STAGES: Partial<Record<TenderStage, TenderStage[]>> = {
  WITH_PA: ['PREPARING', 'NOT_BIDDING', 'CANCELLED'],
  PREPARING: ['NOT_BIDDING', 'CANCELLED'],
  SUBMITTED: ['IN_REVIEW', 'WON', 'LOST', 'CANCELLED'],
  IN_REVIEW: ['WON', 'LOST', 'CANCELLED'],
};

export const DOC_GROUPS: { key: DocCategory[]; title: string }[] = [
  { key: ['TECHNICAL'], title: 'Technical bid' },
  { key: ['FINANCIAL', 'EMD'], title: 'Financial bid & EMD' },
  { key: ['OTHER'], title: 'Other documents' },
  { key: ['NOTICE', 'RECEIPT', 'AWARD'], title: 'Tender notice, receipt & award' },
];
export const CATEGORY_LABEL: Record<DocCategory, string> = {
  TECHNICAL: 'Technical',
  FINANCIAL: 'Financial',
  EMD: 'EMD',
  NOTICE: 'Tender notice',
  RECEIPT: 'Submission receipt',
  AWARD: 'Award letter',
  OTHER: 'Other',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-10 17:00" -> a local Date (the server sends India time, as the phone shows it). */
export function parseDateTime(value: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(value || ''));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0));
}

const pad = (n: number) => String(n).padStart(2, '0');
export function toDateTimeString(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const nowString = () => toDateTimeString(new Date());

export function clock(value: string | null | undefined): string {
  const d = parseDateTime(value);
  if (!d) return '';
  const h = d.getHours();
  return `${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "10 Dec 2026" */
export function fmtDate(value: string | null | undefined): string {
  const d = parseDateTime(value);
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` : '';
}

/** "10 Dec, 5:00 PM" (the year only when it is not this year). */
export function fmtDateTime(value: string | null | undefined): string {
  const d = parseDateTime(value);
  if (!d) return '';
  const year = d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year}, ${clock(value)}`;
}

/** How long until the submission deadline, as a short phrase and a colour. */
export function countdown(deadline: string, stage: TenderStage): { text: string; tone: Tone; days: number | null } {
  if (!['DRAFT', 'WITH_PA', 'PREPARING'].includes(stage)) return { text: `Closed ${fmtDate(deadline)}`, tone: 'neutral', days: null };
  const d = parseDateTime(deadline);
  if (!d) return { text: '', tone: 'neutral', days: null };
  const ms = d.getTime() - Date.now();
  if (ms <= 0) return { text: 'Deadline passed', tone: 'danger', days: -1 };
  const hours = ms / 3600000;
  if (hours < 24) return { text: `Closes in ${Math.max(1, Math.floor(hours))} h`, tone: 'danger', days: 0 };
  const days = Math.floor(hours / 24);
  if (days <= 3) return { text: `Closes in ${days} day${days === 1 ? '' : 's'}`, tone: 'danger', days };
  if (days <= 7) return { text: `Closes in ${days} days`, tone: 'warning', days };
  return { text: `Closes ${fmtDate(deadline)}`, tone: 'info', days };
}

/**
 * The one-line status a tender card shows. Open tenders count down to the deadline; a submitted one
 * shows the day it was submitted; a closed one says how it ended and on which day (not the deadline).
 */
export function tenderStatus(t: {
  stage: TenderStage;
  submission_deadline: string;
  submitted_at: string | null;
  closed_at: string | null;
  updated_at: string;
}): { text: string; tone: Tone; open: boolean } {
  if (['DRAFT', 'WITH_PA', 'PREPARING'].includes(t.stage)) {
    const c = countdown(t.submission_deadline, t.stage);
    return { text: c.text, tone: c.tone, open: true };
  }
  if (t.stage === 'SUBMITTED' || t.stage === 'IN_REVIEW') {
    return { text: t.submitted_at ? `Submitted ${fmtDate(t.submitted_at).replace(/ \d{4}$/, '')}` : 'Submitted', tone: 'accent', open: false };
  }
  const day = fmtDate(t.closed_at || t.updated_at).replace(/ \d{4}$/, '');
  const tone: Tone = t.stage === 'WON' ? 'success' : t.stage === 'LOST' ? 'danger' : 'neutral';
  return { text: `${STAGE_META[t.stage].label} · ${day}`, tone, open: false };
}

/** Indian grouping: 1800000 -> "18,00,000". */
export function inr(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '';
  const rounded = Math.round(value * 100) / 100;
  const int = String(Math.trunc(rounded));
  const dec = Number.isInteger(rounded) ? '' : rounded.toFixed(2).split('.')[1];
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `₹${grouped}${dec ? `.${dec}` : ''}`;
}

/** Short money for tiles: ₹18.0 L, ₹1.2 Cr, ₹36,000. */
export function inrShort(value: number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (value >= 1e7) return `₹${(value / 1e7).toFixed(value >= 1e8 ? 0 : 1)} Cr`;
  if (value >= 1e5) return `₹${(value / 1e5).toFixed(1)} L`;
  return inr(value);
}

/** What a history entry says, in words. */
export function historyText(h: { action: string; to_stage_label: string | null; note: string | null }): string {
  switch (h.action) {
    case 'CREATED':
      return 'Added the tender';
    case 'EDITED':
      return h.note || 'Edited the details';
    case 'SENT_TO_PA':
      return 'Sent to the PA';
    case 'UPLOADED':
      return `Uploaded ${h.note || 'a document'}`;
    case 'REMOVED':
      return `Removed ${h.note || 'a document'}`;
    case 'SUBMITTED':
      return `Marked submitted${h.note ? ` · ${h.note}` : ''}`;
    case 'STAGE':
      return `Moved to ${h.to_stage_label || 'a new stage'}${h.note ? ` · ${h.note}` : ''}`;
    default:
      return h.action;
  }
}

export function initials(name: string | null | undefined): string {
  // Letters and digits only, so "Tender Test (dev)" gives "TD", not "T(".
  const parts = String(name || '')
    .split(/\s+/)
    .map((p) => p.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
