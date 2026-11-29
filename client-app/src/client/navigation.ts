import type { DocKind } from './api';

/** Every screen of the client app: Home first, the rest open on top of it (with a back button). */
export type ClientStackParamList = {
  ClientHome: undefined;
  Jobs: undefined;
  /** Full job report for the outlet in view; from/to empty = any time (visits: this month). */
  ClientJobReport: { from: string; to: string; label: string };
  Complaints: undefined;
  ClientProfile: undefined;
  ClientJobDetail: { jobId: string };
  ClientNewComplaint: { siteId?: string; jobId?: string; jobLabel?: string };
  ClientComplaintDetail: { complaintId: string; notice?: string };
  /** `at` (a timestamp) makes a repeat jump to the same tab still switch to it. */
  ClientRequestService: { siteId?: string; tab?: 'new' | 'mine'; at?: number } | undefined;
  ClientRequestDetail: { requestId: string };
  ClientRequestSent: { services: string[]; outlet: string; date: string; slot: string };
  ClientDocuments: { kind?: DocKind } | undefined;
  ClientPhotos: undefined;
  ClientSearch: undefined;
  ClientAudits: undefined;
  ClientOutlets: undefined;
  ClientOutletDetail: { siteId: string };
  ChangePassword: undefined;
  ClientNotifications: undefined;
};
