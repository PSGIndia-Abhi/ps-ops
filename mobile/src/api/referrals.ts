import { httpClient } from './httpClient';

/**
 * Refer & Earn (backend/src/routes/referrals.routes.js). In the app for technicians and
 * supervisors (they have no website); every other staff login has it on the website.
 * A person for a job (photo optional) or a business that may need our services. The office
 * (admin, on the website) sets the status. Rewards come later.
 */

export type EmployeeStatus = 'NEW' | 'CONTACTED' | 'JOINED' | 'NOT_SUITABLE';
export type BusinessStatus = 'NEW' | 'CONTACTED' | 'WON' | 'LOST';

export interface EmployeeReferral {
  id: string;
  full_name: string;
  phone: string;
  email: string | null;
  job_role: string;
  /** The work typed in when job_role is "other". */
  job_role_other: string | null;
  experience_years: number | null;
  city: string;
  relation: string | null;
  notes: string | null;
  /** Streams the photo (needs the login token); null when none was added. */
  photo_path: string | null;
  status: EmployeeStatus;
  status_note: string | null;
  created_at: string;
}

export interface BusinessReferral {
  id: string;
  business_name: string;
  business_type: string | null;
  business_type_name: string | null;
  contact_person: string;
  phone: string;
  email: string | null;
  address: string;
  city: string;
  pincode: string | null;
  service_needed: string | null;
  notes: string | null;
  status: BusinessStatus;
  status_note: string | null;
  created_at: string;
}

export interface Option {
  value: string;
  label: string;
}

/** The same lists as the website (pages/referrals/referralApi.js) and the backend. */
export const JOB_ROLES: Option[] = [
  { value: 'technician', label: 'Technician' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'accounts', label: 'Accounts' },
  { value: 'admin', label: 'Admin' },
  { value: 'sales', label: 'Sales' },
  { value: 'other', label: 'Other' },
];

export const RELATIONS: Option[] = [
  { value: 'friend', label: 'Friend' },
  { value: 'relative', label: 'Relative' },
  { value: 'colleague', label: 'Ex-colleague' },
  { value: 'other', label: 'Other' },
];

export const EMPLOYEE_STATUS: Record<EmployeeStatus, { label: string; tone: Tone }> = {
  NEW: { label: 'New', tone: 'info' },
  CONTACTED: { label: 'Contacted', tone: 'warn' },
  JOINED: { label: 'Joined', tone: 'ok' },
  NOT_SUITABLE: { label: 'Not suitable', tone: 'muted' },
};

export const BUSINESS_STATUS: Record<BusinessStatus, { label: string; tone: Tone }> = {
  NEW: { label: 'New', tone: 'info' },
  CONTACTED: { label: 'Contacted', tone: 'warn' },
  WON: { label: 'Became customer', tone: 'ok' },
  LOST: { label: 'Not interested', tone: 'muted' },
};

export type Tone = 'info' | 'warn' | 'ok' | 'muted';

export function jobLabel(r: Pick<EmployeeReferral, 'job_role' | 'job_role_other'>): string {
  if (r.job_role === 'other' && r.job_role_other) return r.job_role_other;
  return JOB_ROLES.find((o) => o.value === r.job_role)?.label || r.job_role;
}

export async function listMyReferrals(): Promise<{ employee: EmployeeReferral[]; business: BusinessReferral[] }> {
  const { data } = await httpClient.get<{ employee: EmployeeReferral[]; business: BusinessReferral[] }>('/api/referrals/mine');
  return { employee: data.employee || [], business: data.business || [] };
}

/** "Type of business": the Leads industry type master. */
export async function listBusinessTypes(): Promise<Option[]> {
  const { data } = await httpClient.get<Option[]>('/api/referrals/business-types');
  return Array.isArray(data) ? data : [];
}

export interface EmployeeInput {
  full_name: string;
  phone: string;
  email: string;
  job_role: string;
  job_role_other: string;
  experience_years: string;
  city: string;
  relation: string;
  notes: string;
  photo: { uri: string; type: string; name: string } | null;
}

export async function referEmployee(input: EmployeeInput): Promise<void> {
  const form = new FormData();
  const { photo, ...fields } = input;
  Object.entries(fields).forEach(([key, value]) => {
    if (key === 'job_role_other' && input.job_role !== 'other') return;
    const text = String(value ?? '').trim();
    if (text) form.append(key, text);
  });
  // React Native's FormData streams this {uri,name,type} shape from the uri (same as serviceCards.ts).
  if (photo) form.append('photo', photo as unknown as Blob);
  await httpClient.post('/api/referrals/employee', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 120000,
  });
}

export interface BusinessInput {
  business_name: string;
  business_type: string;
  contact_person: string;
  phone: string;
  email: string;
  service_needed: string;
  address: string;
  city: string;
  pincode: string;
  notes: string;
}

export async function referBusiness(input: BusinessInput): Promise<void> {
  const body: Record<string, string> = {};
  Object.entries(input).forEach(([key, value]) => {
    const text = String(value ?? '').trim();
    if (text) body[key] = text;
  });
  await httpClient.post('/api/referrals/business', body);
}
