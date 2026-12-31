import ReactNativeBlobUtil from 'react-native-blob-util';
import { httpClient, ApiError } from '../api/httpClient';
import { getToken } from '../auth/tokenStorage';
import { API_BASE_URL } from '../config/env';
import type { AssignablePerson, NumberRequestRow, Call, CallList, CallOutcome, Contact, Department, DepartmentKind, EmailTemplate, FeedbackBody, Invoice, IssueType, NewTicket, Question, Ticket } from './types';

/**
 * Customer Feedback data access - the same /api/feedback endpoints the web Feedback Desk uses
 * (frontend/src/pages/feedback/feedbackApi.js). The backend checks every permission and rule.
 */

/** The signed-in user's FEEDBACK_* permissions ([] = no access to this app). */
export async function getMyAccess(): Promise<string[]> {
  // FEEDBACK_ISSUES (service coordinators: departments and issues) is managed on the website only.
  // FEEDBACK_SCHEDULE (call schedules) too.
  return (await getMyAccessFull()).permissions.filter((p) => p !== 'FEEDBACK_ISSUES' && p !== 'FEEDBACK_SCHEDULE');
}

/**
 * Permissions plus the departments the user works in. FEEDBACK_DEPT = a member of the Operations /
 * Accounts team: they see only their department's tickets.
 */
export async function getMyAccessFull(): Promise<{ permissions: string[]; departments: DepartmentKind[]; role: string }> {
  const { data } = await httpClient.get<{ permissions: string[]; departments?: DepartmentKind[]; role?: string }>('/api/feedback/me');
  return { permissions: data.permissions || [], departments: data.departments || [], role: data.role || '' };
}

/** The Feedback Desk's numbers: open tickets and wrong-number requests waiting. */
export async function getDeskBadges(): Promise<{ open_tickets: number; open_requests: number }> {
  const { data } = await httpClient.get<{ open_tickets?: number; open_requests?: number }>('/api/feedback/badges');
  return { open_tickets: Number(data.open_tickets) || 0, open_requests: Number(data.open_requests) || 0 };
}

/** The open tickets waiting for this user (their department's part, or the step assigned to them). */
export async function getOpenTicketCount(): Promise<number> {
  const { data } = await httpClient.get<{ open_tickets?: number }>('/api/feedback/badges');
  return Number(data.open_tickets) || 0;
}

/** The departments a ticket can go to (switched on in Masters). */
/** Each department's issues, ticked when raising a ticket. */
export async function getIssueTypes(): Promise<IssueType[]> {
  const { data } = await httpClient.get<{ issue_types: IssueType[] }>('/api/feedback/issue-types');
  return data.issue_types || [];
}

export async function getDepartments(): Promise<Department[]> {
  const { data } = await httpClient.get<{ departments: Department[] }>('/api/feedback/departments');
  return data.departments || [];
}

/** The customer's invoices - for an Accounts issue. */
export async function getCallInvoices(callId: string): Promise<Invoice[]> {
  const { data } = await httpClient.get<{ invoices: Invoice[] }>(`/api/feedback/calls/${callId}/invoices`);
  return data.invoices || [];
}

/** The Accounts team finishes its part of a ticket (note = what was done). */
/** Who a Site audit / Supervisor visit / Sales step can be assigned to. */
export async function getAssignablePeople(): Promise<{ supervisors: AssignablePerson[]; sales: AssignablePerson[] }> {
  const { data } = await httpClient.get<{ supervisors?: AssignablePerson[]; sales?: AssignablePerson[] }>('/api/feedback/people');
  return { supervisors: data.supervisors || [], sales: data.sales || [] };
}

/**
 * Ask the service coordinator for a number: after a wrong number, or (reason REQUEST) whenever -
 * the site has no number saved, or Request number was picked. REQUEST saves no call result.
 */
export async function sendNumberRequest(callId: string, note: string | null, reason?: 'REQUEST'): Promise<void> {
  await httpClient.post(`/api/feedback/calls/${callId}/number-request`, reason ? { note, reason } : { note });
}

/** The collector's requests for the right number (status OPEN | DONE, '' = all), and the counts. */
export async function listNumberRequests(status: string): Promise<{ requests: NumberRequestRow[]; counts: { OPEN: number; DONE: number; ALL: number } }> {
  const { data } = await httpClient.get<{ requests: NumberRequestRow[]; counts: { OPEN: number; DONE: number; ALL: number } }>('/api/feedback/number-requests', {
    params: { status: status || undefined },
  });
  return { requests: data.requests || [], counts: data.counts || { OPEN: 0, DONE: 0, ALL: 0 } };
}

/** Requests waiting for the service coordinator (the number on the Requests tab). */
export async function getOpenRequestCount(): Promise<number> {
  const { data } = await httpClient.get<{ open_requests?: number }>('/api/feedback/badges');
  return Number(data.open_requests) || 0;
}

