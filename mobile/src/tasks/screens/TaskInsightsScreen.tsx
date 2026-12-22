import React, { useMemo, useState } from 'react';
import { AlertTriangleIcon, CalendarIcon, ChevronLeftIcon, ClockIcon, PlayIcon, PlusIcon, TrophyIcon } from '../../components/icons';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import Svg, { Circle, Path } from 'react-native-svg';
import { LeadWash } from '../../leads/ui';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmSkeleton } from '../../crm/ui/CrmScreen';
import { radii, spacing } from '../../theme';
import { addDays, fmtDateShort, isActive, isOverdue, parseDate, toDateStr, todayStr, WEEKDAYS } from '../format';
import type { TaskStackParamList } from '../navigation';
import { useTasks } from '../TasksContext';
import type { WorkTask } from '../types';
import { Avatar } from '../ui/parts';
import { DateFilterSheet, type DatePreset, type DateRange } from '../ui/DateFilterSheet';
import { DateSheet } from '../ui/sheets';
import { CheckIcon, ClipboardIcon, FlagIcon } from '../ui/taskIcons';
import { ScopeSwitch } from './TaskHomeScreen';

/** Local calendar date of an ISO timestamp (completed_at / created_at). */
const localDay = (iso: string) => toDateStr(new Date(iso));
const within = (day: string, [a, b]: string[]) => day >= a && day <= b;
const daysBetween = (a: string, b: string) => Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / 86400000);

function fmtDuration(ms: number): string {
  const hours = ms / 3600000;
  if (hours < 1) return `${Math.max(1, Math.round(ms / 60000))} min`;
  if (hours < 24) return `${Math.round(hours)} h`;
  return `${(hours / 24).toFixed(1)} d`;
}

const monday = (d: string) => addDays(d, -((parseDate(d).getDay() + 6) % 7));
const monthBounds = (offset: number) => {
  const d = parseDate(todayStr());
  return [toDateStr(new Date(d.getFullYear(), d.getMonth() + offset, 1)), toDateStr(new Date(d.getFullYear(), d.getMonth() + offset + 1, 0))];
};
/** The periods Insights can show, worked out from today each time. */
const PRESETS: DatePreset[] = [
  { key: 'today', label: 'Today', make: () => ({ key: 'today', from: todayStr(), to: todayStr(), label: 'today' }) },
  { key: 'week', label: 'This week', make: () => ({ key: 'week', from: monday(todayStr()), to: addDays(monday(todayStr()), 6), label: 'this week' }) },
  { key: 'lastweek', label: 'Last week', make: () => ({ key: 'lastweek', from: addDays(monday(todayStr()), -7), to: addDays(monday(todayStr()), -1), label: 'last week' }) },
  { key: 'month', label: 'This month', make: () => { const [f, t] = monthBounds(0); return { key: 'month', from: f, to: t, label: 'this month' }; } },
  { key: 'lastmonth', label: 'Last month', make: () => { const [f, t] = monthBounds(-1); return { key: 'lastmonth', from: f, to: t, label: 'last month' }; } },
  { key: 'last30', label: 'Last 30 days', make: () => ({ key: 'last30', from: addDays(todayStr(), -29), to: todayStr(), label: 'in the last 30 days' }) },
];
const short = (d: string) => fmtDateShort(d).replace(/,?\s*\d{4}$/, '');

