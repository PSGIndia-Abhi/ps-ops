import { httpClient } from '../api/httpClient';
import { proposalFileName } from './proposalName';
import { showRole } from '../utils/roleDisplay';
import type {
  CallOutcome,
  Conversion,
  Coords,
  HomeSummary,
  LocalFile,
  LeadTask,
  LeadTemperature,
  Meeting,
  MeetingType,
  NamedOption,
  NewCommercialLead,
  Performance,
  Person,
  PipelineLead,
  PipelineStage,
  Qualification,
  Quotation,
  TimelineEntry,
} from './types';

/**
 * Lead Management API. Contracts match backend/src/routes/crm.routes.js and
 * crm-lead-*.routes.js (verified against source). Note the backend's own
 * naming is mixed - lead rows are snake_case, the meeting / follow-up bodies
 * are camelCase - so each call below spells its fields exactly as that route
 * reads them.
 *
 * Several write endpoints answer with a raw table row rather than the lead
 * shape GET returns, so screens re-read the lead after a change instead of
 * trusting the write's response.
 */

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const idOrNull = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));

function toLead(row: Row): PipelineLead {
  return {
    id: str(row.id),
    leadNumber: idOrNull(row.lead_number),
    companyName: str(row.company_name) || str(row.customer_name),
    contactPerson: str(row.customer_name),
    phone: str(row.phone),
    alternatePhone: str(row.alternate_phone),
    email: str(row.email),
    address: str(row.location),
    industry: str(row.industry_type),
    source: idOrNull(row.lead_source),
    amount: Number(row.amount) || 0,
    notes: str(row.notes),
    // A lead from before the pipeline existed has no stage yet - it is new.
    stage: (row.pipeline_stage as PipelineStage | null) ?? 'NEW',
    providerId: idOrNull(row.provider_id),
    createdById: idOrNull(row.created_by_user_id),
    createdByName: str(row.created_by_name),
    telecallerId: idOrNull(row.assigned_telecaller_id),
    salesEmployeeId: idOrNull(row.assigned_sales_employee_id),
    services: Array.isArray(row.services_requested) ? (row.services_requested as unknown[]).map(String) : [],
    createdAt: str(row.created_at),
    contractType: row.contract_type === 'AMC' || row.contract_type === 'ONE_TIME' ? row.contract_type : null,
    agreementPending: row.agreement_pending === true,
    quotationAccepted: row.quotation_accepted === true,
    agreementStatus: row.agreement_status === 'SENT' || row.agreement_status === 'INFO' || row.agreement_status === 'ACCEPTED' ? row.agreement_status : null,
    quotedAmount: row.latest_quoted_amount === null || row.latest_quoted_amount === undefined ? null : Number(row.latest_quoted_amount) || null,
    temperature: row.lead_temperature === 'HOT' || row.lead_temperature === 'WARM' || row.lead_temperature === 'COLD' ? row.lead_temperature : null,
    temperatureBy: str(row.temperature_set_by_name),
    pincode: str(row.pincode),
    temperatureAt: idOrNull(row.temperature_set_at),
    temperaturePicked: row.temperature_picked === 'HOT' || row.temperature_picked === 'WARM' || row.temperature_picked === 'COLD' ? row.temperature_picked : null,
    temperatureChangesOn: idOrNull(row.temperature_changes_on),
    closingDate: idOrNull(row.expected_closing_date)?.slice(0, 10) ?? null,
    serviceAreas: (row.service_areas as Record<string, number> | null | undefined) ?? {},
    manpower: Number(row.manpower) || null,
    infestation: str(row.infestation),
    siteType: str(row.site_type),
  };
}

function toCoords(lat: unknown, lng: unknown): Coords | null {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return null;
  const point = { lat: Number(lat), lng: Number(lng) };
  return Number.isFinite(point.lat) && Number.isFinite(point.lng) ? point : null;
}

function toMeeting(row: Row): Meeting {
  // scheduled_at is the wall-clock 'YYYY-MM-DD HH:MM:SS' exactly as it was typed.
  const [date = '', time = ''] = str(row.scheduled_at).split(' ');
  return {
    id: str(row.id),
    leadId: str(row.lead_id),
    salesEmployeeId: str(row.sales_employee_id),
    date,
    time,
    type: (row.meeting_type as MeetingType) ?? 'SITE_VISIT',
    address: str(row.meeting_address),
    notes: str(row.notes),
    status: row.status as Meeting['status'],
    checkInAt: idOrNull(row.check_in_at),
    checkOutAt: idOrNull(row.check_out_at),
    checkInCoords: toCoords(row.check_in_lat, row.check_in_lng),
    checkOutCoords: toCoords(row.check_out_lat, row.check_out_lng),
    outcomeNotes: str(row.outcome_notes),
  };
}

// ---- Leads ---------------------------------------------------------------

/** GET /api/crm/leads?lead_type=commercial - already scoped by the server to what this user may see. */
export async function listLeads(): Promise<PipelineLead[]> {
  const { data } = await httpClient.get<Row[]>('/api/crm/leads', { params: { lead_type: 'commercial' } });
  return data.map(toLead);
}

