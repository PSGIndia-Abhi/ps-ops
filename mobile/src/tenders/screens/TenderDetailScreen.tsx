import React, { useCallback, useState } from 'react';
import { Linking, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandLoaderOverlay } from '../../components/BrandLoader';
import { brandRefreshControl, RefreshOverlay } from '../../components/BrandRefresh';
import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, PencilIcon, PlusIcon, TrashIcon, UploadIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner } from '../../crm/ui/CrmScreen';
import { CheckIcon } from '../../crm/ui/crmIcons';
import { spacing, typography } from '../../theme';
import * as api from '../api';
import { CATEGORY_LABEL, clock, DOC_GROUPS, fmtDate, fmtDateTime, historyText, inr, isFinal, STAGE_META, STAGE_STEPS, stepIndex, tenderStatus } from '../format';
import { IllusCalendar, IllusClosed, IllusDraft, IllusPerson, IllusRupee, IllusSubmitted, IllusTrophy, IllusUpload } from '../illustrations';
import type { TenderStackParamList } from '../navigation';
import { pickOne, type PickSource } from '../picker';
import { TenderDetailSkeleton } from '../skeletons';
import { useTenderAccess } from '../TenderAccessContext';
import type { DocCategory, TenderDetail, TenderDocument } from '../types';
import { ConfirmPopup, NAVY, Popup, RED, SectionHeader, SoftWash, SourcePopup, SOFT_BLUE, STAGE_TINT, StagePill, StageWell, TButton, TONE_TINT, useStageLabel, useToast } from '../ui';

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? t.textPrimary : NAVY;
  const card = {
    backgroundColor: t.surface,
    borderRadius: 26,
    padding: spacing.md,
    borderWidth: t.isDark ? 1 : 0,
    borderColor: t.border,
    shadowColor: NAVY,
    shadowOpacity: t.isDark ? 0 : 0.07,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
  };
  return {
    screen: { flex: 1, backgroundColor: t.background },
    flex: { flex: 1 },
    content: { paddingHorizontal: spacing.md, paddingBottom: spacing.xxl },
    topBar: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
    roundBtn: { width: 46, height: 46, borderRadius: 23, backgroundColor: t.surface, alignItems: 'center' as const, justifyContent: 'center' as const, elevation: 3, shadowColor: NAVY, shadowOpacity: 0.1, shadowRadius: 8 },
    spacer: { width: 46 },
    head: { alignItems: 'center' as const, marginTop: spacing.sm, marginBottom: spacing.md, paddingHorizontal: spacing.sm },
    title: { ...typography.title, fontSize: 22, lineHeight: 28, color: ink, textAlign: 'center' as const, marginTop: spacing.sm },
    sub: { ...typography.body, color: t.textSecondary, textAlign: 'center' as const, marginTop: 4 },
    tags: { flexDirection: 'row' as const, gap: spacing.xs, marginTop: spacing.sm, flexWrap: 'wrap' as const, justifyContent: 'center' as const },
    tag: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5, backgroundColor: t.surface },
    tagText: { ...typography.caption, fontSize: 12, fontWeight: '700' as const, color: t.textSecondary },
    card,
    gap: { height: spacing.md },
    steps: { flexDirection: 'row' as const, alignItems: 'flex-start' as const },
    step: { flex: 1, alignItems: 'center' as const },
    stepLine: { position: 'absolute' as const, top: 14, height: 3, left: '50%' as const, right: '-50%' as const, borderRadius: 2 },
    stepDot: { width: 30, height: 30, borderRadius: 15, alignItems: 'center' as const, justifyContent: 'center' as const, borderWidth: 3 },
    stepNum: { ...typography.caption, fontSize: 12, fontWeight: '800' as const },
    stepLabel: { ...typography.caption, fontSize: 11, color: t.textMuted, marginTop: 6, textAlign: 'center' as const },
    stepLabelOn: { color: ink, fontWeight: '800' as const },
    pastel: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, borderRadius: 24, padding: spacing.md },
    pastelLabel: { ...typography.overline, fontSize: 10 },
    pastelValue: { ...typography.subtitle, fontSize: 17, color: NAVY, marginTop: 2 },
    pastelSub: { ...typography.caption, fontWeight: '700' as const, marginTop: 2 },
    resultGrid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, marginTop: spacing.sm, rowGap: spacing.sm },
    resultItem: { width: '50%' as const },
    resultLabel: { ...typography.caption, color: '#4B5563' },
    resultValue: { ...typography.bodyMedium, fontWeight: '800' as const, color: NAVY },
    note: { ...typography.body, color: '#374151', marginTop: spacing.sm },
    facts: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, rowGap: spacing.md },
    fact: { width: '50%' as const, flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.xs, paddingRight: spacing.xs },
    factWell: { width: 42, height: 42, borderRadius: 21, alignItems: 'center' as const, justifyContent: 'center' as const },
    factLabel: { ...typography.caption, fontSize: 11, color: t.textMuted },
    factValue: { ...typography.bodyMedium, fontWeight: '700' as const, color: ink },
    descLabel: { ...typography.overline, fontSize: 10, color: t.textMuted, marginTop: spacing.lg },
    desc: { ...typography.body, color: t.textSecondary, lineHeight: 22, marginTop: 4 },
    link: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.xs, minHeight: 48, borderRadius: 16, backgroundColor: SOFT_BLUE, paddingHorizontal: spacing.md, marginTop: spacing.md },
    linkText: { ...typography.bodyMedium, fontWeight: '700' as const, color: '#2F5BD3', flex: 1 },
    docTop: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
    docCount: { ...typography.subtitle, color: ink },
    docHint: { ...typography.caption, color: t.textMuted },
    track: { height: 8, borderRadius: 4, backgroundColor: t.surfaceAlt, overflow: 'hidden' as const, marginTop: spacing.sm },
    fill: { height: 8, borderRadius: 4 },
    group: { ...typography.overline, fontSize: 10, color: t.textMuted, marginTop: spacing.lg, marginBottom: 4 },
    docRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, minHeight: 62, paddingVertical: 6 },
    tick: { width: 34, height: 34, borderRadius: 17, alignItems: 'center' as const, justifyContent: 'center' as const },
    missing: { borderWidth: 2, borderStyle: 'dashed' as const, borderColor: '#F0A3A3' },
    docLabel: { ...typography.bodyMedium, color: ink },
    docMeta: { ...typography.caption, color: t.textMuted, marginTop: 1 },
    docMissing: { ...typography.caption, fontWeight: '700' as const, color: '#B42318', marginTop: 1 },
    uploadPill: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, borderRadius: 999, backgroundColor: NAVY, paddingHorizontal: 14, minHeight: 38 },
    uploadText: { ...typography.caption, fontSize: 13, fontWeight: '800' as const, color: '#FFFFFF' },
    iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const },
    dashed: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 6, minHeight: 50, borderRadius: 18, borderWidth: 1.5, borderStyle: 'dashed' as const, borderColor: '#C9D3EA', marginTop: spacing.md },
    dashedText: { ...typography.bodyMedium, fontWeight: '700' as const, color: '#2F5BD3' },
    hist: { flexDirection: 'row' as const, gap: spacing.sm },
    histCol: { alignItems: 'center' as const, width: 14 },
    histDot: { width: 12, height: 12, borderRadius: 6, marginTop: 4, borderWidth: 3, borderColor: t.surface },
    histLine: { flex: 1, width: 2, backgroundColor: t.border },
    histText: { ...typography.body, color: ink },
    histMeta: { ...typography.caption, color: t.textMuted, marginTop: 1, marginBottom: spacing.md },
    viewOnly: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.xs, alignSelf: 'center' as const, borderRadius: 999, backgroundColor: t.surface, paddingHorizontal: spacing.md, paddingVertical: 6, marginBottom: spacing.md },
    viewOnlyText: { ...typography.caption, fontWeight: '700' as const, color: t.textSecondary },
    footer: { flexDirection: 'row' as const, gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, backgroundColor: t.surface, borderTopLeftRadius: 26, borderTopRightRadius: 26, elevation: 16, shadowColor: NAVY, shadowOpacity: 0.12, shadowRadius: 18 },
    delete: { alignSelf: 'center' as const, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minHeight: 48, marginTop: spacing.lg },
    deleteText: { ...typography.bodyMedium, fontWeight: '700' as const, color: '#B42318' },
    input: { borderRadius: 16, backgroundColor: t.surfaceAlt, paddingHorizontal: spacing.md, minHeight: 52, ...typography.body, color: t.textPrimary, marginTop: spacing.md },
    cats: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: spacing.xs, marginTop: spacing.sm, justifyContent: 'center' as const },
    cat: { minHeight: 38, paddingHorizontal: spacing.md, borderRadius: 999, backgroundColor: t.surfaceAlt, justifyContent: 'center' as const },
    catOn: { backgroundColor: NAVY },
    catText: { ...typography.caption, fontWeight: '700' as const, color: t.textSecondary },
    catTextOn: { color: '#FFFFFF' },
    popupButtons: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: spacing.lg },
    centered: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.background, padding: spacing.md },
    pressed: { opacity: 0.85 },
  };
};

