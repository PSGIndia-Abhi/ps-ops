import React, { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useNavigation, type CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getUnreadNotificationCount } from '../../api/notifications';
import { useAuth } from '../../auth/AuthContext';
import {
  BellIcon,
  BriefcaseIcon,
  CalendarIcon,
  ClockIcon,
  CloseIcon,
  DocumentIcon,
  BuildingIcon,
  HomeIcon,
  PhoneIcon,
  PinIcon,
  SparkleIcon,
  SunIcon,
  TrophyIcon,
  UsersIcon,
} from '../../components/icons';
import { useLeads } from '../../crm/LeadsContext';
import type { ResidentialFilter } from '../ResidentialLeadList';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { ClipboardListIcon } from '../../crm/ui/crmIcons';
import { CrmEmptyState, CrmErrorBanner, } from '../../crm/ui/CrmScreen';
import { useAppSwitch } from '../../navigation/AppSwitchContext';
import { todayStr } from '../../tasks/format';
import { spacing } from '../../theme';
import * as api from '../api';
import { HomeBand, QuickAction, SectionTitle, TILE_OVERLAP, type QuickActionProps } from '../homeParts';
import { NewLeadFab } from '../NewLeadFab';
import type { LeadRootStackParamList, LeadTabParamList } from '../navigation';
import { countByGroup, type StageGroup } from '../stage';
import type { LeadTask } from '../types';
import { TeamVisitsTimeline } from '../TeamVisitsTimeline';
import { ShiftCard } from './FieldDayScreens';
import { LeadWash, useLoad, useMe } from '../ui';
import { FlameIcon, SnowIcon } from '../Temperature';
import { targetPercent } from '../TargetCard';
import { MyPulseCard, MyPulseSkeleton, PulseTabs, TeamPeopleRow, type PulseTab, type TeamPerson } from '../TeamHomeParts';
import { loadTeam } from './ReportScreens';
import { QuickRowSkeleton, TeamRowSkeleton } from '../skeletons';

const WHITE = '#FFFFFF';

/** [a, b, c, d] -> [[a, b, c], [d]] */
function chunk<T>(list: T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < list.length; i += size) rows.push(list.slice(i, i + size));
  return rows;
}

const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: t.background },
  flex1: { flex: 1 },
  tiles: { flexDirection: 'row' as const, gap: spacing.sm, paddingHorizontal: spacing.md, marginTop: -TILE_OVERLAP },
  body: { paddingHorizontal: spacing.md, paddingTop: spacing.lg, paddingBottom: spacing.xxl },
  section: { marginTop: spacing.lg },
  sectionWide: { marginTop: spacing.xxl },
  shift: { marginTop: spacing.md, marginBottom: spacing.xs },

  quickRowNext: { marginTop: spacing.sm },
  // Room under the shift card so the floating "+" never sits on it.
  bodyFab: { paddingBottom: 96 },
  quickRow: { flexDirection: 'row' as const, gap: spacing.sm },
  firstSection: { marginTop: 0 },
});

type HomeKind = 'commercial' | 'residential';
const HOME_KINDS: PulseTab<HomeKind>[] = [
  { value: 'commercial', label: 'Commercial', icon: BuildingIcon },
  { value: 'residential', label: 'Residential', icon: HomeIcon },
];

type HomeNav = CompositeNavigationProp<BottomTabNavigationProp<LeadTabParamList, 'Home'>, NativeStackNavigationProp<LeadRootStackParamList>>;

/** Shared: the header and the band's switch-app behaviour. */
function useHomeBasics() {
  const navigation = useNavigation<HomeNav>();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { canSwitch, openSwitcher } = useAppSwitch();
  const [actionError, setActionError] = useState<string | null>(null);
  const openProfile = () => navigation.navigate('More');
  const band = {
    name: user?.name ?? '',
    topInset: insets.top,
    onBell: () => navigation.navigate('LeadNotifications'),
    onProfile: canSwitch ? () => openSwitcher(openProfile) : openProfile,
    onLogo: canSwitch ? () => openSwitcher(openProfile) : undefined,
  };
  return { navigation, band, actionError, setActionError };
}

// ---------------------------------------------------------------------------
// Sales executive: my month on top, then the thumb-scan shift; visits are on My day
// ---------------------------------------------------------------------------