export async function getLead(id: string): Promise<PipelineLead> {
  const { data } = await httpClient.get<Row>(`/api/crm/leads/${id}`);
  return toLead(data);
}

/** POST /api/crm/leads (commercial). `clientRef` makes a retry return the same lead instead of a duplicate. */
export async function createLead(input: NewCommercialLead, clientRef: string): Promise<PipelineLead> {
  const { data } = await httpClient.post<Row>('/api/crm/leads', {
    client_ref: clientRef,
    lead_type: 'commercial',
    customer_name: input.contactPerson,
    company_name: input.companyName,
    phone: input.phone,
    alternate_phone: input.alternatePhone,
    email: input.email,
    location: input.address,
    lead_source: input.source,
    amount: input.amount,
    notes: input.requirement,
  });
  return toLead(data);
}

/** POST /api/crm/leads/:id/temperature - Hot / Warm / Cold, or null to clear. */
export async function setLeadTemperature(id: string, temperature: LeadTemperature | null): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/temperature`, { temperature });
}

/**
 * POST /api/crm/leads/:id/closing-date - a new expected closing date ('YYYY-MM-DD', today or later).
 * Hot / Warm / Cold starts again from it; the answer is what the lead is now.
 */
export async function setClosingDate(id: string, date: string): Promise<LeadTemperature | null> {
  const { data } = await httpClient.post<Row>(`/api/crm/leads/${id}/closing-date`, { expected_closing_date: date });
  return toLead(data).temperature ?? null;
}

export async function getTimeline(id: string): Promise<TimelineEntry[]> {
  const { data } = await httpClient.get<Row[]>(`/api/crm/leads/${id}/timeline`);
  return data.map((r) => ({
    id: str(r.id),
    action: str(r.action),
    note: str(r.note),
    at: str(r.changed_at),
    by: str(r.changed_by_name),
  }));
}

const toQuotation = (r: Row): Quotation => ({
  id: str(r.id),
  number: str(r.quotation_number),
  total: Number(r.total_amount) || 0,
  status: str(r.status),
  sentAt: idOrNull(r.sent_at),
  hasPdf: !!r.pdf_object_key,
  contractType: r.contract_type === 'AMC' || r.contract_type === 'ONE_TIME' ? r.contract_type : null,
  revised: r.revised === true,
  clientName: str(r.client_name),
  fileName: str(r.file_name) || proposalFileName(str(r.client_name)),
  hasContent: !!r.has_content,
  createdBy: str(r.created_by),
  emailedAt: idOrNull(r.last_emailed_at),
  emailedBy: str(r.last_emailed_by),
  acceptedAt: idOrNull(r.accepted_at),
  acceptedName: str(r.accepted_name),
  acceptedDesignation: str(r.accepted_designation),
  acceptedGst: str(r.accepted_gst_number),
  acceptUrl: str(r.accept_url),
  infoRequestedAt: idOrNull(r.info_requested_at),
  infoRequestName: str(r.info_request_name),
  infoRequestMessage: str(r.info_request_message),
  infoUrl: str(r.info_url),
});

export async function getQuotations(id: string): Promise<Quotation[]> {
  const { data } = await httpClient.get<Row[]>(`/api/crm/leads/${id}/quotations`);
  return data.map(toQuotation);
}

/** A customer's service agreement (made on the web by the sales manager). */
export type Agreement = {
  id: string;
  number: string;
  /** CREATED / SIGNED: the active one (the newest). CANCELLED: a newer one was made. */
  status: 'CREATED' | 'SIGNED' | 'CANCELLED';
  clientName: string;
  monthly: number;
  termStart: string; // YYYY-MM-DD
  termEnd: string;
  hasSigned: boolean;
  fileName: string;
  signedFileName: string;
  /** Last emailed to the customer ('YYYY-MM-DD HH:MM:SS'), and by whom - from the lead's history. */
  emailedAt: string | null;
  emailedBy: string;
};

/** The customer's one final agreement: the uploaded signed copy. */
export type FinalAgreement = { agreementId: string; number: string; fileName: string; uploadedAt: string; uploadedBy: string };

export type Agreements = { agreements: Agreement[]; final: FinalAgreement | null; canUpload: boolean };

/** GET /api/crm/leads/:id/agreements - newest first, and the final one. Sales managers only. */
export async function getAgreements(id: string): Promise<Agreements> {
  const { data } = await httpClient.get<{ agreements?: Row[]; final?: Row | null; can_manage?: boolean }>(`/api/crm/leads/${id}/agreements`);
  const f = data.final;
  return {
    agreements: (data.agreements || []).map((r) => ({
      id: str(r.id),
      number: str(r.agreement_number),
      status: r.status === 'SIGNED' || r.status === 'CANCELLED' ? r.status : 'CREATED',
      clientName: str(r.client_name),
      monthly: Number(r.monthly_amount) || 0,
      termStart: str(r.term_start),
      termEnd: str(r.term_end),
      hasSigned: !!r.has_signed,
      fileName: str(r.file_name) || 'Agreement.pdf',
      signedFileName: str(r.signed_file_name) || 'Agreement_signed.pdf',
      emailedAt: str(r.last_emailed_at) || null,
      emailedBy: str(r.last_emailed_by),
    })),
    final: f
      ? {
          agreementId: str(f.agreement_id),
          number: str(f.agreement_number),
          fileName: str(f.file_name) || 'Agreement_signed.pdf',
          uploadedAt: str(f.uploaded_at),
          uploadedBy: str(f.uploaded_by_name),
        }
      : null,
    canUpload: !!data.can_manage,
  };
}

/**
 * POST /api/crm/leads/:id/agreements/:aid/send-email - the server emails the agreement to the customer
 * from info@bestserve.in (the quotation email's design, agreement wording, PDF attached - the signed
 * copy once uploaded), with the signed-in user in CC. Logged in the lead's history.
 */
export async function sendAgreementEmail(leadId: string, agreementId: string): Promise<{ to: string[]; cc: string[]; signed: boolean }> {
  const { data } = await httpClient.post<{ to?: string[]; cc?: string[]; signed?: boolean }>(
    `/api/crm/leads/${leadId}/agreements/${agreementId}/send-email`,
    {},
    { timeout: 120000 },
  );
  return { to: data?.to ?? [], cc: data?.cc ?? [], signed: !!data?.signed };
}

/** POST /api/crm/leads/:id/agreements/final - THE final (signed) agreement as a PDF; replaces the earlier one. */
export async function uploadFinalAgreement(leadId: string, file: LocalFile): Promise<void> {
  const form = new FormData();
  form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  await httpClient.post(`/api/crm/leads/${leadId}/agreements/final`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: PDF_UPLOAD_TIMEOUT_MS,
  });
}

/** A PDF can be several MB on a slow mobile connection - the default 15s is not enough. */
const PDF_UPLOAD_TIMEOUT_MS = 90000;

/**
 * POST /api/crm/leads/:id/quotations as multipart/form-data: the quotation
 * PDF in "file" plus its total. The server stores it already SENT and moves
 * the lead to QUOTATION_SENT.
 */
export async function uploadQuotation(leadId: string, q: { totalAmount: number; notes: string; file: LocalFile }): Promise<Quotation> {
  const form = new FormData();
  form.append('totalAmount', String(q.totalAmount));
  if (q.notes) form.append('notes', q.notes);
  // RN's FormData streams this {uri,name,type} shape from the uri (see api/jobs.ts).
  form.append('file', { uri: q.file.uri, name: q.file.name, type: q.file.type } as unknown as Blob);
  const { data } = await httpClient.post<Row>(`/api/crm/leads/${leadId}/quotations`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: PDF_UPLOAD_TIMEOUT_MS,
  });
  return toQuotation(data);
}

export async function getConversion(id: string): Promise<Conversion> {
  const { data } = await httpClient.get<Row>(`/api/crm/leads/${id}/conversion`);
  return toConversion(data);
}

const toConversion = (r: Row): Conversion => ({
  companyId: str(r.company_id),
  companyName: str(r.company_name),
  convertedBy: str(r.converted_by_name),
  convertedAt: str(r.converted_at),
  recordedAt: str(r.recorded_at),
  creditedTo: r.credited_to === null || r.credited_to === undefined || r.credited_to === '' ? null : Number(r.credited_to),
  creditedToName: str(r.credited_to_name),
  contractType: r.contract_type === 'AMC' || r.contract_type === 'ONE_TIME' ? r.contract_type : null,
  existingCustomer: Number(r.is_existing_customer) === 1,
});

/** The Managing Director, Personal Assistant, sales manager and admin may give a new lead an earlier date. */
export const canSetLeadDate = (role?: string) => ['Managing Director', 'Personal Assistant', 'sales_manager', 'admin'].includes(role || '');

/** "Existing > Customer" on the new-lead form: only the sales manager, MD, PA (and admin). */
export const canPickCustomer = (role?: string) => ['Managing Director', 'Personal Assistant', 'sales_manager', 'admin'].includes(role || '');

/** One of our customers (companies) for "Existing > Customer". */
export interface CustomerMatch {
  id: string;
  name: string;
  code: string;
  /** Its active sites: the address and pincode to fill in. */
  sites: { id: string; name: string; address: string; pincode: string }[];
  /** The lead it already has (an open linked lead, else the lead it was converted from), or null. */
  lead: { id: string; leadNumber: string; companyName: string; stage: string } | null;
}

/** GET /api/crm/customers?q= - our customers whose name or code matches. */
export async function searchCustomers(q: string): Promise<CustomerMatch[]> {
  const { data } = await httpClient.get<any[]>('/api/crm/customers', { params: { q } });
  return (Array.isArray(data) ? data : []).map((c: any) => ({
    id: String(c.id),
    name: String(c.name ?? ''),
    code: String(c.code ?? ''),
    sites: (Array.isArray(c.sites) ? c.sites : []).map((s: any) => ({
      id: String(s.id),
      name: String(s.name ?? ''),
      address: String(s.address ?? ''),
      pincode: String(s.pincode ?? ''),
    })),
    lead: c.lead
      ? { id: String(c.lead.id), leadNumber: String(c.lead.lead_number ?? ''), companyName: String(c.lead.company_name ?? ''), stage: String(c.lead.stage ?? '') }
      : null,
  }));
}

/** Only the Managing Director / Personal Assistant (and admin) choose or change a conversion date. */
export const canSetConversionDate = (role?: string) => ['Managing Director', 'Personal Assistant', 'admin'].includes(role || '');

/** Today as "YYYY-MM-DD" on this phone - the latest conversion date allowed. */
export const todayYmd = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * PUT /api/crm/leads/:id/conversion - corrects a saved conversion: `convertedOn` ("YYYY-MM-DD",
 * MD / PA) and / or `creditTo` (who it counts for, heads of sales). Only the fields given are sent.
 */
export async function updateConversion(id: string, body: { convertedOn?: string; creditTo?: number }): Promise<Conversion> {
  const { data } = await httpClient.put<Row>(`/api/crm/leads/${id}/conversion`, {
    ...(body.convertedOn ? { converted_on: body.convertedOn } : {}),
    ...(body.creditTo ? { credit_to: body.creditTo } : {}),
  });
  return toConversion(data);
}

/**
 * PUT /api/crm/leads/:id/conversion/contract-type - One-time or AMC for a customer converted before
 * it was asked at conversion (sales manager; only fills an empty one).
 */
export async function setConversionContractType(id: string, contractType: 'ONE_TIME' | 'AMC'): Promise<void> {
  await httpClient.put(`/api/crm/leads/${id}/conversion/contract-type`, { contract_type: contractType });
}

// ---- Lead actions --------------------------------------------------------

/** POST /assign-telecaller with yourself: takes the lead for verification (NEW -> TO_CALL). */
export async function claimLead(id: string, myId: number): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/assign-telecaller`, { telecaller_id: myId });
}

