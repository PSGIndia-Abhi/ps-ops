import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ApiError } from '../../api';
import type { LeaveStatus } from '../../api/leaves';
import { getStaffLeaveMe, listMyStaffLeaves, listStaffLeaveInbox, listTeamStaffLeaves, type StaffLeave, type StaffLeaveMe } from '../../api/staffLeaves';
import { Banner } from '../../components/Banner';
import { EmptyState } from '../../components/EmptyState';
import { CalendarIcon } from '../../components/icons';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Skeleton } from '../../components/Skeleton';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { SearchIcon } from '../../tasks/ui/taskIcons';
import { colors, palette, radii, spacing, typography } from '../../theme';
import { showRole } from '../../utils/roleDisplay';
import { daysLabel, leaveRange } from '../leave/leaveFormat';
import { LeaveHeader } from '../leave/LeaveHeader';
import { LeaveStatusPill, leaveStyles } from '../leave/leaveParts';
import { FilterChips } from '../supervisor/FilterChips';
import { istDateTime } from '../supervisor/supervisorShared';
import { searchStaffLeaves, staffLeaveNote } from './staffLeaveFormat';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'StaffLeave'>;
type Whose = 'mine' | 'team';
type Filter = 'WAITING' | 'ALL' | LeaveStatus;

const STATUSES: { key: Filter; label: string }[] = [
  { key: 'PENDING', label: 'Pending' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'CANCELLED', label: 'Cancelled' },
];
const FILTERS: Record<Whose, { key: Filter; label: string }[]> = {
  mine: [{ key: 'ALL', label: 'All' }, ...STATUSES],
  team: [{ key: 'WAITING', label: 'Waiting for me' }, ...STATUSES, { key: 'ALL', label: 'All' }],
};

interface Lists {
  me: StaffLeaveMe;
  mine: StaffLeave[];
  inbox: StaffLeave[];
  team: StaffLeave[];
}

/**
 * Staff leave. Mine: what I applied for. Team: requests from people who report to me, and those
 * forwarded to me. Opens on Team when something waits for my answer.
 */