export async function cancelNumberRequest(id: string): Promise<void> {
  await httpClient.post(`/api/feedback/number-requests/${id}/cancel`, {});
}

/** Closes the ticket without the follow-up call, once every team has finished its work. */
export async function closeTicket(ticketId: string, rowVersion: number, note: string | null): Promise<void> {
  await httpClient.post(`/api/feedback/tickets/${ticketId}/close`, { row_version: rowVersion, close_note: note });
}

/** The assigned supervisor / salesperson marks the Site audit, Supervisor visit or Sales step done. */
export async function markActionDone(ticketId: string, note: string): Promise<void> {
  await httpClient.post(`/api/feedback/tickets/${ticketId}/action-done`, { note });
}

/** Reopens a closed ticket with the customer's answers (the problem is back). */
export async function reopenTicket(ticketId: string, rowVersion: number, note: string | null, body: Partial<FeedbackBody>): Promise<Ticket> {
  const { data } = await httpClient.post(`/api/feedback/tickets/${ticketId}/reopen`, { row_version: rowVersion, note, ...body });
  return data;
}

/** Optional: the customer's answers about a finished department's part. */
export async function recordPartFeedback(ticketId: string, kind: DepartmentKind, body: Partial<FeedbackBody>): Promise<Ticket> {
  const { data } = await httpClient.post(`/api/feedback/tickets/${ticketId}/parts/${kind}/feedback`, body);
  return data;
}

/** A file picked on the phone ({ uri, name, type }). */
export interface PickedFile {
  uri: string;
  name: string;
  type: string;
  size?: number | null;
}

