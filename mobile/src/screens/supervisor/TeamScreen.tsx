import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useIsFocused, useNavigation, type NavigationProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState } from '../../components/EmptyState';
import { Banner } from '../../components/Banner';
import { Skeleton } from '../../components/Skeleton';
import { AlertCircleIcon, CalendarIcon, UsersIcon } from '../../components/icons';
import { GradientFill } from '../../leads/ui';
import { jobsApi, teamsApi, ApiError } from '../../api';
import { listTeamFeedback, type TeamFeedback } from '../../api/technicianFeedback';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, palette, radii, shadows, spacing, typography } from '../../theme';
import type { Job } from '../../types/job';
import type { TeamMember } from '../../types/team';
import { countJobs, jobsOfTechnicians, type JobCounts } from '../../utils/supervisorJobs';
import { averageLabel, ratingsLabel } from '../technicianFeedback/feedbackFormat';
import { istDate } from './supervisorShared';
import { JobsSummaryCard } from './JobsSummaryCard';
import { HERO_COLORS, HERO_OVERLAP } from './ShiftHero';

const AVATARS = [
  { bg: palette.primary100, fg: palette.primary700 },
  { bg: palette.accentBg, fg: palette.accent700 },
  { bg: '#FCE7F3', fg: '#BE185D' },
  { bg: palette.infoBg, fg: palette.info700 },
  { bg: palette.warningBg, fg: palette.warning700 },
];

/** Done, in progress, pending - and cancelled when there are some, so they always add up to the total. */
function statusParts(counts: JobCounts) {
  const parts: { label: string; value: number; color: string }[] = [
    { label: 'done', value: counts.completed, color: palette.success600 },
    { label: 'in progress', value: counts.inProgress, color: palette.primary600 },
    { label: 'pending', value: counts.notStarted, color: palette.warning600 },
  ];
  const cancelled = counts.all - counts.completed - counts.inProgress - counts.notStarted;
  if (cancelled > 0) parts.push({ label: 'cancelled', value: cancelled, color: palette.ink400 });
  return parts;
}

/** One bar split by status. The numbers are always written next to it, so it is hidden from screen readers. */
function JobsBar({ counts }: { counts: JobCounts }) {
  const parts = statusParts(counts).filter((part) => part.value > 0);
  return (
    <View style={styles.bar} importantForAccessibility="no-hide-descendants">
      {parts.map((part) => (
        <View key={part.label} style={[styles.barPart, { flex: part.value, backgroundColor: part.color }]} />
      ))}
    </View>
  );
}

function StatusChip({ label, value, dot }: { label: string; value: number | null; dot: string }) {
  return (
    <View style={styles.chip}>
      <View style={[styles.dot, { backgroundColor: dot }]} />
      <Text style={styles.chipText}>
        {value ?? '–'} {label}
      </Text>
    </View>
  );
}

function CountBox({
  label,
  value,
  bg,
  strong,
  text,
  children,
}: {
  label: string;
  value: number | null;
  bg: string;
  strong: string;
  text: string;
  children: React.ReactNode;
}) {
  return (
    <View style={[styles.box, { backgroundColor: bg }]} accessible accessibilityLabel={`${label}, ${value ?? 'not loaded'}`}>
      <View style={[styles.boxIcon, { backgroundColor: strong }]}>{children}</View>
      <View style={styles.flexOne}>
        <Text style={[styles.boxValue, { color: text }]}>{value ?? '–'}</Text>
        <Text style={styles.small}>{label}</Text>
      </View>
    </View>
  );
}