/** POST /call-activities - a log entry only; it does not move the lead's stage. */
export async function logCall(
  id: string,
  body: { outcome: CallOutcome; qualificationStatus?: Qualification; comments?: string },
): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/call-activities`, body);
}

export async function qualifyLead(id: string, status: 'GENUINE' | 'NEEDS_INFO'): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/qualify`, { status });
}

export async function rejectLead(id: string, reason: string, lossReasonId?: number): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/reject`, { reason, loss_reason_id: lossReasonId });
}

export async function markLost(id: string, reason: string, lossReasonId?: number): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/mark-lost`, { reason, loss_reason_id: lossReasonId });
}

/** `amount`: the final deal amount agreed at conversion (replaces the approximate quote). */
/** `creditTo`: who the conversion counts for (the sales manager converting a sales executive's lead). */
/** `contractType`: a one-time service or an AMC - asked at conversion. */
export async function convertLead(
  id: string,
  notes: string,
  /** Not sent (null): the server takes the latest quotation's One-time / AMC. */
  contractType: 'ONE_TIME' | 'AMC' | null,
  amount?: number,
  creditTo?: number,
  /** "YYYY-MM-DD" - the day it really converted (MD / PA only); not sent = today. */
  convertedOn?: string,
): Promise<Conversion> {
  const { data } = await httpClient.post<Row>(`/api/crm/leads/${id}/convert-to-customer`, {
    notes,
    contract_type: contractType ?? undefined,
    amount,
    credit_to: creditTo,
    ...(convertedOn ? { converted_on: convertedOn } : {}),
  });
  return toConversion(data);
}

