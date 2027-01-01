import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { CalendarIcon } from '../../components/icons';
import { ApiError } from '../../api';
import { listAllLeaves, listLeaveInbox, type Leave } from '../../api/leaves';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import { LeaveDates, LeaveStatusPill, leaveStyles, VoicePlayer } from './leaveParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'LeaveRequests'>;
type Lists = { waiting: Leave[]; all: Leave[] };

/**
 * Approvers' leave: the supervisor (their team), the Service Coordinator and the Operations Manager
 * (their branch). Waiting = needs an answer from you (oldest first); All = every request.
 */
export function LeaveRequestsScreen({ navigation }: Props) {
  const [tab, setTab] = useState<keyof Lists>('waiting');
  const [lists, setLists] = useState<Lists | null>(null);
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

  const shown = lists?.[tab];
  return (
    <View style={leaveStyles.flex}>
      <View style={styles.tabs}>
        {(['waiting', 'all'] as const).map((key) => (
          <Pressable
            key={key}
            style={[styles.tab, tab === key && styles.tabOn]}
            onPress={() => setTab(key)}
            accessibilityRole="button"
            accessibilityState={{ selected: tab === key }}
          >
            <Text style={[styles.tabText, tab === key && styles.tabTextOn]}>
              {key === 'all' ? 'All' : `Waiting${lists ? ` (${lists.waiting.length})` : ''}`}
            </Text>
          </Pressable>
        ))}
      </View>
      <ScreenContainer onRefresh={() => load(true)} refreshing={refreshing}>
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
            title={tab === 'waiting' ? 'No leave requests waiting' : 'No leave requests yet'}
            subtitle={tab === 'waiting' ? 'Leave that reaches you for a decision appears here.' : 'Leave technicians apply for appears here.'}
          />
        ) : (
          shown.map((leave) => (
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
              {(!!leave.supervisor || !!leave.branch) && (
                <Text style={leaveStyles.muted} numberOfLines={1}>
                  {[leave.supervisor && `Supervisor: ${leave.supervisor.name}`, leave.branch?.name].filter(Boolean).join(' · ')}
                </Text>
              )}
              <LeaveDates from={leave.from_date} to={leave.to_date} days={leave.days} />
              {!!leave.reason && (
                <Text style={leaveStyles.text} numberOfLines={3}>
                  {leave.reason}
                </Text>
              )}
              {!!leave.voice && <VoicePlayer path={leave.voice.path} seconds={leave.voice.duration_seconds} />}
              {/* In All: where a pending request is now (in Waiting they are all with you). */}
              {tab === 'all' && leave.status === 'PENDING' && (
                <Text style={leaveStyles.muted}>With the {leave.current_level_label}</Text>
              )}
            </Pressable>
          ))
        )}
      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: spacing.xs, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xxs },
  tab: {
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  tabOn: { backgroundColor: colors.primary },
  tabText: { ...typography.captionMedium, color: colors.textMuted },
  tabTextOn: { color: colors.textOnPrimary },
});