export function StaffLeaveScreen({ navigation, route }: Props) {
  const sentTo = route.params?.sentTo;
  const [lists, setLists] = useState<Lists | null>(null);
  const [picked, setPicked] = useState<Whose | null>(null);
  const [filters, setFilters] = useState<Record<Whose, Filter>>({ mine: 'ALL', team: 'WAITING' });
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const [me, mine, inbox, team] = await Promise.all([getStaffLeaveMe(), listMyStaffLeaves(), listStaffLeaveInbox(), listTeamStaffLeaves()]);
      setLists({ me, mine, inbox, team });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load leave.');
    } finally {
      setRefreshing(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const waiting = lists?.inbox.length ?? 0;
  // Team: only when people report to them, or a request came to them.
  const hasTeam = !!lists && (!!lists.me.has_team || waiting > 0 || lists.team.length > 0);
  const whose: Whose = !hasTeam || sentTo ? 'mine' : picked ?? (waiting ? 'team' : 'mine');
  const filter = filters[whose];
  const pick = (key: Filter): StaffLeave[] => {
    if (!lists) return [];
    if (key === 'WAITING') return lists.inbox;
    return key === 'ALL' ? lists[whose] : lists[whose].filter((l) => l.status === key);
  };
  const shown = whose === 'team' ? searchStaffLeaves(pick(filter), text) : pick(filter);
  const waitingIds = new Set(lists?.inbox.map((l) => l.id));

  const switchTo = (next: Whose) => {
    navigation.setParams({ sentTo: undefined });
    setPicked(next);
  };

  return (
    <View style={leaveStyles.flex}>
      <LeaveHeader
        title="Leave"
        note={!lists ? 'Yours and your team’s' : waiting ? `${waiting} ${waiting === 1 ? 'needs' : 'need'} your answer` : 'Nothing waiting for you'}
        right={
          !!lists?.me.can_apply && (
            <Pressable
              style={({ pressed }) => [styles.apply, pressed && leaveStyles.pressed]}
              onPress={() => {
                navigation.setParams({ sentTo: undefined });
                navigation.navigate('StaffLeaveApply');
              }}
              accessibilityRole="button"
              accessibilityLabel="Apply for leave"
            >
              <Text style={styles.applyText}>+ Apply</Text>
            </Pressable>
          )
        }
      />
      <ScreenContainer edges={['bottom']} refreshing={refreshing} onRefresh={() => load(true)} keyboardShouldPersistTaps="handled">
        {!!sentTo && <Banner message={`Your leave request is sent to ${sentTo}.`} variant="success" />}
        {!!error && <Banner message={error} variant="error" />}
        {!!lists && !lists.me.can_apply && whose === 'mine' && !!lists.me.reason && <Banner message={lists.me.reason} variant="permission" />}
        {hasTeam && (
          <View style={styles.tabs}>
            {(['mine', 'team'] as const).map((key) => {
              const label = key === 'mine' ? 'Mine' : 'Team';
              const count = key === 'team' ? waiting : 0;
              return (
                <Pressable
                  key={key}
                  style={[styles.tab, whose === key && styles.tabOn]}
                  onPress={() => switchTo(key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: whose === key }}
                  accessibilityLabel={count ? `${label}, ${count} waiting for you` : label}
                >
                  <Text style={[styles.tabText, whose === key && styles.tabTextOn]}>{label}</Text>
                  {count > 0 && <Text style={styles.tabCount}>{count}</Text>}
                </Pressable>
              );
            })}
          </View>
        )}
        <View style={styles.filters}>
          <FilterChips
            options={FILTERS[whose].map((f) => ({ key: f.key, label: lists ? `${f.label} (${pick(f.key).length})` : f.label }))}
            selected={filter}
            onPick={(key) => setFilters((f) => ({ ...f, [whose]: key }))}
          />
        </View>
        {whose === 'team' && (
          <View style={styles.search}>
            <SearchIcon size={18} color={colors.textMuted} />
            <TextInput
              style={styles.searchText}
              value={text}
              onChangeText={setText}
              placeholder="Search name, role or reason"
              placeholderTextColor={colors.textMuted}
              returnKeyType="search"
              autoCorrect={false}
              accessibilityLabel="Search leave requests"
            />
          </View>
        )}
        {!lists ? (
          !error && (
            <>
              <Skeleton height={120} radius={20} style={leaveStyles.gap} />
              <Skeleton height={120} radius={20} style={leaveStyles.gap} />
            </>
          )
        ) : shown.length === 0 ? (
          <EmptyState
            icon={<CalendarIcon size={28} color={colors.textMuted} />}
            title={whose === 'team' && text.trim() ? 'Nothing found' : filter === 'WAITING' ? 'Nothing waiting for you' : whose === 'mine' && filter === 'ALL' ? 'No leave yet' : 'Nothing here'}
            subtitle={whose === 'mine' ? 'Leave you apply for appears here.' : 'Leave from people who report to you appears here.'}
          />
        ) : (
          shown.map((leave) => {
            const note = staffLeaveNote(leave);
            const dates = leaveRange(leave.from_date, leave.to_date);
            return (
              <Pressable
                key={leave.id}
                style={({ pressed }) => [leaveStyles.card, pressed && leaveStyles.pressed]}
                onPress={() => navigation.navigate('StaffLeaveRequest', { leaveId: leave.id })}
                accessibilityRole="button"
              >
                <View style={leaveStyles.cardHead}>
                  <Text style={leaveStyles.cardTitle} numberOfLines={1}>
                    {whose === 'team' ? leave.applicant.name : dates}
                  </Text>
                  <LeaveStatusPill status={leave.status} />
                </View>
                {whose === 'team' && !!leave.applicant.role && <Text style={leaveStyles.muted}>{showRole(leave.applicant.role)}</Text>}
                {whose === 'team' && <Text style={styles.dates}>{dates}</Text>}
                <Text style={leaveStyles.muted}>
                  {daysLabel(leave.days)} · applied {istDateTime(leave.created_at)}
                </Text>
                <Text style={leaveStyles.text} numberOfLines={3}>
                  {leave.reason}
                </Text>
                {waitingIds.has(leave.id) ? (
                  <Text style={styles.answer}>Needs your answer</Text>
                ) : (
                  !!note && <Text style={leave.status === 'APPROVED' ? leaveStyles.approved : leaveStyles.muted}>{note}</Text>
                )}
                {leave.status === 'REJECTED' && !!leave.decision_note && (
                  <Text style={leaveStyles.rejected}>
                    <Text style={leaveStyles.bold}>Reason:</Text> {leave.decision_note}
                  </Text>
                )}
              </Pressable>
            );
          })
        )}
      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  apply: { minHeight: 44, justifyContent: 'center', borderRadius: 22, paddingHorizontal: spacing.md, backgroundColor: colors.primary },
  applyText: { ...typography.captionMedium, color: colors.textOnPrimary },
  tabs: { flexDirection: 'row', padding: 4, borderRadius: radii.pill, marginBottom: spacing.md, backgroundColor: palette.ink100 },
  tab: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, borderRadius: radii.pill },
  tabOn: { backgroundColor: colors.surface },
  tabText: { ...typography.bodyMedium, color: colors.textMuted },
  tabTextOn: { color: colors.primary },
  tabCount: { ...typography.captionMedium, minWidth: 24, textAlign: 'center', overflow: 'hidden', borderRadius: 12, paddingHorizontal: 6, paddingVertical: 2, backgroundColor: palette.warningBg, color: palette.warning700 },
  filters: { marginHorizontal: -spacing.md, marginTop: -spacing.xs, marginBottom: spacing.xs },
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
  searchText: { ...typography.body, flex: 1, minHeight: 48, paddingVertical: spacing.xs, color: colors.textPrimary },
  dates: { ...typography.bodyMedium, color: colors.textPrimary },
  answer: { ...typography.captionMedium, alignSelf: 'flex-start', borderRadius: radii.pill, overflow: 'hidden', paddingHorizontal: spacing.sm, paddingVertical: 4, marginTop: spacing.xxs, backgroundColor: palette.dangerBg, color: palette.danger700 },
});