/** POST /follow-ups - creates a LEAD_FOLLOW_UP task in Task Management, assigned to yourself. */
/**
 * POST /api/crm/leads/:id/follow-ups. `assignedTo` = who the follow-up task belongs to; the app sends
 * the person adding it, so it lands in their own Task Management (without it the server picks the
 * lead's telecaller first). `taskId` moves that open follow-up to the new time; `newTask` always adds
 * another one; with neither, the person's open follow-up on the lead moves (or one is made).
 */
export async function addFollowUp(
  id: string,
  body: { date: string; time: string | null; note: string; assignedTo?: number; taskId?: string; newTask?: boolean; reminder?: LeadReminder | null },
): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/follow-ups`, {
    nextActionDate: body.date,
    nextActionTime: body.time || undefined,
    note: body.note,
    assignedTo: body.assignedTo || undefined,
    taskId: body.taskId || undefined,
    newTask: body.newTask || undefined,
    ...reminderBody(body.reminder),
  });
}

// ---- Monthly sales targets -------------------------------------------------

export interface SalesTarget {
  userId: number;
  name: string;
  role: string;
  /** 'YYYY-MM' */
  month: string;
  target: number | null;
  /** The amounts of the leads they converted that month. */
  achieved: number;
  converted: number;
  /** The month's residential (home-service) target, set apart from the commercial one. */
  residentialTarget: number | null;
  /** ₹ of their residential leads marked paid that month. */
  residentialAchieved: number;
  /** How many residential leads were paid that month. */
  residentialPaid: number;
  /** Whether you may set this person's target (only the Managing Director sets the Personal Assistant's). */
  canSet: boolean;
}

/** GET /api/crm/targets - this month's (or `month`'s): the sales manager gets the team, others themselves. */
export async function listTargets(month?: string): Promise<SalesTarget[]> {
  const { data } = await httpClient.get<Row[]>('/api/crm/targets', { params: { month } });
  return data.map((r) => ({
    userId: Number(r.user_id),
    name: str(r.name),
    role: str(r.role),
    month: str(r.month),
    target: r.target === null || r.target === undefined ? null : Number(r.target),
    achieved: Number(r.achieved) || 0,
    converted: Number(r.converted) || 0,
    residentialTarget: r.residential_target === null || r.residential_target === undefined ? null : Number(r.residential_target),
    residentialAchieved: Number(r.residential_achieved) || 0,
    residentialPaid: Number(r.residential_paid) || 0,
    canSet: r.can_set !== false,
  }));
}

/** PUT /api/crm/targets/:userId - the sales manager sets (0 removes) a month's commercial and residential targets. */
export async function setTarget(userId: number, month: string, amount: number, residentialAmount: number): Promise<void> {
  await httpClient.put(`/api/crm/targets/${userId}`, { month, target_amount: amount, residential_target_amount: residentialAmount });
}

// ---- Follow-ups list (the Lead app's Follow-ups tab) ------------------------

export interface FollowUpRow {
  id: string;
  description: string | null;
  status: string;
  assignedTo: string;
  assignedToName: string;
  dueDate: string | null;
  dueTime: string | null;
  completedAt: string | null;
  leadId: string;
  leadType: 'commercial' | 'consumer';
  leadName: string;
  leadNumber: string | null;
  phone: string;
}

/** GET /api/crm/follow-ups - mine, or (sales manager) the whole team's; `done` adds the last 7 days' completed. */
export async function listFollowUps(
  opts: { team?: boolean; done?: boolean; leadType?: 'commercial' | 'consumer' } = {},
): Promise<FollowUpRow[]> {
  const { data } = await httpClient.get<Row[]>('/api/crm/follow-ups', {
    params: { scope: opts.team ? 'team' : undefined, done: opts.done ? '1' : undefined, lead_type: opts.leadType },
  });
  return data.map((r) => ({
    id: String(r.id),
    description: (r.description as string) || null,
    status: str(r.status),
    assignedTo: String(r.assigned_to ?? ''),
    assignedToName: str(r.assigned_to_name),
    dueDate: (r.due_date as string) || null,
    dueTime: (r.due_time as string) || null,
    completedAt: (r.completed_at as string) || null,
    leadId: String(r.lead_id),
    leadType: r.lead_type === 'commercial' ? 'commercial' : 'consumer',
    leadName: str(r.company_name) || str(r.customer_name) || 'Lead',
    leadNumber: (r.lead_number as string) || null,
    phone: str(r.phone),
  }));
}

/** DELETE /api/crm/follow-ups/:taskId - the follow-up is taken off (and its reminder with it). */
export async function deleteFollowUp(taskId: string): Promise<void> {
  await httpClient.delete(`/api/crm/follow-ups/${taskId}`);
}

/** POST /api/work-tasks/:id/reminder - set / move the reminder of a follow-up, meeting or task. */
export async function setTaskReminderTime(taskId: string, date: string, time: string): Promise<void> {
  await httpClient.post(`/api/work-tasks/${taskId}/reminder`, { date, time });
}

/** DELETE /api/work-tasks/:id/reminder - take that reminder off. */
export async function removeTaskReminder(taskId: string): Promise<void> {
  await httpClient.delete(`/api/work-tasks/${taskId}/reminder`);
}

/** POST /api/work-tasks/:id/complete - the follow-up is done (only its own person can). */
export async function completeFollowUp(id: string): Promise<void> {
  await httpClient.post(`/api/work-tasks/${id}/complete`, {});
}

/** POST /api/work-tasks/:id/start - OPEN -> IN_PROGRESS, like a task in Task Management (its clock starts). */
export async function startFollowUp(id: string): Promise<void> {
  await httpClient.post(`/api/work-tasks/${id}/start`);
}

/** POST /api/work-tasks/:id/pause - IN_PROGRESS -> PAUSED; a reason is required. */
export async function pauseFollowUp(id: string, reason: string): Promise<void> {
  await httpClient.post(`/api/work-tasks/${id}/pause`, { reason });
}

/** POST /api/work-tasks/:id/resume - PAUSED -> IN_PROGRESS (the paused time is not counted as worked). */
export async function resumeFollowUp(id: string): Promise<void> {
  await httpClient.post(`/api/work-tasks/${id}/resume`);
}

export interface LeadFollowUpTask {
  id: string;
  description: string | null;
  status: string;
  assignedTo: string;
  assignedToName: string;
  dueDate: string | null;
  dueTime: string | null;
  completedAt: string | null;
  completionNote: string | null;
  startedAt: string | null;
  pausedAt: string | null;
  pausedSeconds: number;
  /** Its reminder ('YYYY-MM-DD HH:MM:SS'), or null - rings once at that time. */
  reminderAt: string | null;
}

/** GET /api/work-tasks?source_id&task_type=LEAD_FOLLOW_UP - one lead's follow-ups, open and done (as the web reads them). */
export async function leadFollowUpTasks(leadId: string): Promise<LeadFollowUpTask[]> {
  const { data } = await httpClient.get<Row[]>('/api/work-tasks', { params: { source_id: leadId, task_type: 'LEAD_FOLLOW_UP' } });
  return data.map((r) => ({
    id: String(r.id),
    description: (r.description as string) || null,
    status: String(r.status),
    assignedTo: String(r.assigned_to ?? ''),
    assignedToName: (r.assigned_to_name as string) || '',
    dueDate: (r.due_date as string) || null,
    dueTime: (r.due_time as string) || null,
    completedAt: (r.completed_at as string) || null,
    completionNote: (r.completion_note as string) || null,
    startedAt: (r.started_at as string) || null,
    pausedAt: (r.paused_at as string) || null,
    pausedSeconds: Number(r.paused_seconds) || 0,
    reminderAt: (r.reminder_at as string) || null,
  }));
}

// ---- Residential call follow-ups -----------------------------------------

export type ResidentialOutcome = 'INTERESTED' | 'NOT_INTERESTED' | 'CALL_BACK' | 'NOT_REACHABLE';

export interface ResidentialCalls {
  leadStatus: string;
  open: { id: string; description: string | null; assignedToName: string | null; dueDate: string; dueTime: string | null }[];
  history: { id: number; action: 'CALL_LOGGED' | 'FOLLOW_UP_SCHEDULED'; note: string | null; at: string; by: string | null }[];
}

/** GET /api/crm/leads/:id/residential-calls - a residential lead's next call(s) and its call history. */
export async function residentialCalls(id: string): Promise<ResidentialCalls> {
  const { data } = await httpClient.get<{ lead_status: string; open: Row[]; history: Row[] }>(`/api/crm/leads/${id}/residential-calls`);
  return {
    leadStatus: String(data.lead_status || 'new'),
    open: data.open.map((t) => ({
      id: String(t.id),
      description: (t.description as string) || null,
      assignedToName: (t.assigned_to_name as string) || null,
      dueDate: String(t.due_date),
      dueTime: (t.due_time as string) || null,
    })),
    history: data.history.map((h) => ({
      id: Number(h.id),
      action: h.action as 'CALL_LOGGED' | 'FOLLOW_UP_SCHEDULED',
      note: (h.note as string) || null,
      at: String(h.changed_at),
      by: (h.changed_by_name as string) || null,
    })),
  };
}

/** POST /api/crm/leads/:id/residential-convert - the residential lead became a customer (calls stop). */
export async function convertResidential(id: string, body: { amount?: number; note?: string }): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/residential-convert`, { amount: body.amount, note: body.note || undefined });
}

