/** Tender module types - the shapes GET/POST /api/tenders return (backend routes/tenders.routes.js). */

export type TenderStage =
  | 'DRAFT'
  | 'WITH_PA'
  | 'PREPARING'
  | 'SUBMITTED'
  | 'IN_REVIEW'
  | 'WON'
  | 'LOST'
  | 'NOT_BIDDING'
  | 'CANCELLED';

export type TenderSource = 'GOVT' | 'PRIVATE';

export type DocCategory = 'TECHNICAL' | 'FINANCIAL' | 'EMD' | 'NOTICE' | 'RECEIPT' | 'AWARD' | 'OTHER';

/** Dates and times are "YYYY-MM-DD HH:mm" strings (India time, as stored). */
export interface Tender {
  id: string;
  tender_no: string;
  title: string;
  source: TenderSource;
  company_id: string | null;
  organisation_name: string;
  description: string | null;
  estimated_value: number | null;
  emd_amount: number | null;
  tender_fee: number | null;
  submission_deadline: string;
  prebid_at: string | null;
  tech_opening_at: string | null;
  portal_link: string | null;
  stage: TenderStage;
  stage_label: string;
  created_by: number;
  created_by_name: string | null;
  sent_to_pa_at: string | null;
  submitted_at: string | null;
  submitted_by: number | null;
  submitted_by_name: string | null;
  bid_ack_no: string | null;
  result_value: number | null;
  result_rank: string | null;
  winner_name: string | null;
  winner_price: number | null;
  result_note: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  doc_total: number;
  doc_ready: number;
}

export interface TenderDocument {
  id: string;
  category: DocCategory;
  label: string;
  file_name: string | null;
  file_type: string | null;
  file_size: number | null;
  has_file: boolean;
  uploaded_by: number | null;
  uploaded_by_name: string | null;
  uploaded_at: string | null;
}

export interface TenderHistoryEntry {
  id: string;
  action: string;
  from_stage: TenderStage | null;
  to_stage: TenderStage | null;
  to_stage_label: string | null;
  note: string | null;
  user_name: string | null;
  created_at: string;
}

/** What the signed-in person may do with this tender - the server decides; the app shows only these. */
export interface TenderPermissions {
  edit: boolean;
  sendToPa: boolean;
  deleteDraft: boolean;
  upload: boolean;
  submit: boolean;
  changeStage: boolean;
}

export interface TenderDetail extends Tender {
  documents: TenderDocument[];
  history: TenderHistoryEntry[];
  can: TenderPermissions;
}

export interface TenderAccess {
  canCreate: boolean;
  canManage: boolean;
  canViewAll: boolean;
}

export interface TenderActivity {
  id: string;
  action: string;
  from_stage: TenderStage | null;
  to_stage: TenderStage | null;
  to_stage_label: string | null;
  note: string | null;
  created_at: string;
  tender_id: string;
  tender_title: string;
  user_name: string | null;
}

export interface TenderDashboard {
  byStage: Partial<Record<TenderStage, number>>;
  active: number;
  drafts: number;
  dueThisWeek: number;
  missed: number;
  inReview: number;
  won: number;
  lost: number;
  winRate: number | null;
  wonValue: number;
  upcoming: Tender[];
  activity: TenderActivity[];
}

export interface Organisation {
  id: string;
  name: string;
}

/** The form's fields, as sent to POST / PATCH. */
export interface TenderInput {
  title: string;
  tender_no: string;
  source: TenderSource;
  company_id: string | null;
  organisation_name: string;
  /** Not asked in the app any more; never sent, so an existing description is kept. */
  description?: string;
  estimated_value: string;
  emd_amount: string;
  tender_fee: string;
  submission_deadline: string;
  prebid_at: string | null;
  tech_opening_at: string | null;
  portal_link: string;
}

export interface PickedFile {
  uri: string;
  name: string;
  type: string;
}
