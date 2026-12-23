import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, type NavigationProp, type RouteProp } from '@react-navigation/native';
import { AlertTriangleIcon, CalendarIcon, ChevronLeftIcon, InboxIcon, MenuIcon, PersonIcon, PlayIcon, SunIcon, UsersIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmEmptyState, CrmErrorBanner, CrmSkeleton } from '../../crm/ui/CrmScreen';
import { radii, spacing, typography } from '../../theme';
import { addDays, byNewest, fmtDateShort, isActive, isOverdue, LIST_MODES, parseDate, toDateStr, todayStr, type ListMode } from '../format';
import type { TaskStackParamList, TaskTabParamList } from '../navigation';
import { useTasks } from '../TasksContext';
import { useBackToHome } from '../useBackToHome';
import { NotStartedSeries } from '../ui/NotStartedSeries';
import { TaskRow, inputStyle } from '../ui/parts';
import { ActionSheet, DateSheet, PeopleSheet } from '../ui/sheets';
import { ScopeSwitch } from './TaskHomeScreen';
import { DateFilterSheet, type DatePreset, type DateRange } from '../ui/DateFilterSheet';
import { LeadWash } from '../../leads/ui';
import { SeriesSheet } from '../ui/SeriesSheet';
import { CheckIcon, ClipboardIcon, FlagIcon, RepeatIcon, SearchIcon, SwapIcon } from '../ui/taskIcons';
import type { TeamMember, WorkTask } from '../types';

const CHIP_ORDER: ListMode[] = ['all', 'today', 'overdue', 'my', 'upcoming', 'team', 'completed'];
const EXTRA_MODES: ListMode[] = ['progress', 'high', 'delegated'];
// The fixed filter row for each part. The row never changes when a chip is tapped - only the list does.
const MY_PART: ListMode[] = ['my', 'today', 'overdue', 'upcoming', 'progress', 'high', 'completed'];
const TEAM_PART: ListMode[] = ['team', 'today', 'overdue', 'upcoming', 'progress', 'high', 'completed'];
// Date views: "mine" or "my team's" depending on the part they are in.
// Tomorrow is reached from Notifications' "Due tomorrow" only.
const DATE_MODES: ListMode[] = ['today', 'overdue', 'upcoming', 'tomorrow'];
// Quick Action views (from Home). Scoped to My or Team like the date views.
const QUICK_MODES: ListMode[] = ['progress', 'high', 'completed', 'recurring'];
const TEAM_LABEL: Partial<Record<ListMode, string>> = { today: 'Team Today', overdue: 'Team Overdue', upcoming: 'Team Upcoming' };
// "View all" on Home opens just My Tasks or Team Tasks - a single list, no switch (see `focused` below).
const FOCUSED_LABEL: Partial<Record<ListMode, string>> = { my: 'My Tasks', team: 'Team Tasks' };
// The date/status part of today/overdue/upcoming, without LIST_MODES' own
// "assigned to me" baked in (today has it, overdue/upcoming don't) - lets the
// same three dates be scoped to either "mine" or "my team's" below.
function dateOnlyMatch(m: ListMode, t: WorkTask): boolean {
  if (m === 'today') return t.due_date === todayStr() && t.status !== 'CANCELLED';
  if (m === 'overdue') return isOverdue(t);
  if (m === 'upcoming') return t.status === 'OPEN' && !!t.due_date && !isOverdue(t);
  if (m === 'tomorrow') return isActive(t) && t.due_date === addDays(todayStr(), 1);
  return false;
}
// "My Tasks" itself isn't a date filter - dateOnlyMatch doesn't know it, so fall back to its own LIST_MODES definition.
const myRelatedMatch = (m: ListMode, t: WorkTask, me: number) =>
  m === 'my' ? LIST_MODES.my.match(t, me) : t.assigned_to === me && dateOnlyMatch(m, t);
// Same proxy for "my team" the generic Team chip already uses: anyone visible who isn't me.
const teamRelatedMatch = (m: ListMode, t: WorkTask, me: number) =>
  m === 'team' ? LIST_MODES.team.match(t, me) : t.assigned_to !== me && dateOnlyMatch(m, t);

