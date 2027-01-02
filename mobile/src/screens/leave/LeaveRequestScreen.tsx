import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ReasonSheet } from '../../components/ReasonSheet';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Skeleton } from '../../components/Skeleton';
import { ApiError } from '../../api';
import { cancelLeave, decideLeave, getLeave, isSupervisorLeave, nextLevelLabel, takeBackLeave, type LeaveDetail } from '../../api/leaves';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, shadows, spacing, typography } from '../../theme';
import { InfoLine, istDateTime } from '../supervisor/supervisorShared';
import { ApprovalLine } from './ApprovalLine';
import { LeaveHeader } from './LeaveHeader';
import { approvalSteps, daysLabel, forwardNote, leaveRange } from './leaveFormat';
import { LeaveStatusPill, leaveStyles, SoftButton, VoicePlayer } from './leaveParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'LeaveRequest'>;
type Action = 'approve' | 'reject' | 'forward' | 'cancel' | 'takeBack';

const DONE: Record<Action, string> = {
  approve: 'Leave approved. The person who applied is told.',
  reject: 'Leave rejected. The person who applied is told.',
  forward: 'Leave request forwarded.',
  cancel: 'Your leave request is cancelled.',
  takeBack: 'Taken back. It waits for your answer again.',
};

export const APPROVE_GREEN = '#15803D';
/** What the box asks for each answer. A note is only needed to reject. */
export const BOX = {
  approve: { title: 'Approve this leave?', label: 'Approve', placeholder: 'Write a note (if you want)', minLength: 0, color: APPROVE_GREEN },
  forward: { title: 'Forward this request?', label: 'Forward', placeholder: 'Write a note (if you want)', minLength: 0, color: undefined },
  reject: { title: 'Reject this leave?', label: 'Reject', placeholder: 'Write the reason', minLength: 3, color: undefined },
};

/** One leave request. The server says what the person may do: approve, reject, forward, take back or cancel. */
export function LeaveRequestScreen({ route }: Props) {
  const { leaveId } = route.params;
  const insets = useSafeAreaInsets();
  const [leave, setLeave] = useState<LeaveDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [asking, setAsking] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [boxError, setBoxError] = useState<string | null>(null);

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
    setBoxError(null);
    setAsking(action);
  }

  async function run(action: Action, note?: string) {
    setBusy(true);
    setBoxError(null);
    try {
      if (action === 'cancel') await cancelLeave(leaveId);
      else if (action === 'takeBack') await takeBackLeave(leaveId);
      else await decideLeave(leaveId, action, note);
      setAsking(null);
      setNotice(DONE[action]);
      await load();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Could not save. Please try again.';
      const changed = err instanceof ApiError && (err.status === 409 || err.status === 403); // someone else was first
      // Otherwise the box stays open, so what was written is not lost.
      if (action !== 'cancel' && action !== 'takeBack' && !changed) setBoxError(message);
      else {
        setAsking(null);
        await load();
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  const sentNote = leave?.can_approve ? forwardNote(leave) : null; // only for who answers it now
  const what = leave ? `${leaveRange(leave.from_date, leave.to_date)} · ${daysLabel(leave.days)}` : '';
  // Supervisor -> Service Coordinator -> Operations Manager: who gets it when this level forwards.
  const nextLevel = leave ? nextLevelLabel(leave.current_level) : null;
  const answer = asking === null || asking === 'cancel' || asking === 'takeBack' ? null : asking;
  const box = BOX[answer ?? 'approve'];
  const about =
    answer === 'forward'
      ? `It goes to the ${nextLevel ?? 'next approver'} to decide. You can take it back until they answer.`
      : answer === 'reject'
        ? `${leave?.technician.name ?? 'The person who applied'} sees this reason.`
        : `${leave?.technician.name ?? ''} · ${what}`;

  return (
    <View style={leaveStyles.flex}>
      <LeaveHeader title={leave?.technician.name ?? 'Leave request'} note={leave ? what : ''} right={!!leave && <LeaveStatusPill status={leave.status} />} />
      <ScreenContainer edges={[]} refreshing={refreshing} onRefresh={() => load(true)}>
        {!!notice && <Banner message={notice} variant="success" />}
        {!!error && <Banner message={error} variant="error" />}
        {!leave ? (
          !error && <Skeleton height={160} radius={24} />
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Approval</Text>
              <ApprovalLine steps={approvalSteps(leave)} plain={leave.status === 'PENDING'} />
              {!!leave.decision_note && leave.status !== 'PENDING' && (
                <Text style={styles.decision}>
                  {leave.status === 'REJECTED' ? 'Reason: ' : 'Note: '}
                  {leave.decision_note}
                </Text>
              )}
            </View>
            <View style={styles.card}>
              {isSupervisorLeave(leave) && <InfoLine label="Role" value="Supervisor" />}
              {!!leave.technician.phone && <InfoLine label="Phone" value={leave.technician.phone} />}
              {!!leave.branch && <InfoLine label="Branch" value={leave.branch.name} />}
              {!!leave.supervisor && <InfoLine label="Supervisor" value={leave.supervisor.name} />}
              <InfoLine label="Applied" value={istDateTime(leave.created_at)} />
              {!!leave.reason && <InfoLine label="Reason" value={leave.reason} />}
              {!!sentNote && <InfoLine label={`Note from ${sentNote.by}`} value={sentNote.note} />}
              {!!leave.voice && <VoicePlayer path={leave.voice.path} seconds={leave.voice.duration_seconds} />}
            </View>
          </>
        )}
      </ScreenContainer>
      {!!leave &&
          (leave.can_approve || leave.can_cancel || leave.can_take_back) && (
            <View style={[leaveStyles.bar, { paddingBottom: insets.bottom + spacing.md }]}>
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
              {leave.can_take_back && <Button label="Take back" onPress={() => ask('takeBack')} />}
              {leave.can_cancel && <SoftButton label="Cancel request" color={colors.dangerText} bg={colors.dangerBg} onPress={() => ask('cancel')} />}
            </View>
          )}

      <ConfirmSheet
        visible={asking === 'cancel'}
        title="Cancel this request?"
        description={what}
        confirmLabel="Yes, cancel"
        cancelLabel="No, keep it"
        destructive
        loading={busy}
        onConfirm={() => run('cancel')}
        onCancel={() => setAsking(null)}
      />
      <ConfirmSheet
        visible={asking === 'takeBack'}
        title="Take back this request?"
        description={`The ${leave?.current_level_label ?? 'next approver'} has not answered yet. You will approve, reject or forward it yourself.`}
        confirmLabel="Yes, take back"
        cancelLabel="No"
        loading={busy}
        onConfirm={() => run('takeBack')}
        onCancel={() => setAsking(null)}
      />
      <ReasonSheet
        visible={answer !== null}
        title={box.title}
        description={about}
        placeholder={box.placeholder}
        confirmLabel={box.label}
        confirmColor={box.color}
        minLength={box.minLength}
        loading={busy}
        error={boxError}
        onConfirm={(note) => answer && run(answer, note || undefined)}
        onCancel={() => setAsking(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 24, padding: spacing.md, marginBottom: spacing.sm, ...shadows.raised },
  cardTitle: { ...typography.bodyMedium, color: colors.textPrimary, marginBottom: spacing.sm },
  decision: { ...typography.body, color: colors.textSecondary, marginTop: spacing.sm },
  approve: { backgroundColor: APPROVE_GREEN, marginBottom: spacing.sm },
  pair: { flexDirection: 'row', gap: spacing.sm },
  half: { flex: 1 },
});