export function SalesExecHome() {
  const { navigation, band: baseBand, actionError } = useHomeBasics();
  const { styles, theme } = useCrmStyles(factory);
  const { myId, myIdNum } = useMe();
  const insets = useSafeAreaInsets();
  const { canSwitch, openSwitcher } = useAppSwitch();
  // No tab bar for the sales executive: the avatar opens More (profile, switch app, sign out) as a page.
  const openMore = () => navigation.navigate('LeadMore');
  const band = { ...baseBand, onProfile: canSwitch ? () => openSwitcher(openMore) : openMore, onLogo: canSwitch ? () => openSwitcher(openMore) : undefined };

  const loader = useCallback(async () => {
    const [leads, tasks, unread, targets] = await Promise.all([
      api.listLeads(),
      api.myTasksToday().catch(() => [] as LeadTask[]),
      getUnreadNotificationCount().catch(() => 0),
      api.listTargets().catch(() => [] as api.SalesTarget[]),
    ]);
    // This month's target and converted amount for the signed-in person (as on My performance).
    const mine = targets.find((t) => t.userId === myIdNum) ?? targets[0] ?? null;
    return { leads, tasks, unread, mine };
  }, [myIdNum]);
  const { data, error, refreshing, refresh, reload } = useLoad(loader, 'Could not load your leads.');
  // The target card and the Shift card come in together: each waits for the other to load.
  const [shiftLoaded, setShiftLoaded] = useState(false);
  const onShiftLoaded = useCallback(() => setShiftLoaded(true), []);
  const ready = (!!data || !!error) && shiftLoaded;

  const leads = useMemo(() => data?.leads ?? [], [data]);
  const counts = useMemo(() => countByGroup(leads), [leads]);
  // Pushed pages (with a back arrow), since there is no tab bar to come back by.
  const openGroup = (group: StageGroup) => navigation.navigate('LeadList', { group });
  const temps = useMemo(() => {
    const n = { HOT: 0, WARM: 0, COLD: 0 };
    for (const l of leads) if (l.temperature) n[l.temperature] += 1;
    return n;
  }, [leads]);
  const openTemp = (temperature: 'HOT' | 'WARM' | 'COLD') => navigation.navigate('LeadList', { temperature });

  // Commercial or Residential: the month card shows that kind's numbers (residential has no Hot / Warm / Cold).
  const [kind, setKind] = useState<HomeKind>('commercial');
  const kindTabs = <PulseTabs tabs={HOME_KINDS} value={kind} onChange={setKind} />;
  const { leads: homeLeads, refresh: refreshResidential } = useLeads();
  const resCounts = useMemo(() => {
    const n = { all: homeLeads.length, new: 0, contacted: 0, converted: 0, lost: 0, unpaid: 0 };
    for (const l of homeLeads) {
      n[l.leadStatus] += 1;
      if (l.paymentStatus !== 'paid' && l.leadStatus !== 'lost') n.unpaid += 1;
    }
    return n;
  }, [homeLeads]);
  const openResidential = (residentialFilter: ResidentialFilter) => navigation.navigate('LeadList', { kind: 'residential', residentialFilter });
  const shortcuts: QuickActionProps[] = [
    { icon: <CalendarIcon size={19} color={WHITE} />, label: 'Follow-ups', tone: 'accent', onPress: () => navigation.navigate('LeadFollowUpsList') },
    kind === 'residential'
      ? { icon: <ClipboardListIcon size={19} color={WHITE} />, label: 'All Leads', tone: 'info', count: resCounts.all, onPress: () => openResidential('all') }
      : { icon: <ClipboardListIcon size={19} color={WHITE} />, label: 'All Leads', tone: 'info', count: counts.all, onPress: () => openGroup('all') },
    { icon: <BellIcon size={19} color={WHITE} />, label: 'Reminders', tone: 'warning', onPress: () => navigation.navigate('LeadReminders') },
  ];

  return (
    <View style={styles.screen}>
      <LeadWash />
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              refresh();
              refreshResidential();
            }}
            tintColor={theme.primary}
            colors={[theme.primary]}
          />
        }
      >
        {/* A light header with my month in it, so the blue Shift card below stands out; the card opens My performance. */}
        <HomeBand {...band} role="Sales" alerts={data?.unread ?? 0} greeting={null} light>
          {data && ready && kind === 'residential' ? (
            <MyPulseCard
              tabs={kindTabs}
              month={data.mine?.month}
              achieved={data.mine?.residentialAchieved ?? 0}
              target={data.mine?.residentialTarget ?? 0}
              onPress={() => navigation.navigate('LeadPerformance', { kind: 'residential' })}
              stats={[
                { value: resCounts.new, label: 'New', icon: SparkleIcon, tint: '#2563EB', onPress: () => openResidential('new') },
                { value: resCounts.contacted, label: 'Contacted', icon: PhoneIcon, tint: '#D97706', onPress: () => openResidential('contacted') },
                { value: resCounts.converted, label: 'Converted', icon: TrophyIcon, tint: '#16A34A', onPress: () => openResidential('converted') },
              ]}
              moreStats={[
                { value: resCounts.lost, label: 'Lost', icon: CloseIcon, tint: '#64748B', onPress: () => openResidential('lost') },
                { value: resCounts.unpaid, label: 'Payment due', icon: ClockIcon, tint: '#DC2626', onPress: () => openResidential('unpaid') },
                { value: resCounts.all, label: 'All', icon: HomeIcon, tint: '#7C3AED', onPress: () => openResidential('all') },
              ]}
            />
          ) : data && ready ? (
            <MyPulseCard
              tabs={kindTabs}
              month={data.mine?.month}
              achieved={data.mine?.achieved ?? 0}
              target={data.mine?.target ?? 0}
              onPress={() => navigation.navigate('LeadPerformance')}
              stats={[
                { value: temps.HOT, label: 'Hot', icon: FlameIcon, tint: '#DC2626', onPress: () => openTemp('HOT') },
                { value: temps.WARM, label: 'Warm', icon: SunIcon, tint: '#D97706', onPress: () => openTemp('WARM') },
                { value: temps.COLD, label: 'Cold', icon: SnowIcon, tint: '#0284C7', onPress: () => openTemp('COLD') },
              ]}
              moreStats={[
                { value: counts.won, label: 'Won', icon: TrophyIcon, tint: '#16A34A', onPress: () => openGroup('won') },
                { value: counts.closed, label: 'Lost', icon: CloseIcon, tint: '#64748B', onPress: () => openGroup('closed') },
                { value: counts.quoted, label: counts.quoted === 1 ? 'Quote' : 'Quotes', icon: DocumentIcon, tint: '#7C3AED', onPress: () => openGroup('quoted') },
              ]}
            />
          ) : (
            <MyPulseSkeleton twoRows />
          )}
        </HomeBand>

        <View style={[styles.body, styles.bodyFab]}>
          <CrmErrorBanner message={error} onRetry={reload} />
          <CrmErrorBanner message={actionError} />

          {/* The shortcuts (icons only, no card behind them), three to a row, then the thumb-scan shift. */}
          {ready ? (
            chunk(shortcuts, 3).map((row, i) => (
              <View key={i} style={[styles.quickRow, i > 0 && styles.quickRowNext]}>
                {row.map((a) => (
                  <QuickAction key={a.label} plain {...a} />
                ))}
                {/* Keep a short last row's icons in the same columns as the row above. */}
                {Array.from({ length: 3 - row.length }, (_, k) => (
                  <View key={`pad${k}`} style={styles.flex1} />
                ))}
              </View>
            ))
          ) : (
            <>
              <QuickRowSkeleton />
              <View style={styles.quickRowNext}>
                <QuickRowSkeleton />
              </View>
            </>
          )}

          {/* Field day: the thumb-scan Start / End Shift. ("My day" link hidden for now - not required;
              put showMyDayLink back to show it again.) */}
          <View style={styles.shift}>
            <ShiftCard holdSkeleton={!ready} onLoaded={onShiftLoaded} />
          </View>
        </View>
      </ScrollView>

      {/* New lead: one red floating button, always in reach - they can drag it where they like. */}
      {/* Commercial or residential: picked in the form's Segment (Residential, or a business type). */}
      <NewLeadFab userId={myId} bottom={insets.bottom + spacing.lg} onPress={() => navigation.navigate('LeadNew')} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Sales manager: what needs a decision, and how the team's day is going