/** POST /api/crm/leads/:id/residential-calls - log a call; any outcome but Not interested sets the next call. */
export async function logResidentialCall(
  id: string,
  body: { outcome: ResidentialOutcome; note: string; nextDate?: string; nextTime?: string | null; reminder?: LeadReminder | null },
): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/residential-calls`, {
    outcome: body.outcome,
    note: body.note || undefined,
    nextDate: body.nextDate,
    nextTime: body.nextTime || undefined,
    ...reminderBody(body.reminder),
  });
}

export async function sendFeedback(id: string, message: string): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/feedback`, { message });
}

// ---- Meetings ------------------------------------------------------------

export interface NewMeeting {
  salesEmployeeId: number;
  date: string;
  time: string;
  type: MeetingType;
  address: string;
  notes: string;
  /** Optional - the meeting rings only if a reminder is set ('YYYY-MM-DD', 'HH:MM'). */
  reminder?: LeadReminder | null;
}

/** The reminder of a meeting / follow-up / next call: rings only at this date and time. */
export interface LeadReminder {
  date: string;
  time: string;
}
const reminderBody = (r?: LeadReminder | null) => (r ? { reminderDate: r.date, reminderTime: r.time } : {});

/** One meeting of a lead with who it was given to - a line of the lead's visit history. */
export type LeadVisit = Meeting & { salesName: string };

