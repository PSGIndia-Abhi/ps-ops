import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { SiteVisit } from '../../api/supervisor';
import { colors, palette, radii, shadows, spacing, typography } from '../../theme';
import { isPending } from '../../utils/supervisorVisits';
import { istTime } from './supervisorShared';

/** Home shows only the newest visit, so it stays in view above the fingerprint; the rest are behind "View all". */
export const VISITS_PREVIEW = 1;

/** The site the supervisor went to last today. */
export function TodayVisitsCard({ visits, onOpen }: { visits: SiteVisit[]; onOpen: (visit: SiteVisit) => void }) {
  return (
    <View style={styles.card}>
      {visits.slice(0, VISITS_PREVIEW).map((v, i) => (
        <Pressable
          key={v.id}
          onPress={() => onOpen(v)}
          style={({ pressed }) => [styles.row, i > 0 && styles.rowLine, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          <View style={styles.body}>
            <Text style={styles.site} numberOfLines={1}>
              {v.site_name || v.company_name || 'Site'}
            </Text>
            <Text style={styles.time} numberOfLines={1}>
              {v.technician.name}
            </Text>
            <Text style={styles.time} numberOfLines={1}>
              In {istTime(v.punch_in_at)}
              {v.punch_out_at ? ` · Out ${istTime(v.punch_out_at)}` : ''}
            </Text>
          </View>
          {isPending(v) ? (
            <Text style={[styles.tag, styles.tagPending]}>Pending</Text>
          ) : (
            <Text style={styles.tag}>{v.purpose === 'AUDIT' ? 'Audit' : 'Service check'}</Text>
          )}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    ...shadows.card,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.sm },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  body: { flex: 1 },
  site: { ...typography.bodyMedium, color: colors.textPrimary },
  time: { ...typography.caption, color: colors.textMuted },
  tag: {
    ...typography.captionMedium,
    overflow: 'hidden',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
    color: colors.primaryPressed,
    backgroundColor: colors.primarySoftBg,
  },
  tagPending: { color: palette.warning700, backgroundColor: palette.warningBg },
});