/** Opens a department's attached file: downloaded with the login token, then shown in a phone app. */
export async function openPartAttachment(ticketId: string, kind: DepartmentKind, name: string, type: string): Promise<void> {
  const token = await getToken();
  const safe = (name || 'file').replace(/[^\w.\-]+/g, '_');
  const target = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/${Date.now()}-${safe}`;
  const res = await ReactNativeBlobUtil.config({ path: target, overwrite: true, timeout: 60000 }).fetch('GET', `${API_BASE_URL}/api/feedback/tickets/${ticketId}/parts/${kind}/attachment`, {
    Authorization: token ? `Bearer ${token}` : '',
  });
  const status = res.info().status;
  if (status < 200 || status >= 300) {
    await ReactNativeBlobUtil.fs.unlink(target).catch(() => undefined);
    throw new ApiError('Could not open the file.', status);
  }
  const opened = await ReactNativeBlobUtil.android.actionViewIntent(target, type || 'application/octet-stream');
  if (opened === false) throw new ApiError('No app on this phone can open this file.');
}

export async function markPartDone(ticketId: string, kind: DepartmentKind, note: string, file?: PickedFile | null): Promise<void> {
  if (file) {
    const form = new FormData();
    form.append('note', note);
    // RN's FormData streams this {uri,name,type} shape from the uri.
    form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
    await httpClient.post(`/api/feedback/tickets/${ticketId}/parts/${kind}/done`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
    return;
  }
  await httpClient.post(`/api/feedback/tickets/${ticketId}/parts/${kind}/done`, { note });
}

/**
 * due = 'today' (due today + overdue, the default) or 'all'; month = one month's calls; from / to = due
 * dates between; ahead = 1-7: the calls due that many days from today (Upcoming), forecast ones included.
 */
export async function listCalls(params: { month?: string; from?: string; to?: string; due?: string; ahead?: number; status?: string; q?: string; mine?: boolean }): Promise<CallList> {
  const range = !!(params.from || params.to);
  const ahead = params.ahead && !range && !params.month ? params.ahead : undefined;
  const { data } = await httpClient.get<CallList>('/api/feedback/calls', {
    params: {
      ahead,
      month: range ? undefined : params.month,
      due: range || params.month || ahead ? undefined : params.due,
      from: params.from || undefined,
      to: params.to || undefined,
      status: params.status || undefined,
      q: params.q || undefined,
      mine: params.mine ? '1' : undefined,
      page_size: 100,
    },
  });
  return data;
}

/** Opens a call from the list (Masters > Call schedule made it); it is taken with the first status saved on it. */
export async function takeCall(requestId: string): Promise<{ id: string }> {
  const { data } = await httpClient.post<{ id: string }>('/api/feedback/calls', { request_id: requestId, take_on_save: true });
  return data;
}

/** Takes an upcoming call early (ahead = 1-7 days): it is made now with its real due date. */
export async function takeUpcomingCall(siteId: string, ahead: number): Promise<{ id: string }> {
  const { data } = await httpClient.post<{ id: string }>('/api/feedback/calls/upcoming/take', { site_id: siteId, ahead });
  return data;
}

export async function getCall(id: string): Promise<Call> {
  const { data } = await httpClient.get<Call>(`/api/feedback/calls/${id}`);
  return data;
}

export async function getQuestions(): Promise<Question[]> {
  const { data } = await httpClient.get<{ questions: Question[] }>('/api/feedback/questions');
  return data.questions;
}

/** Whether the "Other feedback" box is asked (Masters > Settings). */
export async function otherFeedbackEnabled(): Promise<boolean> {
  const { data } = await httpClient.get<{ settings: { other_text_enabled?: boolean } }>('/api/feedback/settings');
  return data.settings?.other_text_enabled !== false;
}

export async function recordAttempt(
  callId: string,
  body: { contact_id?: string; phone?: string; contact_name?: string; outcome: CallOutcome },
): Promise<{ status: string; contact_id: string; offer_form_link: boolean; next_call_at: string | null }> {
  const { data } = await httpClient.post(`/api/feedback/calls/${callId}/attempts`, body);
  return data;
}

/** Saves a new number to the call's site contacts (or finds the site's contact that has it). */
export async function addContact(
  callId: string,
  body: { name: string; phone: string; role?: string | null; email?: string | null },
): Promise<Contact & { created: boolean }> {
  const { data } = await httpClient.post(`/api/feedback/calls/${callId}/contacts`, body);
  return data;
}

/** Corrects a contact of the call's site (a wrong number or name). Phone: 10 digits. */
export async function updateContact(
  callId: string,
  contactId: string,
  body: { name: string; phone: string; role?: string | null; email?: string | null },
): Promise<Contact> {
  const { data } = await httpClient.patch(`/api/feedback/calls/${callId}/contacts/${contactId}`, body);
  return data;
}

/** The customer email templates (Masters > Email templates). */
export async function getEmailTemplates(): Promise<EmailTemplate[]> {
  const { data } = await httpClient.get<{ templates: EmailTemplate[] }>('/api/feedback/email-templates');
  return data.templates || [];
}

/** Saves the call's feedback; with `ticket` it also raises one, with `no_ticket` bad answers need none. */
export async function saveFeedback(
  callId: string,
  body: FeedbackBody & { ticket?: NewTicket; no_ticket?: boolean },
): Promise<{ ticket: { ticket_number: string } | null }> {
  const { data } = await httpClient.post(`/api/feedback/calls/${callId}/feedback`, body);
  return data;
}

/** Raises a ticket on feedback already saved (the customer's form). The call becomes Done. */
export async function raiseTicket(callId: string, body: NewTicket & { submission_id: string }): Promise<{ ticket: { ticket_number: string } }> {
  const { data } = await httpClient.post(`/api/feedback/calls/${callId}/tickets`, body);
  return data;
}

/** Marks the call done: with feedback saved, no note is needed; without, `note` says why. */
export async function finishCall(callId: string, note?: string): Promise<void> {
  await httpClient.post(`/api/feedback/calls/${callId}/done`, note ? { note } : {});
}

/** The call back after a ticket's re-visit, with the same questions. */
export async function recordFollowUp(
  ticketId: string,
  body: FeedbackBody & { close_anyway?: boolean },
): Promise<{ ticket_number: string; resolved: boolean; closed: boolean }> {
  const { data } = await httpClient.post(`/api/feedback/tickets/${ticketId}/follow-up`, body);
  return data;
}

/** Makes the form link and the WhatsApp message for it; returns the wa.me link to open. */
export async function sendFormLink(callId: string, contactId: string): Promise<{ whatsapp?: { wa_me_url: string }; expires_at: string }> {
  const { data } = await httpClient.post(`/api/feedback/calls/${callId}/form-link`, { contact_id: contactId });
  return data;
}

/** Fills a WhatsApp template (THANK_YOU, REVISIT_BOOKED, ISSUE_RESOLVED) for a customer contact. */
export async function prepareWhatsapp(
  callId: string,
  body: { template_code: string; contact_id: string; ticket_id?: string },
): Promise<{ wa_me_url: string }> {
  const { data } = await httpClient.post(`/api/feedback/calls/${callId}/whatsapp`, { recipient_type: 'CUSTOMER', ...body });
  return data;
}

/** The tickets this user can see (a collector: the ones they raised). */
export async function listTickets(
  status: 'OPEN' | 'CLOSED' | '',
  department: DepartmentKind | '' = '',
  more: { q?: string; priority?: string } = {},
): Promise<Ticket[]> {
  const { data } = await httpClient.get<{ tickets: Ticket[] }>('/api/feedback/tickets', {
    params: {
      status: status === 'OPEN' ? 'ACTION_PENDING' : status || undefined,
      department: department || undefined,
      q: more.q || undefined,
      priority: more.priority || undefined,
      page_size: 100,
    },
  });
  return data.tickets;
}

export async function getTicket(id: string): Promise<Ticket> {
  const { data } = await httpClient.get<Ticket>(`/api/feedback/tickets/${id}`);
  return data;
}

/** The server's own message for a failed request, else a fallback. */
export function errorText(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const e = err as { response?: { data?: { error?: string } }; message?: string };
  return e?.response?.data?.error || (e?.message && !/status code/i.test(e.message) ? e.message : fallback);
}