/** GET /api/crm/leads/:id/meetings - every meeting of the lead, newest first. */
export async function leadVisits(leadId: string): Promise<LeadVisit[]> {
  const { data } = await httpClient.get<Row[]>(`/api/crm/leads/${leadId}/meetings`);
  return data.map((row) => ({ ...toMeeting(row), salesName: str(row.sales_employee_name) }));
}

/** One visit in the sales manager's Team visits: the meeting, who it was given to and for which lead. */
export type TeamVisit = Meeting & { salesName: string; company: string; leadNumber: string; leadBy: string };

/** GET /api/crm/team-visits?date= - the team's visits on one day (sales managers only). */
export async function teamVisits(date: string): Promise<TeamVisit[]> {
  const { data } = await httpClient.get<Row[]>('/api/crm/team-visits', { params: { date } });
  return data.map((row) => ({
    ...toMeeting(row),
    salesName: str(row.sales_employee_name),
    company: str(row.company_name) || str(row.customer_name),
    leadNumber: str(row.lead_number),
    leadBy: str(row.lead_created_by_name),
  }));
}

/** The lead's meeting that is still open (scheduled, not yet done or cancelled). */
export interface OpenMeeting {
  id: string;
  /** Wall-clock 'YYYY-MM-DD' and 'HH:MM:SS'. */
  date: string;
  time: string;
  type: MeetingType;
  salesName: string;
  started: boolean;
}

