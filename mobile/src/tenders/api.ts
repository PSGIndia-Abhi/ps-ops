import ReactNativeBlobUtil from 'react-native-blob-util';
import { ApiError, httpClient } from '../api/httpClient';
import { getToken } from '../auth/tokenStorage';
import { API_BASE_URL } from '../config/env';
import type {
  DocCategory,
  Organisation,
  PickedFile,
  Tender,
  TenderAccess,
  TenderDashboard,
  TenderDetail,
  TenderInput,
  TenderStage,
} from './types';

/**
 * Tender module data access (backend routes/tenders.routes.js). The server scopes every list and
 * refuses anything the person may not do; a refusal arrives as an ApiError the screen shows.
 */

export async function getAccess(): Promise<TenderAccess> {
  const { data } = await httpClient.get<TenderAccess>('/api/tenders/me');
  return data;
}

export async function getDashboard(): Promise<TenderDashboard> {
  const { data } = await httpClient.get<TenderDashboard>('/api/tenders/dashboard');
  return data;
}

/** `stage`: one stage, or 'ACTIVE' / 'CLOSED'; nothing = all. */
export async function listTenders(params: { stage?: string; q?: string } = {}): Promise<Tender[]> {
  const { data } = await httpClient.get<Tender[]>('/api/tenders', { params });
  return data;
}

export async function getTender(id: string): Promise<TenderDetail> {
  const { data } = await httpClient.get<TenderDetail>(`/api/tenders/${id}`);
  return data;
}

export async function searchOrganisations(q: string): Promise<Organisation[]> {
  const { data } = await httpClient.get<Organisation[]>('/api/tenders/organisations', { params: { q } });
  return data;
}

/** Empty strings become null, so the server stores "not given" rather than "". */
function body(input: Partial<TenderInput>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) out[k] = typeof v === 'string' && v.trim() === '' ? null : v;
  return out;
}

export async function createTender(input: TenderInput): Promise<Tender> {
  const { data } = await httpClient.post<Tender>('/api/tenders', body(input));
  return data;
}

export async function updateTender(id: string, input: Partial<TenderInput>): Promise<Tender> {
  const { data } = await httpClient.patch<Tender>(`/api/tenders/${id}`, body(input));
  return data;
}

export async function deleteTender(id: string): Promise<void> {
  await httpClient.delete(`/api/tenders/${id}`);
}

export async function sendToPa(id: string): Promise<Tender> {
  const { data } = await httpClient.post<Tender>(`/api/tenders/${id}/send-to-pa`);
  return data;
}

export async function addChecklistItem(id: string, label: string, category: DocCategory): Promise<void> {
  await httpClient.post(`/api/tenders/${id}/checklist`, { label, category });
}

/** Uploads one file: into checklist item `documentId`, or as a new document of `category`. */
export async function uploadDocument(
  id: string,
  file: PickedFile,
  target: { documentId: string } | { category: DocCategory; label?: string },
): Promise<void> {
  const form = new FormData();
  if ('documentId' in target) form.append('documentId', target.documentId);
  else {
    form.append('category', target.category);
    if (target.label) form.append('label', target.label);
  }
  // RN's FormData streams this {uri,name,type} shape from the uri (as tasks/api.ts does).
  form.append('file', file as unknown as Blob);
  await httpClient.post(`/api/tenders/${id}/documents`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 120000,
  });
}

export async function deleteDocument(id: string, docId: string): Promise<void> {
  await httpClient.delete(`/api/tenders/${id}/documents/${docId}`);
}

export async function submitTender(id: string, input: { submitted_at?: string; bid_ack_no?: string }): Promise<Tender> {
  const { data } = await httpClient.post<Tender>(`/api/tenders/${id}/submit`, input);
  return data;
}

export interface StageInput {
  stage: TenderStage;
  note?: string;
  result_value?: string;
  result_rank?: string;
  winner_name?: string;
  winner_price?: string;
}

export async function changeStage(id: string, input: StageInput): Promise<Tender> {
  const { data } = await httpClient.post<Tender>(`/api/tenders/${id}/stage`, body(input as Partial<TenderInput>));
  return data;
}

/**
 * Downloads a tender document into the app's cache (with the session token) and opens it in the
 * phone's viewer for that type (PDF reader, gallery...).
 */
export async function openDocument(tenderId: string, doc: { id: string; file_name: string | null; file_type: string | null }): Promise<void> {
  const token = await getToken();
  const safe = String(doc.file_name || 'document').replace(/[\\/:*?"<>|]+/g, '_');
  const target = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/tender-${doc.id.slice(0, 8)}-${safe}`;
  const res = await ReactNativeBlobUtil.config({ path: target, overwrite: true, timeout: 60000 }).fetch(
    'GET',
    `${API_BASE_URL}/api/tenders/${tenderId}/documents/${doc.id}/file`,
    { Authorization: token ? `Bearer ${token}` : '' },
  );
  const status = res.info().status;
  if (status < 200 || status >= 300) {
    await ReactNativeBlobUtil.fs.unlink(target).catch(() => undefined);
    throw new ApiError('Could not download the file. Check your connection and try again.', status);
  }
  const opened = await ReactNativeBlobUtil.android.actionViewIntent(target, doc.file_type || 'application/octet-stream');
  if (opened === false) throw new ApiError('No app on this phone can open this file type.');
}