// ---------------------------------------------------------------------------

export function SalesManagerHome() {
  const { navigation, band, actionError } = useHomeBasics();
  const { styles, theme } = useCrmStyles(factory);
  const { myIdNum } = useMe();
  const { user } = useAuth();
  // The Managing Director keeps their own title; everyone else (the Personal Assistant included,
  // whose role is shown as "Sales Manager") reads "Sales Manager".
  const role = user?.role === 'Managing Director' ? user.role : 'Sales Manager';

  const loader = useCallback(async () => {
    const [leads, visits, team, targets, unread] = await Promise.all([
      api.listLeads(),
      api.teamVisits(todayStr()).catch(() => [] as api.TeamVisit[]),
      loadTeam(myIdNum),
      api.listTargets().catch(() => [] as api.SalesTarget[]),
      getUnreadNotificationCount().catch(() => 0),
    ]);
    // The team as on the Team report: the sales team, plus anyone whose target this viewer sets
    // (the Personal Assistant, for the Managing Director).
    const listed = new Set(team.map((p) => Number(p.id)));
    for (const t of targets) {
      if (t.canSet && t.userId !== myIdNum && !listed.has(t.userId)) {
        team.push({ id: t.userId, name: t.name, role: t.role });
        listed.add(t.userId);
      }
    }
    const todays = visits.filter((v) => v.status !== 'CANCELLED');
    const byId = new Map(targets.map((t) => [t.userId, t]));
    const pct = (t: api.SalesTarget | null) => (t?.target ? targetPercent(t) ?? 0 : -1);
    const people = team
      .map((p) => ({
        id: Number(p.id),
        name: p.name,
        role: p.role,
        target: byId.get(Number(p.id)) ?? null,
        visitsToday: todays.filter((v) => String(v.salesEmployeeId) === String(p.id)).length,
      }))
      // Ranked by the amount they converted this month; equal amounts by % of target, then by name.
      .sort((a, b) => (b.target?.achieved ?? 0) - (a.target?.achieved ?? 0) || pct(b.target) - pct(a.target) || a.name.localeCompare(b.name));
    let place = 0;
    // A medal only for someone who has converted something this month.
    const ranked: TeamPerson[] = people.map((p) => ({ ...p, rank: (p.target?.achieved ?? 0) > 0 ? (place += 1) : null }));
    const summary = {
      month: targets[0]?.month,
      target: people.reduce((s, p) => s + (p.target?.target ?? 0), 0),
      achieved: people.reduce((s, p) => s + (p.target?.achieved ?? 0), 0),
      converted: people.reduce((s, p) => s + (p.target?.converted ?? 0), 0),
      visitsToday: todays.length,
    };
    const members = people.map((p) => ({ id: p.id, name: p.name }));
    return { leads, visits: todays, people: ranked, summary, members, unread };
  }, [myIdNum]);
  const { data, loading, refreshing, error, refresh, reload } = useLoad(loader, 'Could not load your team.');

  const leads = useMemo(() => data?.leads ?? [], [data]);
  const counts = useMemo(() => countByGroup(leads), [leads]);
  const openGroup = (group: StageGroup) => navigation.navigate('Leads', { group, at: Date.now() });
  const openVisits = () => navigation.navigate('LeadTeamVisits');

  return (
    <View style={styles.screen}>
      <LeadWash />
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.primary} colors={[theme.primary]} progressViewOffset={40} />}
      >
        {/* As on the sales executive's home: a light header with the team's month in it (the same
            numbers as Team performance; the card opens it). */}
        <HomeBand {...band} role={role} alerts={data?.unread ?? 0} greeting={null} light>
          {data ? (
            <MyPulseCard
              heading="Team target"
              plainStats
              month={data.summary.month}
              achieved={data.summary.achieved}
              target={data.summary.target}
              onPress={() => navigation.navigate('LeadPerformance', { team: data.members, name: 'All team' })}
              stats={[
                { value: data.summary.converted, label: 'won', icon: TrophyIcon, tint: '#D97706', onPress: () => openGroup('won') },
                { value: data.people.length, label: data.people.length === 1 ? 'person' : 'people', icon: UsersIcon, tint: '#4F46E5', onPress: () => navigation.navigate('LeadTeam') },
                { value: data.summary.visitsToday, label: data.summary.visitsToday === 1 ? 'visit' : 'visits', icon: PinIcon, tint: '#DB2777', onPress: openVisits },
              ]}
            />
          ) : (
            <MyPulseSkeleton />
          )}
        </HomeBand>

        <View style={styles.body}>
          <CrmErrorBanner message={error} onRetry={reload} />
          <CrmErrorBanner message={actionError} />

          {/* Each person's progress - opens their performance */}
          <View style={styles.firstSection}>
            <SectionTitle title="My team" icon="leads" onViewAll={() => navigation.navigate('LeadTeam')} />
            {loading && !data ? (
              <TeamRowSkeleton />
            ) : data && data.people.length > 0 ? (
              <TeamPeopleRow people={data.people} onOpen={(p) => navigation.navigate('LeadPerformance', { employeeId: p.id, name: p.name })} />
            ) : (
              !!data && <CrmEmptyState title="No team members" subtitle="People who work leads will be listed here." />
            )}
          </View>

          {/* Today's team visits at a glance */}
          <View style={styles.sectionWide}>
            <SectionTitle title="Team visits today" icon="visits" />
            <TeamVisitsTimeline visits={data ? data.visits : null} onPress={openVisits} />
          </View>

          <View style={styles.section}>
            <SectionTitle title="Quick Actions" icon="actions" />
            <View style={styles.quickRow}>
              <QuickAction icon={<PinIcon size={19} color={WHITE} />} label="Team visits" tone="accent" onPress={openVisits} />
              <QuickAction icon={<DocumentIcon size={19} color={WHITE} />} label="Quoted" tone="info" count={counts.quoted} onPress={() => openGroup('quoted')} />
              <QuickAction icon={<UsersIcon size={19} color={WHITE} />} label="Team" tone="success" onPress={() => navigation.navigate('LeadTeam')} />
              <QuickAction icon={<BriefcaseIcon size={19} color={WHITE} />} label="All Leads" tone="warning" count={counts.all} onPress={() => openGroup('all')} />
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
