import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ReasonSheet } from '../../components/ReasonSheet';
import { Skeleton } from '../../components/Skeleton';
import { ApiError } from '../../api';
import { addComplaintNote, getComplaint, setComplaintStatus, type ComplaintDetail, type ComplaintHistoryEntry } from '../../api/complaints';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, palette, spacing } from '../../theme';
import { HistoryStep, leaveStyles, SoftButton } from '../leave/leaveParts';
import { distanceLabel, InfoLine, istDateTime } from '../supervisor/supervisorShared';
import { ACTIONS, HISTORY_TITLE, NEW_STATUS, sitePlace, type ComplaintAction } from './complaintFormat';
import { ComplaintStatusPill } from './ComplaintStatusPill';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'Complaint'>;

const SUPERVISOR_SEES = 'The supervisor sees what you write.';
const ACTION: Record<ComplaintAction, { label: string; title: string; placeholder: string; done: string }> = {
  start: { label: 'Start work', title: 'Start work on this complaint?', placeholder: 'What will be done', done: 'Work started. The supervisor is told.' },
  resolve: { label: 'Resolve', title: 'Resolve this complaint?', placeholder: 'What was done', done: 'Complaint resolved. The supervisor is told.' },
  close: { label: 'Close', title: 'Close this complaint?', placeholder: 'Why it is closed', done: 'Complaint closed. The supervisor is told.' },
  reopen: { label: 'Reopen', title: 'Reopen this complaint?', placeholder: 'Why it is opened again', done: 'Complaint reopened. The supervisor is told.' },
  note: { label: 'Add note', title: 'Add a note', placeholder: 'Write the note', done: 'Note added.' },
};
const SOFT: Record<ComplaintAction, { color: string; bg: string }> = {
  start: { color: colors.primaryPressed, bg: colors.primarySoftBg },
  resolve: { color: colors.successText, bg: colors.successBg },
  close: { color: colors.textSecondary, bg: colors.surfaceAlt },
  reopen: { color: colors.dangerText, bg: colors.dangerBg },
  note: { color: colors.primaryPressed, bg: colors.primarySoftBg },
};
const STEP_COLOR: Record<ComplaintHistoryEntry['action'], string> = {
  RAISED: palette.danger600,
  IN_PROGRESS: palette.primary600,
  RESOLVED: palette.success600,
  CLOSED: palette.ink400,
  REOPENED: palette.danger600,
  NOTE: palette.warning600,
};

/** One complaint with its history. The operations team acts on it; the supervisor only reads it. */
export function ComplaintScreen({ route }: Props) {
  const { complaintId } = route.params;
  const insets = useSafeAreaInsets();
  const [complaint, setComplaint] = useState<ComplaintDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [asking, setAsking] = useState<ComplaintAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      setError(null);
      try {
        setComplaint(await getComplaint(complaintId));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Could not load the complaint.');
      } finally {
        setRefreshing(false);
      }
    },
    [complaintId],
  );
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  function ask(action: ComplaintAction) {
    setNotice(null);
    setSaveError(null);
    setAsking(action);
  }

  async function save(action: ComplaintAction, note: string) {
    setBusy(true);
    setSaveError(null);
    try {
      if (action === 'note') await addComplaintNote(complaintId, note);
      else await setComplaintStatus(complaintId, NEW_STATUS[action], note);
      setAsking(null);
      setNotice(ACTION[action].done);
      await load();
    } catch (err) {
      // The box stays open, so what was written is not lost.
      setSaveError(err instanceof ApiError ? err.message : 'Could not save. Please try again.');
      if (err instanceof ApiError && err.status === 409) load(); // someone else changed it
    } finally {
      setBusy(false);
    }
  }

  const [first, ...others] = complaint?.can_act ? ACTIONS[complaint.status] : [];
  const sheet = asking ? ACTION[asking] : null;

  return (
    <View style={leaveStyles.flex}>
      <ScreenContainer onRefresh={() => load(true)} refreshing={refreshing} edges={first ? [] : ['bottom']}>
        {!!notice && <Banner message={notice} variant="success" />}
        {!!error && <Banner message={error} variant="error" />}
        {!complaint ? (
          !error && <Skeleton height={220} radius={20} />
        ) : (
          <>
            <View style={leaveStyles.card}>
              <View style={leaveStyles.cardHead}>
                <Text style={leaveStyles.cardTitle}>{complaint.complaint_number}</Text>
                <ComplaintStatusPill status={complaint.status} />
              </View>
              <Text style={[leaveStyles.text, styles.description]}>{complaint.description}</Text>
              <InfoLine label="Site" value={sitePlace(complaint.site)} />
              <InfoLine label="Customer" value={complaint.site.company_name} />
              <InfoLine label="Technician" value={complaint.technician.name} />
              <InfoLine label="Service" value={complaint.job.service} />
              <InfoLine label="Job" value={complaint.job.code} />
              <InfoLine label="Raised by" value={complaint.raised_by.name} />
              {!!complaint.site_visit && (
                <>
                  <InfoLine label="Site visit" value={istDateTime(complaint.site_visit.punch_in_at)} />
                  <InfoLine label="Visit reason" value={complaint.site_visit.visit_reason} />
                  <InfoLine label="Distance" value={distanceLabel(complaint.site_visit.distance_m)} />
                </>
              )}
            </View>
            <Text style={leaveStyles.section}>History</Text>
            <View style={[leaveStyles.card, styles.history]}>
              {complaint.history.map((h, i) => (
                <HistoryStep
                  key={`${h.action}-${i}`}
                  color={STEP_COLOR[h.action]}
                  title={HISTORY_TITLE[h.action]}
                  meta={`${h.by} · ${istDateTime(h.at)}`}
                  // The complaint itself is already in the card above.
                  note={h.action === 'RAISED' ? null : h.note}
                />
              ))}
            </View>
          </>
        )}
      </ScreenContainer>

      {!!first && (
        <View style={[leaveStyles.bar, { paddingBottom: spacing.md + insets.bottom }]}>
          <Button label={ACTION[first].label} onPress={() => ask(first)} style={styles.first} />
          <View style={styles.others}>
            {others.map((action) => (
              <View key={action} style={styles.other}>
                <SoftButton label={ACTION[action].label} color={SOFT[action].color} bg={SOFT[action].bg} onPress={() => ask(action)} />
              </View>
            ))}
          </View>
        </View>
      )}

      <ReasonSheet
        visible={!!sheet}
        title={sheet?.title ?? ''}
        description={SUPERVISOR_SEES}
        placeholder={sheet?.placeholder}
        confirmLabel={asking === 'note' ? 'Save' : sheet?.label ?? ''}
        maxLength={2000}
        loading={busy}
        error={saveError}
        onConfirm={(note) => asking && save(asking, note)}
        onCancel={() => setAsking(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  description: { color: colors.textPrimary, marginBottom: spacing.xs },
  history: { gap: spacing.md },
  first: { marginBottom: spacing.sm },
  others: { flexDirection: 'row', gap: spacing.sm },
  other: { flex: 1 },
});
