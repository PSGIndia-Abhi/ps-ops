import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { AppHeader } from '../../components/AppHeader';
import { StatCard } from '../../components/StatCard';
import { QuickAction } from '../../components/QuickAction';
import { ProgressBar } from '../../components/ProgressBar';
import { ScheduleRow } from '../../components/ScheduleRow';
import { EmptyState } from '../../components/EmptyState';
import { Banner } from '../../components/Banner';
import { Skeleton } from '../../components/Skeleton';
import {
  AlertTriangleIcon,
  BriefcaseIcon,
  CheckCircleIcon,
  ClockIcon,
  DocumentIcon,
  PinIcon,
  UsersIcon,
} from '../../components/icons';
import * as supervisorApi from '../../api/supervisor';
import type { SiteVisit } from '../../api/supervisor';
import { durationLabel, istTime } from './supervisorShared';
import { useAuth } from '../../auth/AuthContext';
import { roleLabel, useUserRole } from '../../auth/role';
import { dashboardApi, jobsApi, teamsApi, ApiError } from '../../api';
import { formatTime, getGreeting } from '../../utils/date';
import { summarizeTodaysOperations, type TodaysOperationsSummary } from '../../utils/todaysOperations';
import { summaryFromJobs } from '../../utils/summaryFromJobs';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { DashboardSummary } from '../../types/dashboard';
import type { TeamMember } from '../../types/team';
import type { AuthenticatedStackParamList, SupervisorTabParamList } from '../../navigation/types';

type Nav = NativeStackNavigationProp<AuthenticatedStackParamList & SupervisorTabParamList>;

