import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBadge } from '../../components/StatusBadge';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { Job } from '../../types/job';
import { formatTime } from '../../utils/date';

/** Home shows this many of today's jobs; the rest are behind "View all". */
export const SCHEDULE_PREVIEW = 3;

const timeOf = (job: Job) => new Date(job.next_visit_date ?? job.dueDate ?? 0).getTime();
const isDone = (job: Job) => job.status === 'COMPLETED' || job.status === 'CANCELED';

/** Today's jobs on Home: what is still to do first, by time, a few only. */
export function TodayScheduleCard({ jobs, onOpen }: { jobs: Job[]; onOpen: (job: Job) => void }) {
  const shown = [...jobs].sort((a, b) => Number(isDone(a)) - Number(isDone(b)) || timeOf(a) - timeOf(b)).slice(0, SCHEDULE_PREVIEW);
  const next = shown[0] && !isDone(shown[0]) ? shown[0] : null;
  return (
    <View style={styles.card}>
      {shown.map((job, i) => (
        <Pressable
          key={job.id}
          onPress={() => onOpen(job)}
          style={({ pressed }) => [styles.row, i > 0 && styles.rowLine, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          <Text style={styles.time} numberOfLines={1}>
            {formatTime(job.next_visit_date ?? job.dueDate)}
          </Text>
          <View style={styles.body}>
            <View style={styles.head}>
              <Text style={styles.site} numberOfLines={1}>
                {job.companyname ?? job.site ?? job.title}
              </Text>
              {job === next && (
                <View style={styles.nextTag}>
                  <Text style={styles.nextTagText}>UP NEXT</Text>
                </View>
              )}
            </View>
            <Text style={styles.service} numberOfLines={2}>
              {job.title}
            </Text>
            {!!job.team[0]?.name && (
              <Text style={styles.technician} numberOfLines={1}>
                {job.team[0].name}
              </Text>
            )}
          </View>
          <View>
            <StatusBadge status={job.status} />
          </View>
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
  time: { ...typography.captionMedium, width: 62, color: colors.textPrimary },
  body: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  site: { ...typography.bodyMedium, flexShrink: 1, color: colors.textPrimary },
  nextTag: { backgroundColor: colors.primarySoftBg, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  nextTagText: { ...typography.overline, fontSize: 9, color: colors.primaryPressed },
  service: { ...typography.caption, color: colors.textSecondary },
  technician: { ...typography.caption, color: colors.textMuted },
});
