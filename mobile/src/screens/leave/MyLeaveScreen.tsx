import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { CalendarIcon } from '../../components/icons';
import { ApiError } from '../../api';
import { cancelLeave, listMyLeaves, type Leave } from '../../api/leaves';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, spacing, typography } from '../../theme';
import { daysLabel, leaveNote, leaveRange } from './leaveFormat';
import { LeaveStatusPill, leaveStyles, VoicePlayer } from './leaveParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'MyLeave'>;

/** Technician: own leave requests, newest first, and Apply for leave. */
export function MyLeaveScreen({ navigation, route }: Props) {
  const insets = useSafeAreaInsets();
  const [leaves, setLeaves] = useState<Leave[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toCancel, setToCancel] = useState<Leave | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      setLeaves(await listMyLeaves());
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

  return (
    <View style={leaveStyles.flex}>
      <ScreenContainer edges={[]} onRefresh={() => load(true)} refreshing={refreshing}>
        {route.params?.sent && <Banner message="Your leave request is sent." variant="success" />}
        {!!error && <Banner message={error} variant="error" />}
        {leaves === null ? (
          !error && (
            <>
              <Skeleton height={120} radius={20} style={leaveStyles.gap} />
              <Skeleton height={120} radius={20} style={leaveStyles.gap} />
            </>
          )
        ) : leaves.length === 0 ? (
          <EmptyState icon={<CalendarIcon size={28} color={colors.textMuted} />} title="No leave yet" subtitle="Leave you apply for appears here." />
        ) : (
          leaves.map((leave) => {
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
                <Text style={leaveStyles.muted}>{daysLabel(leave.days)}</Text>
                {!!leave.reason && (
                  <Text style={leaveStyles.text} numberOfLines={3}>
                    {leave.reason}
                  </Text>
                )}
                {!!leave.voice && <VoicePlayer path={leave.voice.path} seconds={leave.voice.duration_seconds} />}
                {!!note && <Text style={leaveStyles.muted}>{note}</Text>}
                {leave.status === 'PENDING' && (
                  <Pressable style={styles.cancel} onPress={() => setToCancel(leave)} accessibilityRole="button">
                    <Text style={styles.cancelText}>Cancel request</Text>
                  </Pressable>
                )}
              </Pressable>
            );
          })
        )}
      </ScreenContainer>
      <View style={[leaveStyles.bar, { paddingBottom: spacing.md + insets.bottom }]}>
        <Button
          label="+ Apply for leave"
          onPress={() => {
            navigation.setParams({ sent: undefined });
            navigation.navigate('ApplyLeave');
          }}
        />
      </View>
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
  cancel: { alignSelf: 'flex-start', minHeight: 40, justifyContent: 'center', marginBottom: -spacing.xs },
  cancelText: { ...typography.captionMedium, color: colors.dangerText },
});
