import { httpClient } from './httpClient';
import type {
  CommercialService,
  IndustryType,
  Lead,
  LeadPhoto,
  LeadSource,
  LeadStatus,
  LeadType,
  LocalLeadPhoto,
  NewLeadInput,
  PaymentMethod,
  PaymentStatus,
} from '../crm/types';
import type { ServiceMasterRow } from '../crm/serviceMaster';

/** A photo over a slow mobile connection needs far longer than the default request timeout. */
const PHOTO_UPLOAD_TIMEOUT_MS = 60000;

/**
 * CRM API (backend/src/routes/crm.routes.js). Every endpoint needs a CRM_*
 * permission, which the `sales` and `marketing` roles carry.
 */

interface ApiLead {
  id: string;
  /** Not sent by a backend from before commercial leads existed. */
  lead_type?: LeadType;
  customer_name: string;
  company_name?: string;
  industry_type?: IndustryType | null;
  contact_designation?: string;
  gst_number?: string | null;
  services_requested?: CommercialService[];
  services_requested_names?: string[];
  latitude?: number | null;
  longitude?: number | null;
  created_by_name?: string;
  created_by_user_id?: string | null;
  paid_at?: string | null;
  competitor_name?: string;
  competitor_amount?: number | null;
  competitor_contract_end?: string | null;
  competitor_notes?: string;
  phone: string;
  alternate_phone?: string;
  email: string;
  house_type: string;
  service_name: string;
  plan_type: string;
  standard_amount: number | null;
  amount: number;
  coupon_code: string;
  location: string;
  pincode?: string | null;
  exec_location?: string | null;
  site_type?: string | null;
  manpower?: number | null;
  service_areas?: Record<string, number> | null;
  lead_temperature?: string | null;
  lead_source: LeadSource | null;
  reference_by: string;
  notes: string;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  lead_status: LeadStatus;
  created_at: string;
}

interface ApiService {
  id: string;
  name: string;
  category: string;
  prices: { house_type: string; plan_type: string; price: number }[];
}

function toLead(row: ApiLead): Lead {
  const commercial = row.lead_type === 'commercial';
  return {
    id: row.id,
    leadType: commercial ? 'commercial' : 'consumer',
    customerName: row.customer_name,
    companyName: row.company_name ?? '',
    industryType: row.industry_type ?? null,
    designation: row.contact_designation ?? '',
    gstNumber: row.gst_number ?? '',
    servicesRequested: row.services_requested ?? [],
    serviceNames: row.services_requested_names ?? [],
    competitorName: row.competitor_name ?? '',
    competitorAmount: row.competitor_amount ?? null,
    competitorContractEnd: row.competitor_contract_end ?? null,
    competitorNotes: row.competitor_notes ?? '',
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    createdByName: row.created_by_name ?? '',
    createdById: row.created_by_user_id ?? null,
    paidAt: row.paid_at ?? null,
    phone: row.phone,
    alternatePhone: row.alternate_phone ?? '',
    email: row.email ?? '',
    houseType: row.house_type,
    service: row.service_name,
    plan: row.plan_type,
    amount: row.amount,
    coupon: row.coupon_code,
    location: row.location,
    pincode: row.pincode ?? '',
    execLocation: row.exec_location ?? '',
    siteType: row.site_type === undefined ? undefined : row.site_type ?? '',
    manpower: row.manpower,
    serviceAreas: row.service_areas === undefined ? undefined : row.service_areas ?? {},
    temperature: row.lead_temperature === 'HOT' || row.lead_temperature === 'WARM' || row.lead_temperature === 'COLD' ? row.lead_temperature : null,
    source: row.lead_source,
    referenceBy: row.reference_by ?? '',
    notes: row.notes,
    // A commercial lead has no payment (the server stores 'none' / 'na'); nothing shows these for it.
    paymentMethod: commercial ? 'other' : row.payment_method,
    paymentStatus: commercial ? 'pending' : row.payment_status,
    leadStatus: row.lead_status,
    createdAt: row.created_at,
  };
}

/** GET /api/crm/leads?lead_type=all - consumer and commercial leads together, newest first. */
export async function listLeads(): Promise<Lead[]> {
  const { data } = await httpClient.get<ApiLead[]>('/api/crm/leads', { params: { lead_type: 'all' } });
  return data.map(toLead);
}

/** GET /api/crm/leads/:id - one lead, as far as the server lets this user see it. */
export async function getLead(leadId: string): Promise<Lead> {
  const { data } = await httpClient.get<ApiLead>(`/api/crm/leads/${leadId}`);
  return toLead(data);
}