type UploadTarget = { documentId: string; label: string } | { category: DocCategory; label: string };
const fileSize = (n: number | null) => (!n ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * One tender: where it stands, its dates and money, the document checklist and its history.
 * Buttons follow what the server says this person may do (`can`): the tender person edits and
 * sends their draft; the PA uploads, submits and moves the stage; the MD only looks.
 */
export function TenderDetailScreen() {
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<TenderStackParamList>>();
  const { tenderId } = useRoute<RouteProp<TenderStackParamList, 'TenderDetail'>>().params;
  const { access } = useTenderAccess();
  const { show, toastView } = useToast();
  const label = useStageLabel();
  const [t, setT] = useState<TenderDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [uploadFor, setUploadFor] = useState<UploadTarget | null>(null);
  const [busyDoc, setBusyDoc] = useState<string | null>(null);
  const [busyMsg, setBusyMsg] = useState('');
  const [removeDoc, setRemoveDoc] = useState<TenderDocument | null>(null);
  const [confirm, setConfirm] = useState<'send' | 'delete' | null>(null);
  const [working, setWorking] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newCat, setNewCat] = useState<DocCategory>('TECHNICAL');

  const load = useCallback(async () => {
    try {
      setError(null);
      setT(await api.getTender(tenderId));
    } catch (err) {
      setError((err as Error).message || 'Could not load the tender.');
    } finally {
      setRefreshing(false);
    }
  }, [tenderId]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  async function upload(source: PickSource) {
    const target = uploadFor;
    setUploadFor(null);
    if (!target || !t) return;
    try {
      await new Promise<void>((r) => setTimeout(r, 250));
      const file = await pickOne(source);
      if (!file) return;
      setBusyMsg(`Uploading ${target.label}`);
      setBusyDoc('documentId' in target ? target.documentId : target.category);
      await api.uploadDocument(t.id, file, 'documentId' in target ? { documentId: target.documentId } : { category: target.category, label: target.label });
      show(`${target.label} uploaded`);
      await load();
    } catch (err) {
      show((err as Error).message || 'Upload failed. Please try again.', 'error');
    } finally {
      setBusyDoc(null);
    }
  }

  async function open(doc: TenderDocument) {
    if (!t || !doc.has_file) return;
    setBusyMsg('Opening file');
    setBusyDoc(doc.id);
    try {
      await api.openDocument(t.id, doc);
    } catch (err) {
      show((err as Error).message || 'Could not open the file.', 'error');
    } finally {
      setBusyDoc(null);
    }
  }

  async function doRemove() {
    const doc = removeDoc;
    if (!doc || !t) return;
    setBusyMsg('Removing');
    setWorking(true);
    try {
      await api.deleteDocument(t.id, doc.id);
      show(`${doc.label} removed`);
      await load();
    } catch (err) {
      show((err as Error).message || 'Could not remove it.', 'error');
    } finally {
      setWorking(false);
      setRemoveDoc(null);
    }
  }

  async function doConfirm() {
    if (!t || !confirm) return;
    setBusyMsg(confirm === 'send' ? 'Sending to the PA' : 'Deleting draft');
    setWorking(true);
    try {
      if (confirm === 'send') {
        await api.sendToPa(t.id);
        show('Sent to the PA');
        await load();
      } else {
        await api.deleteTender(t.id);
        navigation.goBack();
      }
    } catch (err) {
      show((err as Error).message || 'Something went wrong.', 'error');
    } finally {
      setWorking(false);
      setConfirm(null);
    }
  }

  async function addItem() {
    if (!t || !newLabel.trim()) return;
    setBusyMsg('Adding');
    setWorking(true);
    try {
      await api.addChecklistItem(t.id, newLabel.trim(), newCat);
      setAddOpen(false);
      setNewLabel('');
      await load();
    } catch (err) {
      show((err as Error).message || 'Could not add it.', 'error');
    } finally {
      setWorking(false);
    }
  }

  if (!t) {
    if (!error) return <TenderDetailSkeleton onBack={() => navigation.goBack()} topInset={insets.top} />;
    return (
      <View style={[styles.centered, { paddingTop: insets.top }]}>
        <View style={{ width: '100%' }}>
          <CrmErrorBanner message={error} onRetry={load} />
          <TButton label="Go back" variant="soft" onPress={() => navigation.goBack()} />
        </View>
      </View>
    );
  }

  const can = t.can;
  const due = tenderStatus(t);
  const dueTint = TONE_TINT[due.tone];
  const step = stepIndex(t.stage);
  const final = isFinal(t.stage);
  const docs = t.doc_total ? t.doc_ready / t.doc_total : 0;
  const manager = !!access?.canManage;
  const viewOnly = !can.edit && !can.upload && !can.submit && !can.changeStage && !can.sendToPa;
  const hasActions = can.sendToPa || can.submit || can.changeStage;

  const fact = (art: React.ReactNode, tint: string, label: string, value: string) => (
    <View key={label} style={styles.fact}>
      <View style={[styles.factWell, { backgroundColor: tint }]}>{art}</View>
      <View style={styles.flex}>
        <Text style={styles.factLabel}>{label}</Text>
        <Text style={styles.factValue} numberOfLines={2}>
          {value}
        </Text>
      </View>
    </View>
  );

  const docRow = (d: TenderDocument) => {
    const busy = busyDoc === d.id;
    const canRemove = can.upload && (manager || d.category === 'NOTICE');
    return (
      <Pressable key={d.id} onPress={() => open(d)} disabled={!d.has_file} style={({ pressed }) => [styles.docRow, pressed && styles.pressed]} accessibilityRole={d.has_file ? 'button' : undefined} accessibilityLabel={d.has_file ? `Open ${d.label}` : `${d.label}, missing`}>
        <View style={[styles.tick, d.has_file ? { backgroundColor: STAGE_TINT.WON.bg } : styles.missing]}>{d.has_file && <CheckIcon size={16} color={STAGE_TINT.WON.fg} />}</View>
        <View style={styles.flex}>
          <Text style={styles.docLabel} numberOfLines={1}>
            {d.label}
          </Text>
          {d.has_file ? (
            <Text style={styles.docMeta} numberOfLines={1}>
              {[d.file_name, fileSize(d.file_size), d.uploaded_by_name, fmtDate(d.uploaded_at)].filter(Boolean).join(' · ')}
            </Text>
          ) : (
            <Text style={styles.docMissing}>Missing</Text>
          )}
        </View>
        {busy ? null : (
          <>
            {can.upload && manager && !d.has_file && (
              <Pressable onPress={() => setUploadFor({ documentId: d.id, label: d.label })} style={({ pressed }) => [styles.uploadPill, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Upload ${d.label}`}>
                <UploadIcon size={14} color="#FFFFFF" />
                <Text style={styles.uploadText}>Upload</Text>
              </Pressable>
            )}
            {can.upload && manager && d.has_file && (
              <Pressable onPress={() => setUploadFor({ documentId: d.id, label: d.label })} style={[styles.iconBtn, { backgroundColor: SOFT_BLUE }]} accessibilityRole="button" accessibilityLabel={`Replace ${d.label}`}>
                <UploadIcon size={17} color="#2F5BD3" />
              </Pressable>
            )}
            {canRemove && (
              <Pressable onPress={() => setRemoveDoc(d)} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel={`Remove ${d.label}`}>
                <TrashIcon size={17} color={theme.textMuted} />
              </Pressable>
            )}
          </>
        )}
      </Pressable>
    );
  };

  return (
    <View style={styles.screen}>
      <SoftWash height={360} />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.xs }]}
        showsVerticalScrollIndicator={false}
        refreshControl={brandRefreshControl(refreshing, () => {
          setRefreshing(true);
          load();
        })}
      >
        <View style={styles.topBar}>
          <Pressable onPress={() => navigation.goBack()} style={styles.roundBtn} accessibilityRole="button" accessibilityLabel="Back">
            <ChevronLeftIcon size={22} color={NAVY} />
          </Pressable>
          {can.edit ? (
            <Pressable onPress={() => navigation.navigate('TenderForm', { editId: t.id })} style={styles.roundBtn} accessibilityRole="button" accessibilityLabel="Edit tender">
              <PencilIcon size={18} color={NAVY} />
            </Pressable>
          ) : (
            <View style={styles.spacer} />
          )}
        </View>

        <View style={styles.head}>
          <StageWell stage={t.stage} size={92} />
          <View style={{ marginTop: spacing.sm }}>
            <StagePill stage={t.stage} />
          </View>
          <Text style={styles.title}>{t.title}</Text>
          <Text style={styles.sub}>
            {t.organisation_name} · {t.tender_no}
          </Text>
          <View style={styles.tags}>
            <View style={styles.tag}>
              <Text style={styles.tagText}>{t.source === 'GOVT' ? 'Government' : 'Private'}</Text>
            </View>
            {!!t.created_by_name && (
              <View style={styles.tag}>
                <Text style={styles.tagText}>Entered by {t.created_by_name}</Text>
              </View>
            )}
          </View>
        </View>

        <CrmErrorBanner message={error} onRetry={load} />
        {viewOnly && t.stage !== 'DRAFT' && (
          <View style={styles.viewOnly}>
            <Text style={styles.viewOnlyText}>View only · the PA updates this tender</Text>
          </View>
        )}

        {t.stage !== 'DRAFT' && (
          <View style={styles.card}>
            <View style={styles.steps}>
              {STAGE_STEPS.map((s, i) => {
                const done = i < step || (final && i === step);
                const current = i === step && !final;
                const tint = final && i === step ? STAGE_TINT[t.stage] : STAGE_TINT[s.key];
                const lineOn = i < step;
                return (
                  <View key={s.key} style={styles.step}>
                    {i < STAGE_STEPS.length - 1 && <View style={[styles.stepLine, { backgroundColor: lineOn ? NAVY : theme.surfaceAlt }]} />}
                    <View
                      style={[
                        styles.stepDot,
                        done ? { backgroundColor: final && i === step ? tint.fg : NAVY, borderColor: final && i === step ? tint.fg : NAVY } : current ? { backgroundColor: tint.bg, borderColor: tint.fg } : { backgroundColor: theme.surface, borderColor: theme.surfaceAlt },
                      ]}
                    >
                      {done ? <CheckIcon size={14} color="#FFFFFF" /> : <Text style={[styles.stepNum, { color: current ? tint.fg : theme.textMuted }]}>{i + 1}</Text>}
                    </View>
                    <Text style={[styles.stepLabel, (current || (final && i === step)) && styles.stepLabelOn]} numberOfLines={1}>
                      {i === STAGE_STEPS.length - 1 && final ? STAGE_META[t.stage].label : s.key === 'WITH_PA' ? label('WITH_PA') : s.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        <View style={styles.gap} />
        <View style={[styles.pastel, { backgroundColor: dueTint.bg }]}>
          <IllusCalendar size={58} />
          <View style={styles.flex}>
            <Text style={[styles.pastelLabel, { color: dueTint.fg }]}>SUBMISSION DEADLINE</Text>
            <Text style={styles.pastelValue}>
              {fmtDate(t.submission_deadline)} · {clock(t.submission_deadline)}
            </Text>
            <Text style={[styles.pastelSub, { color: dueTint.fg }]}>{due.text}</Text>
          </View>
        </View>

        {final && (
          <>
            <View style={styles.gap} />
            <View style={[styles.pastel, { backgroundColor: STAGE_TINT[t.stage].bg, alignItems: 'flex-start' }]}>
              {t.stage === 'WON' ? <IllusTrophy size={64} /> : <IllusClosed size={64} tint={t.stage === 'LOST' ? RED : '#94A3B8'} />}
              <View style={styles.flex}>
                <Text style={[styles.pastelLabel, { color: STAGE_TINT[t.stage].fg }]}>RESULT</Text>
                <Text style={styles.pastelValue}>{t.stage === 'WON' ? 'We won this tender' : t.stage === 'LOST' ? 'Tender lost' : STAGE_META[t.stage].label}</Text>
                <View style={styles.resultGrid}>
                  {t.stage === 'WON' && !!t.result_value && (
                    <View style={styles.resultItem}>
                      <Text style={styles.resultLabel}>Order value</Text>
                      <Text style={styles.resultValue}>{inr(t.result_value)}</Text>
                    </View>
                  )}
                  {!!t.result_rank && (
                    <View style={styles.resultItem}>
                      <Text style={styles.resultLabel}>Our rank</Text>
                      <Text style={styles.resultValue}>{t.result_rank}</Text>
                    </View>
                  )}
                  {t.stage === 'LOST' && !!t.winner_name && (
                    <View style={styles.resultItem}>
                      <Text style={styles.resultLabel}>Won by</Text>
                      <Text style={styles.resultValue}>{t.winner_name}</Text>
                    </View>
                  )}
                  {t.stage === 'LOST' && !!t.winner_price && (
                    <View style={styles.resultItem}>
                      <Text style={styles.resultLabel}>Their price</Text>
                      <Text style={styles.resultValue}>{inr(t.winner_price)}</Text>
                    </View>
                  )}
                </View>
                {!!t.result_note && <Text style={styles.note}>{t.result_note}</Text>}
              </View>
            </View>
          </>
        )}

        {!!t.submitted_at && (
          <>
            <View style={styles.gap} />
            <View style={[styles.pastel, { backgroundColor: STAGE_TINT.SUBMITTED.bg }]}>
              <IllusSubmitted size={58} />
              <View style={styles.flex}>
                <Text style={[styles.pastelLabel, { color: STAGE_TINT.SUBMITTED.fg }]}>SUBMITTED</Text>
                <Text style={styles.pastelValue}>{fmtDateTime(t.submitted_at)}</Text>
                <Text style={[styles.pastelSub, { color: STAGE_TINT.SUBMITTED.fg }]}>
                  {[t.bid_ack_no ? `Bid no. ${t.bid_ack_no}` : null, t.submitted_by_name ? `by ${t.submitted_by_name}` : null].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </View>
          </>
        )}

        <SectionHeader title="Details" />
        <View style={styles.card}>
          <View style={styles.facts}>
            {fact(<IllusRupee size={32} />, STAGE_TINT.WON.bg, 'Estimated value', t.estimated_value !== null ? inr(t.estimated_value) : '—')}
            {fact(<IllusRupee size={32} />, '#FFF4E0', 'EMD', t.emd_amount !== null ? inr(t.emd_amount) : '—')}
            {fact(<IllusRupee size={32} />, SOFT_BLUE, 'Tender fee', t.tender_fee !== null ? inr(t.tender_fee) : '—')}
            {fact(<IllusCalendar size={32} />, STAGE_TINT.LOST.bg, 'Pre-bid meeting', t.prebid_at ? fmtDateTime(t.prebid_at) : '—')}
            {fact(<IllusCalendar size={32} />, STAGE_TINT.SUBMITTED.bg, 'Technical opening', t.tech_opening_at ? fmtDateTime(t.tech_opening_at) : '—')}
            {fact(<IllusPerson size={32} />, SOFT_BLUE, 'Sent to PA', t.sent_to_pa_at ? fmtDateTime(t.sent_to_pa_at) : 'Not yet')}
          </View>
          {!!t.description && (
            <>
              <Text style={styles.descLabel}>DESCRIPTION / SCOPE</Text>
              <Text style={styles.desc}>{t.description}</Text>
            </>
          )}
          {!!t.portal_link && (
            <Pressable onPress={() => Linking.openURL(t.portal_link as string).catch(() => show('Could not open the link.', 'error'))} style={({ pressed }) => [styles.link, pressed && styles.pressed]} accessibilityRole="link">
              <ExternalLinkIcon size={18} color="#2F5BD3" />
              <Text style={styles.linkText}>Open the tender portal</Text>
              <ChevronRightIcon size={16} color="#2F5BD3" />
            </Pressable>
          )}
        </View>

        <SectionHeader title="Documents" subtitle={t.doc_total ? `${t.doc_ready} of ${t.doc_total} ready` : undefined} />
        <View style={styles.card}>
          <View style={styles.docTop}>
            <IllusUpload size={52} />
            <View style={styles.flex}>
              <Text style={styles.docCount}>{t.doc_total ? `${Math.round(docs * 100)}% ready` : 'No checklist'}</Text>
              <Text style={styles.docHint}>{docs >= 1 ? 'Every document is in' : 'Tap a document to open it'}</Text>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${Math.round(docs * 100)}%`, backgroundColor: docs >= 1 ? '#2FB57A' : '#FFB020' }]} />
              </View>
            </View>
          </View>
          {DOC_GROUPS.map((g) => {
            const rows = t.documents.filter((d) => g.key.includes(d.category));
            if (!rows.length) return null;
            return (
              <View key={g.title}>
                <Text style={styles.group}>{g.title.toUpperCase()}</Text>
                {rows.map(docRow)}
              </View>
            );
          })}
          {can.upload && manager && (
            <Pressable onPress={() => setAddOpen(true)} style={({ pressed }) => [styles.dashed, pressed && styles.pressed]} accessibilityRole="button">
              <PlusIcon size={16} color="#2F5BD3" />
              <Text style={styles.dashedText}>Add a document to the list</Text>
            </Pressable>
          )}
          {can.upload && !manager && !t.documents.some((d) => d.category === 'NOTICE') && (
            <Pressable onPress={() => setUploadFor({ category: 'NOTICE', label: 'Tender notice' })} style={({ pressed }) => [styles.dashed, pressed && styles.pressed]} accessibilityRole="button">
              <UploadIcon size={16} color="#2F5BD3" />
              <Text style={styles.dashedText}>Attach the tender notice (optional)</Text>
            </Pressable>
          )}
        </View>

        <SectionHeader title="History" />
        <View style={styles.card}>
          {t.history.map((h, i) => (
            <View key={h.id} style={styles.hist}>
              <View style={styles.histCol}>
                <View style={[styles.histDot, { backgroundColor: h.to_stage ? STAGE_TINT[h.to_stage].fg : '#94A3B8' }]} />
                {i < t.history.length - 1 && <View style={styles.histLine} />}
              </View>
              <View style={styles.flex}>
                <Text style={styles.histText}>{historyText(h)}</Text>
                <Text style={styles.histMeta}>{[h.user_name, fmtDateTime(h.created_at)].filter(Boolean).join(' · ')}</Text>
              </View>
            </View>
          ))}
        </View>

        {can.deleteDraft && (
          <Pressable onPress={() => setConfirm('delete')} style={styles.delete} accessibilityRole="button">
            <TrashIcon size={16} color="#B42318" />
            <Text style={styles.deleteText}>Delete this draft</Text>
          </Pressable>
        )}
      </ScrollView>

      {hasActions && (
        <View style={[styles.footer, { paddingBottom: spacing.sm + insets.bottom }]}>
          {can.sendToPa ? (
            <>
              <TButton label="Edit" variant="soft" icon={<PencilIcon size={16} color="#2F5BD3" />} onPress={() => navigation.navigate('TenderForm', { editId: t.id })} style={styles.flex} />
              <TButton label="Send to PA" variant="red" onPress={() => setConfirm('send')} style={styles.flex} />
            </>
          ) : (
            <>
              {can.changeStage && <TButton label="Change stage" variant="soft" onPress={() => navigation.navigate('TenderStage', { tenderId: t.id })} style={styles.flex} />}
              {can.submit && <TButton label="Mark submitted" onPress={() => navigation.navigate('TenderSubmit', { tenderId: t.id })} style={styles.flex} />}
            </>
          )}
        </View>
      )}

      <SourcePopup visible={!!uploadFor} title={uploadFor ? `Upload ${uploadFor.label}` : 'Upload'} onPick={upload} onClose={() => setUploadFor(null)} />

      <Popup visible={addOpen} onClose={() => setAddOpen(false)} art={<IllusDraft size={72} />} title="Add a document">
        <TextInput value={newLabel} onChangeText={setNewLabel} placeholder="e.g. ISO certificate" placeholderTextColor={theme.textMuted} style={styles.input} maxLength={150} accessibilityLabel="Document name" />
        <View style={styles.cats}>
          {(['TECHNICAL', 'FINANCIAL', 'EMD', 'OTHER'] as DocCategory[]).map((c) => (
            <Pressable key={c} onPress={() => setNewCat(c)} style={[styles.cat, newCat === c && styles.catOn]} accessibilityRole="button" accessibilityState={{ selected: newCat === c }}>
              <Text style={[styles.catText, newCat === c && styles.catTextOn]}>{CATEGORY_LABEL[c]}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.popupButtons}>
          <TButton label="Cancel" variant="soft" onPress={() => setAddOpen(false)} style={styles.flex} />
          <TButton label="Add" onPress={addItem} loading={working} disabled={!newLabel.trim()} style={styles.flex} />
        </View>
      </Popup>

      <ConfirmPopup
        visible={!!removeDoc}
        art={<IllusClosed size={72} />}
        title={`Remove ${removeDoc?.label ?? ''}?`}
        text="The item and its file are removed."
        confirmLabel="Remove"
        danger
        loading={working}
        onConfirm={doRemove}
        onCancel={() => setRemoveDoc(null)}
      />
      <ConfirmPopup
        visible={!!confirm}
        art={confirm === 'send' ? <IllusSubmitted size={76} /> : <IllusClosed size={72} />}
        title={confirm === 'send' ? 'Send to the PA?' : 'Delete this draft?'}
        text={confirm === 'send' ? 'After sending you can still see it, but not change it.' : 'This cannot be undone.'}
        confirmLabel={confirm === 'send' ? 'Send' : 'Delete'}
        danger={confirm === 'delete'}
        loading={working}
        onConfirm={doConfirm}
        onCancel={() => setConfirm(null)}
      />
      <RefreshOverlay refreshing={refreshing} top={insets.top + 18} />
      <BrandLoaderOverlay visible={!!busyDoc || working} message={busyMsg} />
      {toastView}
    </View>
  );
}

