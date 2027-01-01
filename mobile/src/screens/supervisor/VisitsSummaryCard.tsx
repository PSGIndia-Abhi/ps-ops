import React from 'react';
import { palette } from '../../theme';
import type { VisitCounts } from '../../utils/supervisorVisits';
import { RingCard, type RingRow } from './RingCard';

/** The supervisor's own site visits of the last 30 days. */
export function VisitsSummaryCard({ counts, onOpen }: { counts: VisitCounts | null; onOpen: () => void }) {
  const rows: RingRow<keyof VisitCounts>[] = [
    { key: 'audits', label: 'Audits', value: counts?.audits ?? 0, color: palette.primary600 },
    { key: 'checks', label: 'Service checks', value: counts?.checks ?? 0, color: palette.success600 },
    { key: 'open', label: 'Open now', value: counts?.open ?? 0, color: palette.warning600 },
  ];
  if (counts?.noPurpose) rows.push({ key: 'noPurpose', label: 'Not filled', value: counts.noPurpose, color: palette.ink400 });
  return <RingCard label="My visits" caption="Last 30 days" rows={rows} loaded={!!counts} compact onOpen={onOpen} />;
}