const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: t.background },
  safe: { flex: 1 },
  flex1: { flex: 1 },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  skel: { gap: spacing.md },
  skelRow: { flexDirection: 'row' as const, gap: spacing.md },
  top: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
  back: { width: 40, height: 40, borderRadius: 20, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, alignItems: 'center' as const, justifyContent: 'center' as const },
  title: { flex: 1, fontSize: 24, lineHeight: 30, fontWeight: '800' as const, color: t.textPrimary },
  // the period: a white pill showing the dates; tap to change
  period: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, alignSelf: 'flex-start' as const, marginTop: spacing.md, height: 40, paddingLeft: 12, paddingRight: 10, borderRadius: radii.pill, backgroundColor: t.surface, borderWidth: 1, borderColor: t.isDark ? t.border : '#DCE5FA', ...t.cardShadow },
  periodLabel: { fontSize: 14, fontWeight: '800' as const, color: t.primary },
  periodDates: { fontSize: 12.5, fontWeight: '600' as const, color: t.textMuted },
  scope: { marginTop: spacing.md },
  // the period's headline: navy card with the on-time ring
  hero: { marginTop: spacing.md, borderRadius: 24, padding: 18, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 16, overflow: 'hidden' as const, backgroundColor: '#132A63' },
  ringWrap: { width: 96, height: 96 },
  ringCenter: { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center' as const, justifyContent: 'center' as const },
  ringValue: { fontSize: 21, fontWeight: '900' as const, color: '#FFFFFF' },
  ringLabel: { fontSize: 10.5, color: '#C7D6F5', marginTop: -2 },
  heroKicker: { fontSize: 11, fontWeight: '800' as const, letterSpacing: 0.8, color: '#9DB4E8' },
  heroBig: { fontSize: 30, lineHeight: 36, fontWeight: '900' as const, color: '#FFFFFF', marginTop: 2 },
  heroWord: { fontSize: 15, fontWeight: '700' as const, color: '#C7D6F5' },
  trend: { flexDirection: 'row' as const, alignSelf: 'flex-start' as const, marginTop: 8, borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 4 },
  trendText: { fontSize: 11.5, fontWeight: '800' as const },
  // section label
  label: { fontSize: 11, fontWeight: '800' as const, letterSpacing: 0.8, color: t.textMuted, marginTop: spacing.lg, marginBottom: spacing.sm, marginLeft: 2 },
  tiles: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, justifyContent: 'space-between' as const, rowGap: 10 },
  tile: { width: '48.5%' as const, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, padding: 12, borderRadius: 18, borderWidth: 1 },
  tileIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? 'rgba(255,255,255,0.08)' : '#FFFFFF' },
  tileValue: { fontSize: 20, lineHeight: 24, fontWeight: '900' as const, color: t.textPrimary },
  tileLabel: { fontSize: 12, fontWeight: '600' as const, color: t.textMuted },
  card: { backgroundColor: t.surface, borderRadius: 22, padding: spacing.md, borderWidth: 1, borderColor: t.border, ...t.cardShadow },
  cardHead: { flexDirection: 'row' as const, alignItems: 'baseline' as const, justifyContent: 'space-between' as const },
  cardTitle: { fontSize: 15, fontWeight: '800' as const, color: t.textPrimary },
  cardHint: { fontSize: 12, color: t.textMuted },
  bars: { flexDirection: 'row' as const, alignItems: 'flex-end' as const, gap: 6, height: 130, marginTop: spacing.md },
  bar: { flex: 1, alignItems: 'center' as const, gap: 5 },
  barNum: { fontSize: 10.5, fontWeight: '800' as const, color: t.textSecondary },
  barCol: { width: '72%' as const, borderRadius: 8, minHeight: 4 },
  barDay: { fontSize: 10.5, fontWeight: '600' as const, color: t.textMuted },
  barDayOn: { color: t.primary, fontWeight: '800' as const },
  person: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, paddingVertical: 10 },
  personLine: { borderTopWidth: 1, borderTopColor: t.border },
  personName: { fontSize: 14, fontWeight: '700' as const, color: t.textPrimary, flexShrink: 1 },
  personHead: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, alignItems: 'center' as const, gap: spacing.xs },
  pills: { flexDirection: 'row' as const, gap: 6 },
  pill: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4 },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 12, fontWeight: '700' as const },
  track: { height: 6, borderRadius: 3, backgroundColor: t.surfaceAlt, marginTop: 6, flexDirection: 'row' as const, overflow: 'hidden' as const },
  empty: { fontSize: 13, color: t.textMuted, textAlign: 'center' as const, paddingVertical: spacing.md },
  pressed: { opacity: 0.75 },
});

/** The on-time ring on the navy card. */
function Ring({ percent }: { percent: number }) {
  const r = 40;
  const c = 2 * Math.PI * r;
  return (
    <Svg width={96} height={96}>
      <Circle cx={48} cy={48} r={r} stroke="rgba(255,255,255,0.14)" strokeWidth={9} fill="none" />
      {percent > 0 && (
        <Circle cx={48} cy={48} r={r} stroke={percent >= 80 ? '#34D399' : '#60A5FA'} strokeWidth={9} fill="none" strokeLinecap="round" strokeDasharray={`${(percent / 100) * c} ${c}`} transform="rotate(-90 48 48)" />
      )}
    </Svg>
  );
}

/** A solid light tint of `hex` on white. */
function tintOf(hex: string, amount: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#FFFFFF';
  return `rgb(${[0, 2, 4].map((i) => Math.round(255 + (parseInt(m[1].slice(i, i + 2), 16) - 255) * amount)).join(',')})`;
}

/**
 * Insights - how the work is going over a period you pick (Today, This week, Last month...): tasks
 * completed and how many on time, compared with the period just before, a chart of when they were
 * finished, what is open right now, and (for managers) each team member's workload. My / Team switch
 * for managers. Worked out from the task list the app already loads; nothing new is fetched.
 */
