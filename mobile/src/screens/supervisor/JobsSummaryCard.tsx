import React from 'react';
import type { JobsListFilter } from '../../navigation/types';
import { palette } from '../../theme';
import type { JobCounts } from '../../utils/supervisorJobs';
import { RingCard, type RingRow } from './RingCard';

/** Jobs by status. */
export function JobsSummaryCard({ counts, label }: { counts: JobCounts | null; label: string }) {
  const rows: RingRow<JobsListFilter>[] = [
    { key: 'completed', label: 'Completed', value: counts?.completed ?? 0, color: palette.success600 },
    { key: 'inProgress', label: 'In progress', value: counts?.inProgress ?? 0, color: palette.primary600 },
    { key: 'notStarted', label: 'Pending', value: counts?.notStarted ?? 0, color: palette.warning600 },
  ];
  // What is left are cancelled jobs: only shown when there are some, so the lines always add up to the total.
  const cancelled = (counts?.all ?? 0) - rows.reduce((sum, row) => sum + row.value, 0);
  if (cancelled > 0) rows.push({ key: 'all', label: 'Cancelled', value: cancelled, color: palette.ink400 });
  return <RingCard label={label} rows={rows} loaded={!!counts} />;
}
