import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState } from '../../components/EmptyState';
import { Banner } from '../../components/Banner';
import { Skeleton } from '../../components/Skeleton';
import { BriefcaseIcon } from '../../components/icons';
import * as supervisorApi from '../../api/supervisor';
import { leaveInboxCount } from '../../api/leaves';
import { BatteryNotice, HERO_COLORS, HERO_OVERLAP, ShiftDock, ShiftHero } from './ShiftHero';
import {
  ApprovalsColorIcon,
  LeaveColorIcon,
  ServiceCardsColorIcon,
  VisitsMapColorIcon,
} from './ColorIcons';
import { SCHEDULE_PREVIEW, TodayScheduleCard } from './TodayScheduleCard';
import { useSupervisorShift } from './useSupervisorShift';
import { useAuth } from '../../auth/AuthContext';
import { jobsApi, ApiError } from '../../api';
import { countJobs, JOB_FILTERS, ownJobs, type JobCounts } from '../../utils/supervisorJobs';
import { JobsSummaryCard } from './JobsSummaryCard';
import { colors, palette, spacing, typography } from '../../theme';
import type { Job } from '../../types/job';
import type { AuthenticatedStackParamList, JobsListFilter, SupervisorTabParamList } from '../../navigation/types';

type Nav = NativeStackNavigationProp<AuthenticatedStackParamList & SupervisorTabParamList>;

/** A coloured shortcut with a red number when something is waiting. */
function Tile({
  label,
  count,
  bg,
  onPress,
  children,
}: {
  label: string;
  count?: number | null;
  bg: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={count ? `${label}, ${count}` : label}
    >
      <View style={[styles.tileIcon, { backgroundColor: bg }]}>
        {children}
        {!!count && (
          <View style={styles.tileBadge}>
            <Text style={styles.tileBadgeText}>{count > 99 ? '99+' : count}</Text>
          </View>
        )}
      </View>
      <Text style={styles.tileLabel} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function SupervisorDashboardScreen() {
  const navigation = useNavigation<Nav>();
  const { user } = useAuth();
  const userId = user?.id;

  const [counts, setCounts] = useState<JobCounts | null>(null);
  const [today, setToday] = useState<Job[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const jobs = ownJobs(await jobsApi.listJobs(), userId);
      setCounts(countJobs(jobs));
      setToday(jobs.filter(JOB_FILTERS.today));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  // The shift (reads itself again whenever Home is shown).
  const shiftState = useSupervisorShift();
  const { shift } = shiftState;

  // Approvals, Service cards and Leave requests: refreshed whenever Home is shown again
  // (after approving on another screen). Each one on its own - a failure hides
  // only its count.
  const [approvalCount, setApprovalCount] = useState<number | null>(null);
  const [cardCount, setCardCount] = useState<number | null>(null);
  const [leaveCount, setLeaveCount] = useState<number | null>(null);
  const loadWork = useCallback(() => {
    leaveInboxCount().then(setLeaveCount).catch(() => setLeaveCount(null));
    supervisorApi.listApprovals().then((v) => setApprovalCount(v.length)).catch(() => setApprovalCount(null));
    supervisorApi.teamCardCount().then(setCardCount).catch(() => setCardCount(null));
  }, []);
  useFocusEffect(
    useCallback(() => {
      loadWork();
    }, [loadWork]),
  );

  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  // Scrolled down: a strip in the hero's colour stays behind the (white) status bar icons.
  const [scrolled, setScrolled] = useState(false);

  const openJobs = (filter: JobsListFilter) => navigation.navigate('Jobs', { filter });

  return (
    <View style={styles.flex}>
      {isFocused && <StatusBar barStyle="light-content" />}
      <ScrollView
        style={styles.scroll}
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
              loadWork();
              shiftState.reload();
            }}
          />
        }
      >
        <ShiftHero
          state={shiftState}
          userName={user?.name ?? ''}
          onProfilePress={() => navigation.navigate('Profile')}
          onNotificationsPress={() => navigation.navigate('Notifications')}
        />

        <View style={styles.sheet}>
          <JobsSummaryCard counts={counts} onOpen={openJobs} />
          {!!error && <Banner message={error} variant="error" />}
          <BatteryNotice state={shiftState} />
          <View style={styles.tiles}>
            <Tile label="Approvals" count={approvalCount} bg={palette.accentBg} onPress={() => navigation.navigate('Approvals')}>
              <ApprovalsColorIcon />
            </Tile>
            <Tile label="Service cards" count={cardCount} bg={palette.warningBg} onPress={() => navigation.navigate('TeamCards')}>
              <ServiceCardsColorIcon />
            </Tile>
            <Tile label="My visits" bg={palette.infoBg} onPress={() => navigation.navigate('MySiteVisits')}>
              <VisitsMapColorIcon />
            </Tile>
            <Tile label="Leave requests" count={leaveCount} bg={palette.successBg} onPress={() => navigation.navigate('LeaveRequests')}>
              <LeaveColorIcon />
            </Tile>
          </View>

          {/* Today's schedule */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Today's schedule</Text>
            {!!today && today.length > SCHEDULE_PREVIEW && (
              <Text style={styles.viewAll} onPress={() => openJobs('today')} accessibilityRole="button">
                View all ({today.length}) →
              </Text>
            )}
          </View>
          {!today && !error ? (
            <Skeleton height={130} radius={16} style={styles.skeletonGap} />
          ) : !today ? null : today.length === 0 ? (
            <EmptyState
              icon={<BriefcaseIcon size={28} color={colors.textMuted} />}
              title="No jobs scheduled today"
              subtitle="You're all caught up for today."
            />
          ) : (
            <TodayScheduleCard jobs={today} onOpen={(job) => navigation.navigate('JobDetail', { jobId: job.id })} />
          )}
        </View>
      </ScrollView>
      <ShiftDock state={shiftState} />
      {scrolled && <View style={[styles.strip, { height: insets.top, backgroundColor: HERO_COLORS[shift ? 'on' : 'off'][0] }]} />}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: { flexGrow: 1 },
  scroll: { flex: 1 },
  strip: { position: 'absolute', top: 0, left: 0, right: 0 },
  sheet: { flexGrow: 1, marginTop: -HERO_OVERLAP, padding: spacing.lg, paddingTop: 0 },
  pressed: { opacity: 0.85 },
  tiles: { flexDirection: 'row', marginVertical: spacing.md },
  tile: { flex: 1, alignItems: 'center' },
  tileIcon: { width: 62, height: 62, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { fontSize: 12, lineHeight: 16, color: colors.textSecondary, marginTop: 6 },
  tileBadge: {
    position: 'absolute',
    top: -5,
    right: -6,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: palette.danger600,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileBadgeText: { fontSize: 11, fontWeight: '700', color: palette.white },
  sectionTitle: {
    ...typography.captionMedium,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: spacing.sm,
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
});