function TechnicianCard({
  member,
  index,
  counts,
  active,
  feedback,
  onFeedback,
}: {
  member: TeamMember;
  index: number;
  counts: JobCounts | null;
  /** null = unknown */
  active: boolean | null;
  /** The supervisor's own feedback on this technician; undefined = unknown */
  feedback?: TeamFeedback;
  onFeedback: () => void;
}) {
  const avatar = AVATARS[index % AVATARS.length];
  return (
    <View style={styles.techCard}>
      <View style={styles.techHead}>
        <View style={[styles.avatar, { backgroundColor: avatar.bg }]}>
          <Text style={[styles.avatarText, { color: avatar.fg }]}>{member.name.charAt(0).toUpperCase()}</Text>
          {active !== null && <View style={[styles.avatarDot, { backgroundColor: active ? colors.success : palette.ink400 }]} />}
        </View>
        <View style={styles.flexOne}>
          <Text style={styles.techName} numberOfLines={1}>
            {member.name}
          </Text>
          <Text style={styles.small} numberOfLines={1}>
            {!counts ? 'Technician' : counts.all === 0 ? 'No jobs yet' : `${counts.completed} of ${counts.all} ${counts.all === 1 ? 'job' : 'jobs'} done`}
          </Text>
        </View>
        {active !== null && (
          <View style={[styles.pill, active && styles.pillOn]}>
            <Text style={[styles.pillText, active && styles.pillTextOn]}>{active ? 'Active' : 'Not active'}</Text>
          </View>
        )}
      </View>
      {!!counts && counts.all > 0 && (
        <>
          <JobsBar counts={counts} />
          <View style={styles.techCounts}>
            {statusParts(counts).map((part) => (
              <View key={part.label} style={styles.legend}>
                <View style={[styles.dot, { backgroundColor: part.color }]} />
                <Text style={styles.small}>
                  <Text style={styles.strong}>{part.value}</Text> {part.label}
                </Text>
              </View>
            ))}
          </View>
        </>
      )}
      <View style={styles.feedback}>
        <Text style={[styles.small, styles.flexOne]} numberOfLines={3}>
          {!feedback ? '' : feedback.average === null ? 'No feedback yet' : (
            <>
              Feedback <Text style={styles.strong}>{averageLabel(feedback.average)}</Text>
              {`\n${ratingsLabel(feedback.count)}, last ${istDate(feedback.last_at)}`}
            </>
          )}
        </Text>
        <Pressable
          style={({ pressed }) => [styles.feedbackButton, pressed && styles.pressed]}
          onPress={onFeedback}
          accessibilityRole="button"
          accessibilityLabel={`Give feedback to ${member.name}`}
        >
          <Text style={styles.feedbackButtonText}>Give feedback</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * The whole team first (who is active, its jobs by status, today, overdue), then each technician.
 * Active = on shift now.
 */
export function TeamScreen() {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const navigation = useNavigation<NavigationProp<AuthenticatedStackParamList>>();
  const [team, setTeam] = useState<TeamMember[] | null>(null);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [onShift, setOnShift] = useState<Set<string> | null>(null); // null = unknown
  const [feedback, setFeedback] = useState<TeamFeedback[] | null>(null); // null = unknown
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Scrolled down: a strip in the header's colour stays behind the (white) status bar icons.
  const [scrolled, setScrolled] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    // Each part on its own: without the jobs or the shifts, the team itself still shows.
    const [members, allJobs, shifts] = await Promise.allSettled([
      teamsApi.listMyTeam(),
      jobsApi.listJobs(),
      teamsApi.getShiftStatusByTechnician(),
    ]);
    if (members.status === 'fulfilled') setTeam(members.value);
    setJobs(allJobs.status === 'fulfilled' ? allJobs.value : null);
    setOnShift(shifts.status === 'fulfilled' ? new Set(shifts.value.online.map((t) => String(t.technician_id))) : null);
    const failed = members.status === 'rejected' ? members : allJobs.status === 'rejected' ? allJobs : null;
    if (failed) setError(failed.reason instanceof ApiError ? failed.reason.message : 'Something went wrong. Please try again.');
    setRefreshing(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Read again whenever Team is shown, so feedback just given is counted.
  const loadFeedback = useCallback(() => {
    listTeamFeedback().then(setFeedback).catch(() => setFeedback(null));
  }, []);
  useFocusEffect(loadFeedback);

  const counts = team && jobs ? countJobs(jobsOfTechnicians(jobs, team.map((m) => m.id))) : null;
  const activeCount = team && onShift ? team.filter((m) => onShift.has(String(m.id))).length : null;
  const [from, to] = HERO_COLORS.off;

  return (
    <View style={styles.screen}>
      {isFocused && <StatusBar barStyle="light-content" />}
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > 8)}
        onMomentumScrollEnd={(e) => setScrolled(e.nativeEvent.contentOffset.y > 8)}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            progressViewOffset={insets.top}
            onRefresh={() => {
              load(true);
              loadFeedback();
            }}
          />
        }
      >
        <View style={[styles.hero, { paddingTop: insets.top + spacing.md }]}>
          <GradientFill from={from} to={to} />
          <View style={styles.bubble} pointerEvents="none" />
          <Text style={styles.title} accessibilityRole="header">
            My team
          </Text>
          <View style={styles.chips}>
            <StatusChip label="Active" value={activeCount} dot="#4ADE80" />
            <StatusChip label="Not active" value={team && activeCount !== null ? team.length - activeCount : null} dot="#CBD5E1" />
          </View>
        </View>

        <View style={styles.sheet}>
          {team === null && !error ? (
            <>
              <Skeleton height={156} radius={24} style={styles.gap} />
              <Skeleton height={70} radius={18} style={styles.gap} />
              <Skeleton height={118} radius={18} style={styles.gap} />
            </>
          ) : team === null ? (
            <Banner message={error ?? ''} variant="error" />
          ) : team.length === 0 ? (
            <View style={styles.summary}>
              <EmptyState
                icon={<UsersIcon size={32} color={colors.textMuted} />}
                title="No technicians assigned"
                subtitle="Technicians assigned to you will appear here."
              />
            </View>
          ) : (
            <>
              <JobsSummaryCard counts={counts} label="Team jobs" />
              {!!error && <Banner message={error} variant="error" />}

              <View style={styles.boxes}>
                <CountBox label="Today" value={counts?.today ?? null} bg={palette.primary100} strong={palette.primary600} text={palette.primary700}>
                  <CalendarIcon size={22} color={palette.white} />
                </CountBox>
                <CountBox label="Overdue" value={counts?.overdue ?? null} bg={palette.dangerBg} strong={palette.danger600} text={palette.danger700}>
                  <AlertCircleIcon size={22} color={palette.white} />
                </CountBox>
              </View>

              <Text style={styles.sectionTitle}>Technicians ({team.length})</Text>
              {team.map((member, index) => (
                <TechnicianCard
                  key={member.id}
                  member={member}
                  index={index}
                  counts={jobs && countJobs(jobsOfTechnicians(jobs, [member.id]))}
                  active={onShift && onShift.has(String(member.id))}
                  feedback={feedback?.find((f) => f.id === String(member.id))}
                  onFeedback={() => navigation.navigate('TechnicianFeedback', { technicianId: String(member.id), name: member.name })}
                />
              ))}
            </>
          )}
        </View>
      </ScrollView>
      {scrolled && <View style={[styles.strip, { height: insets.top, backgroundColor: from }]} />}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1 },
  flexOne: { flex: 1 },
  gap: { marginBottom: spacing.sm },
  strip: { position: 'absolute', top: 0, left: 0, right: 0 },
  hero: { paddingHorizontal: spacing.lg, paddingBottom: HERO_OVERLAP + spacing.md, overflow: 'hidden' },
  bubble: {
    position: 'absolute',
    top: -80,
    right: -90,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  title: { ...typography.title, color: palette.white },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.sm },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  chipText: { ...typography.captionMedium, color: palette.white },
  dot: { width: 9, height: 9, borderRadius: 5 },
  sheet: { flexGrow: 1, marginTop: -HERO_OVERLAP, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  summary: { backgroundColor: colors.surface, borderRadius: 24, padding: spacing.md, marginBottom: spacing.sm, ...shadows.raised },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  small: { fontSize: 13, lineHeight: 18, color: colors.textSecondary },
  strong: { fontWeight: '700', color: colors.textPrimary },
  bar: { flexDirection: 'row', gap: 3, height: 8, borderRadius: 4, overflow: 'hidden' },
  barPart: { borderRadius: 3 },
  boxes: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.lg },
  box: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: 18, padding: spacing.sm },
  boxIcon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  boxValue: { fontSize: 22, lineHeight: 27, fontWeight: '800' },
  sectionTitle: {
    ...typography.captionMedium,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: spacing.sm,
  },
  techCard: { backgroundColor: colors.surface, borderRadius: 18, padding: spacing.md, marginBottom: spacing.sm, ...shadows.card },
  techHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 17, fontWeight: '700' },
  avatarDot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2.5,
    borderColor: colors.surface,
  },
  techName: { ...typography.bodyMedium, color: colors.textPrimary },
  techCounts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.sm, rowGap: 2, marginTop: spacing.xs },
  pill: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 5, backgroundColor: palette.ink100 },
  pillOn: { backgroundColor: palette.successBg },
  pillText: { ...typography.captionMedium, color: colors.textSecondary },
  feedback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  feedbackButton: {
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.primarySoftBg,
  },
  feedbackButtonText: { ...typography.captionMedium, color: colors.primaryPressed },
  pressed: { opacity: 0.8 },
  pillTextOn: { color: palette.success700 },
});
