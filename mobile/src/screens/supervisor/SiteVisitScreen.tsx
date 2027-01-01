import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { Skeleton } from '../../components/Skeleton';
import { ApiError } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { SiteVisit, SiteVisitPurpose } from '../../api/supervisor';
import { getQuickLocation, LocationError } from '../../utils/location';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { ComplaintList, InfoLine, distanceLabel, durationLabel, istDate, istTime } from './supervisorShared';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'SiteVisit'>;

/** Shortest reason / complaint the server takes. */
const MIN_TEXT = 3;

/** The open site visit: choose Audit (the site's audit page) or Visit (reason, complaint), then Punch out. */
export function SiteVisitScreen({ route, navigation }: Props) {
  const { visitId, justStarted } = route.params;
  const insets = useSafeAreaInsets();
  const [visit, setVisit] = useState<SiteVisit | null>(null);
  const [purpose, setPurpose] = useState<SiteVisitPurpose | null>(null);
  const [reason, setReason] = useState('');
  const [complaint, setComplaint] = useState('');
  const [notice, setNotice] = useState<string | null>(justStarted ? 'Punched in. Choose Audit or Visit.' : null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [openingAudit, setOpeningAudit] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const [punchingOut, setPunchingOut] = useState(false);
  const [, setTick] = useState(0);
  const filled = useRef(false);

  const load = useCallback(async () => {
    try {
      const v = await supervisorApi.getSiteVisit(visitId);
      setVisit(v);
      // Fill the form once; a later reload must not wipe what is being typed.
      if (!filled.current) {
        filled.current = true;
        setPurpose(v.purpose);
        setReason(v.visit_reason || '');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the site visit.');
    }
  }, [visitId]);

  useFocusEffect(
    useCallback(() => {
      load();
      const t = setInterval(() => setTick((n) => n + 1), 30_000);
      return () => clearInterval(t);
    }, [load]),
  );

  // A visit closed meanwhile (shift ended, 23:59): show it as a past visit.
  useEffect(() => {
    if (visit && visit.status !== 'OPEN') navigation.replace('SiteVisitDetail', { visitId: visit.id });
  }, [visit, navigation]);

  const failed = (err: unknown, fallback: string) => {
    setNotice(null);
    setError(err instanceof ApiError ? err.message : fallback);
    if (err instanceof ApiError && err.status === 409) load();
  };

  const cleanReason = reason.trim();
  const cleanComplaint = complaint.trim();
  const reasonChanged = visit?.purpose !== 'VISIT' || cleanReason !== (visit?.visit_reason || '');
  const complaintOk = !cleanComplaint || cleanComplaint.length >= MIN_TEXT;
  const visitOk = cleanReason.length >= MIN_TEXT && complaintOk;
  const dirty = purpose === 'VISIT' && (reasonChanged || !!cleanComplaint);

  async function saveVisit(): Promise<boolean> {
    if (!visit) return false;
    setSaving(true);
    setError(null);
    try {
      if (reasonChanged) await supervisorApi.saveVisitReason(visit.id, cleanReason, cleanComplaint || undefined);
      else if (cleanComplaint) await supervisorApi.addComplaint(visit.id, cleanComplaint);
      setNotice(cleanComplaint ? 'Saved. The complaint was sent to the operations team.' : 'Saved.');
      setComplaint('');
      await load();
      return true;
    } catch (err) {
      failed(err, 'Could not save. Please try again.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  /** Opens the site's audit page: the audit already started for it, or a new one linked to this visit. */
  async function openAudit() {
    if (!visit) return;
    setOpeningAudit(true);
    setError(null);
    try {
      const page = await supervisorApi.chooseAudit(visit.id);
      const existing = page.existing_audit;
      if (existing && existing.id !== visit.audit?.id) await supervisorApi.linkAudit(visit.id, existing.id);
      navigation.popTo('Tabs', {
        screen: 'Audits',
        params: existing
          ? { screen: 'AuditAreas', initial: false, params: { auditId: existing.id } }
          : {
              screen: 'StartAudit',
              initial: false,
              params: {
                siteVisitId: visit.id,
                site: {
                  companyId: page.company_id,
                  companyName: page.company_name || '',
                  siteId: page.site_id,
                  siteName: page.site_name,
                  siteAddress: visit.address,
                },
              },
            },
      });
    } catch (err) {
      failed(err, 'Could not open the audit. Please try again.');
    } finally {
      setOpeningAudit(false);
    }
  }

  async function punchOut() {
    if (!visit) return;
    setPunchingOut(true);
    setError(null);
    try {
      if (dirty && !(await saveVisit())) return;
      if (purpose === 'AUDIT' && visit.purpose !== 'AUDIT') await supervisorApi.chooseAudit(visit.id);
      const loc = await getQuickLocation();
      await supervisorApi.punchOut(visit.id, { latitude: loc.latitude, longitude: loc.longitude, accuracy_m: loc.accuracy });
      navigation.replace('SiteVisitDetail', { visitId: visit.id, justClosed: true });
    } catch (err) {
      if (err instanceof LocationError) {
        setNotice(null);
        setError(`${err.message} Your location is needed to punch out.`);
      } else failed(err, 'Could not punch out. Please try again.');
    } finally {
      setConfirmOut(false);
      setPunchingOut(false);
    }
  }

  if (!visit) {
    return (
      <View style={styles.flex}>
        <ScreenContainer>
          {error ? <Banner message={error} variant="error" /> : <Skeleton height={300} radius={16} />}
        </ScreenContainer>
      </View>
    );
  }

  const canPunchOut = purpose === 'AUDIT' ? !!visit.audit : purpose === 'VISIT' && visitOk;
  const punchOutHint =
    purpose === null
      ? 'Choose Audit or Visit to punch out.'
      : purpose === 'AUDIT'
        ? 'Start the audit to punch out.'
        : complaintOk
          ? 'Write the reason for the visit to punch out.'
          : `Write at least ${MIN_TEXT} letters for the complaint, or clear it.`;

  return (
    <View style={styles.flex}>
      <ScreenContainer keyboardShouldPersistTaps="handled">
        {!!notice && <Banner message={notice} variant="success" />}
        {!!error && <Banner message={error} variant="error" />}

        <View style={styles.section}>
          <Text style={styles.title}>{visit.site_name || visit.company_name}</Text>
          <Text style={styles.subtitle}>{[visit.company_name, visit.city].filter(Boolean).join(' · ')}</Text>
          <InfoLine label="Technician" value={visit.technician.name} />
          <InfoLine label="Service" value={[visit.service.name, visit.service.job_code].filter(Boolean).join(' · ')} />
          <InfoLine label="Service date" value={istDate(visit.service.date)} />
          <View style={styles.statsRow}>
            <View style={styles.stat}>
              <Text style={styles.statValue}>{durationLabel(visit.punch_in_at)}</Text>
              <Text style={styles.statLabel}>On site since {istTime(visit.punch_in_at)}</Text>
            </View>
            <View style={styles.stat}>
              <Text style={[styles.statValue, visit.away_from_site && styles.away]}>
                {visit.away_from_site ? 'Away from site' : visit.site_has_location ? 'At site' : '–'}
              </Text>
              <Text style={styles.statLabel}>{distanceLabel(visit.distance_m)}</Text>
            </View>
          </View>
        </View>

        <Text style={styles.sectionTitle}>What is this visit for?</Text>
        <View style={styles.choices}>
          {(['AUDIT', 'VISIT'] as const).map((p) => (
            <Pressable
              key={p}
              onPress={() => setPurpose(p)}
              style={[styles.choice, purpose === p && styles.choiceOn]}
              accessibilityRole="radio"
              accessibilityState={{ checked: purpose === p }}
            >
              <Text style={[styles.choiceTitle, purpose === p && styles.choiceTitleOn]}>{p === 'AUDIT' ? 'Audit' : 'Visit'}</Text>
              <Text style={styles.statLabel}>{p === 'AUDIT' ? 'Inspect the site' : 'Reason and complaint'}</Text>
            </Pressable>
          ))}
        </View>

        {purpose === 'AUDIT' && (
          <View style={styles.section}>
            <Text style={styles.help}>
              {visit.audit
                ? `Audit ${visit.audit.audit_number} is linked to this visit.`
                : 'This opens the audit page for this site. Come back from Home to punch out.'}
            </Text>
            <Button label={visit.audit ? 'Open audit' : 'Start audit'} variant={visit.audit ? 'secondary' : 'primary'} onPress={openAudit} loading={openingAudit} />
          </View>
        )}

        {purpose === 'VISIT' && (
          <View style={styles.section}>
            <Field label="Reason for the visit *" value={reason} onChange={setReason} placeholder="Why you came and what you found" />
            <Field label="Complaint (optional)" value={complaint} onChange={setComplaint} placeholder="Goes to the operations team" />
            <Button label={dirty ? 'Save' : 'Saved'} variant="secondary" onPress={saveVisit} disabled={!dirty || !visitOk} loading={saving} />
          </View>
        )}

        {!!visit.complaints?.length && (
          <>
            <Text style={styles.sectionTitle}>Complaints ({visit.complaints.length})</Text>
            <View style={styles.section}>
              <ComplaintList complaints={visit.complaints} />
            </View>
          </>
        )}
      </ScreenContainer>

      <View style={[styles.actionBar, { paddingBottom: spacing.md + insets.bottom }]}>
        {!canPunchOut && <Text style={styles.hint}>{punchOutHint}</Text>}
        <Button label="Punch out" onPress={() => setConfirmOut(true)} disabled={!canPunchOut || punchingOut || saving || openingAudit} />
      </View>
      <ConfirmSheet
        visible={confirmOut}
        title="Punch out of this visit?"
        description={`${dirty ? 'What you wrote is saved first. ' : ''}Your time and location are saved. Your shift keeps running.`}
        confirmLabel="Punch out"
        loading={punchingOut}
        onConfirm={punchOut}
        onCancel={() => setConfirmOut(false)}
      />
    </View>
  );
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (t: string) => void; placeholder: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={onChange}
        multiline
        maxLength={2000}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        accessibilityLabel={label}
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
  subtitle: { ...typography.body, color: colors.textMuted, marginTop: 2, marginBottom: spacing.sm },
  statsRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  stat: { flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: radii.md, padding: spacing.sm },
  statValue: { ...typography.bodyMedium, color: colors.textPrimary },
  away: { color: colors.warningText },
  statLabel: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  choices: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  choice: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    padding: spacing.md,
    minHeight: 64,
  },
  choiceOn: { backgroundColor: colors.primarySoftBg, borderColor: colors.primary },
  choiceTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  choiceTitleOn: { color: colors.primary },
  help: { ...typography.body, color: colors.textSecondary, marginBottom: spacing.md },
  field: { marginBottom: spacing.md },
  fieldLabel: { ...typography.captionMedium, color: colors.textSecondary, marginBottom: spacing.xxs },
  input: {
    ...typography.body,
    color: colors.textPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
    minHeight: 80,
    textAlignVertical: 'top',
  },
  actionBar: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  hint: { ...typography.caption, color: colors.textMuted, textAlign: 'center', marginBottom: spacing.xs },
});