/** The quick ranges in the date sheet, worked out from today each time. */
const DATE_PRESETS: DatePreset[] = [
  { key: 'today', label: 'Today', make: () => ({ key: 'today', from: todayStr(), to: todayStr(), label: 'today' }) },
  { key: 'tomorrow', label: 'Tomorrow', make: () => ({ key: 'tomorrow', from: addDays(todayStr(), 1), to: addDays(todayStr(), 1), label: 'tomorrow' }) },
  {
    key: 'week',
    label: 'This week',
    make: () => {
      const t = todayStr();
      const mon = addDays(t, -((parseDate(t).getDay() + 6) % 7));
      return { key: 'week', from: mon, to: addDays(mon, 6), label: 'this week' };
    },
  },
  { key: 'next7', label: 'Next 7 days', make: () => ({ key: 'next7', from: todayStr(), to: addDays(todayStr(), 6), label: 'in the next 7 days' }) },
  {
    key: 'month',
    label: 'This month',
    make: () => {
      const t = todayStr();
      const d = parseDate(t);
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return { key: 'month', from: `${t.slice(0, 8)}01`, to: `${t.slice(0, 8)}${String(last).padStart(2, '0')}`, label: 'this month' };
    },
  },
  { key: 'last30', label: 'Last 30 days', make: () => ({ key: 'last30', from: addDays(todayStr(), -29), to: todayStr(), label: 'in the last 30 days' }) },
];

/** The "All team" row in the team member picker. */
const ALL_TEAM = 0;

type DelegatedSub = 'all' | 'overdue' | 'progress' | 'completed';
const DELEGATED_SUBS: [DelegatedSub, string][] = [
  ['all', 'All'],
  ['overdue', 'Overdue'],
  ['progress', 'In Progress'],
  ['completed', 'Completed'],
];
/** Tasks I created for someone else - "Assigned by Me", regardless of their status. */
const isMyDelegated = (t: WorkTask, me: number) => t.created_by === me && t.assigned_to !== me;
function delegatedSubMatch(sub: DelegatedSub, t: WorkTask, me: number): boolean {
  if (!isMyDelegated(t, me)) return false;
  if (sub === 'overdue') return isOverdue(t);
  if (sub === 'progress') return t.status === 'IN_PROGRESS' || t.status === 'PAUSED';
  if (sub === 'completed') return t.status === 'COMPLETED';
  return true;
}

type IconComp = (p: { size?: number; color?: string }) => React.ReactElement;

/** Icon + colour for each view in the "Show" sheet. */
function modeLook(m: ListMode, t: CrmTheme): { Icon: IconComp; color: string; bg: string } {
  switch (m) {
    case 'today':
      return { Icon: SunIcon, color: t.warningText, bg: t.warningBg };
    case 'overdue':
      return { Icon: AlertTriangleIcon, color: t.dangerText, bg: t.dangerBg };
    case 'my':
      return { Icon: PersonIcon, color: t.primary, bg: t.primarySoftBg };
    case 'upcoming':
      return { Icon: CalendarIcon, color: t.info, bg: t.infoBg };
    case 'team':
      return { Icon: UsersIcon, color: t.primary, bg: t.primarySoftBg };
    case 'completed':
      return { Icon: CheckIcon, color: t.successText, bg: t.successBg };
    case 'progress':
      return { Icon: PlayIcon, color: t.accentText, bg: t.accentBg };
    case 'high':
      return { Icon: FlagIcon, color: t.dangerText, bg: t.dangerBg };
    case 'delegated':
      return { Icon: SwapIcon, color: t.primary, bg: t.primarySoftBg };
    case 'recurring':
      return { Icon: RepeatIcon, color: t.accentText, bg: t.accentBg };
    default:
      return { Icon: ClipboardIcon, color: t.primary, bg: t.primarySoftBg };
  }
}

