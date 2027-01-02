import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Banner } from '../../components/Banner';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { CalendarIcon, MicIcon } from '../../components/icons';
import { ApiError } from '../../api';
import { ScreenContainer } from '../../components/ScreenContainer';
import { getLeave, isSupervisorLeave, listAllLeaves, listLeaveInbox, listMyLeaves, type Leave, type LeaveStatus } from '../../api/leaves';
import { useRawRole, useUserRole } from '../../auth/role';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { DateSheet } from '../../tasks/ui/sheets';
import { SearchIcon } from '../../tasks/ui/taskIcons';
import { colors, palette, radii, spacing, typography } from '../../theme';
import { FilterChips } from '../supervisor/FilterChips';
import { istDateTime } from '../supervisor/supervisorShared';
import { ApprovalLine } from './ApprovalLine';
import { approvalSteps, daysLabel, leaveNote, leaveRange, leavesInPeriod, reachedRole, searchLeaves, stepsFromList, type ApprovalStep } from './leaveFormat';
import { LeaveHeader } from './LeaveHeader';
import { LeaveStatusPill, leaveStyles } from './leaveParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'LeaveRequests'>;
type Filter = 'ALL' | LeaveStatus;
type Whose = 'OWN' | 'TEAM';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'PENDING', label: 'Pending' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'ALL', label: 'All' },
];
/** Only for your own requests. */
const CANCELLED: { key: Filter; label: string } = { key: 'CANCELLED', label: 'Cancelled' };

/**
 * Approvers' leave: the supervisor (their team), the Service Coordinator and the Operations Manager
 * (their branch, once a request has come up to them). Pending starts with the ones that need an answer from you (oldest first). A
 * cancelled request is shown only to the person who took it back. A supervisor also has Mine: the
 * leave they asked for themselves.
 */
