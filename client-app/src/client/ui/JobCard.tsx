import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Bone, SkeletonGroup } from '../../components/Shimmer';
import { useCrmTheme } from '../../crm/theme';
import { radii, shadows, spacing, typography } from '../../theme';
import type { ClientJob, ClientVisit } from '../api';
import { formatDate, relativeDay, serviceLabel, statusInfo } from '../format';
import { PinMark } from './JobArt';
import { TONES, type ToneKey } from './page';

/**
 * One job in the client's Jobs list, as a card. No job number and no visit count (a job is one
 * visit) - clients know a job by its date, treatment and outlet.
 * Left: a calendar-page tile (month band on top, day below) with the date that matters.
 */

const STATUS_TONE: Record<string, ToneKey> = { info: 'blue', warning: 'amber', success: 'green', danger: 'red', neutral: 'slate', accent: 'violet' };

/** A small calendar page: coloured month band on top, the day number below. */
export function CalendarTile({ date, color, size = 56 }: { date: string | null | undefined; color: string; size?: number }) {
  const t = useCrmTheme();
  const band = Math.round(size * 0.34);
  return (
    <View style={[styles.cal, { width: size, height: size + 4, borderColor: t.isDark ? t.border : '#E6E8EE', backgroundColor: t.surface }]}>
      <View style={[styles.calBand, { height: band, backgroundColor: date ? color : t.textMuted }]}>
        <Text style={styles.calMonth}>{date ? formatDate(date, { month: 'short' }).toUpperCase() : 'TBD'}</Text>
      </View>
      <View style={styles.calBody}>
        <Text style={[styles.calDay, { color: t.textPrimary, fontSize: size * 0.4 }]}>{date ? formatDate(date, { day: 'numeric' }) : '–'}</Text>
      </View>
    </View>
  );
}

export function JobCard({ job, onPress }: { job: ClientJob; onPress: () => void }) {
  const t = useCrmTheme();
  const done = job.status === 'COMPLETED';
  // Not finished, nothing booked, and its last visit was missed: show that date as Missed (not TBD).
  const missed = !done && !job.next_visit && !!job.last_missed;
  const st = missed ? statusInfo('MISSED') : statusInfo(job.status);
  const tone = TONES[STATUS_TONE[st.tone] || 'slate'];
  const dateValue = done ? job.completed_at || job.last_visit : missed ? job.last_missed : job.next_visit;
  const title = job.sub_service || serviceLabel(job.service_type);
  const when = done
    ? dateValue
      ? `on ${formatDate(dateValue, { day: 'numeric', month: 'short' })}`
      : ''
    : missed
    ? relativeDay(job.last_missed)
    : job.next_visit
    ? relativeDay(job.next_visit)
    : '';

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.card, { backgroundColor: t.surface, borderColor: t.isDark ? t.border : '#ECEEF3' }, !t.isDark && shadows.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${job.site_name || ''}, ${st.label} ${when}`}
    >
      <CalendarTile date={dateValue} color={tone.fg} />
      <View style={styles.flex1}>
        <Text style={[styles.overline, { color: t.textMuted }]} numberOfLines={1}>
          {serviceLabel(job.service_type).toUpperCase()}
        </Text>
        <Text style={[styles.title, { color: t.textPrimary }]} numberOfLines={2}>
          {title}
        </Text>
        <View style={styles.bottom}>
          {!!job.site_name && (
            <View style={styles.outlet}>
              <PinMark size={15} />
              <Text style={[styles.outletText, { color: t.textSecondary }]} numberOfLines={1}>
                {job.site_name}
              </Text>
            </View>
          )}
          <View style={[styles.pill, { backgroundColor: tone.bg }]}>
            <Text style={[styles.pillText, { color: tone.fg }]} numberOfLines={1}>
              {when ? `${st.label} · ${when}` : st.label}
            </Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

/**
 * One visit in the Jobs list's Upcoming / Missed filters: same card as a job, dated by the visit.
 * Tapping it opens the visit's job.
 */
export function VisitCard({ visit, onPress }: { visit: ClientVisit; onPress: () => void }) {
  const t = useCrmTheme();
  const missed = visit.status === 'MISSED';
  const label = missed ? 'Missed' : visit.status === 'SCHEDULED' ? 'Upcoming' : statusInfo(visit.status).label;
  const tone = TONES[missed ? 'red' : 'blue'];
  const title = visit.sub_service || serviceLabel(visit.service_type);
  const when = relativeDay(visit.scheduled_date);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.card, { backgroundColor: t.surface, borderColor: t.isDark ? t.border : '#ECEEF3' }, !t.isDark && shadows.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${visit.site_name || ''}, ${label} ${when}`}
    >
      <CalendarTile date={visit.scheduled_date} color={tone.fg} />
      <View style={styles.flex1}>
        <Text style={[styles.overline, { color: t.textMuted }]} numberOfLines={1}>
          {serviceLabel(visit.service_type).toUpperCase()}
        </Text>
        <Text style={[styles.title, { color: t.textPrimary }]} numberOfLines={2}>
          {title}
        </Text>
        <View style={styles.bottom}>
          {!!visit.site_name && (
            <View style={styles.outlet}>
              <PinMark size={15} />
              <Text style={[styles.outletText, { color: t.textSecondary }]} numberOfLines={1}>
                {visit.site_name}
              </Text>
            </View>
          )}
          <View style={[styles.pill, { backgroundColor: tone.bg }]}>
            <Text style={[styles.pillText, { color: tone.fg }]} numberOfLines={1}>
              {when ? `${label} · ${when}` : label}
            </Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

/** Loading placeholder in the card's shape. */
export function JobCardSkeleton() {
  const t = useCrmTheme();
  return (
    <View style={[styles.card, { backgroundColor: t.surface, borderColor: t.isDark ? t.border : '#ECEEF3' }]}>
      <SkeletonGroup style={styles.skeletonInner}>
        <Bone width={56} height={60} radius={14} />
        <View style={styles.flex1}>
          <Bone width="45%" height={9} />
          <Bone width="85%" height={15} style={styles.gap8} />
          <View style={[styles.bottom, styles.gap8]}>
            <Bone width={90} height={12} />
            <Bone width={120} height={24} radius={12} />
          </View>
        </View>
      </SkeletonGroup>
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  pressed: { opacity: 0.8 },
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginHorizontal: spacing.lg, borderRadius: 22, borderWidth: 1, padding: spacing.md },
  skeletonInner: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  cal: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  calBand: { alignItems: 'center', justifyContent: 'center' },
  calMonth: { fontSize: 10.5, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.8 },
  calBody: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  calDay: { fontWeight: '800' },
  overline: { ...typography.overline, fontSize: 10, letterSpacing: 0.7 },
  title: { ...typography.bodyMedium, fontSize: 15.5, lineHeight: 20, marginTop: 2 },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginTop: 8 },
  outlet: { flexDirection: 'row', alignItems: 'center', gap: 3, flexShrink: 1 },
  outletText: { ...typography.caption, fontSize: 12.5, flexShrink: 1 },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.pill, flexShrink: 0 },
  pillText: { fontSize: 11.5, fontWeight: '700' },
  gap8: { marginTop: 8 },
});