const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: t.background },
  safe: { flex: 1 },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  title: { ...typography.title, color: t.textPrimary, marginBottom: spacing.md },
  titleRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginBottom: spacing.md },
  titleInRow: { flex: 1, marginBottom: 0 },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, alignItems: 'center' as const, justifyContent: 'center' as const },
  backPressed: { opacity: 0.7 },
  searchRow: { flexDirection: 'row' as const, gap: spacing.sm, marginBottom: spacing.md },
  search: { ...inputStyle(t), flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.xs, paddingVertical: 0 },
  searchInput: { flex: 1, ...typography.body, color: t.textPrimary, minHeight: 48 },
  filterBtn: {
    width: 50,
    height: 50,
    borderRadius: radii.md,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  chips: { gap: spacing.xs, paddingBottom: spacing.md },
  chipsRow: { flexDirection: 'row' as const, gap: spacing.xs, paddingBottom: spacing.md },
  chip: { borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, backgroundColor: t.surfaceAlt },
  chipOn: { backgroundColor: t.primary },
  chipDanger: { backgroundColor: t.dangerBg },
  chipText: { ...typography.captionMedium, fontSize: 14, color: t.textSecondary },
  chipTextOn: { color: t.textOnPrimary },
  chipTextDanger: { color: t.dangerText },
  scopeBar: { marginTop: 0, marginBottom: spacing.md },
  filterBtnOn: { backgroundColor: t.primary, borderColor: t.primary },
  rangeRow: { flexDirection: 'row' as const, marginTop: -4, marginBottom: spacing.sm },
  rangeChip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, paddingLeft: 12, paddingRight: 6, height: 32, borderRadius: radii.pill, backgroundColor: t.primarySoftBg },
  rangeText: { ...typography.captionMedium, fontWeight: '700' as const, color: t.primary },
  rangeClear: { width: 22, height: 22, borderRadius: 11, backgroundColor: t.surface, alignItems: 'center' as const, justifyContent: 'center' as const },
  rangeClearText: { fontSize: 11, fontWeight: '800' as const, color: t.primary },
  scopeTrack: { flexDirection: 'row' as const, backgroundColor: t.surfaceAlt, borderRadius: radii.pill, padding: 4, marginBottom: spacing.md },
  scopeSeg: { flex: 1, paddingVertical: spacing.xs, borderRadius: radii.pill, alignItems: 'center' as const },
  scopeSegOn: { backgroundColor: t.surface, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  scopeText: { ...typography.captionMedium, color: t.textSecondary },
  scopeTextOn: { color: t.primary, fontWeight: '700' as const },
  skeleton: { marginBottom: spacing.sm },
  member: {
    ...inputStyle(t),
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    paddingVertical: 0,
    minHeight: 50,
    marginBottom: spacing.sm,
  },
  memberLabel: { ...typography.caption, color: t.textMuted },
  memberName: { ...typography.bodyMedium, color: t.textPrimary, flex: 1 },
  memberClear: { ...typography.captionMedium, color: t.primary, paddingHorizontal: spacing.xs },
  caret: { ...typography.body, color: t.textMuted },
  note: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    backgroundColor: t.primarySoftBg,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    marginBottom: spacing.md,
  },
  noteText: { ...typography.caption, color: t.primary },
  noteLink: { ...typography.captionMedium, color: t.primary },
});