export function SupervisorDashboardScreen() {
  const navigation = useNavigation<Nav>();
  const { user } = useAuth();
  const role = useUserRole();

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [today, setToday] = useState<TodaysOperationsSummary | null>(null);
  const [team, setTeam] = useState<TeamMember[] | null>(null);
  const [onShiftCount, setOnShiftCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const [jobs, teamData] = await Promise.all([jobsApi.listJobs(), teamsApi.listMyTeam()]);
      // The summary endpoint needs VIEW_ANALYTICS, which the supervisor role
      // does not have. When it is refused, build the same cards from the job
      // list instead of failing the whole screen.
      let summaryData: DashboardSummary;
      try {
        summaryData = await dashboardApi.fetchDashboardSummary();
      } catch (summaryErr) {
        if (summaryErr instanceof ApiError && summaryErr.status === 403) {
          summaryData = summaryFromJobs(jobs);
        } else {
          throw summaryErr;
        }
      }
      setSummary(summaryData);
      setToday(summarizeTodaysOperations(jobs));
      setTeam(teamData);

      // Shift status is a nice-to-have overlay on the roster, not core to it -
      // a failure here shouldn't block the rest of the dashboard.
      try {
        const shifts = await teamsApi.getShiftStatusByTechnician();
        const onlineIds = new Set(shifts.online.map((t) => String(t.technician_id)));
        setOnShiftCount(teamData.filter((m) => onlineIds.has(String(m.id))).length);
      } catch {
        setOnShiftCount(null);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Approvals, Service cards and the open site visit: refreshed whenever Home is shown again
  // (after approving or punching out on another screen). Each one on its own - a failure hides
  // only its count.
  const [approvalCount, setApprovalCount] = useState<number | null>(null);
  const [cardCount, setCardCount] = useState<number | null>(null);
  const [openVisit, setOpenVisit] = useState<SiteVisit | null | undefined>(undefined);
  const loadWork = useCallback(() => {
    supervisorApi.listApprovals().then((v) => setApprovalCount(v.length)).catch(() => setApprovalCount(null));
    supervisorApi.teamCardCount().then(setCardCount).catch(() => setCardCount(null));
    supervisorApi.currentSiteVisit().then(setOpenVisit).catch(() => setOpenVisit(null));
  }, []);
  useFocusEffect(
    useCallback(() => {
      loadWork();
    }, [loadWork]),
  );

  const overdue = summary?.calendar.overdue ?? 0;
  const pendingWork = summary?.status.created ?? 0;
  const showNeedsAttention = !!summary && (overdue > 0 || pendingWork > 0);

  const scheduleJobs = [...(today?.jobs ?? [])].sort((a, b) => {
    const timeA = new Date(a.next_visit_date ?? a.dueDate ?? 0).getTime();
    const timeB = new Date(b.next_visit_date ?? b.dueDate ?? 0).getTime();
    return timeA - timeB;
  });
  const nextJobId = scheduleJobs.find((j) => j.status !== 'COMPLETED')?.id;

  return (
    <View style={styles.flex}>
      <AppHeader
        userName={user?.name ?? ''}
        roleLabel={role ? roleLabel(role) : ''}
        onProfilePress={() => navigation.navigate('Profile')}
        onNotificationsPress={() => navigation.navigate('Notifications')}
      />
      <ScreenContainer onRefresh={() => { load(true); loadWork(); }} refreshing={refreshing}>
        <Text style={styles.greeting}>
          {getGreeting()}, {firstName(user?.name)}
        </Text>
        <Text style={styles.subtitle}>Here's how your team is doing today.</Text>

        {!!error && <Banner message={error} variant="error" />}

        {/* Supervisor work: approvals, service cards, site visit */}
        <Pressable
          style={[styles.visitCard, openVisit ? styles.visitCardOpen : null]}
          onPress={() => (openVisit ? navigation.navigate('SiteVisit', { visitId: openVisit.id }) : navigation.navigate('SiteVisitStart'))}
          accessibilityRole="button"
        >
          <View style={styles.workIcon}>
            <PinIcon size={20} color={openVisit ? colors.success : colors.primary} />
          </View>
          <View style={styles.workBody}>
            {openVisit ? (
              <>
                <Text style={styles.workTitle}>Site visit in progress</Text>
                <Text style={styles.workMeta} numberOfLines={1}>
                  {openVisit.site_name || openVisit.company_name} · since {istTime(openVisit.punch_in_at)} ({durationLabel(openVisit.punch_in_at)})
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.workTitle}>Start site visit</Text>
                <Text style={styles.workMeta}>Punch in at a site; your location is saved every 15 minutes</Text>
              </>
            )}
          </View>
          <Text style={styles.workAction}>{openVisit ? 'Punch out' : 'Punch in'}</Text>
        </Pressable>
        <View style={styles.workRow}>
          <Pressable style={styles.workTile} onPress={() => navigation.navigate('Approvals')} accessibilityRole="button">
            <CheckCircleIcon size={18} color={colors.primary} />
            <Text style={styles.workCount}>{approvalCount ?? '–'}</Text>
            <Text style={styles.workLabel}>Approvals</Text>
          </Pressable>
          <Pressable style={styles.workTile} onPress={() => navigation.navigate('TeamCards')} accessibilityRole="button">
            <DocumentIcon size={18} color={colors.primary} />
            <Text style={styles.workCount}>{cardCount ?? '–'}</Text>
            <Text style={styles.workLabel}>Service cards</Text>
          </Pressable>
        </View>
        <Text style={styles.myVisitsLink} onPress={() => navigation.navigate('MySiteVisits')}>
          My site visits →
        </Text>

        {/* Today's team workload */}
        <View style={styles.heroCard}>
          <View style={styles.heroTop}>
            <View>
              <Text style={styles.heroValue}>{today ? today.total : '–'}</Text>
              <Text style={styles.heroLabel}>Jobs today</Text>
            </View>
            <View style={styles.heroPercentWrap}>
              <Text style={styles.heroPercent}>{today ? `${today.percentComplete}%` : '–'}</Text>
              <Text style={styles.heroPercentLabel}>progress</Text>
            </View>
          </View>
          <ProgressBar percent={today?.percentComplete ?? 0} />
          {!!today && today.total > 0 && (
            <Text style={styles.heroBreakdown}>
              {today.completed} Completed · {today.inProgress} In progress · {today.pending} Pending
            </Text>
          )}
        </View>

        <View style={styles.statGrid}>
          <View style={styles.statRow}>
            <StatCard
              label="My jobs"
              value={summary?.total ?? 0}
              isLoading={!summary}
              icon={<BriefcaseIcon size={16} color={colors.primary} />}
              accentColor={colors.primary}
              onPress={() => navigation.navigate('Jobs', { filter: 'all' })}
            />
            <StatCard
              label="In progress"
              value={summary?.status.inProgress ?? 0}
              isLoading={!summary}
              icon={<ClockIcon size={16} color={colors.info} />}
              accentColor={colors.info}
              onPress={() => navigation.navigate('Jobs', { filter: 'inProgress' })}
            />
          </View>
          <View style={styles.statRow}>
            <StatCard
              label="Completed"
              value={summary?.status.completed ?? 0}
              isLoading={!summary}
              icon={<CheckCircleIcon size={16} color={colors.success} />}
              accentColor={colors.success}
              onPress={() => navigation.navigate('Jobs', { filter: 'completed' })}
            />
            <StatCard
              label="Overdue"
              value={overdue}
              isLoading={!summary}
              icon={<AlertTriangleIcon size={16} color={colors.danger} />}
              accentColor={colors.danger}
              onPress={() => navigation.navigate('Jobs', { filter: 'overdue' })}
            />
          </View>
        </View>

        {showNeedsAttention && (
          <>
            <Text style={styles.sectionTitle}>Needs attention</Text>
            <View style={styles.attentionRow}>
              {overdue > 0 && (
                <Pressable
                  style={[styles.attentionCard, { backgroundColor: colors.dangerBg }]}
                  onPress={() => navigation.navigate('Jobs', { filter: 'overdue' })}
                >
                  <Text style={[styles.attentionValue, { color: colors.dangerText }]}>{overdue}</Text>
                  <Text style={[styles.attentionLabel, { color: colors.dangerText }]}>Overdue jobs</Text>
                </Pressable>
              )}
              {pendingWork > 0 && (
                <Pressable
                  style={[styles.attentionCard, { backgroundColor: colors.warningBg }]}
                  onPress={() => navigation.navigate('Jobs', { filter: 'created' })}
                >
                  <Text style={[styles.attentionValue, { color: colors.warningText }]}>{pendingWork}</Text>
                  <Text style={[styles.attentionLabel, { color: colors.warningText }]}>Pending work</Text>
                </Pressable>
              )}
            </View>
          </>
        )}

        {/* Technician availability */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Team snapshot</Text>
          <Text style={styles.viewAll} onPress={() => navigation.navigate('Team')}>
            View all →
          </Text>
        </View>
        {!team && !error ? (
          <Skeleton height={72} radius={16} style={styles.skeletonGap} />
        ) : !team ? null : team.length === 0 ? (
          <EmptyState
            icon={<UsersIcon size={28} color={colors.textMuted} />}
            title="No technicians assigned"
            subtitle="Technicians assigned to you will appear here."
          />
        ) : (
          <View style={styles.snapshotCard}>
            <Text style={styles.snapshotTotal}>
              {team.length} {team.length === 1 ? 'Technician' : 'Technicians'}
            </Text>
            <View style={styles.snapshotRow}>
              <View style={styles.snapshotItem}>
                <View style={[styles.snapshotDot, { backgroundColor: colors.success }]} />
                <Text style={styles.snapshotText}>
                  {onShiftCount ?? '–'} On shift
                </Text>
              </View>
              <View style={styles.snapshotItem}>
                <View style={[styles.snapshotDot, { backgroundColor: colors.textMuted }]} />
                <Text style={styles.snapshotText}>
                  {onShiftCount !== null ? team.length - onShiftCount : '–'} Off shift
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* Today's schedule */}
        <Text style={[styles.sectionTitle, styles.sectionTitleSpaced]}>Today's schedule</Text>
        {today === null && !error ? (
          <Skeleton height={130} radius={16} style={styles.skeletonGap} />
        ) : scheduleJobs.length === 0 ? (
          <EmptyState
            icon={<BriefcaseIcon size={28} color={colors.textMuted} />}
            title="No jobs scheduled today"
            subtitle="You're all caught up for today."
          />
        ) : (
          <View style={styles.scheduleCard}>
            {scheduleJobs.map((job, index) => (
              <ScheduleRow
                key={job.id}
                time={formatTime(job.next_visit_date ?? job.dueDate)}
                site={job.companyname ?? job.site ?? job.title}
                jobType={job.title}
                technicianName={job.team[0]?.name}
                status={job.status}
                isNext={job.id === nextJobId}
                isLast={index === scheduleJobs.length - 1}
                onPress={() => navigation.navigate('JobDetail', { jobId: job.id })}
              />
            ))}
          </View>
        )}

        {/* Quick access */}
        <Text style={[styles.sectionTitle, styles.sectionTitleSpaced]}>Quick access</Text>
        <View style={styles.quickActionRow}>
          <QuickAction
            label="Jobs"
            icon={<BriefcaseIcon size={20} color={colors.primary} />}
            onPress={() => navigation.navigate('Jobs')}
          />
          <QuickAction
            label="Team"
            icon={<UsersIcon size={20} color={colors.primary} />}
            onPress={() => navigation.navigate('Team')}
          />
        </View>
      </ScreenContainer>
    </View>
  );
}

function firstName(name: string | undefined): string {
  if (!name) return 'there';
  return name.trim().split(/\s+/)[0];
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: colors.background,
  },
  greeting: {
    ...typography.title,
    color: colors.textPrimary,
  },
  subtitle: {
    ...typography.body,
    color: colors.textMuted,
    marginTop: 2,
    marginBottom: spacing.lg,
  },
  visitCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
    minHeight: 72,
    ...shadows.card,
  },
  visitCardOpen: {
    borderColor: colors.success,
    backgroundColor: colors.successBg,
  },
  workIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  workBody: { flex: 1 },
  workTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  workMeta: { ...typography.caption, color: colors.textMuted, marginTop: 1 },
  workAction: { ...typography.captionMedium, color: colors.primary },
  workRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.xs },
  workTile: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    minHeight: 88,
    ...shadows.card,
  },
  workCount: { ...typography.title, color: colors.textPrimary, marginTop: spacing.xs },
  workLabel: { ...typography.caption, color: colors.textMuted },
  myVisitsLink: {
    ...typography.captionMedium,
    color: colors.primary,
    alignSelf: 'flex-end',
    paddingVertical: spacing.xs,
    marginBottom: spacing.md,
  },
  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.xl,
    ...shadows.card,
  },
  heroTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    marginBottom: spacing.md,
  },
  heroValue: {
    ...typography.display,
    color: colors.textPrimary,
  },
  heroLabel: {
    ...typography.body,
    color: colors.textMuted,
  },
  heroPercentWrap: {
    alignItems: 'flex-end',
  },
  heroPercent: {
    ...typography.title,
    color: colors.primary,
  },
  heroPercentLabel: {
    ...typography.caption,
    color: colors.textMuted,
  },
  heroBreakdown: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  sectionTitle: {
    ...typography.captionMedium,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: spacing.sm,
  },
  sectionTitleSpaced: {
    marginTop: spacing.lg,
  },
  statGrid: {
    gap: spacing.sm,
    marginBottom: spacing.xl,
  },
  statRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  attentionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.xl,
  },
  attentionCard: {
    flex: 1,
    borderRadius: radii.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  attentionValue: {
    ...typography.title,
  },
  attentionLabel: {
    ...typography.captionMedium,
    marginTop: 2,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  viewAll: {
    ...typography.captionMedium,
    color: colors.primary,
    marginBottom: spacing.sm,
  },
  skeletonGap: {
    marginBottom: spacing.xl,
  },
  snapshotCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.xl,
    ...shadows.card,
  },
  snapshotTotal: {
    ...typography.subtitle,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  snapshotRow: {
    flexDirection: 'row',
    gap: spacing.lg,
  },
  snapshotItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  snapshotDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  snapshotText: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  scheduleCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.xl,
    ...shadows.card,
  },
  quickActionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
});
