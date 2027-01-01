import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ReasonSheet } from '../../components/ReasonSheet';
import { Skeleton } from '../../components/Skeleton';
import { ApiError } from '../../api';
import { cancelLeave, decideLeave, getLeave, LEVEL_LABEL as LEVEL, nextLevelLabel, type LeaveDetail, type LeaveHistoryEntry } from '../../api/leaves';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, palette, spacing, typography } from '../../theme';
import { istDateTime } from '../supervisor/supervisorShared';
import { daysLabel, leaveRange } from './leaveFormat';
import { HistoryStep, LeaveDates, LeaveStatusPill, leaveStyles, SoftButton, VoicePlayer } from './leaveParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'LeaveRequest'>;
type Action = 'approve' | 'reject' | 'forward' | 'cancel';

const DONE: Record<Action, string> = {
  approve: 'Leave approved. The technician is told.',
  reject: 'Leave rejected. The technician is told.',
  forward: 'Leave request forwarded.',
  cancel: 'Your leave request is cancelled.',
};

function historyTitle(h: LeaveHistoryEntry): string {
  if (h.action === 'FORWARDED') return h.to_level ? `Forwarded to the ${LEVEL[h.to_level]}` : 'Forwarded';
  return { APPLIED: 'Applied', APPROVED: 'Approved', REJECTED: 'Rejected', CANCELLED: 'Cancelled' }[h.action];
}

