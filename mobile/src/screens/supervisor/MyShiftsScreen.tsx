import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Banner } from '../../components/Banner';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { ClockIcon } from '../../components/icons';
import { ApiError } from '../../api';
import { listShifts, type SupervisorShift } from '../../api/supervisor';
import { colors, palette, radii, shadows, spacing, typography } from '../../theme';
import { recentMonths } from '../../utils/serviceCardMonths';
import { hoursLabel, monthRange, shiftTotals } from '../../utils/supervisorShifts';
import { BluePage } from './BluePage';
import { FilterChips } from './FilterChips';
import { istDate, istTime } from './supervisorShared';

const STATUS: Record<SupervisorShift['status'], { label: string; bg: string; text: string }> = {
  ACTIVE: { label: 'Running', bg: colors.successBg, text: colors.successText },
  ENDED: { label: 'Ended', bg: palette.ink100, text: colors.textSecondary },
  AUTO_ENDED: { label: 'Auto ended', bg: colors.warningBg, text: colors.warningText },
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The supervisor's own shifts, one month at a time. A running shift shows when it started, never a running time. */
export function MyShiftsScreen() {
  const months = recentMonths(12);
  const [month, setMonth] = useState(months[0].key);
  const [shifts, setShifts] = useState<SupervisorShift[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Only the newest request may fill the page, so a slow answer for another month is dropped.
  const request = useRef(0);

  const load = useCallback(async (ofMonth: string, isRefresh = false) => {
    const mine = ++request.current;
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const list = await listShifts(monthRange(ofMonth));
      if (mine === request.current) setShifts(list);
    } catch (err) {
      if (mine === request.current) setError(err instanceof ApiError ? err.message : 'Could not load your shifts.');
    } finally {
      setRefreshing(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load(month);
    }, [load, month]),
  );

  const pick = (next: string) => {
    if (next === month) return;
    setShifts(null);
    setMonth(next);
  };
  const totals = shifts && shiftTotals(shifts);

  return (
    <BluePage title="My shifts" refreshing={refreshing} onRefresh={() => load(month, true)}>
      <View style={styles.totals}>
        <Total label="Shifts" value={totals ? String(totals.shifts) : '–'} />
        <Total label="Hours worked" value={totals ? hoursLabel(totals.minutes) : '–'} />
        <Total label="Site visits" value={totals ? String(totals.visits) : '–'} />
      </View>
      <View style={styles.months}>
        <FilterChips options={months} selected={month} onPick={pick} />
      </View>
      {!!error && <Banner message={error} variant="error" />}
      {!shifts ? (
        !error && (
          <>
            <Skeleton height={110} radius={20} style={styles.gap} />
            <Skeleton height={110} radius={20} style={styles.gap} />
          </>
        )
      ) : shifts.length === 0 ? (
        <EmptyState
          icon={<ClockIcon size={28} color={colors.textMuted} />}
          title="No shifts in this month"
          subtitle="Shifts you start from Home show here."
        />
      ) : (
        shifts.map((s) => {
          const status = STATUS[s.status];
          return (
            <View key={s.id} style={styles.card}>
              <View style={styles.head}>
                <Text style={styles.date}>{istDate(s.started_at)}</Text>
                <Text style={[styles.status, { backgroundColor: status.bg, color: status.text }]}>{status.label}</Text>
              </View>
              <Text style={styles.time}>
                {s.status === 'ACTIVE' ? `Started ${istTime(s.started_at)}` : `${istTime(s.started_at)} – ${istTime(s.ended_at)}`}
              </Text>
              {s.status !== 'ACTIVE' && <Text style={styles.hours}>{hoursLabel(s.minutes)} worked</Text>}
              <Text style={styles.muted}>
                {plural(s.visit_count, 'site visit')} · {plural(s.point_count, 'GPS point')}
              </Text>
            </View>
          );
        })
      )}
    </BluePage>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.total} accessible accessibilityLabel={`${label}, ${value}`}>
      <Text style={styles.totalValue} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={styles.muted}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  totals: { flexDirection: 'row', gap: spacing.xs, backgroundColor: colors.surface, borderRadius: 24, paddingVertical: spacing.md, paddingHorizontal: spacing.sm, ...shadows.raised },
  total: { flex: 1, alignItems: 'center' },
  totalValue: { fontSize: 20, lineHeight: 26, fontWeight: '800', color: colors.textPrimary },
  // To the edges of the screen, so the row slides under them.
  months: { marginHorizontal: -spacing.lg, marginVertical: spacing.xs },
  gap: { marginBottom: spacing.sm },
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: spacing.md, marginBottom: spacing.sm, ...shadows.card },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  date: { ...typography.subtitle, color: colors.textPrimary, flexShrink: 1 },
  status: { ...typography.captionMedium, borderRadius: radii.pill, overflow: 'hidden', paddingHorizontal: spacing.sm, paddingVertical: 3 },
  time: { ...typography.body, color: colors.textSecondary, marginTop: spacing.xxs },
  hours: { ...typography.bodyMedium, color: colors.primary },
  muted: { ...typography.caption, color: colors.textMuted },
});