/** My Tasks / My Team - list + search, with the same filter views as the web sidebar. */
export function TaskListScreen() {
  const navigation = useNavigation<NavigationProp<TaskStackParamList>>();
  const route = useRoute<RouteProp<TaskTabParamList, 'Tasks'>>();
  const { styles, theme } = useCrmStyles(factory);
  const { tasks, viewer, ready, refreshing, refresh, error } = useTasks();
  const goHome = useBackToHome();
  const [mode, setMode] = useState<ListMode>(route.params?.mode ?? 'my');
  const [q, setQ] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [openSeries, setOpenSeries] = useState<{ id: string; allowManage: boolean } | null>(null);
  const [delegatedSub, setDelegatedSub] = useState<DelegatedSub>('all');
  // Whether the date and Quick Action views mean "mine" or "my team's". Set by
  // the My/Team switch, by Home's team tiles, and by the chips in each part.
  const [teamScoped, setTeamScoped] = useState(!!route.params?.teamScoped);
  // Set when arriving from Home's "View all": shows only My Tasks or Team Tasks, with no switch.
  const [focused, setFocused] = useState(!!route.params?.focused);
  // From Notifications' "Needs attention": only tasks still open (no completed ones). Cleared by any filter change.
  const [activeOnly, setActiveOnly] = useState(!!route.params?.activeOnly);
  // My Team: one team member's tasks only (null = everyone).
  const [member, setMember] = useState<number | null>(null);
  const [memberOpen, setMemberOpen] = useState(false);

  const hasTeam = viewer.team.length > 0 || viewer.isAdmin;
  // Which part is showing: the mode decides it for My/Team, otherwise the teamScoped flag does.
  const partTeam = mode === 'team' || (mode !== 'my' && teamScoped);
  const inPart = MY_PART.includes(mode) || TEAM_PART.includes(mode);
  // Every part view and the Quick Action views (Recurring, Assigned by Me) show the filter row.
  const showRow = inPart || mode === 'recurring' || mode === 'delegated' || mode === 'tomorrow';
  const showSwitch = hasTeam && inPart && !focused;
  // The row's chips: the fixed set for this part, plus the current mode first if it isn't in that set (Recurring).
  const rowChips: ListMode[] = inPart ? (partTeam ? TEAM_PART : MY_PART) : [mode, ...MY_PART];

  // Every way of picking a mode goes through this, so teamScoped never leaks
  // from one part into the other.
  const selectMode = (m: ListMode, team = partTeam) => {
    setMode(m);
    setTeamScoped(team);
    setFocused(false);
    setActiveOnly(false);
  };
  // The My Tasks / My Team switch keeps the current filter (Overdue stays Overdue, and so on).
  const switchPart = (team: boolean) => {
    setMode(mode === 'my' || mode === 'team' ? (team ? 'team' : 'my') : mode);
    setTeamScoped(team);
    setFocused(false);
    setActiveOnly(false);
  };

  // Keep the selected chip in view: arriving from Home or the filter sheet scrolls
  // the chip row to it instead of leaving it off-screen at the end of the row.
  const chipScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const chipX = useRef<Record<string, number>>({});
  const scrollToChip = useCallback((m: string, animated = true) => {
    const x = chipX.current[m];
    if (x !== undefined) chipScroll.current?.scrollTo({ x: Math.max(0, x - spacing.lg), animated });
  }, []);
  useEffect(() => {
    scrollToChip(mode);
  }, [mode, partTeam, scrollToChip]);

  // Drill-downs from Home (stat tiles, Quick Actions, "View all") pick the view.
  // Insights' Team workload pre-fills the search; the Tasks tab resets both.
  // Keyed on the whole params object so a repeat tap (same values) still applies.
  useEffect(() => {
    if (route.params?.mode) setMode(route.params.mode);
    if (route.params?.q !== undefined) setQ(route.params.q);
    if (route.params?.mode) setTeamScoped(!!route.params.teamScoped);
    if (route.params?.mode) setFocused(!!route.params.focused);
    if (route.params?.mode) setActiveOnly(!!route.params.activeOnly);
    if (route.params?.mode === 'delegated') setDelegatedSub('all');
    // Home's monthly overview opens with its month as the date range; any other drill-down clears it.
    if (route.params?.mode) setRange(route.params.range ?? null);
  }, [route.params]);

  // The Quick Actions views (In Progress, High Priority...) live in the filter
  // sheet, and get a chip of their own only while one of them is selected.
  const allModes = useMemo(
    () => [...CHIP_ORDER, ...EXTRA_MODES].filter((m) => (m !== 'team' && m !== 'delegated') || hasTeam),
    [hasTeam],
  );
  const modes = useMemo(() => {
    const base = CHIP_ORDER.filter((m) => m !== 'team' || hasTeam);
    return base.includes(mode) ? base : [base[0], mode, ...base.slice(1)];
  }, [hasTeam, mode]);

  // The date filter: tasks due within the picked range (null = any date).
  const [range, setRange] = useState<DateRange | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [pickDay, setPickDay] = useState(false);
  // Completed tasks count by the day they were finished; everything else by its due date.
  const inRange = useCallback(
    (x: WorkTask, m?: ListMode) => {
      if (!range) return true;
      const day = m === 'completed' && x.completed_at ? toDateStr(new Date(x.completed_at)) : x.due_date;
      return !!day && day >= range.from && day <= range.to;
    },
    [range],
  );

  const counts = useMemo(
    () => Object.fromEntries(allModes.map((m) => [m, tasks.filter((x) => LIST_MODES[m].match(x, viewer.id) && inRange(x, m)).length])) as Record<ListMode, number>,
    [tasks, viewer.id, allModes, inRange],
  );

  /** Whether a task belongs to the view `m`, within the current part (My or Team). */
  const baseMatch = useCallback(
    (m: ListMode, x: WorkTask): boolean => {
      const me = viewer.id;
      if (m === 'delegated') return delegatedSubMatch(delegatedSub, x, me);
      if (DATE_MODES.includes(m)) return partTeam ? teamRelatedMatch(m, x, me) : myRelatedMatch(m, x, me);
      if (QUICK_MODES.includes(m) && hasTeam) return LIST_MODES[m].match(x, me) && (partTeam ? x.assigned_to !== me : x.assigned_to === me);
      return LIST_MODES[m].match(x, me);
    },
    [viewer.id, delegatedSub, partTeam, hasTeam],
  );
  // The picked team member (My Team only) and "open only" narrow every view - the list and the chip counts alike.
  const memberOn = partTeam && member !== null;
  const matchFor = useCallback(
    (m: ListMode, x: WorkTask): boolean => baseMatch(m, x) && (!memberOn || x.assigned_to === member) && (!activeOnly || isActive(x)) && inRange(x, m),
    [baseMatch, memberOn, member, activeOnly, inRange],
  );

  // Everyone whose tasks I can see besides me (my team, and for an admin everyone), with their open / late counts.
  const members = useMemo(() => {
    const byId = new Map<number, { name: string; open: number; late: number }>();
    for (const m of viewer.team) if (m.id !== viewer.id) byId.set(m.id, { name: m.name, open: 0, late: 0 });
    for (const x of tasks) {
      if (x.assigned_to == null || x.assigned_to === viewer.id) continue;
      const row = byId.get(x.assigned_to) ?? { name: x.assigned_to_name || `User ${x.assigned_to}`, open: 0, late: 0 };
      if (isActive(x)) row.open += 1;
      if (isOverdue(x)) row.late += 1;
      byId.set(x.assigned_to, row);
    }
    return [...byId.entries()].map(([id, r]) => ({ id, ...r })).sort((a, b) => a.name.localeCompare(b.name));
  }, [tasks, viewer.team, viewer.id]);
  const memberName = members.find((m) => m.id === member)?.name ?? '';
  const memberChoices: TeamMember[] = [
    { id: ALL_TEAM, name: 'All team', designation: `${members.reduce((n, m) => n + m.open, 0)} open` },
    ...members.map((m) => ({ id: m.id, name: m.name, designation: `${m.open} open${m.late ? ` · ${m.late} late` : ''}` })),
  ];
  // Chip counts. "Assigned by Me" always counts all of them, whatever sub-filter is picked.
  const countFor = (m: ListMode) => tasks.filter((x) => (m === 'delegated' ? LIST_MODES.delegated.match(x, viewer.id) : matchFor(m, x))).length;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = tasks
      .filter((x) => matchFor(mode, x))
      .filter(
        (x) =>
          !needle ||
          x.title.toLowerCase().includes(needle) ||
          (x.assigned_to_name || '').toLowerCase().includes(needle) ||
          (x.task_type || '').toLowerCase().includes(needle),
      );
    return mode === 'completed' ? list.sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || '')) : list.sort(byNewest);
  }, [tasks, mode, q, matchFor]);

  const title =
    focused && (mode === 'my' || mode === 'team')
      ? FOCUSED_LABEL[mode]
      : showRow && mode !== 'my' && mode !== 'team'
        ? (partTeam && TEAM_LABEL[mode]) || LIST_MODES[mode].label
        : 'Tasks';

  return (
    // A soft blue-to-rose wash behind the page (as on the Leads screens), the content on top.
    <View style={styles.screen}>
    <LeadWash />
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <FlatList
        data={ready ? shown : []}
        keyExtractor={(x) => x.id}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing && ready} onRefresh={refresh} tintColor={theme.primary} colors={[theme.primary]} />}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View>
            <View style={styles.titleRow}>
              <Pressable
                onPress={goHome}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Back to Home"
                style={({ pressed }) => [styles.backBtn, pressed && styles.backPressed]}
              >
                <ChevronLeftIcon size={20} color={theme.textPrimary} />
              </Pressable>
              <Text style={[styles.title, styles.titleInRow]} numberOfLines={1}>
                {title}
              </Text>
            </View>
            {showSwitch && <ScopeSwitch value={partTeam ? 'team' : 'my'} onChange={(v) => switchPart(v === 'team')} style={styles.scopeBar} />}
            {partTeam && showSwitch && (
              <Pressable onPress={() => setMemberOpen(true)} style={styles.member} accessibilityRole="button" accessibilityLabel="Filter by team member">
                <UsersIcon size={18} color={theme.textMuted} />
                <Text style={styles.memberLabel}>Team member:</Text>
                <Text style={styles.memberName} numberOfLines={1}>
                  {memberOn ? memberName : 'All'}
                </Text>
                {memberOn ? (
                  <Pressable onPress={() => setMember(null)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Show the whole team">
                    <Text style={styles.memberClear}>Clear</Text>
                  </Pressable>
                ) : (
                  <Text style={styles.caret}>▾</Text>
                )}
              </Pressable>
            )}
            {activeOnly && (
              <View style={styles.note}>
                <Text style={styles.noteText}>Open tasks only</Text>
                <Pressable onPress={() => setActiveOnly(false)} hitSlop={8} accessibilityRole="button">
                  <Text style={styles.noteLink}>Show all</Text>
                </Pressable>
              </View>
            )}
            <View style={styles.searchRow}>
              <View style={styles.search}>
                <SearchIcon size={18} color={theme.textMuted} />
                <TextInput
                  value={q}
                  onChangeText={setQ}
                  placeholder="Search tasks..."
                  placeholderTextColor={theme.textMuted}
                  style={styles.searchInput}
                  returnKeyType="search"
                />
              </View>
              {/* Date filter: narrows the list and every chip's count to tasks due in that range */}
              <Pressable
                style={[styles.filterBtn, !!range && styles.filterBtnOn]}
                onPress={() => setDateOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={range ? `Due ${range.label}, change date` : 'Filter by date'}
              >
                <CalendarIcon size={21} color={range ? '#FFFFFF' : theme.textPrimary} />
              </Pressable>
              {!showRow && (
                <Pressable style={styles.filterBtn} onPress={() => setFilterOpen(true)} accessibilityRole="button" accessibilityLabel="Filter tasks">
                  <MenuIcon size={22} color={theme.textPrimary} />
                </Pressable>
              )}
            </View>
            {!!range && (
              <View style={styles.rangeRow}>
                <View style={styles.rangeChip}>
                  <CalendarIcon size={14} color={theme.primary} />
                  <Text style={styles.rangeText}>{mode === 'completed' ? 'Done' : 'Due'} {range.label}</Text>
                  <Pressable onPress={() => setRange(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear the date filter" style={styles.rangeClear}>
                    <Text style={styles.rangeClearText}>✕</Text>
                  </Pressable>
                </View>
              </View>
            )}
            {!showRow && (
              <ScrollView ref={chipScroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {modes.map((m) => {
                  const on = mode === m;
                  const danger = false;
                  return (
                    <Pressable
                      key={m}
                      onLayout={(e) => {
                        chipX.current[m] = e.nativeEvent.layout.x;
                        if (m === mode) scrollToChip(m, false);
                      }}
                      // Tapping the active chip again goes back to All.
                      onPress={() => selectMode(on && m !== 'all' ? 'all' : m, false)}
                      style={[styles.chip, on && styles.chipOn, danger && styles.chipDanger]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                    >
                      <Text style={[styles.chipText, on && styles.chipTextOn, danger && styles.chipTextDanger]}>
                        {LIST_MODES[m].label}
                        {ready ? ` (${counts[m]})` : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
            {showRow && (
              <ScrollView ref={chipScroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                {rowChips.map((m) => {
                  const on = mode === m;
                  const danger = false;
                  return (
                    <Pressable
                      key={m}
                      onLayout={(e) => {
                        chipX.current[m] = e.nativeEvent.layout.x;
                        if (m === mode) scrollToChip(m, false);
                      }}
                      onPress={() => selectMode(m)}
                      style={[styles.chip, on && styles.chipOn, danger && styles.chipDanger]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                    >
                      <Text style={[styles.chipText, on && styles.chipTextOn, danger && styles.chipTextDanger]}>
                        {(partTeam && TEAM_LABEL[m]) || LIST_MODES[m].label}
                        {ready ? ` (${countFor(m)})` : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
            {mode === 'delegated' && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
                {DELEGATED_SUBS.map(([key, label]) => {
                  const on = delegatedSub === key;
                  const count = tasks.filter((x) => delegatedSubMatch(key, x, viewer.id)).length;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setDelegatedSub(key)}
                      style={[styles.chip, on && styles.chipOn]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                    >
                      <Text style={[styles.chipText, on && styles.chipTextOn]}>
                        {label}
                        {ready ? ` (${count})` : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
            {ready && mode === 'upcoming' && (
              <NotStartedSeries viewer={viewer} onOpen={(id, allowManage) => setOpenSeries({ id, allowManage })} />
            )}
            <CrmErrorBanner message={ready ? error : null} onRetry={refresh} />
            {!ready && [0, 1, 2, 3].map((i) => <CrmSkeleton key={i} height={76} radius={radii.lg} style={styles.skeleton} />)}
          </View>
        }
        ListEmptyComponent={
          ready && !error ? (
            <CrmEmptyState
              title={q ? 'No matches' : 'Nothing here'}
              subtitle={q ? `No task matches “${q}”.` : range ? `No tasks ${mode === 'completed' ? 'done' : 'due'} ${range.label} here.` : 'Tasks in this view will show up here.'}
              icon={<InboxIcon size={30} color={theme.textMuted} />}
            />
          ) : undefined
        }
        renderItem={({ item }) => (
          <TaskRow task={item} showAssignee={item.assigned_to !== viewer.id} meId={viewer.id} onPress={() => navigation.navigate('TaskDetail', { taskId: item.id })} />
        )}
      />
      <ActionSheet
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Show"
        actions={allModes.map((m) => {
          const { Icon, color, bg } = modeLook(m, theme);
          return {
            key: m,
            label: LIST_MODES[m].label,
            sub: `${counts[m] ?? 0} task${counts[m] === 1 ? '' : 's'}`,
            icon: <Icon size={18} color={color} />,
            iconBg: bg,
            selected: m === mode,
            onPress: () => selectMode(m, false),
          };
        })}
      />
      <DateFilterSheet
        visible={dateOpen}
        onClose={() => setDateOpen(false)}
        presets={DATE_PRESETS}
        value={range}
        onChange={setRange}
        onPickDay={() => {
          setDateOpen(false);
          setPickDay(true);
        }}
      />
      <DateSheet
        visible={pickDay}
        onClose={() => setPickDay(false)}
        value={range?.key === 'day' ? range.from : null}
        title="Tasks due on"
        onPick={(d) => setRange({ key: 'day', from: d, to: d, label: `on ${fmtDateShort(d)}` })}
      />
      <PeopleSheet
        visible={memberOpen}
        onClose={() => setMemberOpen(false)}
        title="Team member"
        people={memberChoices}
        selectedId={memberOn ? member : ALL_TEAM}
        meId={viewer.id}
        onPick={(p) => setMember(p.id === ALL_TEAM ? null : p.id)}
      />
      {openSeries && (
        <SeriesSheet
          visible
          onClose={() => setOpenSeries(null)}
          seriesId={openSeries.id}
          allowManage={openSeries.allowManage}
          onChanged={refresh}
        />
      )}
    </SafeAreaView>
    </View>
  );
}