/** onBack: opened as a page (from Home's Insights tile): a back arrow before the title. */
export function TaskInsightsScreen({ onBack }: { onBack?: () => void } = {}) {
  const navigation = useNavigation<NavigationProp<TaskStackParamList>>();
  const { styles, theme } = useCrmStyles(factory);
  const { tasks, viewer, refreshing, refresh, ready } = useTasks();
  const hasTeam = viewer.team.length > 0;
  const [scope, setScope] = useState<'my' | 'team'>('my');
  const [range, setRange] = useState<DateRange>(() => PRESETS[3].make());
  const [pickOpen, setPickOpen] = useState(false);
  const [dayOpen, setDayOpen] = useState(false);

  const scoped = useMemo(
    () => tasks.filter((x) => x.status !== 'CANCELLED' && (scope === 'team' ? x.assigned_to !== viewer.id : x.assigned_to === viewer.id)),
    [tasks, viewer.id, scope],
  );

  const data = useMemo(() => {
    const cur = [range.from, range.to];
    const len = daysBetween(range.from, range.to) + 1;
    const prev = [addDays(range.from, -len), addDays(range.from, -1)];
    const doneIn = (r: string[]) => scoped.filter((x) => x.status === 'COMPLETED' && x.completed_at && within(localDay(x.completed_at), r));
    const done = doneIn(cur);
    const prevDone = doneIn(prev);
    const onTime = done.filter((x) => !x.due_date || localDay(x.completed_at!) <= x.due_date).length;
    const durations = done.map((x) => new Date(x.completed_at!).getTime() - new Date(x.started_at || x.created_at).getTime()).filter((ms) => ms > 0);
    const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null;
    const created = scoped.filter((x) => x.created_at && within(localDay(x.created_at), cur)).length;

    // Up to 2 weeks: a bar a day. Longer: a bar a week.
    let bars: { key: string; label: string; value: number; current: boolean }[] = [];
    if (len <= 14) {
      bars = Array.from({ length: len }, (_, i) => {
        const day = addDays(range.from, i);
        return { key: day, label: len <= 7 ? WEEKDAYS[parseDate(day).getDay()].slice(0, 2) : String(parseDate(day).getDate()), value: done.filter((x) => localDay(x.completed_at!) === day).length, current: day === todayStr() };
      });
    } else {
      for (let st = range.from, i = 1; st <= range.to; st = addDays(st, 7), i++) {
        const e = addDays(st, 6) < range.to ? addDays(st, 6) : range.to;
        bars.push({ key: st, label: `W${i}`, value: done.filter((x) => within(localDay(x.completed_at!), [st, e])).length, current: within(todayStr(), [st, e]) });
      }
    }
    return {
      completed: done.length,
      delta: done.length - prevDone.length,
      onTimePct: done.length ? Math.round((onTime / done.length) * 100) : 0,
      created,
      avg: avg === null ? '-' : fmtDuration(avg),
      inProgress: scoped.filter((x) => x.status === 'IN_PROGRESS' || x.status === 'PAUSED').length,
      overdue: scoped.filter(isOverdue).length,
      high: scoped.filter((x) => isActive(x) && x.priority === 'HIGH').length,
      open: scoped.filter(isActive).length,
      bars,
    };
  }, [scoped, range]);

  const workload = useMemo(
    () =>
      viewer.team
        .map((m) => {
          const list = tasks.filter((x: WorkTask) => x.assigned_to === m.id);
          const doneHere = list.filter((x) => x.status === 'COMPLETED' && x.completed_at && within(localDay(x.completed_at), [range.from, range.to])).length;
          return { member: m, active: list.filter(isActive).length, overdue: list.filter(isOverdue).length, done: doneHere };
        })
        .filter((w) => w.active > 0 || w.done > 0)
        .sort((a, b) => b.overdue - a.overdue || b.active - a.active),
    [tasks, viewer.team, range],
  );
  const maxLoad = Math.max(1, ...workload.map((w) => w.active));
  const maxBar = Math.max(1, ...data.bars.map((b) => b.value));
  const prevWord = { today: 'yesterday', week: 'last week', lastweek: 'the week before', month: 'last month', lastmonth: 'the month before' }[range.key] ?? 'the period before';
  const up = data.delta > 0;
  const dates = range.from === range.to ? short(range.from) : `${short(range.from)} - ${short(range.to)}`;

  const tile = (Icon: React.ComponentType<{ size?: number; color?: string }>, value: string | number, label: string, color: string, onPress?: () => void) => (
    <Pressable
      key={label}
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label}: ${value}`}
      style={({ pressed }) => [styles.tile, { backgroundColor: theme.isDark ? theme.surface : tintOf(color, 0.07), borderColor: theme.isDark ? theme.border : tintOf(color, 0.2) }, pressed && styles.pressed]}
    >
      <View style={styles.tileIcon}>
        <Icon size={18} color={color} />
      </View>
      <View style={styles.flex1}>
        <Text style={styles.tileValue}>{value}</Text>
        <Text style={styles.tileLabel} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </Pressable>
  );
  const openList = (mode: 'progress' | 'overdue' | 'high' | 'my' | 'team') => navigation.navigate('TaskTabs', { screen: 'Tasks', params: { mode, teamScoped: scope === 'team', at: Date.now() } });

  return (
    // A soft blue-to-rose wash behind the page (as on Tasks and the Leads screens).
    <View style={styles.screen}>
    <LeadWash />
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.primary} colors={[theme.primary]} />}
      >
        <View style={styles.top}>
          {!!onBack && (
            <Pressable onPress={onBack} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back" style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
              <ChevronLeftIcon size={20} color={theme.textPrimary} />
            </Pressable>
          )}
          <Text style={styles.title}>Insights</Text>
        </View>

        {/* The period - tap to pick another */}
        <Pressable onPress={() => setPickOpen(true)} accessibilityRole="button" accessibilityLabel={`Period: ${range.label}, change`} style={({ pressed }) => [styles.period, pressed && styles.pressed]}>
          <CalendarIcon size={16} color={theme.primary} />
          <Text style={styles.periodLabel}>{range.key === 'day' ? 'Day' : PRESETS.find((p) => p.key === range.key)?.label ?? 'Period'}</Text>
          <Text style={styles.periodDates}>{dates}</Text>
          <ChevronDownGlyph color={theme.textMuted} />
        </Pressable>

        {hasTeam && <ScopeSwitch value={scope} onChange={setScope} style={styles.scope} />}

        {!ready ? (
          // Shaped like the page: hero, the four tiles, the chart.
          <View style={styles.skel}>
            <CrmSkeleton height={150} radius={22} />
            <View style={styles.skelRow}>
              <CrmSkeleton height={92} radius={18} style={styles.flex1} />
              <CrmSkeleton height={92} radius={18} style={styles.flex1} />
            </View>
            <View style={styles.skelRow}>
              <CrmSkeleton height={92} radius={18} style={styles.flex1} />
              <CrmSkeleton height={92} radius={18} style={styles.flex1} />
            </View>
            <CrmSkeleton height={190} radius={22} />
          </View>
        ) : (
          <>

            {/* Completed in the period, how many on time, and compared with the period before */}
            <View style={styles.hero}>
              <View style={styles.ringWrap}>
                <Ring percent={data.onTimePct} />
                <View style={styles.ringCenter}>
                  <Text style={styles.ringValue}>{data.completed ? `${data.onTimePct}%` : '-'}</Text>
                  <Text style={styles.ringLabel}>on time</Text>
                </View>
              </View>
              <View style={styles.flex1}>
                <Text style={styles.heroKicker}>{(scope === 'team' ? 'TEAM · ' : '') + range.label.toUpperCase()}</Text>
                <Text style={styles.heroBig}>
                  {data.completed} <Text style={styles.heroWord}>completed</Text>
                </Text>
                <View style={[styles.trend, { backgroundColor: data.delta === 0 ? 'rgba(255,255,255,0.12)' : up ? 'rgba(52,211,153,0.18)' : 'rgba(248,113,113,0.18)' }]}>
                  <Text style={[styles.trendText, { color: data.delta === 0 ? '#C7D6F5' : up ? '#6EE7B7' : '#FCA5A5' }]}>
                    {data.delta === 0 ? `Same as ${prevWord}` : `${up ? '▲' : '▼'} ${Math.abs(data.delta)} ${up ? 'more' : 'fewer'} than ${prevWord}`}
                  </Text>
                </View>
              </View>
            </View>

            <Text style={styles.label}>{range.label.toUpperCase()}</Text>
            <View style={styles.tiles}>
              {tile(CheckIcon, data.completed, 'Completed', '#059669')}
              {tile(PlusIcon, data.created, 'Created', '#2563EB')}
              {tile(ClockIcon, data.avg, 'Avg. to finish', '#0891B2')}
              {tile(TrophyIcon, data.completed ? `${data.onTimePct}%` : '-', 'On time', '#D97706')}
            </View>

            <Text style={styles.label}>RIGHT NOW</Text>
            <View style={styles.tiles}>
              {tile(ClipboardIcon, data.open, 'Open tasks', '#4F46E5', () => openList(scope === 'team' ? 'team' : 'my'))}
              {tile(PlayIcon, data.inProgress, 'In progress', '#7C3AED', () => openList('progress'))}
              {tile(AlertTriangleIcon, data.overdue, 'Overdue', '#DC2626', () => openList('overdue'))}
              {tile(FlagIcon, data.high, 'High priority', '#EA580C', () => openList('high'))}
            </View>

            <Text style={styles.label}>WHEN THEY WERE FINISHED</Text>
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <Text style={styles.cardTitle}>Completed {data.bars.length > 14 || daysBetween(range.from, range.to) >= 14 ? 'by week' : 'by day'}</Text>
                <Text style={styles.cardHint}>{dates}</Text>
              </View>
              <View style={styles.bars}>
                {data.bars.map((b) => {
                  const h = b.value ? Math.max(10, (b.value / maxBar) * 90) : 4;
                  return (
                    <View key={b.key} style={styles.bar}>
                      <Text style={styles.barNum}>{b.value || ''}</Text>
                      <View style={[styles.barCol, { height: h, backgroundColor: b.value ? (b.current ? theme.primary : '#93B4F5') : theme.surfaceAlt }]} />
                      <Text style={[styles.barDay, b.current && styles.barDayOn]}>{b.label}</Text>
                    </View>
                  );
                })}
              </View>
            </View>

            {hasTeam && (
              <>
                <Text style={styles.label}>TEAM WORKLOAD</Text>
                <View style={styles.card}>
                  {workload.length === 0 && <Text style={styles.empty}>Nobody on your team has open tasks.</Text>}
                  {workload.map(({ member, active, overdue, done }, i) => (
                    <Pressable
                      key={member.id}
                      style={({ pressed }) => [styles.person, i > 0 && styles.personLine, pressed && styles.pressed]}
                      onPress={() => navigation.navigate('TaskTabs', { screen: 'Tasks', params: { mode: 'all', q: member.name } })}
                      accessibilityRole="button"
                      accessibilityLabel={`${member.name}: ${active} open, ${overdue} overdue, ${done} completed ${range.label}`}
                    >
                      <Avatar name={member.name} id={member.id} size={34} />
                      <View style={styles.flex1}>
                        <View style={styles.personHead}>
                          <Text style={styles.personName} numberOfLines={1}>
                            {member.name}
                          </Text>
                          <View style={styles.pills}>
                            <View style={styles.pill}>
                              <View style={[styles.pillDot, { backgroundColor: theme.primary }]} />
                              <Text style={[styles.pillText, { color: theme.textSecondary }]}>{active} open</Text>
                            </View>
                            {overdue > 0 && (
                              <View style={styles.pill}>
                                <View style={[styles.pillDot, { backgroundColor: theme.danger }]} />
                                <Text style={[styles.pillText, { color: theme.dangerText }]}>{overdue} late</Text>
                              </View>
                            )}
                            {done > 0 && (
                              <View style={styles.pill}>
                                <View style={[styles.pillDot, { backgroundColor: theme.success }]} />
                                <Text style={[styles.pillText, { color: theme.successText }]}>{done} done</Text>
                              </View>
                            )}
                          </View>
                        </View>
                        <View style={styles.track}>
                          <View style={{ width: `${(Math.max(0, active - overdue) / maxLoad) * 100}%`, backgroundColor: theme.primary }} />
                          {overdue > 0 && <View style={{ width: `${(overdue / maxLoad) * 100}%`, backgroundColor: theme.danger }} />}
                        </View>
                      </View>
                    </Pressable>
                  ))}
                </View>
              </>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
      <DateFilterSheet
        visible={pickOpen}
        onClose={() => setPickOpen(false)}
        presets={PRESETS}
        value={range}
        onChange={(r) => setRange(r ?? PRESETS[3].make())}
        onPickDay={() => {
          setPickOpen(false);
          setDayOpen(true);
        }}
        title="Period"
        subtitle="Show insights for a period"
        activePrefix="Showing"
      />
      <DateSheet
        visible={dayOpen}
        onClose={() => setDayOpen(false)}
        value={range.key === 'day' ? range.from : null}
        maxDate={todayStr()}
        title="Insights for"
        onPick={(d) => setRange({ key: 'day', from: d, to: d, label: `on ${fmtDateShort(d)}` })}
      />
    </View>
  );
}

/** A small "v" after the period's dates. */
function ChevronDownGlyph({ color }: { color: string }) {
  return (
    <Svg width={12} height={12} viewBox="0 0 24 24">
      <Path d="M6 9l6 6 6-6" stroke={color} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
