import type { Job } from '../types/job';
import type { JobsListFilter } from '../navigation/types';
import { isBeforeToday, isToday } from './date';

/** GET /api/jobs gives a supervisor every job; these are the ones assigned to them. */
export function ownJobs(jobs: Job[], supervisorId: string | number | undefined): Job[] {
  return jobs.filter((j) => supervisorId !== undefined && !!j.supervisor && String(j.supervisor.id) === String(supervisorId));
}

/** Jobs with at least one of these technicians on them; a job shared by two counts once. */
export function jobsOfTechnicians(jobs: Job[], technicianIds: (string | number)[]): Job[] {
  const ids = new Set(technicianIds.map(String));
  return jobs.filter((j) => (j.team || []).some((p) => ids.has(String(p.id))));
}

/** What each filter of the Jobs tab means. Home counts with the same rules, so a count and its list agree. */
export const JOB_FILTERS: Record<JobsListFilter, (job: Job) => boolean> = {
  all: () => true,
  completed: (j) => j.status === 'COMPLETED',
  inProgress: (j) => j.status === 'IN_PROGRESS' || j.status === 'PAUSED',
  notStarted: (j) => j.status === 'NOT_STARTED' || j.status === 'CREATED',
  today: (j) => isToday(j.dueDate) || isToday(j.next_visit_date),
  overdue: (j) => isBeforeToday(j.dueDate) && j.status !== 'COMPLETED' && j.status !== 'CANCELED',
};

export type JobCounts = Record<JobsListFilter, number>;

export function countJobs(jobs: Job[]): JobCounts {
  const count = (filter: JobsListFilter) => jobs.filter(JOB_FILTERS[filter]).length;
  return {
    all: count('all'),
    completed: count('completed'),
    inProgress: count('inProgress'),
    notStarted: count('notStarted'),
    today: count('today'),
    overdue: count('overdue'),
  };
}
