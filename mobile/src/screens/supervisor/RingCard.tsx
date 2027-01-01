import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { colors, palette, shadows, spacing, typography } from '../../theme';

const SIZE = 116;
const STROKE = 13;
const R = (SIZE - STROKE) / 2 - 4;
const RING = 2 * Math.PI * R;
const GAP = 3;

export interface RingRow<K extends string> {
  key: K;
  label: string;
  value: number;
  color: string;
}

/** A ring with the total inside and a line for each part. With `onOpen`, the ring (null) and each line can be tapped. */
export function RingCard<K extends string>({
  label,
  caption,
  rows,
  loaded,
  compact,
  onOpen,
}: {
  label: string;
  /** Small text above the lines, e.g. "Last 30 days". */
  caption?: string;
  rows: RingRow<K>[];
  loaded: boolean;
  /** Lower lines, to save height; for when every line opens the same page. */
  compact?: boolean;
  onOpen?: (key: K | null) => void;
}) {
  const role = onOpen ? 'button' : 'text';
  const total = rows.reduce((sum, row) => sum + row.value, 0);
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
        onPress={() => onOpen?.(null)}
        style={({ pressed }) => [styles.ring, pressed && styles.pressed]}
        accessibilityRole={role}
        accessibilityLabel={`${label}, ${loaded ? total : 'not loaded'}`}
      >
        <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={R} stroke={arcs.length ? 'none' : palette.ink100} strokeWidth={STROKE} fill="none" />
          {arcs.map((arc) => (
            <Circle
              key={arc.key}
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
          {loaded ? total : '–'}
        </Text>
        <Text style={styles.totalLabel}>{label}</Text>
      </Pressable>
      <View style={styles.rows}>
        {!!caption && <Text style={styles.caption}>{caption}</Text>}
        {rows.map((row, i) => (
          <Pressable
            key={row.key}
            disabled={!onOpen}
            onPress={() => onOpen?.(row.key)}
            style={({ pressed }) => [styles.row, compact && styles.rowCompact, i > 0 && styles.rowLine, pressed && styles.pressed]}
            accessibilityRole={role}
            accessibilityLabel={`${row.label}, ${loaded ? row.value : 'not loaded'}`}
          >
            <View style={[styles.key, { backgroundColor: row.color }]} />
            <Text style={styles.rowLabel} numberOfLines={1}>
              {row.label}
            </Text>
            <Text style={styles.rowValue}>{loaded ? row.value : '–'}</Text>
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
  caption: { ...typography.caption, color: colors.textMuted, marginTop: spacing.xxs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44 },
  rowCompact: { minHeight: 34 },
  rowLine: { borderTopWidth: 1, borderTopColor: palette.ink100 },
  key: { width: 10, height: 10, borderRadius: 4 },
  rowLabel: { ...typography.body, flex: 1, color: colors.textSecondary },
  rowValue: { ...typography.subtitle, color: colors.textPrimary },
  pressed: { opacity: 0.7 },
});
