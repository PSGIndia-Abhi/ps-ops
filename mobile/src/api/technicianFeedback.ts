import { httpClient } from './httpClient';

/**
 * Technician feedback (backend/src/routes/technician-feedback.routes.js). A supervisor rates a
 * technician of their team out of 10 with a comment; the operations team reads all of it. Saved
 * feedback cannot be changed. Technicians do not see it.
 */

export const MAX_RATING = 10;
export const MIN_COMMENT = 3;
export const MAX_COMMENT = 2000;

export interface FeedbackTotals {
  id: string;
  name: string;
  count: number;
  average: number | null;
}

/** The supervisor's own ratings of a team technician. */
export interface TeamFeedback extends FeedbackTotals {
  last_at: string | null;
}

export interface FeedbackSummary extends FeedbackTotals {
  lowest: number;
  highest: number;
}

export interface TechnicianFeedback {
  id: string;
  rating: number;
  comment: string;
  created_at: string;
  technician: { id: string; name: string };
  supervisor: { id: string; name: string };
}

/** Supervisor: the team, with the count and average of the feedback they gave. */
export async function listTeamFeedback(): Promise<TeamFeedback[]> {
  const { data } = await httpClient.get<{ technicians: TeamFeedback[] }>('/api/technician-feedback/technicians');
  return data.technicians || [];
}

/** Operations team: every technician with feedback, lowest average first. */
export async function listFeedbackSummary(): Promise<FeedbackSummary[]> {
  const { data } = await httpClient.get<{ technicians: FeedbackSummary[] }>('/api/technician-feedback/summary');
  return data.technicians || [];
}

/** One technician's feedback, newest first: the supervisor's own, or all of it for the operations team. */
export async function listFeedback(technicianId: string): Promise<TechnicianFeedback[]> {
  const { data } = await httpClient.get<{ feedback: TechnicianFeedback[] }>('/api/technician-feedback', { params: { technician_id: technicianId } });
  return data.feedback || [];
}

export async function giveFeedback(technicianId: string, rating: number, comment: string): Promise<void> {
  await httpClient.post('/api/technician-feedback', { technician_id: technicianId, rating, comment });
}