/** One leave request with its history. The server says what the person may do: approve, reject, forward or cancel. */
export function LeaveRequestScreen({ route }: Props) {
  const { leaveId } = route.params;
  const insets = useSafeAreaInsets();
  const [leave, setLeave] = useState<LeaveDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [asking, setAsking] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejectError, setRejectError] = useState<string | null>(null);

  const load = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      setError(null);
      try {
        setLeave(await getLeave(leaveId));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Could not load the leave request.');
      } finally {
        setRefreshing(false);
      }
    },
    [leaveId],
  );
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  function ask(action: Action) {
    setNotice(null);
    setRejectError(null);
    setAsking(action);
  }

  async function run(action: Action, note?: string) {
    setBusy(true);
    setRejectError(null);
    try {
      if (action === 'cancel') await cancelLeave(leaveId);
      else await decideLeave(leaveId, action, note);
      setAsking(null);
      setNotice(DONE[action]);
      await load();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Could not save. Please try again.';
      // The reject box stays open, so the written reason is not lost.
      if (action === 'reject') setRejectError(message);
      else {
        setAsking(null);
        await load(); // someone else may have decided it
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  const what = leave ? `${leaveRange(leave.from_date, leave.to_date)} · ${daysLabel(leave.days)}` : '';
  // Supervisor -> Service Coordinator -> Operations Manager: who gets it when this level forwards.
  const nextLevel = leave ? nextLevelLabel(leave.current_level) : null;
  const confirm: Record<Exclude<Action, 'reject'>, { title: string; description: string; label: string }> = {
    approve: { title: 'Approve this leave?', description: `${leave?.technician.name ?? ''} · ${what}`, label: 'Approve' },
    forward: {
      title: 'Forward this request?',
      description: `It goes to the ${nextLevel ?? 'next approver'} to decide. You cannot approve or reject it after that.`,
      label: 'Forward',
    },
    cancel: { title: 'Cancel this request?', description: what, label: 'Yes, cancel' },
  };
  const sheet = asking && asking !== 'reject' ? confirm[asking] : null;

  return (
    <View style={leaveStyles.flex}>
      <ScreenContainer onRefresh={() => load(true)} refreshing={refreshing} edges={leave?.can_approve || leave?.can_cancel ? [] : ['bottom']}>
        {!!notice && <Banner message={notice} variant="success" />}
        {!!error && <Banner message={error} variant="error" />}
        {!leave ? (
          !error && <Skeleton height={160} radius={20} />
        ) : (
          <>
            <View style={leaveStyles.card}>
              <View style={leaveStyles.cardHead}>
                <Text style={leaveStyles.cardTitle}>{leave.technician.name}</Text>
                <LeaveStatusPill status={leave.status} />
              </View>
              {(!!leave.supervisor || !!leave.branch) && (
                <Text style={leaveStyles.muted}>
                  {[leave.supervisor && `Supervisor: ${leave.supervisor.name}`, leave.branch?.name].filter(Boolean).join(' · ')}
                </Text>
              )}
              <LeaveDates from={leave.from_date} to={leave.to_date} days={leave.days} />
              {!!leave.reason && <Text style={leaveStyles.text}>{leave.reason}</Text>}
              {!!leave.voice && <VoicePlayer path={leave.voice.path} seconds={leave.voice.duration_seconds} />}
            </View>
            <Text style={leaveStyles.section}>History</Text>
            <View style={[leaveStyles.card, styles.history]}>
              {leave.history.map((h, i) => (
                <HistoryStep
                  key={`${h.action}-${i}`}
                  color={h.action === 'REJECTED' ? palette.danger600 : h.action === 'CANCELLED' ? palette.ink400 : palette.success600}
                  title={historyTitle(h)}
                  meta={`${h.by} · ${istDateTime(h.at)}`}
                  // The reason written when applying is already in the card above.
                  note={h.action === 'APPLIED' ? null : h.note}
                />
              ))}
              {leave.status === 'PENDING' && (
                <HistoryStep color={palette.warning600} title={leave.can_approve ? 'Waiting for you' : 'Waiting'} meta={leave.current_level_label} />
              )}
            </View>
          </>
        )}
      </ScreenContainer>

      {!!leave && (leave.can_approve || leave.can_cancel) && (
        <View style={[leaveStyles.bar, { paddingBottom: spacing.md + insets.bottom }]}>
          {leave.can_approve && <Button label="Approve" onPress={() => ask('approve')} style={styles.approve} />}
          {(leave.can_reject || leave.can_forward) && (
            <View style={styles.pair}>
              {leave.can_reject && (
                <View style={styles.half}>
                  <SoftButton label="Reject" color={colors.dangerText} bg={colors.dangerBg} onPress={() => ask('reject')} />
                </View>
              )}
              {leave.can_forward && (
                <View style={styles.half}>
                  <SoftButton label="Forward" color={colors.primaryPressed} bg={colors.primarySoftBg} onPress={() => ask('forward')} />
                </View>
              )}
            </View>
          )}
          {leave.can_forward && <Text style={styles.hint}>Forward sends it to the {nextLevel ?? 'next approver'}</Text>}
          {leave.can_cancel && <SoftButton label="Cancel request" color={colors.dangerText} bg={colors.dangerBg} onPress={() => ask('cancel')} />}
        </View>
      )}

      <ConfirmSheet
        visible={!!sheet}
        title={sheet?.title ?? ''}
        description={sheet?.description ?? ''}
        confirmLabel={sheet?.label ?? ''}
        cancelLabel={asking === 'cancel' ? 'No, keep it' : undefined}
        destructive={asking === 'cancel'}
        loading={busy}
        onConfirm={() => asking && run(asking)}
        onCancel={() => setAsking(null)}
      />
      <ReasonSheet
        visible={asking === 'reject'}
        title="Reject this leave?"
        description="The technician sees this reason."
        confirmLabel="Reject"
        loading={busy}
        error={rejectError}
        onConfirm={(reason) => run('reject', reason)}
        onCancel={() => setAsking(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  history: { gap: spacing.md },
  approve: { backgroundColor: '#15803D', marginBottom: spacing.sm },
  pair: { flexDirection: 'row', gap: spacing.sm },
  half: { flex: 1 },
  hint: { ...typography.caption, color: colors.textMuted, textAlign: 'center', marginTop: spacing.xs },
});
