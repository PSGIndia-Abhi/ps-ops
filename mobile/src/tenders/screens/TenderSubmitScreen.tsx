import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandLoaderOverlay } from '../../components/BrandLoader';
import { AlertCircleIcon, DocumentIcon, UploadIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner } from '../../crm/ui/CrmScreen';
import { CrmTextField } from '../../crm/ui/CrmTextField';
import { CheckIcon } from '../../crm/ui/crmIcons';
import { TopBar } from '../../crm/ui/TopBar';
import { radii, spacing, typography } from '../../theme';
import { DateSheet, TimeSheet } from '../../tasks/ui/sheets';
import * as api from '../api';
import { fmtDateTime, inr, nowString, parseDateTime } from '../format';
import type { TenderStackParamList } from '../navigation';
import { TenderFlowSkeleton } from '../skeletons';
import { pickOne, type PickSource } from '../picker';
import type { TenderDetail } from '../types';
import { IllusSubmitted } from '../illustrations';
import { NAVY, SoftWash, SourcePopup, STAGE_TINT, TButton, useToast } from '../ui';

const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: t.background },
  flex: { flex: 1 },
  body: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xxl },
  card: { backgroundColor: t.surface, borderRadius: 26, padding: spacing.md, gap: spacing.sm, borderWidth: t.isDark ? 1 : 0, borderColor: t.border, shadowColor: NAVY, shadowOpacity: t.isDark ? 0 : 0.07, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 3 },
  cardTitle: { ...typography.overline, fontSize: 11, color: NAVY },
  hero: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, borderRadius: 26, padding: spacing.md, backgroundColor: STAGE_TINT.SUBMITTED.bg },
  heroTitle: { ...typography.subtitle, fontSize: 18, color: NAVY },
  heroSub: { ...typography.caption, color: STAGE_TINT.SUBMITTED.fg, marginTop: 2 },
  check: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, minHeight: 36 },
  checkDot: { width: 26, height: 26, borderRadius: 13, alignItems: 'center' as const, justifyContent: 'center' as const },
  checkText: { ...typography.body, color: t.textPrimary, flex: 1 },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, minHeight: 48 },
  rowLabel: { ...typography.body, color: t.textPrimary },
  dateBtn: { minHeight: 40, borderRadius: radii.pill, paddingHorizontal: spacing.md, justifyContent: 'center' as const, backgroundColor: '#EEF3FF' },
  dateBtnText: { ...typography.captionMedium, fontWeight: '700' as const, color: '#2F5BD3' },
  label: { ...typography.captionMedium, color: t.textSecondary },
  receipt: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, minHeight: 62, borderRadius: 18, padding: spacing.sm },
  receiptName: { ...typography.bodyMedium, flex: 1 },
  note: { flexDirection: 'row' as const, gap: spacing.xs, alignItems: 'flex-start' as const },
  noteText: { ...typography.caption, color: t.textSecondary, flex: 1, lineHeight: 18 },
  footer: { padding: spacing.md, backgroundColor: t.surface, borderTopLeftRadius: 26, borderTopRightRadius: 26, elevation: 16, shadowColor: NAVY, shadowOpacity: 0.12, shadowRadius: 18 },
  centered: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.background },
});

/**
 * The PA marks a tender submitted: a ready check, the portal's receipt (required), the bid number
 * and when it was submitted. The MD and the tender person are told.
 */
