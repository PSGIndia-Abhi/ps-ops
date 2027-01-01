import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Banner } from '../../components/Banner';
import { Skeleton } from '../../components/Skeleton';
import { PinIcon } from '../../components/icons';
import * as supervisorApi from '../../api/supervisor';
import { leaveInboxCount } from '../../api/leaves';
import { HERO_COLORS, HERO_OVERLAP, ShiftDock, ShiftHero } from './ShiftHero';
import {
  ApprovalsColorIcon,
  ComplaintsColorIcon,
  LeaveColorIcon,
  ServiceCardsColorIcon,
  ShiftsColorIcon,
  VisitsMapColorIcon,
} from './ColorIcons';
import { TodayVisitsCard, VISITS_PREVIEW } from './TodayVisitsCard';
import { useSupervisorShift } from './useSupervisorShift';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api';
import { countVisits, istToday, visitsToday } from '../../utils/supervisorVisits';
import { VisitsSummaryCard } from './VisitsSummaryCard';
import { colors, palette, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList, SupervisorTabParamList } from '../../navigation/types';

type Nav = NativeStackNavigationProp<AuthenticatedStackParamList & SupervisorTabParamList>;

const ICON = 36;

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
      <Text style={styles.tileLabel} numberOfLines={2} maxFontSizeMultiplier={1.1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function SupervisorDashboardScreen() {
  const navigation = useNavigation<Nav>();
  const { user } = useAuth();

  // The supervisor's own site visits of the last 30 days (the technicians' jobs are on Team).
  const [visits, setVisits] = useState<supervisorApi.SiteVisit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      setVisits(await supervisorApi.listSiteVisits({ from: istToday(Date.now() - 29 * 86_400_000) }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  // The shift (reads itself again whenever Home is shown).
  const shiftState = useSupervisorShift();
  const { shift } = shiftState;

  // The shift started or ended while Home is open: the visits are read again.
  const shiftId = shift === undefined ? undefined : shift?.id ?? null;
  const shownShiftId = useRef(shiftId);
  useEffect(() => {
    if (shownShiftId.current !== undefined && shiftId !== shownShiftId.current) load();
    shownShiftId.current = shiftId;
  }, [shiftId, load]);

  // Visits, Approvals, Service cards and Leave requests: refreshed whenever Home is shown again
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
      load();
      loadWork();
    }, [load, loadWork]),
  );

  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  // Scrolled down: a strip in the hero's colour stays behind the (white) status bar icons.
  const [scrolled, setScrolled] = useState(false);

  const today = visits && visitsToday(visits);
  const openVisits = () => navigation.navigate('MySiteVisits');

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
          <VisitsSummaryCard counts={visits && countVisits(visits)} onOpen={openVisits} />
          {!!error && <Banner message={error} variant="error" />}
          <View style={styles.tiles}>
            <Tile label="Approvals" count={approvalCount} bg={palette.accentBg} onPress={() => navigation.navigate('Approvals')}>
              <ApprovalsColorIcon size={ICON} />
            </Tile>
            <Tile label="Service cards" count={cardCount} bg={palette.warningBg} onPress={() => navigation.navigate('TeamCards')}>
              <ServiceCardsColorIcon size={ICON} />
            </Tile>
            <Tile label="My visits" bg={palette.infoBg} onPress={openVisits}>
              <VisitsMapColorIcon size={ICON} />
            </Tile>
            <Tile label="Leave requests" count={leaveCount} bg={palette.successBg} onPress={() => navigation.navigate('LeaveRequests')}>
              <LeaveColorIcon size={ICON} />
            </Tile>
            <Tile label="Complaints" bg={palette.dangerBg} onPress={() => navigation.navigate('Complaints')}>
              <ComplaintsColorIcon size={ICON} />
            </Tile>
            <Tile label="My shifts" bg={palette.primary100} onPress={() => navigation.navigate('MyShifts')}>
              <ShiftsColorIcon size={ICON} />
            </Tile>
          </View>

          {/* My visits today */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>My visits today</Text>
            {!!today && today.length > VISITS_PREVIEW && (
              <Text style={styles.viewAll} onPress={openVisits} accessibilityRole="button">
                View all ({today.length}) →
              </Text>
            )}
          </View>
          {!today && !error ? (
            <Skeleton height={130} radius={16} style={styles.skeletonGap} />
          ) : !today ? null : today.length === 0 ? (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <PinIcon size={20} color={colors.textMuted} />
              </View>
              <View style={styles.flexText}>
                <Text style={styles.emptyTitle}>No visits yet today</Text>
                <Text style={styles.emptyText}>Sites you visit today show here.</Text>
              </View>
            </View>
          ) : (
            <TodayVisitsCard
              visits={today}
              onOpen={(v) => navigation.navigate(v.status === 'OPEN' ? 'SiteVisit' : 'SiteVisitDetail', { visitId: v.id })}
            />
          )}
        </View>
      </ScrollView>
      <ShiftDock state={shiftState} onOpenVisit={(visitId) => navigation.navigate('SiteVisit', { visitId })} />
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
  // Three in a line.
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', rowGap: spacing.sm, marginTop: spacing.xs, marginBottom: spacing.sm },
  tile: { width: '33.33%', alignItems: 'center' },
  tileIcon: { width: 56, height: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { fontSize: 12, lineHeight: 16, color: colors.textSecondary, marginTop: 6, textAlign: 'center' },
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
  // One low row, so the page stays short above the fingerprint.
  empty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  emptyIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceAlt },
  flexText: { flex: 1 },
  emptyTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  emptyText: { ...typography.caption, color: colors.textMuted },
  skeletonGap: {
    marginBottom: spacing.xl,
  },
});