export function LeaveRequestsScreen({ navigation }: Props) {
  const role = useUserRole();
  const rawRole = useRawRole();
  const [view, setView] = useState<Filter>('PENDING');
  const [lists, setLists] = useState<{ waiting: Set<string>; team: Leave[]; own: Leave[] } | null>(null);
  const [whose, setWhose] = useState<Whose>('TEAM');
  const hasOwn = role === 'supervisor';
  const [text, setText] = useState('');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [showDates, setShowDates] = useState(false);
  // Steps of pending requests at the last level: only their history tells them.
  const [lastSteps, setLastSteps] = useState<Record<string, ApprovalStep[]>>({});
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const [inbox, branch, own] = await Promise.all([listLeaveInbox(), listAllLeaves(), hasOwn ? listMyLeaves() : []]);
      const all = branch.filter((l) => reachedRole(l, rawRole));
      const waiting = new Set(inbox.map((l) => l.id));
      const atLast = [...all, ...own].filter((l) => l.status === 'PENDING' && !stepsFromList(l)).slice(0, 20);
      // One that does not load only misses its line.
      Promise.all(atLast.map((l) => getLeave(l.id).catch(() => null))).then((found) =>
        setLastSteps(Object.fromEntries(found.flatMap((d) => (d ? [[d.id, approvalSteps(d)]] : [])))),
      );
      setLists({ waiting, team: [...inbox, ...all.filter((l) => l.status !== 'CANCELLED' && !waiting.has(l.id))], own });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the leave requests.');
    } finally {
      setRefreshing(false);
    }
  }, [hasOwn, rawRole]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // The counts are of the chosen dates only.
  const list = !lists ? [] : whose === 'OWN' ? lists.own : lists.team;
  const pick = (key: Filter) => leavesInPeriod(key === 'ALL' ? list : list.filter((l) => l.status === key), from, to);
  const filters = whose === 'OWN' ? [...FILTERS, CANCELLED] : FILTERS;
  const pendingOf = (leaves: Leave[]) => leaves.filter((l) => l.status === 'PENDING').length;
  const switchTo = (next: Whose) => {
    setWhose(next);
    if (view === 'CANCELLED') setView('PENDING');
  };
  const datesOpen = showDates || !!from || !!to;
  const narrowed = !!text.trim() || !!from || !!to;
  const shown = lists && searchLeaves(pick(view), text);
  const waiting = lists?.waiting.size ?? 0;
  return (
    <View style={leaveStyles.flex}>
      <LeaveHeader
        title="Leave requests"
        note={!lists ? 'Your team' : waiting ? `${waiting} ${waiting === 1 ? 'needs' : 'need'} your answer` : 'Nothing waiting for you'}
        right={
          hasOwn && (
            <Pressable
              style={({ pressed }) => [styles.request, pressed && leaveStyles.pressed]}
              onPress={() => navigation.navigate('ApplyLeave')}
              accessibilityRole="button"
              accessibilityLabel="Request leave"
            >
              <Text style={styles.requestText}>+ Request leave</Text>
            </Pressable>
          )
        }
      />
      <ScreenContainer refreshing={refreshing} onRefresh={() => load(true)} keyboardShouldPersistTaps="handled">
        {hasOwn && (
          <View style={styles.tabs}>
            {(['OWN', 'TEAM'] as const).map((key) => {
              const label = key === 'OWN' ? 'Mine' : 'Team';
              const pending = !lists ? 0 : pendingOf(key === 'OWN' ? lists.own : lists.team);
              return (
                <Pressable
                  key={key}
                  style={[styles.tab, whose === key && styles.tabOn]}
                  onPress={() => switchTo(key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: whose === key }}
                  accessibilityLabel={`${label}, ${pending} pending`}
                >
                  <Text style={[styles.tabText, whose === key && styles.tabTextOn]}>{label}</Text>
                  {pending > 0 && <Text style={styles.tabCount}>{pending}</Text>}
                </Pressable>
              );
            })}
          </View>
        )}
        <View style={styles.filters}>
          <FilterChips options={filters.map((f) => ({ key: f.key, label: lists ? `${f.label} (${pick(f.key).length})` : f.label }))} selected={view} onPick={setView} />
        </View>
        <View style={styles.search}>
          <SearchIcon size={18} color={colors.textMuted} />
          <TextInput
            style={styles.searchText}
            value={text}
            onChangeText={setText}
            placeholder="Search name or reason"
            placeholderTextColor={colors.textMuted}
            returnKeyType="search"
            autoCorrect={false}
            accessibilityLabel="Search leave requests"
          />
          <Pressable style={styles.datesButton} onPress={() => setShowDates((v) => !v)} accessibilityRole="button" accessibilityLabel="Filter by dates" accessibilityState={{ expanded: datesOpen }}>
            <CalendarIcon size={20} color={datesOpen ? colors.primary : colors.textMuted} />
          </Pressable>
        </View>
        {datesOpen && (
          <View style={styles.period}>
            {(['from', 'to'] as const).map((end) => {
              const day = end === 'from' ? from : to;
              const label = end === 'from' ? 'From' : 'To';
              return (
                <Pressable
                  key={end}
                  style={({ pressed }) => [styles.day, pressed && leaveStyles.pressed]}
                  onPress={() => setPicking(end)}
                  accessibilityRole="button"
                  accessibilityLabel={`${label}, ${day ? leaveRange(day, day) : 'any date'}`}
                >
                  <CalendarIcon size={16} color={colors.primary} />
                  <Text style={[styles.dayText, !day && styles.dayEmpty]} numberOfLines={1}>
                    {day ? leaveRange(day, day) : `${label} date`}
                  </Text>
                </Pressable>
              );
            })}
            {(!!from || !!to) && (
              <Pressable
                style={styles.clear}
                onPress={() => {
                  setFrom(null);
                  setTo(null);
                }}
                accessibilityRole="button"
                accessibilityLabel="Clear the dates"
              >
                <Text style={styles.clearText}>Clear</Text>
              </Pressable>
            )}
          </View>
        )}
        <DateSheet
          visible={picking === 'from'}
          onClose={() => setPicking(null)}
          value={from}
          onPick={(day) => {
            setFrom(day);
            if (to && to < day) setTo(day);
          }}
          title="Leave from"
        />
        <DateSheet
          visible={picking === 'to'}
          onClose={() => setPicking(null)}
          value={to}
          onPick={(day) => {
            setTo(day);
            if (from && from > day) setFrom(day);
          }}
          title="Leave up to"
        />
        {!!error && <Banner message={error} variant="error" />}
        {!shown ? (
          !error && (
            <>
              <Skeleton height={110} radius={20} style={leaveStyles.gap} />
              <Skeleton height={110} radius={20} style={leaveStyles.gap} />
            </>
          )
        ) : shown.length === 0 ? (
          <EmptyState
            icon={<CalendarIcon size={28} color={colors.textMuted} />}
            title={narrowed ? 'Nothing found' : view === 'PENDING' ? 'No pending leave' : 'No leave requests here'}
            subtitle={
              narrowed
                ? 'Try another word or other dates, or look in All.'
                : whose === 'OWN' ? 'Leave you ask for appears here.' : 'Leave people apply for appears here.'
            }
          />
        ) : (
          shown.map((leave) => {
            const steps = leave.status === 'PENDING' ? stepsFromList(leave) ?? lastSteps[leave.id] : null;
            return (
              <Pressable
                key={leave.id}
                style={({ pressed }) => [leaveStyles.card, pressed && leaveStyles.pressed]}
                onPress={() => navigation.navigate('LeaveRequest', { leaveId: leave.id })}
                accessibilityRole="button"
              >
                <View style={leaveStyles.cardHead}>
                  <Text style={leaveStyles.cardTitle} numberOfLines={1}>
                    {leave.technician.name}
                  </Text>
                  <LeaveStatusPill status={leave.status} />
                </View>
                <Text style={styles.range}>{leaveRange(leave.from_date, leave.to_date)}</Text>
                <Text style={leaveStyles.muted}>
                  {daysLabel(leave.days)} · applied {istDateTime(leave.created_at)}
                </Text>
                {(isSupervisorLeave(leave) || !!leave.supervisor || !!leave.branch) && (
                  <Text style={leaveStyles.muted} numberOfLines={1}>
                    {[isSupervisorLeave(leave) ? 'Supervisor' : leave.supervisor && `Supervisor: ${leave.supervisor.name}`, leave.branch?.name].filter(Boolean).join(' · ')}
                  </Text>
                )}
                {!!leave.reason && (
                  <Text style={leaveStyles.text} numberOfLines={3}>
                    {leave.reason}
                  </Text>
                )}
                {!!leave.voice && (
                  <View style={styles.voice}>
                    <MicIcon size={13} color={palette.accent700} />
                    <Text style={styles.voiceText}>Voice message</Text>
                  </View>
                )}
                {!!steps && (
                  <View style={styles.steps}>
                    <ApprovalLine steps={steps} plain />
                  </View>
                )}
                {leave.status === 'APPROVED' && <Text style={leaveStyles.approved}>{leaveNote(leave)}</Text>}
                {leave.status === 'REJECTED' && !!leave.decision_note && (
                  <Text style={leaveStyles.rejected}>
                    <Text style={leaveStyles.bold}>Reason:</Text> {leave.decision_note}
                  </Text>
                )}
                {whose === 'TEAM' && lists?.waiting.has(leave.id) && <Text style={styles.mine}>Needs your answer</Text>}
              </Pressable>
            );
          })
        )}
      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', padding: 4, borderRadius: radii.pill, marginBottom: spacing.md, backgroundColor: palette.ink100 },
  tab: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, borderRadius: radii.pill },
  tabOn: { backgroundColor: colors.surface },
  tabText: { ...typography.bodyMedium, color: colors.textMuted },
  tabTextOn: { color: colors.primary },
  tabCount: { ...typography.captionMedium, minWidth: 24, textAlign: 'center', overflow: 'hidden', borderRadius: 12, paddingHorizontal: 6, paddingVertical: 2, backgroundColor: palette.warningBg, color: palette.warning700 },
  filters: { marginHorizontal: -spacing.md, marginTop: -spacing.xs, marginBottom: spacing.xs },
  request: { minHeight: 40, justifyContent: 'center', borderRadius: 20, paddingHorizontal: spacing.md, backgroundColor: colors.primary },
  requestText: { ...typography.captionMedium, color: colors.textOnPrimary },
  datesButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -spacing.xs },
  range: { ...typography.bodyMedium, color: colors.textPrimary },
  steps: { marginTop: spacing.sm },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
  },
  searchText: { ...typography.body, flex: 1, minHeight: 48, paddingVertical: spacing.xs, color: colors.textPrimary, backgroundColor: colors.surface },
  period: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginBottom: spacing.sm },
  day: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 44,
    paddingHorizontal: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
  },
  dayText: { ...typography.captionMedium, flexShrink: 1, color: colors.textPrimary },
  dayEmpty: { color: colors.textMuted },
  clear: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs },
  clearText: { ...typography.captionMedium, color: colors.primary },
  mine: { ...typography.captionMedium, alignSelf: 'flex-start', borderRadius: radii.pill, overflow: 'hidden', paddingHorizontal: spacing.sm, paddingVertical: 4, marginTop: spacing.xxs, backgroundColor: palette.dangerBg, color: palette.danger700 },
  voice: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: radii.pill, paddingHorizontal: spacing.xs, paddingVertical: 3, backgroundColor: palette.accentBg },
  voiceText: { ...typography.captionMedium, color: palette.accent700 },
});