export function TenderSubmitScreen() {
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<TenderStackParamList>>();
  const { tenderId } = useRoute<RouteProp<TenderStackParamList, 'TenderSubmit'>>().params;
  const { show, toastView } = useToast();
  const [t, setT] = useState<TenderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bidNo, setBidNo] = useState('');
  const [when, setWhen] = useState(nowString());
  const [dateOpen, setDateOpen] = useState(false);
  const [timeFor, setTimeFor] = useState<string | null>(null);
  const [pickOpen, setPickOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      setT(await api.getTender(tenderId));
    } catch (err) {
      setError((err as Error).message || 'Could not load the tender.');
    }
  }, [tenderId]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  async function uploadReceipt(source: PickSource) {
    setPickOpen(false);
    if (!t) return;
    try {
      await new Promise<void>((r) => setTimeout(r, 250));
      const file = await pickOne(source);
      if (!file) return;
      setUploading(true);
      const existing = t.documents.find((d) => d.category === 'RECEIPT');
      await api.uploadDocument(t.id, file, existing ? { documentId: existing.id } : { category: 'RECEIPT', label: 'Portal submission receipt' });
      await load();
    } catch (err) {
      show((err as Error).message || 'Upload failed. Please try again.', 'error');
    } finally {
      setUploading(false);
    }
  }

  async function submit() {
    if (!t) return;
    setSaving(true);
    try {
      await api.submitTender(t.id, { submitted_at: when, bid_ack_no: bidNo.trim() || undefined });
      navigation.goBack();
    } catch (err) {
      show((err as Error).message || 'Could not mark it submitted.', 'error');
    } finally {
      setSaving(false);
    }
  }

  if (!t) {
    if (!error) return <TenderFlowSkeleton onBack={() => navigation.goBack()} topInset={insets.top} rows={3} />;
    return (
      <SafeAreaView style={styles.centered}>
        <CrmErrorBanner message={error} onRetry={load} />
      </SafeAreaView>
    );
  }

  const receipt = t.documents.find((d) => d.category === 'RECEIPT' && d.has_file);
  const docsDone = t.doc_total > 0 && t.doc_ready >= t.doc_total;
  const deadline = parseDateTime(t.submission_deadline);
  const beforeDeadline = !!deadline && (parseDateTime(when)?.getTime() ?? Date.now()) <= deadline.getTime();
  const emd = t.documents.find((d) => d.category === 'EMD');
  const checks = [
    { ok: docsDone, text: docsDone ? `All ${t.doc_total} documents uploaded` : `${t.doc_ready} of ${t.doc_total} documents uploaded` },
    { ok: !!emd?.has_file, text: emd?.has_file ? `EMD receipt uploaded${t.emd_amount ? ` · ${inr(t.emd_amount)}` : ''}` : 'EMD receipt not uploaded' },
    { ok: beforeDeadline, text: beforeDeadline ? `Before the deadline · ${fmtDateTime(t.submission_deadline)}` : `After the deadline · ${fmtDateTime(t.submission_deadline)}` },
  ];

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <SoftWash height={240} />
      <TopBar title="Mark as submitted" subtitle={t.title} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.hero}>
          <IllusSubmitted size={64} />
          <View style={styles.flex}>
            <Text style={styles.heroTitle}>Bid uploaded on the portal?</Text>
            <Text style={styles.heroSub}>Record it here with the portal's receipt</Text>
          </View>
        </View>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>BEFORE YOU SUBMIT</Text>
          {checks.map((c) => (
            <View key={c.text} style={styles.check}>
              <View style={[styles.checkDot, { backgroundColor: c.ok ? theme.successBg : theme.warningBg }]}>
                {c.ok ? <CheckIcon size={14} color={theme.successText} /> : <AlertCircleIcon size={15} color={theme.warningText} />}
              </View>
              <Text style={styles.checkText}>{c.text}</Text>
            </View>
          ))}
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>SUBMISSION DETAILS</Text>
          <View style={styles.row}>
            <Text style={styles.rowLabel}>Submitted on</Text>
            <Pressable onPress={() => setDateOpen(true)} style={styles.dateBtn} accessibilityRole="button" accessibilityLabel={`Submitted on ${fmtDateTime(when)}. Change`}>
              <Text style={styles.dateBtnText}>{fmtDateTime(when)}</Text>
            </Pressable>
          </View>
          <CrmTextField label="Bid / acknowledgement no." value={bidNo} onChangeText={setBidNo} placeholder="From the portal" autoCapitalize="characters" maxLength={100} />
          <Text style={styles.label}>Portal submission receipt *</Text>
          <Pressable
            onPress={() => setPickOpen(true)}
            disabled={uploading}
            style={[styles.receipt, receipt ? { backgroundColor: theme.successBg } : { borderWidth: 1.5, borderStyle: 'dashed', borderColor: theme.danger }]}
            accessibilityRole="button"
            accessibilityLabel={receipt ? 'Replace the receipt' : 'Upload the receipt'}
          >
            {receipt ? (
              <DocumentIcon size={20} color={theme.successText} />
            ) : (
              <UploadIcon size={20} color={theme.dangerText} />
            )}
            <Text style={[styles.receiptName, { color: receipt ? theme.successText : theme.dangerText }]} numberOfLines={1}>
              {receipt ? receipt.file_name : 'Upload the receipt from the portal'}
            </Text>
            {!!receipt && <Text style={[styles.label, { color: theme.primary }]}>Replace</Text>}
          </Pressable>
        </View>

        <View style={styles.note}>
          <AlertCircleIcon size={16} color={theme.textSecondary} />
          <Text style={styles.noteText}>The stage moves to Submitted. The MD and the tender person get an email and a notification.</Text>
        </View>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: spacing.md + insets.bottom }]}>
        <TButton label="Confirm submitted" icon={<CheckIcon size={18} color="#FFFFFF" />} onPress={submit} loading={saving} disabled={!receipt || uploading} />
      </View>

      <SourcePopup visible={pickOpen} title="Upload the receipt" onPick={uploadReceipt} onClose={() => setPickOpen(false)} />
      <DateSheet
        visible={dateOpen}
        onClose={() => setDateOpen(false)}
        value={when.slice(0, 10)}
        maxDate={nowString().slice(0, 10)}
        title="Submitted on"
        onPick={(d) => setTimeout(() => setTimeFor(d), 380)}
      />
      <TimeSheet
        visible={!!timeFor}
        onClose={() => setTimeFor(null)}
        allowNone={false}
        value={when.slice(11, 16)}
        onPick={(time) => timeFor && setWhen(`${timeFor} ${time || '12:00'}`)}
      />
      <BrandLoaderOverlay visible={saving || uploading} message={uploading ? 'Uploading receipt' : 'Marking submitted'} />
      {toastView}
    </SafeAreaView>
  );
}