/** GET /api/crm/leads/:id/meetings/open - null when the lead has no open meeting. */
export async function openMeeting(leadId: string): Promise<OpenMeeting | null> {
  const { data } = await httpClient.get<{ meeting: Row | null }>(`/api/crm/leads/${leadId}/meetings/open`);
  const m = data?.meeting;
  if (!m) return null;
  const [date, time] = String(m.scheduled_at ?? '').split(' ');
  return {
    id: String(m.id),
    date: date ?? '',
    time: time ?? '',
    type: (m.meeting_type as MeetingType) ?? 'SITE_VISIT',
    salesName: String(m.sales_employee_name ?? ''),
    started: !!m.check_in_at,
  };
}

/** POST /api/crm/leads/:id/meetings - 409 when the lead already has an open meeting. */
export async function scheduleMeeting(leadId: string, m: NewMeeting): Promise<Meeting> {
  const { data } = await httpClient.post<Row>(`/api/crm/leads/${leadId}/meetings`, {
    salesEmployeeId: m.salesEmployeeId,
    scheduledAt: `${m.date}T${m.time}`,
    meetingType: m.type,
    meetingAddress: m.address,
    notes: m.notes,
    ...reminderBody(m.reminder),
  });
  return toMeeting(data);
}

export async function meetingsToday(): Promise<Meeting[]> {
  const { data } = await httpClient.get<Row[]>('/api/crm/meetings/today');
  return data.map(toMeeting);
}

export async function meetingsUpcoming(): Promise<Meeting[]> {
  const { data } = await httpClient.get<Row[]>('/api/crm/meetings/upcoming');
  return data.map(toMeeting);
}

export async function getMeeting(id: string): Promise<Meeting> {
  const { data } = await httpClient.get<Row>(`/api/crm/meetings/${id}`);
  return toMeeting(data);
}

/** POST /check-in. Coordinates are optional: the visit still starts if the phone has no location. */
export async function checkIn(id: string, coords: Coords | null): Promise<Meeting> {
  const { data } = await httpClient.post<Row>(`/api/crm/meetings/${id}/check-in`, coords ?? {});
  return toMeeting(data);
}

export async function completeMeeting(
  id: string,
  outcomeNotes: string,
  coords: Coords | null,
): Promise<Meeting> {
  const { data } = await httpClient.post<Row>(`/api/crm/meetings/${id}/complete`, {
    outcomeNotes,
    ...(coords ? { checkOutLat: coords.lat, checkOutLng: coords.lng } : {}),
  });
  return toMeeting(data);
}

// --- Site visit photos (at least one is needed to end a started site visit; up to 5) ---

export const MAX_VISIT_PHOTOS = 5;

export interface VisitPhoto {
  id: string;
  fileName: string;
}

/** GET /api/crm/meetings/:id/photos - oldest first. */
export async function listVisitPhotos(meetingId: string): Promise<VisitPhoto[]> {
  const { data } = await httpClient.get<{ id: string; file_name: string }[]>(`/api/crm/meetings/${meetingId}/photos`);
  return data.map((p) => ({ id: p.id, fileName: p.file_name }));
}

/** POST /api/crm/meetings/:id/photos - one photo per request; `ref` makes a retry safe. */
export async function uploadVisitPhoto(
  meetingId: string,
  photo: { ref: string; uri: string; name: string; type: string },
): Promise<VisitPhoto> {
  const form = new FormData();
  form.append('client_ref', photo.ref);
  // RN's FormData streams this {uri,name,type} shape from the uri.
  form.append('file', { uri: photo.uri, name: photo.name, type: photo.type } as unknown as Blob);
  const { data } = await httpClient.post<{ id: string; file_name: string }>(`/api/crm/meetings/${meetingId}/photos`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60000,
  });
  return { id: data.id, fileName: data.file_name };
}

export async function deleteVisitPhoto(meetingId: string, photoId: string): Promise<void> {
  await httpClient.delete(`/api/crm/meetings/${meetingId}/photos/${photoId}`);
}

/** Relative path - the viewer adds API_BASE_URL and the Bearer header itself. */
export const visitPhotoViewPath = (meetingId: string, photoId: string) => `/api/crm/meetings/${meetingId}/photos/${photoId}/view`;

export async function rescheduleMeeting(
  id: string,
  date: string,
  time: string,
  extra: { reason?: string; reminder?: LeadReminder | null } = {},
): Promise<Meeting> {
  const { data } = await httpClient.patch<Row>(`/api/crm/meetings/${id}/reschedule`, {
    scheduledAt: `${date}T${time}`,
    reason: extra.reason || undefined,
    ...reminderBody(extra.reminder),
  });
  return toMeeting(data);
}

export async function cancelMeeting(id: string, reason: string): Promise<Meeting> {
  const { data } = await httpClient.post<Row>(`/api/crm/meetings/${id}/cancel`, { reason });
  return toMeeting(data);
}

// ---- Home, tasks, reports, master data ------------------------------------

