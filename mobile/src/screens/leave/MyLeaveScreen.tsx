import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { CalendarIcon } from '../../components/icons';
import { ApiError } from '../../api';
import { cancelLeave, getLeave, listMyLeaves, type Leave, type LeaveStatus } from '../../api/leaves';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, shadows, spacing, typography } from '../../theme';
import { istToday } from '../../utils/supervisorVisits';
import { FilterChips } from '../supervisor/FilterChips';
import { istDateTime, istTime } from '../supervisor/supervisorShared';
import { ApprovalLine } from './ApprovalLine';
import { approvalSteps, daysLabel, leaveNote, leaveRange, type ApprovalStep } from './leaveFormat';
import { LeaveHeader } from './LeaveHeader';
import { LeaveStatusPill, leaveStyles, VoicePlayer } from './leaveParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'MyLeave'>;

type Filter = 'ALL' | LeaveStatus;
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'CANCELLED', label: 'Cancelled' },
];

const appliedAt = (at: string) => (at.slice(0, 10) === istToday() ? `applied today ${istTime(at)}` : `applied ${istDateTime(at)}`);

/** Technician or supervisor: own leave requests, newest first, and Apply for leave. */
export function MyLeaveScreen({ navigation, route }: Props) {
  const insets = useSafeAreaInsets();
  const [leaves, setLeaves] = useState<Leave[] | null>(null);
  // The step line of the pending ones: who forwarded it is only in each request's history.
  const [steps, setSteps] = useState<Record<string, ApprovalStep[]>>({});
  const [filter, setFilter] = useState<Filter>('ALL');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toCancel, setToCancel] = useState<Leave | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const list = await listMyLeaves();
      setLeaves(list);
      const pending = list.filter((l) => l.status === 'PENDING').slice(0, 10);
      // One that does not load only misses its line.
      const details = await Promise.all(pending.map((l) => getLeave(l.id).catch(() => null)));
      setSteps(Object.fromEntries(details.flatMap((d) => (d ? [[d.id, approvalSteps(d)]] : []))));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your leave requests.');
    } finally {
      setRefreshing(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  async function confirmCancel() {
    if (!toCancel) return;
    setCancelling(true);
    let failed: string | null = null;
    try {
      await cancelLeave(toCancel.id);
      navigation.setParams({ sent: undefined });
    } catch (err) {
      failed = err instanceof ApiError ? err.message : 'Could not cancel the request.';
    }
    setToCancel(null);
    setCancelling(false);
    await load();
    if (failed) setError(failed);
  }

  const shown = leaves && leaves.filter((l) => filter === 'ALL' || l.status === filter);
  return (
    <View style={leaveStyles.flex}>
      <LeaveHeader title="My leave" note={!leaves ? 'Your requests' : `${leaves.length} ${leaves.length === 1 ? 'request' : 'requests'}`} />
      <ScreenContainer edges={[]} onRefresh={() => load(true)} refreshing={refreshing}>
        {route.params?.sent && <Banner message="Your leave request is sent." variant="success" />}
        {!!error && <Banner message={error} variant="error" />}
        <View style={styles.filters}>
          <FilterChips options={FILTERS} selected={filter} onPick={setFilter} />
        </View>
        {!shown ? (
          !error && (
            <>
              <Skeleton height={120} radius={20} style={leaveStyles.gap} />
              <Skeleton height={120} radius={20} style={leaveStyles.gap} />
            </>
          )
        ) : shown.length === 0 ? (
          <EmptyState icon={<CalendarIcon size={28} color={colors.textMuted} />} title={filter === 'ALL' ? 'No leave yet' : 'Nothing here'} subtitle="Leave you apply for appears here." />
        ) : (
          shown.map((leave) => {
            const note = leaveNote(leave);
            return (
              <Pressable
                key={leave.id}
                style={({ pressed }) => [leaveStyles.card, pressed && leaveStyles.pressed]}
                onPress={() => navigation.navigate('LeaveRequest', { leaveId: leave.id })}
                accessibilityRole="button"
              >
                <View style={leaveStyles.cardHead}>
                  <Text style={leaveStyles.cardTitle}>{leaveRange(leave.from_date, leave.to_date)}</Text>
                  <LeaveStatusPill status={leave.status} />
                </View>
                <Text style={leaveStyles.muted}>
                  {daysLabel(leave.days)} · {appliedAt(leave.created_at)}
                </Text>
                {!!leave.reason && (
                  <Text style={leaveStyles.text} numberOfLines={3}>
                    {leave.reason}
                  </Text>
                )}
                {!!leave.voice && <VoicePlayer path={leave.voice.path} seconds={leave.voice.duration_seconds} />}
                {leave.status === 'PENDING' && steps[leave.id] ? (
                  <View style={styles.steps}>
                    <ApprovalLine steps={steps[leave.id]} plain />
                  </View>
                ) : (
                  !!note && <Text style={leave.status === 'APPROVED' ? leaveStyles.approved : leaveStyles.muted}>{note}</Text>
                )}
                {leave.status === 'REJECTED' && !!leave.decision_note && (
                  <Text style={leaveStyles.rejected}>
                    <Text style={leaveStyles.bold}>Reason:</Text> {leave.decision_note}
                  </Text>
                )}
                {leave.status === 'PENDING' && (
                  <Pressable style={styles.cancel} onPress={() => setToCancel(leave)} accessibilityRole="button">
                    <Text style={styles.cancelText}>Cancel request</Text>
                  </Pressable>
                )}
              </Pressable>
            );
          })
        )}
        {/* Room for the button over the list. */}
        <View style={styles.room} />
      </ScreenContainer>
      <Pressable
        style={({ pressed }) => [styles.apply, { bottom: spacing.lg + insets.bottom }, pressed && leaveStyles.pressed]}
        onPress={() => {
          navigation.setParams({ sent: undefined });
          navigation.navigate('ApplyLeave');
        }}
        accessibilityRole="button"
        accessibilityLabel="Apply for leave"
      >
        <Text style={styles.applyText}>+ Apply for leave</Text>
      </Pressable>
      <ConfirmSheet
        visible={!!toCancel}
        title="Cancel this request?"
        description={toCancel ? `Your leave for ${leaveRange(toCancel.from_date, toCancel.to_date)} will not be asked for any more.` : ''}
        confirmLabel="Yes, cancel"
        cancelLabel="No, keep it"
        destructive
        loading={cancelling}
        onConfirm={confirmCancel}
        onCancel={() => setToCancel(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  filters: { marginHorizontal: -spacing.md, marginTop: -spacing.xs, marginBottom: spacing.xs },
  steps: { marginTop: spacing.sm },
  room: { height: 80 },
  apply: { position: 'absolute', right: spacing.lg, minHeight: 54, justifyContent: 'center', borderRadius: 27, paddingHorizontal: spacing.lg, backgroundColor: colors.primary, ...shadows.floating },
  applyText: { ...typography.button, color: colors.textOnPrimary },
  cancel: { alignSelf: 'flex-start', minHeight: 40, justifyContent: 'center', marginBottom: -spacing.xs },
  cancelText: { ...typography.captionMedium, color: colors.dangerText },
});
