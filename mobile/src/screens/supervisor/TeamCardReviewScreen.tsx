import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ReasonSheet } from '../../components/ReasonSheet';
import { Skeleton } from '../../components/Skeleton';
import { ApiError } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { TeamCardDetail } from '../../api/supervisor';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { InfoLine, PhotoStrip, istDate, istDateTime, useAuthHeader } from './supervisorShared';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'TeamCardReview'>;

const STATUS_LABEL = { PENDING: 'Waiting for approval', APPROVED: 'Approved', REJECTED: 'Rejected' } as const;
const ACTION_LABEL: Record<string, string> = {
  UPLOADED: 'Uploaded',
  REPLACED: 'Photos replaced',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Approval withdrawn',
};

/** One team card: photos (tap to zoom), outlet, month, technician, note, that month's visits; Approve / Reject. */
export function TeamCardReviewScreen({ route, navigation }: Props) {
  const { cardId } = route.params;
  const insets = useSafeAreaInsets();
  const auth = useAuthHeader();
  const [card, setCard] = useState<TeamCardDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      setCard(await supervisorApi.getTeamCard(cardId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the card.');
    } finally {
      setRefreshing(false);
    }
  }, [cardId]);

  useEffect(() => {
    load();
  }, [load]);

  async function approve() {
    setBusy('approve');
    setActionError(null);
    try {
      await supervisorApi.approveCard(cardId);
      setConfirmApprove(false);
      navigation.goBack();
    } catch (err) {
      setConfirmApprove(false);
      setActionError(err instanceof ApiError ? err.message : 'Could not approve the card.');
      load();
    } finally {
      setBusy(null);
    }
  }

  async function reject(reason: string) {
    setBusy('reject');
    setActionError(null);
    try {
      await supervisorApi.rejectCard(cardId, reason);
      setRejectOpen(false);
      navigation.goBack();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not reject the card.');
    } finally {
      setBusy(null);
    }
  }

  const pending = card?.status === 'PENDING';

  return (
    <View style={styles.flex}>
      <ScreenContainer onRefresh={() => load(true)} refreshing={refreshing}>
        {!!error && <Banner message={error} variant="error" />}
        {!!actionError && !rejectOpen && <Banner message={actionError} variant="error" />}
        {!card && !error ? (
          <Skeleton height={240} radius={16} />
        ) : card ? (
          <>
            <View style={styles.section}>
              <Text style={styles.title}>{card.site_name || card.company_name}</Text>
              <Text style={styles.subtitle}>
                {card.company_name}
                {card.city ? ` · ${card.city}` : ''}
              </Text>
              <View style={[styles.statusPill, card.status === 'APPROVED' ? styles.ok : card.status === 'REJECTED' ? styles.bad : styles.wait]}>
                <Text style={styles.statusText}>{STATUS_LABEL[card.status]}</Text>
              </View>
              <InfoLine label="Month" value={card.label} />
              <InfoLine label="Technician" value={card.technician.name} />
              <InfoLine label="Uploaded" value={istDateTime(card.uploaded_at)} />
              {!!card.note && <InfoLine label="Note" value={card.note} />}
              {card.status === 'REJECTED' && <InfoLine label="Reason" value={card.reject_reason} />}
              {!!card.reviewed_by && <InfoLine label="Reviewed by" value={`${card.reviewed_by}, ${istDateTime(card.reviewed_at)}`} />}
            </View>

            <Text style={styles.sectionTitle}>Photos ({card.photos.length})</Text>
            <View style={styles.section}>
              {card.photos.length ? <PhotoStrip photos={card.photos} auth={auth} size={96} /> : <Text style={styles.muted}>No photos</Text>}
            </View>

            <Text style={styles.sectionTitle}>Visits at this outlet in {card.label}</Text>
            <View style={styles.section}>
              {card.visits.length === 0 ? (
                <Text style={styles.muted}>No completed visits found</Text>
              ) : (
                card.visits.map((v) => (
                  <View key={v.visit_id} style={styles.visitRow}>
                    <Text style={styles.visitTitle}>
                      {istDate(v.date)} · {v.service || v.job_code}
                    </Text>
                    <Text style={styles.muted}>
                      {v.job_code} #{v.visit_number} · {v.technicians}
                    </Text>
                  </View>
                ))
              )}
            </View>

            {card.history.length > 0 && (
              <>
                <Text style={styles.sectionTitle}>History</Text>
                <View style={styles.section}>
                  {card.history.map((h, i) => (
                    <Text key={i} style={styles.historyLine}>
                      {ACTION_LABEL[h.action] || h.action}
                      {h.by ? ` by ${h.by}` : ''} · {istDateTime(h.at)}
                      {h.reason ? ` - ${h.reason}` : ''}
                    </Text>
                  ))}
                </View>
              </>
            )}
          </>
        ) : null}
      </ScreenContainer>

      {pending && (
        <View style={[styles.actionBar, { paddingBottom: spacing.md + insets.bottom }]}>
          <Button label="Reject" variant="secondary" onPress={() => { setActionError(null); setRejectOpen(true); }} disabled={!!busy} style={styles.action} />
          <Button label="Approve" onPress={() => setConfirmApprove(true)} disabled={!!busy} style={styles.action} />
        </View>
      )}

      <ConfirmSheet
        visible={confirmApprove}
        title="Approve this card?"
        description="The card is approved and shown to the customer in the client portal at once."
        confirmLabel="Approve"
        loading={busy === 'approve'}
        onConfirm={approve}
        onCancel={() => setConfirmApprove(false)}
      />
      <ReasonSheet
        visible={rejectOpen}
        title="Reject this card?"
        description="The technician gets a notification with your reason and uploads new photos."
        placeholder="Why is it rejected"
        confirmLabel="Reject"
        maxLength={300}
        loading={busy === 'reject'}
        error={rejectOpen ? actionError : null}
        onConfirm={reject}
        onCancel={() => setRejectOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  section: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.lg,
    ...shadows.card,
  },
  sectionTitle: { ...typography.captionMedium, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: spacing.sm },
  title: { ...typography.subtitle, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textMuted, marginTop: 2 },
  statusPill: { alignSelf: 'flex-start', borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 4, marginVertical: spacing.sm },
  ok: { backgroundColor: colors.successBg },
  bad: { backgroundColor: colors.dangerBg },
  wait: { backgroundColor: colors.warningBg },
  statusText: { ...typography.captionMedium, color: colors.textPrimary },
  muted: { ...typography.caption, color: colors.textMuted },
  visitRow: { paddingVertical: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider },
  visitTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  historyLine: { ...typography.caption, color: colors.textSecondary, paddingVertical: 2 },
  actionBar: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  action: { flex: 1 },
});
