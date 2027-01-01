import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import type { JobsListFilter } from '../../navigation/types';
import { colors, palette, shadows, spacing, typography } from '../../theme';
import type { JobCounts } from '../../utils/supervisorJobs';

const SIZE = 116;
const STROKE = 13;
const R = (SIZE - STROKE) / 2 - 4;
const RING = 2 * Math.PI * R;
const GAP = 3;

/** Jobs by status: a ring with the total inside and a line for each status. With `onOpen`, each one opens its jobs. */
export function JobsSummaryCard({
  counts,
  label = 'My jobs',
  onOpen,
}: {
  counts: JobCounts | null;
  label?: string;
  onOpen?: (filter: JobsListFilter) => void;
}) {
  const role = onOpen ? 'button' : 'text';
  const total = counts?.all ?? 0;
  const rows: { label: string; filter: JobsListFilter; value: number; color: string }[] = [
    { label: 'Completed', filter: 'completed', value: counts?.completed ?? 0, color: palette.success600 },
    { label: 'In progress', filter: 'inProgress', value: counts?.inProgress ?? 0, color: palette.primary600 },
    { label: 'Pending', filter: 'notStarted', value: counts?.notStarted ?? 0, color: palette.warning600 },
  ];
  // What is left are cancelled jobs: only shown when there are some, so the lines always add up to the total.
  const cancelled = total - rows.reduce((sum, row) => sum + row.value, 0);
  if (cancelled > 0) rows.push({ label: 'Cancelled', filter: 'all', value: cancelled, color: palette.ink400 });

  const parts = rows.filter((row) => row.value > 0);
  let done = 0;
  const arcs = parts.map((row) => {
    const length = (row.value / total) * RING;
    const arc = { ...row, offset: -done, length: Math.max(2, length - (parts.length > 1 ? GAP : 0)) };
    done += length;
    return arc;
  });

  return (
    <View style={styles.card}>
      <Pressable
        disabled={!onOpen}
        onPress={() => onOpen?.('all')}
        style={({ pressed }) => [styles.ring, pressed && styles.pressed]}
        accessibilityRole={role}
        accessibilityLabel={`${label}, ${counts ? total : 'not loaded'}`}
      >
        <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={arcs.length ? 'none' : palette.ink100} strokeWidth={STROKE} fill="none" />
          {arcs.map((arc) => (
            <Circle
              key={arc.label}
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={R}
              stroke={arc.color}
              strokeWidth={STROKE}
              fill="none"
              strokeDasharray={`${arc.length} ${RING}`}
              strokeDashoffset={arc.offset}
              transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
            />
          ))}
        </Svg>
        <Text style={styles.total} numberOfLines={1} adjustsFontSizeToFit>
          {counts ? total : '–'}
        </Text>
        <Text style={styles.totalLabel}>{label}</Text>
      </Pressable>
      <View style={styles.rows}>
        {rows.map((row, i) => (
          <Pressable
            key={row.label}
            disabled={!onOpen}
            onPress={() => onOpen?.(row.filter)}
            style={({ pressed }) => [styles.row, i > 0 && styles.rowLine, pressed && styles.pressed]}
            accessibilityRole={role}
            accessibilityLabel={`${row.label}, ${counts ? row.value : 'not loaded'}`}
          >
            <View style={[styles.key, { backgroundColor: row.color }]} />
            <Text style={styles.rowLabel} numberOfLines={1}>
              {row.label}
            </Text>
            <Text style={styles.rowValue}>{counts ? row.value : '–'}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    borderRadius: 24,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: colors.surface,
    ...shadows.raised,
  },
  ring: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  total: { fontSize: 28, lineHeight: 33, fontWeight: '800', color: colors.textPrimary },
  totalLabel: { fontSize: 12, lineHeight: 16, color: colors.textMuted },
  rows: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44 },
  rowLine: { borderTopWidth: 1, borderTopColor: palette.ink100 },
  key: { width: 10, height: 10, borderRadius: 4 },
  rowLabel: { ...typography.body, flex: 1, color: colors.textSecondary },
  rowValue: { ...typography.subtitle, color: colors.textPrimary },
  pressed: { opacity: 0.7 },
});
