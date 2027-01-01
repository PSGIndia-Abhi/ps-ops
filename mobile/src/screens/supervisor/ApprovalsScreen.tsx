import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ReasonSheet } from '../../components/ReasonSheet';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { CheckCircleIcon, ChevronRightIcon } from '../../components/icons';
import { ApiError, visitsApi } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { ApprovalVisit } from '../../api/supervisor';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { istDateTime } from './supervisorShared';

type Nav = NativeStackNavigationProp<AuthenticatedStackParamList>;

/**
 * Team visits waiting for approval, oldest first. Approve or Send back here; "View job" opens the
 * job (notes, photos, history) to check the work first.
 */
export function ApprovalsScreen() {
  const navigation = useNavigation<Nav>();
  const [visits, setVisits] = useState<ApprovalVisit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [approveTarget, setApproveTarget] = useState<ApprovalVisit | null>(null);
  const [sendBackTarget, setSendBackTarget] = useState<ApprovalVisit | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      setVisits(await supervisorApi.listApprovals());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the approvals.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  async function approve() {
    if (!approveTarget) return;
    setBusy(true);
    try {
      await visitsApi.approveVisit(approveTarget.id);
      setNotice(`Visit #${approveTarget.visit_number} approved`);
      setApproveTarget(null);
      await load();
    } catch (err) {
      setApproveTarget(null);
      setError(err instanceof ApiError ? err.message : 'Could not approve the visit.');
      load();
    } finally {
      setBusy(false);
    }
  }

  async function sendBack(reason: string) {
    if (!sendBackTarget) return;
    setBusy(true);
    setSheetError(null);
    try {
      await supervisorApi.sendBackVisit(sendBackTarget.id, reason);
      setNotice(`Visit #${sendBackTarget.visit_number} sent back to the technician`);
      setSendBackTarget(null);
      await load();
    } catch (err) {
      setSheetError(err instanceof ApiError ? err.message : 'Could not send the visit back.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.flex}>
      <ScreenContainer onRefresh={() => load(true)} refreshing={refreshing}>
        {!!error && <Banner message={error} variant="error" />}
        {!!notice && <Banner message={notice} variant="success" />}
        {visits === null && !error ? (
          <>
            <Skeleton height={150} radius={16} style={styles.gap} />
            <Skeleton height={150} radius={16} style={styles.gap} />
          </>
        ) : visits && visits.length === 0 ? (
          <EmptyState
            icon={<CheckCircleIcon size={28} color={colors.textMuted} />}
            title="Nothing to approve"
            subtitle="Visits your technicians end appear here for your approval."
          />
        ) : (
          (visits || []).map((v) => (
            <View key={v.id} style={styles.card}>
              <Pressable onPress={() => navigation.navigate('JobDetail', { jobId: v.job_id })} style={styles.cardTop} accessibilityRole="button">
                <View style={styles.cardBody}>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {v.site_name || v.company_name || v.job_code}
                  </Text>
                  <Text style={styles.cardMeta} numberOfLines={1}>
                    {v.service || 'Service'} · {v.job_code} · Visit #{v.visit_number}
                  </Text>
                  {!!v.technicians && (
                    <Text style={styles.cardMeta} numberOfLines={1}>
                      {v.technicians}
                    </Text>
                  )}
                  <Text style={styles.cardMeta}>
                    Started {istDateTime(v.started_at)} · Ended {istDateTime(v.submitted_at)}
                  </Text>
                </View>
                <View style={styles.viewJob}>
                  <Text style={styles.viewJobText}>View job</Text>
                  <ChevronRightIcon size={16} color={colors.primary} />
                </View>
              </Pressable>
              <View style={styles.actions}>
                <Button
                  label="Send back"
                  variant="secondary"
                  onPress={() => { setSheetError(null); setSendBackTarget(v); }}
                  disabled={busy}
                  style={styles.action}
                />
                <Button label="Approve" onPress={() => setApproveTarget(v)} disabled={busy} style={styles.action} />
              </View>
            </View>
          ))
        )}
      </ScreenContainer>
      <ConfirmSheet
        visible={!!approveTarget}
        title="Approve this visit?"
        description="The visit is completed and the technicians are told it was approved."
        confirmLabel="Approve"
        loading={busy}
        onConfirm={approve}
        onCancel={() => setApproveTarget(null)}
      />
      <ReasonSheet
        visible={!!sendBackTarget}
        title="Send this visit back?"
        description="It returns to In progress. The technician sees your reason, fixes it and ends the visit again."
        placeholder="What needs to be fixed"
        confirmLabel="Send back"
        loading={busy}
        error={sheetError}
        onConfirm={sendBack}
        onCancel={() => setSendBackTarget(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  gap: { marginBottom: spacing.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
    ...shadows.card,
  },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  cardBody: { flex: 1 },
  cardTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  cardMeta: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  viewJob: { flexDirection: 'row', alignItems: 'center' },
  viewJobText: { ...typography.captionMedium, color: colors.primary },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  action: { flex: 1 },
});
