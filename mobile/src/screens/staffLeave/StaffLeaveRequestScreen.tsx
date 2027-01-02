import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError } from '../../api';
import { cancelStaffLeave, decideStaffLeave, getStaffLeave, takeBackStaffLeave, type StaffLeaveDetail } from '../../api/staffLeaves';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ReasonSheet } from '../../components/ReasonSheet';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Skeleton } from '../../components/Skeleton';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, spacing, typography } from '../../theme';
import { showRole } from '../../utils/roleDisplay';
import { daysLabel, forwardNote, leaveRange } from '../leave/leaveFormat';
import { LeaveHeader } from '../leave/LeaveHeader';
import { LeaveStatusPill, leaveStyles, SoftButton } from '../leave/leaveParts';
import { APPROVE_GREEN, BOX } from '../leave/LeaveRequestScreen';
import { InfoLine, istDateTime } from '../supervisor/supervisorShared';
import { staffLeaveNote } from './staffLeaveFormat';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'StaffLeaveRequest'>;
type Answer = 'approve' | 'reject' | 'forward';
type Action = Answer | 'cancel' | 'takeBack';

/** One staff leave request. The server says what the person may do. */
export function StaffLeaveRequestScreen({ route }: Props) {
  const { leaveId } = route.params;
  const insets = useSafeAreaInsets();
  const [leave, setLeave] = useState<StaffLeaveDetail | null>(null);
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
        setLeave(await getStaffLeave(leaveId));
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

  const name = leave?.applicant.name ?? 'The person who applied';
  const next = leave?.forward_to?.name ?? 'the next manager';
  const done: Record<Action, string> = {
    approve: `Leave approved. ${name} is notified.`,
    reject: `Leave rejected. ${name} is notified.`,
    forward: `Forwarded to ${next}. Both ${next} and ${name} are notified.`,
    cancel: 'Your leave request is cancelled.',
    takeBack: 'Taken back. It waits for your answer again.',
  };

  function ask(action: Action) {
    setNotice(null);
    setBoxError(null);
    setAsking(action);
  }

  async function run(action: Action, note?: string) {
    setBusy(true);
    setBoxError(null);
    try {
      if (action === 'cancel') await cancelStaffLeave(leaveId);
      else if (action === 'takeBack') await takeBackStaffLeave(leaveId);
      else await decideStaffLeave(leaveId, action, note);
      setAsking(null);
      setNotice(done[action]);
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
  const answer = asking === null || asking === 'cancel' || asking === 'takeBack' ? null : asking;
  const box = BOX[answer ?? 'approve'];
  const about =
    answer === 'forward'
      ? `It goes to ${next} to decide. You can take it back until they answer.`
      : answer === 'reject'
        ? `${name} sees this reason.`
        : `${name} · ${what}`;

  return (
    <View style={leaveStyles.flex}>
      <LeaveHeader title={leave?.applicant.name ?? 'Leave request'} note={what} right={!!leave && <LeaveStatusPill status={leave.status} />} />
      <ScreenContainer edges={[]} refreshing={refreshing} onRefresh={() => load(true)}>
        {!!notice && <Banner message={notice} variant="success" />}
        {!!error && <Banner message={error} variant="error" />}
        {!leave ? (
          !error && <Skeleton height={160} radius={24} />
        ) : (
          <>
            <View style={leaveStyles.card}>
              {!!leave.applicant.role && <InfoLine label="Role" value={showRole(leave.applicant.role)} />}
              {!!leave.applicant.phone && <InfoLine label="Phone" value={leave.applicant.phone} />}
              <InfoLine label="Applied" value={istDateTime(leave.created_at)} />
              <InfoLine label="Reason" value={leave.reason} />
              {!!sentNote && <InfoLine label={`Note from ${sentNote.by}`} value={sentNote.note} />}
              {!!staffLeaveNote(leave) && <InfoLine label="Status" value={staffLeaveNote(leave)} />}
              {!!leave.decision_note && <InfoLine label={leave.status === 'REJECTED' ? 'Why rejected' : 'Note'} value={leave.decision_note} />}
            </View>
          </>
        )}
      </ScreenContainer>
      {!!leave && (leave.can_approve || leave.can_cancel || leave.can_take_back) && (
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
          {leave.can_forward && !!leave.forward_to && <Text style={styles.next}>Forward sends it to {leave.forward_to.name}.</Text>}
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
        description={`${leave?.approver.name ?? 'The manager'} has not answered yet. You will approve, reject or forward it yourself.`}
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
  approve: { backgroundColor: APPROVE_GREEN, marginBottom: spacing.sm },
  pair: { flexDirection: 'row', gap: spacing.sm },
  half: { flex: 1 },
  next: { ...typography.caption, color: colors.textMuted, textAlign: 'center', marginTop: spacing.xs },
});