export async function myTasksToday(): Promise<LeadTask[]> {
  const { data } = await httpClient.get<Row[]>('/api/crm/my-tasks/today');
  return data.map((r) => ({
    id: str(r.id),
    title: str(r.title),
    description: str(r.description),
    taskType: str(r.task_type),
    dueTime: idOrNull(r.due_time),
    leadId: idOrNull(r.lead_id),
    leadNumber: idOrNull(r.lead_number),
    companyName: str(r.company_name) || str(r.customer_name),
  }));
}

export async function homeSummary(): Promise<HomeSummary> {
  const { data } = await httpClient.get<HomeSummary>('/api/crm/mobile/home-summary');
  return data;
}

/** GET /reports/sales-performance. No employeeId = your own numbers. */
export async function performance(from: string, to: string, employeeId?: number): Promise<Performance> {
  const { data } = await httpClient.get<Performance>('/api/crm/reports/sales-performance', {
    params: { from, to, employeeId },
  });
  return data;
}

/** The numbers of the performance report that open a list of their records. */
export type PerformanceMetric = Exclude<keyof Performance, 'locationsVisited'>;

/** One record behind a number of the performance report: the lead, when, and a short line. */
export interface PerformanceItem {
  leadId: string;
  leadNumber: string | null;
  company: string;
  contact: string;
  stage: PipelineStage | null;
  at: string;
  detail: string;
  amount: number | null;
  /** Converted leads only: One-time or AMC (null = not known). */
  contractType: 'ONE_TIME' | 'AMC' | null;
}

/** GET /api/crm/reports/sales-performance/items - the records behind one number, by the same rules. */
export async function performanceItems(metric: PerformanceMetric, from: string, to: string, employeeId?: number): Promise<PerformanceItem[]> {
  const { data } = await httpClient.get<{ items: Row[] }>('/api/crm/reports/sales-performance/items', {
    params: { metric, from, to, employeeId },
  });
  return (data.items || []).map((r) => ({
    leadId: str(r.lead_id),
    leadNumber: r.lead_number ? str(r.lead_number) : null,
    company: str(r.company),
    contact: str(r.contact),
    stage: (r.stage as PipelineStage | null) ?? null,
    at: str(r.at),
    detail: str(r.detail),
    amount: r.amount === null || r.amount === undefined ? null : Number(r.amount),
    contractType: r.contract_type === 'AMC' || r.contract_type === 'ONE_TIME' ? r.contract_type : null,
  }));
}

/** One sales person's achievement: the last months against their targets, and everything so far. */
export interface AchievementHistory {
  months: { month: string; target: number | null; achieved: number; converted: number }[];
  lifetime: { achieved: number; converted: number; since: string | null };
}

/** GET /api/crm/targets/history - no userId = the signed-in user. Months are oldest first. */
export async function targetHistory(userId?: number, months = 6): Promise<AchievementHistory> {
  const { data } = await httpClient.get<{ months: Row[]; lifetime: Row }>('/api/crm/targets/history', { params: { userId, months } });
  return {
    months: (data.months || []).map((m) => ({
      month: str(m.month),
      target: m.target === null || m.target === undefined ? null : Number(m.target),
      achieved: Number(m.achieved) || 0,
      converted: Number(m.converted) || 0,
    })),
    lifetime: {
      achieved: Number(data.lifetime?.achieved) || 0,
      converted: Number(data.lifetime?.converted) || 0,
      since: data.lifetime?.since ? str(data.lifetime.since) : null,
    },
  };
}

/** GET /api/crm/lead-assignees - who the sales manager can give a lead to (sales executives, telecallers, managers). */
export async function leadAssignees(): Promise<Person[]> {
  const { data } = await httpClient.get<Row[]>('/api/crm/lead-assignees');
  return data.map((r) => ({ id: Number(r.id), name: str(r.name), role: str(r.role) }));
}

/** POST /api/crm/leads/:id/assign - the sales manager gives the lead to someone. */
export async function assignLead(id: string, userId: number): Promise<void> {
  await httpClient.post(`/api/crm/leads/${id}/assign`, { user_id: userId });
}

/** "Sales Executive" / "Telecaller" / "Sales Manager" for a person's role. */
export const roleName = (role?: string) =>
  (role || '').toLowerCase() === 'telecaller' ? 'Telecaller' : (role || '').toLowerCase() === 'sales_manager' ? 'Sales Manager' : showRole(role);

/** Sales managers, and the Managing Director / Personal Assistant who work leads as sales managers. */
export const isManagerRole = (role?: string) => ['sales_manager', 'Managing Director', 'Personal Assistant'].includes(role || '');

/** GET /api/crm/sales-employees - who a meeting can be assigned to. */
export async function salesEmployees(): Promise<Person[]> {
  const { data } = await httpClient.get<Row[]>('/api/crm/sales-employees');
  return data.map((r) => ({ id: Number(r.id), name: str(r.name), role: str(r.role) }));
}

export async function lossReasons(): Promise<NamedOption[]> {
  const { data } = await httpClient.get<NamedOption[]>('/api/crm/lead-loss-reasons');
  return data;
}
