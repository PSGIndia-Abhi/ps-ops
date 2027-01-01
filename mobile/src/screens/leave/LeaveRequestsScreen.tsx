import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Banner } from '../../components/Banner';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { CalendarIcon, MicIcon } from '../../components/icons';
import { ApiError } from '../../api';
import { listAllLeaves, listLeaveInbox, type Leave, type LeaveStatus } from '../../api/leaves';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { DateSheet } from '../../tasks/ui/sheets';
import { SearchIcon } from '../../tasks/ui/taskIcons';
import { colors, palette, radii, shadows, spacing, typography } from '../../theme';
import { BluePage } from '../supervisor/BluePage';
import { istDateTime } from '../supervisor/supervisorShared';
import { leaveRange, leavesInPeriod, searchLeaves } from './leaveFormat';
import { LeaveDates, LeaveStatusPill, leaveStyles } from './leaveParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'LeaveRequests'>;
type Filter = 'MINE' | 'ALL' | LeaveStatus;

const BOXES: { key: Filter; label: string; color: string; bg: string }[][] = [
  [
    { key: 'MINE', label: 'Waiting for me', color: palette.danger700, bg: palette.dangerBg },
    { key: 'PENDING', label: 'Pending', color: palette.warning700, bg: palette.warningBg },
    { key: 'APPROVED', label: 'Approved', color: palette.success700, bg: palette.successBg },
  ],
  [
    { key: 'REJECTED', label: 'Rejected', color: palette.accent700, bg: palette.accentBg },
    { key: 'CANCELLED', label: 'Cancelled', color: colors.textSecondary, bg: palette.ink100 },
    { key: 'ALL', label: 'All', color: palette.primary700, bg: palette.primary100 },
  ],
];

/** Who has it now, or who decided it. */
function whereItIs(leave: Leave): string {
  if (leave.status === 'PENDING') return `With the ${leave.current_level_label}`;
  if (leave.status === 'CANCELLED' || !leave.decided_by) return '';
  return `${leave.status === 'APPROVED' ? 'Approved' : 'Rejected'} by ${leave.decided_by.name}`;
}

/**
 * Approvers' leave: the supervisor (their team), the Service Coordinator and the Operations Manager
 * (their branch). Waiting for me = needs an answer from you (oldest first); the other boxes are
 * every request by status.
 */
export function LeaveRequestsScreen({ navigation }: Props) {
  const [view, setView] = useState<Filter>('MINE');
  const [lists, setLists] = useState<{ waiting: Leave[]; all: Leave[] } | null>(null);
  const [text, setText] = useState('');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const [waiting, all] = await Promise.all([listLeaveInbox(), listAllLeaves()]);
      setLists({ waiting, all });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the leave requests.');
    } finally {
      setRefreshing(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // The boxes count the chosen dates only.
  const pick = (key: Filter) =>
    !lists ? [] : leavesInPeriod(key === 'MINE' ? lists.waiting : key === 'ALL' ? lists.all : lists.all.filter((l) => l.status === key), from, to);
  const narrowed = !!text.trim() || !!from || !!to;
  const shown = lists && searchLeaves(pick(view), text);
  return (
    <BluePage title="Leave requests" refreshing={refreshing} onRefresh={() => load(true)}>
      <View style={styles.boxes}>
        {BOXES.map((row) => (
          <View key={row[0].key} style={styles.boxRow}>
            {row.map((box) => (
              <Pressable
                key={box.key}
                style={({ pressed }) => [styles.box, { backgroundColor: box.bg }, view === box.key && { borderColor: box.color }, pressed && leaveStyles.pressed]}
                onPress={() => setView(box.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: view === box.key }}
                accessibilityLabel={`${box.label}, ${lists ? pick(box.key).length : 'not loaded'}`}
              >
                <Text style={[styles.boxCount, { color: box.color }]}>{lists ? pick(box.key).length : '–'}</Text>
                <Text style={styles.boxLabel} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.1}>
                  {box.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ))}
      </View>
      <View style={styles.search}>
        <SearchIcon size={18} color={colors.textMuted} />
        <TextInput
          style={styles.searchText}
          value={text}
          onChangeText={setText}
          placeholder="Search technician, supervisor or reason"
          placeholderTextColor={colors.textMuted}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel="Search leave requests"
        />
      </View>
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
          title={narrowed ? 'Nothing found' : view === 'MINE' ? 'Nothing waiting for you' : 'No leave requests here'}
          subtitle={
            narrowed
              ? 'Try another word or other dates, or look in All.'
              : view === 'MINE'
                ? 'Leave that reaches you for a decision appears here.'
                : 'Leave technicians apply for appears here.'
          }
        />
      ) : (
        shown.map((leave) => (
          <Pressable
            key={leave.id}
            style={({ pressed }) => [leaveStyles.card, pressed && leaveStyles.pressed]}
            onPress={() => navigation.navigate('LeaveRequest', { leaveId: leave.id })}
            accessibilityRole="button"
          >
            <View style={styles.head}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{leave.technician.name.charAt(0).toUpperCase()}</Text>
              </View>
              <View style={styles.flexOne}>
                <Text style={styles.name} numberOfLines={1}>
                  {leave.technician.name}
                </Text>
                {(!!leave.supervisor || !!leave.branch) && (
                  <Text style={leaveStyles.muted} numberOfLines={1}>
                    {[leave.supervisor && `Supervisor: ${leave.supervisor.name}`, leave.branch?.name].filter(Boolean).join(' · ')}
                  </Text>
                )}
              </View>
              <LeaveStatusPill status={leave.status} />
            </View>
            <View style={styles.dates}>
              <View style={styles.flexOne}>
                <LeaveDates from={leave.from_date} to={leave.to_date} days={leave.days} />
              </View>
              {!!leave.voice && (
                <View style={styles.voice}>
                  <MicIcon size={13} color={palette.accent700} />
                  <Text style={styles.voiceText}>Voice</Text>
                </View>
              )}
            </View>
            {!!leave.reason && (
              <Text style={leaveStyles.text} numberOfLines={3}>
                {leave.reason}
              </Text>
            )}
            <Text style={leaveStyles.muted}>
              {/* In "Waiting for me" they are all with you. */}
              {[`Applied ${istDateTime(leave.created_at)}`, view !== 'MINE' && whereItIs(leave)].filter(Boolean).join(' · ')}
            </Text>
          </Pressable>
        ))
      )}
    </BluePage>
  );
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  boxes: { gap: spacing.xs, backgroundColor: colors.surface, borderRadius: 24, padding: spacing.sm, marginBottom: spacing.sm, ...shadows.raised },
  boxRow: { flexDirection: 'row', gap: spacing.xs },
  box: { flex: 1, alignItems: 'center', borderRadius: 16, borderWidth: 2, borderColor: 'transparent', paddingVertical: spacing.xs, paddingHorizontal: spacing.xxs },
  boxCount: { fontSize: 22, lineHeight: 27, fontWeight: '800' },
  boxLabel: { fontSize: 12, lineHeight: 16, color: colors.textSecondary },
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
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xxs },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.primary100 },
  avatarText: { fontSize: 17, fontWeight: '700', color: palette.primary700 },
  name: { ...typography.subtitle, color: colors.textPrimary },
  dates: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  voice: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: radii.pill, paddingHorizontal: spacing.xs, paddingVertical: 3, backgroundColor: palette.accentBg },
  voiceText: { ...typography.captionMedium, color: palette.accent700 },
});