/** A lead as POST / PUT /api/crm/leads take it. */
function toApiBody(input: NewLeadInput) {
  return {
    lead_type: input.leadType ?? 'consumer',
    customer_name: input.customerName,
    company_name: input.companyName ?? '',
    industry_type: input.industryType ?? null,
    contact_designation: input.designation ?? '',
    services_requested: input.servicesRequested ?? [],
    latitude: input.latitude ?? null,
    longitude: input.longitude ?? null,
    phone: input.phone,
    alternate_phone: input.alternatePhone ?? '',
    email: input.email,
    house_type: input.houseType,
    service_name: input.service,
    plan_type: input.plan,
    amount: input.amount,
    coupon_code: input.coupon,
    location: input.location,
    lead_source: input.source,
    reference_by: input.referenceBy,
    notes: input.notes,
    payment_method: input.paymentMethod,
    payment_status: input.paymentStatus,
    lead_status: input.leadStatus,
    // Competitor details: commercial leads only (a residential save leaves them out).
    ...(input.leadType === 'commercial'
      ? {
          // Sent only when the form has it, so a save without it never clears the saved pincode.
          ...(input.pincode !== undefined ? { pincode: input.pincode } : {}),
          // Likewise where the executive was: older saves without it leave the saved one alone.
          ...(input.execLocation !== undefined ? { exec_location: input.execLocation } : {}),
          ...(input.gstNumber !== undefined ? { gst_number: input.gstNumber } : {}),
          ...(input.siteType !== undefined ? { site_type: input.siteType || null } : {}),
          ...(input.manpower !== undefined ? { manpower: input.manpower } : {}),
          ...(input.serviceAreas !== undefined ? { service_areas: input.serviceAreas } : {}),
          // a lead for a customer we already have (new leads only): its conversion uses that company
          ...('customerCompanyId' in input && input.customerCompanyId ? { customer_company_id: input.customerCompanyId } : {}),
          ...('existingCustomer' in input && input.existingCustomer && input.customerCompanyId ? { existing_customer: true } : {}),
          competitor_name: input.competitorName ?? '',
          competitor_amount: input.competitorAmount ?? null,
          competitor_contract_end: input.competitorContractEnd ?? null,
          competitor_notes: input.competitorNotes ?? '',
        }
      : {}),
  };
}

/** POST /api/crm/leads - the server re-checks the price list and forces Online payments to "pending". */
export async function createLead(input: NewLeadInput, clientRef?: string): Promise<Lead> {
  const { data } = await httpClient.post<ApiLead>('/api/crm/leads', {
    client_ref: clientRef,
    ...toApiBody(input),
    assign_to: input.assignTo || undefined,
    ...(input.leadDate ? { lead_date: input.leadDate } : {}),
    ...(input.expectedClosingDate ? { expected_closing_date: input.expectedClosingDate } : {}),
  });
  return toLead(data);
}

/**
 * PUT /api/crm/leads/:id - saves changes to a lead. On a paid residential lead the server keeps
 * the service, amount and payment as they are, whatever is sent.
 */
export async function updateLead(leadId: string, input: NewLeadInput): Promise<Lead> {
  const { data } = await httpClient.put<ApiLead>(`/api/crm/leads/${leadId}`, toApiBody(input));
  return toLead(data);
}

/** DELETE /api/crm/leads/:id/photos/:photoId */
export async function deleteLeadPhoto(leadId: string, photoId: string): Promise<void> {
  await httpClient.delete(`/api/crm/leads/${leadId}/photos/${photoId}`);
}

interface ApiLeadPhoto {
  id: string;
  file_name: string;
}

const toLeadPhoto = (row: ApiLeadPhoto): LeadPhoto => ({ id: row.id, fileName: row.file_name });

/** GET /api/crm/leads/:id/photos - oldest first. */
export async function listLeadPhotos(leadId: string): Promise<LeadPhoto[]> {
  const { data } = await httpClient.get<ApiLeadPhoto[]>(`/api/crm/leads/${leadId}/photos`);
  return data.map(toLeadPhoto);
}

/** POST /api/crm/leads/:id/photos - one photo per request; `ref` makes a retry safe. */
export async function uploadLeadPhoto(leadId: string, photo: LocalLeadPhoto): Promise<LeadPhoto> {
  const form = new FormData();
  form.append('client_ref', photo.ref);
  // RN's FormData streams this {uri,name,type} shape from the uri (see api/jobs.ts).
  form.append('file', { uri: photo.uri, name: photo.name, type: photo.type } as unknown as Blob);
  const { data } = await httpClient.post<ApiLeadPhoto>(`/api/crm/leads/${leadId}/photos`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: PHOTO_UPLOAD_TIMEOUT_MS,
  });
  return toLeadPhoto(data);
}

/** Relative path - the viewer adds API_BASE_URL and the Bearer header itself. */
export const leadPhotoViewPath = (leadId: string, photoId: string) =>
  `/api/crm/leads/${leadId}/photos/${photoId}/view`;

/** GET /api/crm/services - the price list, flattened to one row per service + house type + plan. */
export async function listServiceMaster(): Promise<ServiceMasterRow[]> {
  const { data } = await httpClient.get<ApiService[]>('/api/crm/services');
  return data.flatMap((service) =>
    service.prices.map((p) => ({
      service: service.name,
      houseType: p.house_type,
      plan: p.plan_type,
      price: p.price,
    })),
  );
}

export interface PaymentOrder {
  orderId: string;
  /** In paise. */
  amount: number;
  currency: string;
  /** The PUBLIC Razorpay key id (the secret never leaves the server). */
  keyId: string;
  name: string;
  phone: string;
}

/** POST /api/crm/leads/:id/payment-order - the server takes the amount from the lead, not from the app. */
export async function createPaymentOrder(leadId: string): Promise<PaymentOrder> {
  const { data } = await httpClient.post<{
    order_id: string;
    amount: number;
    currency: string;
    key_id: string;
    name: string;
    phone: string;
  }>(`/api/crm/leads/${leadId}/payment-order`);
  return {
    orderId: data.order_id,
    amount: data.amount,
    currency: data.currency,
    keyId: data.key_id,
    name: data.name,
    phone: data.phone,
  };
}

export interface PaymentProof {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

/** POST /api/crm/leads/:id/payment-verify - the server checks the signature, then marks the lead Paid. */
export async function verifyPayment(leadId: string, proof: PaymentProof): Promise<Lead> {
  const { data } = await httpClient.post<ApiLead>(`/api/crm/leads/${leadId}/payment-verify`, proof);
  return toLead(data);
}
