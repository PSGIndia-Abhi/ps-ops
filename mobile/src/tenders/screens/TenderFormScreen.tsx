import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandLoaderOverlay } from '../../components/BrandLoader';
import { Bone, SkeletonGroup } from '../../components/Shimmer';
import { BuildingIcon, CalendarIcon, CloseIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner } from '../../crm/ui/CrmScreen';
import { CrmTextField } from '../../crm/ui/CrmTextField';
import { CheckIcon, SearchIcon } from '../../crm/ui/crmIcons';
import { radii, spacing, typography } from '../../theme';
import { DateSheet, TimeSheet } from '../../tasks/ui/sheets';
import { createTender, getTender, searchOrganisations, sendToPa, updateTender } from '../api';
import { fmtDateTime, parseDateTime } from '../format';
import type { TenderStackParamList } from '../navigation';
import type { Organisation, TenderDetail, TenderInput, TenderSource } from '../types';
import { IllusDraft, IllusSubmitted } from '../illustrations';
import { TenderFormSkeleton } from '../skeletons';
import { ConfirmPopup, NAVY, Popup, SoftWash, TButton, useToast } from '../ui';

const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: t.background },
  flex: { flex: 1 },
  body: { padding: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md },
  card: { backgroundColor: t.surface, borderRadius: 26, padding: spacing.md, gap: spacing.md, borderWidth: t.isDark ? 1 : 0, borderColor: t.border, shadowColor: NAVY, shadowOpacity: t.isDark ? 0 : 0.07, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 3 },
  cardTitle: { ...typography.overline, fontSize: 11, color: NAVY },
  header: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs },
  closeBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: t.surface, alignItems: 'center' as const, justifyContent: 'center' as const, elevation: 3, shadowColor: NAVY, shadowOpacity: 0.1, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  headTitle: { ...typography.title, fontSize: 21, lineHeight: 26, color: t.isDark ? t.textPrimary : NAVY },
  seg: { flexDirection: 'row' as const, backgroundColor: t.surfaceAlt, borderRadius: 26, padding: 4 },
  segBtn: { flex: 1, minHeight: 44, borderRadius: 22, alignItems: 'center' as const, justifyContent: 'center' as const },
  segOn: { backgroundColor: NAVY },
  segText: { ...typography.bodyMedium, color: t.textSecondary },
  segTextOn: { color: '#FFFFFF', fontWeight: '700' as const },
  popupButtons: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: spacing.md },
  label: { ...typography.captionMedium, color: t.textSecondary, marginBottom: 6 },
  req: { color: t.dangerText },
  row3: { flexDirection: 'row' as const, gap: spacing.xs },
  col: { flex: 1 },
  pickRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    minHeight: 52,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surfaceAlt,
    paddingHorizontal: spacing.md,
  },
  pickRowError: { borderColor: t.danger },
  pickText: { ...typography.body, color: t.textPrimary, flex: 1 },
  pickPlaceholder: { ...typography.body, color: t.textMuted, flex: 1 },
  error: { ...typography.caption, color: t.dangerText, marginTop: 4 },
  dateRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, minHeight: 48 },
  dateLabel: { ...typography.body, color: t.textPrimary, flex: 1 },
  dateLabelStrong: { fontWeight: '700' as const },
  dateBtn: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minHeight: 40, borderRadius: radii.md, paddingHorizontal: spacing.sm },
  dateBtnText: { ...typography.captionMedium },
  divider: { height: 1, backgroundColor: t.border },
  footer: { flexDirection: 'row' as const, gap: spacing.sm, padding: spacing.md, backgroundColor: t.surface, borderTopLeftRadius: 26, borderTopRightRadius: 26, elevation: 16, shadowColor: NAVY, shadowOpacity: 0.12, shadowRadius: 18 },
  orgSearch: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: t.surfaceAlt,
    paddingHorizontal: spacing.md,
    minHeight: 50,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  orgInput: { flex: 1, ...typography.body, color: t.textPrimary, paddingVertical: 10 },
  orgItem: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, minHeight: 52, paddingHorizontal: spacing.xs },
  orgName: { ...typography.body, color: t.textPrimary, flex: 1 },
  orgNew: { ...typography.bodyMedium, color: t.primary, flex: 1 },
  orgList: { maxHeight: 320 },
  muted: { ...typography.caption, color: t.textMuted, paddingVertical: spacing.sm, textAlign: 'center' as const },
  orgSkel: { gap: 14, paddingVertical: spacing.sm },
  orgSkelRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
});

const EMPTY: TenderInput = {
  title: '',
  tender_no: '',
  source: 'GOVT',
  company_id: null,
  organisation_name: '',
  estimated_value: '',
  emd_amount: '',
  tender_fee: '',
  submission_deadline: '',
  prebid_at: null,
  tech_opening_at: null,
  portal_link: '',
};

const moneyText = (v: number | null) => (v === null || v === undefined ? '' : String(v));
function fromTender(t: TenderDetail): TenderInput {
  return {
    title: t.title,
    tender_no: t.tender_no,
    source: t.source,
    company_id: t.company_id,
    organisation_name: t.organisation_name,
    estimated_value: moneyText(t.estimated_value),
    emd_amount: moneyText(t.emd_amount),
    tender_fee: moneyText(t.tender_fee),
    submission_deadline: t.submission_deadline,
    prebid_at: t.prebid_at,
    tech_opening_at: t.tech_opening_at,
    portal_link: t.portal_link || '',
  };
}

type DateKey = 'submission_deadline' | 'prebid_at' | 'tech_opening_at';
type Errors = Partial<Record<keyof TenderInput, string>>;

/** Required before "Send to PA" (the server checks the same). */
function validate(f: TenderInput, _forSend: boolean): Errors {
  const e: Errors = {};
  if (!f.title.trim()) e.title = 'Enter the tender title';
  if (!f.tender_no.trim()) e.tender_no = 'Enter the tender / reference number';
  if (!f.organisation_name.trim()) e.organisation_name = 'Pick or type the issuing organisation';
  if (!f.submission_deadline) e.submission_deadline = 'Pick the submission deadline';
  for (const k of ['estimated_value', 'emd_amount', 'tender_fee'] as const) {
    const v = f[k].replace(/,/g, '').trim();
    if (v && (!/^\d+(\.\d{1,2})?$/.test(v) || Number(v) < 0)) e[k] = 'Numbers only';
  }
  if (f.portal_link.trim() && !/^https?:\/\/\S+$/i.test(f.portal_link.trim())) e.portal_link = 'Start the link with http:// or https://';
  return e;
}

/**
 * Add a tender (the tender person) or edit one (its author while it is a draft; the PA until it
 * closes). A new tender is saved as a draft; "Send to PA" saves and hands it over in one go.
 */
export function TenderFormScreen() {
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<TenderStackParamList>>();
  const editId = useRoute<RouteProp<TenderStackParamList, 'TenderForm'>>().params?.editId;
  const { show, toastView } = useToast();

  const [form, setForm] = useState<TenderInput>(EMPTY);
  const [loaded, setLoaded] = useState<TenderDetail | null>(null);
  const [loading, setLoading] = useState(!!editId);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<'save' | 'send' | null>(null);
  const [confirmSend, setConfirmSend] = useState(false);

  // Organisation picker
  const [orgOpen, setOrgOpen] = useState(false);
  const [orgQ, setOrgQ] = useState('');
  const [orgs, setOrgs] = useState<Organisation[] | null>(null);
  // Date then time
  const [dateFor, setDateFor] = useState<DateKey | null>(null);
  const [timeFor, setTimeFor] = useState<{ key: DateKey; date: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!editId) return;
    getTender(editId)
      .then((t) => {
        setLoaded(t);
        setForm(fromTender(t));
      })
      .catch((err: Error) => setLoadError(err.message || 'Could not load the tender.'))
      .finally(() => setLoading(false));
  }, [editId]);

  useEffect(() => {
    if (!orgOpen) return undefined;
    const t = setTimeout(() => {
      searchOrganisations(orgQ.trim())
        .then(setOrgs)
        .catch(() => setOrgs([]));
    }, 250);
    return () => clearTimeout(t);
  }, [orgOpen, orgQ]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const set = <K extends keyof TenderInput>(key: K, value: TenderInput[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const isDraft = !editId || loaded?.stage === 'DRAFT';
  const title = !editId ? 'New tender' : isDraft ? 'Edit draft' : 'Edit tender';

  async function save(andSend: boolean) {
    const e = validate(form, andSend);
    setErrors(e);
    if (Object.keys(e).length) {
      show('Please fix the highlighted fields.', 'error');
      return;
    }
    setBusy(andSend ? 'send' : 'save');
    try {
      const saved = editId ? await updateTender(editId, form) : await createTender(form);
      if (andSend) await sendToPa(saved.id);
      if (editId) navigation.goBack();
      else navigation.replace('TenderDetail', { tenderId: saved.id });
    } catch (err) {
      show((err as Error).message || 'Could not save the tender.', 'error');
    } finally {
      setBusy(null);
      setConfirmSend(false);
    }
  }

  const pickDate = (key: DateKey, date: string) => {
    // The time sheet opens once the date sheet has slid away.
    timer.current = setTimeout(() => setTimeFor({ key, date }), 380);
  };

  const dateRow = (k: DateKey, label: string, required?: boolean) => {
    const value = form[k];
    const err = errors[k];
    const tone = k === 'submission_deadline' ? { bg: theme.dangerBg, fg: theme.dangerText } : { bg: theme.primarySoftBg, fg: theme.primary };
    return (
      <View>
        <View style={styles.dateRow}>
          <Text style={[styles.dateLabel, required && styles.dateLabelStrong]}>
            {label}
            {required && <Text style={styles.req}> *</Text>}
          </Text>
          {value ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Pressable onPress={() => setDateFor(k)} style={[styles.dateBtn, { backgroundColor: tone.bg }]} accessibilityRole="button" accessibilityLabel={`${label}: ${fmtDateTime(value)}. Change`}>
                <Text style={[styles.dateBtnText, { color: tone.fg }]}>{fmtDateTime(value)}</Text>
              </Pressable>
              {!required && (
                <Pressable onPress={() => set(k, null)} hitSlop={8} style={{ padding: 6 }} accessibilityRole="button" accessibilityLabel={`Clear ${label}`}>
                  <CloseIcon size={16} color={theme.textMuted} />
                </Pressable>
              )}
            </View>
          ) : (
            <Pressable
              onPress={() => setDateFor(k)}
              style={[styles.dateBtn, { borderWidth: 1, borderStyle: 'dashed', borderColor: err ? theme.danger : theme.border }]}
              accessibilityRole="button"
              accessibilityLabel={`Pick ${label}`}
            >
              <CalendarIcon size={15} color={theme.textSecondary} />
              <Text style={[styles.dateBtnText, { color: theme.textSecondary }]}>Pick date</Text>
            </Pressable>
          )}
        </View>
        {!!err && <Text style={styles.error}>{err}</Text>}
      </View>
    );
  };

  if (loading) return <TenderFormSkeleton onBack={() => navigation.goBack()} topInset={insets.top} />;

  const typed = orgQ.trim();
  const exact = orgs?.some((o) => o.name.toLowerCase() === typed.toLowerCase());

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <SoftWash height={200} />
      <View style={styles.header}>
        <Pressable onPress={() => navigation.goBack()} style={styles.closeBtn} accessibilityRole="button" accessibilityLabel="Close">
          <CloseIcon size={18} color={NAVY} />
        </Pressable>
        <View style={styles.flex}>
          <Text style={styles.headTitle} numberOfLines={1}>
            {title}
          </Text>
        </View>
        <IllusDraft size={52} />
      </View>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <CrmErrorBanner message={loadError} />

          <View style={styles.card}>
            <Text style={styles.cardTitle}>BASIC DETAILS</Text>
            <CrmTextField label="Tender title *" value={form.title} onChangeText={(v) => set('title', v)} error={errors.title} placeholder="e.g. Pest control – District Hospital" maxLength={255} />
            <CrmTextField label="Tender / reference no. *" value={form.tender_no} onChangeText={(v) => set('tender_no', v)} error={errors.tender_no} placeholder="e.g. GEM/2026/B/1234" autoCapitalize="characters" maxLength={100} />
            <View>
              <Text style={styles.label}>Source *</Text>
              <View style={styles.seg} accessibilityRole="radiogroup">
                {([
                  ['GOVT', 'Government'],
                  ['PRIVATE', 'Private'],
                ] as [TenderSource, string][]).map(([value, label]) => {
                  const on = form.source === value;
                  return (
                    <Pressable key={value} onPress={() => set('source', value)} style={[styles.segBtn, on && styles.segOn]} accessibilityRole="radio" accessibilityState={{ checked: on }}>
                      <Text style={[styles.segText, on && styles.segTextOn]}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View>
              <Text style={styles.label}>
                Issuing organisation <Text style={styles.req}>*</Text>
              </Text>
              <Pressable
                onPress={() => {
                  setOrgQ(form.company_id ? '' : form.organisation_name);
                  setOrgs(null);
                  setOrgOpen(true);
                }}
                style={[styles.pickRow, !!errors.organisation_name && styles.pickRowError]}
                accessibilityRole="button"
                accessibilityLabel="Issuing organisation"
              >
                <BuildingIcon size={18} color={theme.textMuted} />
                <Text style={form.organisation_name ? styles.pickText : styles.pickPlaceholder} numberOfLines={1}>
                  {form.organisation_name || 'Pick a company or type a new name'}
                </Text>
              </Pressable>
              {!!errors.organisation_name && <Text style={styles.error}>{errors.organisation_name}</Text>}
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>MONEY (₹)</Text>
            <View style={styles.row3}>
              <View style={styles.col}>
                <CrmTextField label="Est. value" value={form.estimated_value} onChangeText={(v) => set('estimated_value', v)} error={errors.estimated_value} keyboardType="decimal-pad" placeholder="0" />
              </View>
              <View style={styles.col}>
                <CrmTextField label="EMD" value={form.emd_amount} onChangeText={(v) => set('emd_amount', v)} error={errors.emd_amount} keyboardType="decimal-pad" placeholder="0" />
              </View>
              <View style={styles.col}>
                <CrmTextField label="Fee" value={form.tender_fee} onChangeText={(v) => set('tender_fee', v)} error={errors.tender_fee} keyboardType="decimal-pad" placeholder="0" />
              </View>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>KEY DATES</Text>
            {dateRow('submission_deadline', 'Submission deadline', true)}
            <View style={styles.divider} />
            {dateRow('prebid_at', 'Pre-bid meeting')}
            <View style={styles.divider} />
            {dateRow('tech_opening_at', 'Technical opening')}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>PORTAL</Text>
            <CrmTextField label="Portal link" value={form.portal_link} onChangeText={(v) => set('portal_link', v)} error={errors.portal_link} placeholder="https://" autoCapitalize="none" keyboardType="url" maxLength={500} />
          </View>
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: spacing.md + insets.bottom }]}>
          {isDraft ? (
            <>
              <TButton label="Save draft" variant="soft" onPress={() => save(false)} loading={busy === 'save'} disabled={!!busy} style={styles.flex} />
              <TButton
                label="Send to PA"
                variant="red"
                onPress={() => {
                  const e = validate(form, true);
                  setErrors(e);
                  if (Object.keys(e).length) show('Please fix the highlighted fields.', 'error');
                  else setConfirmSend(true);
                }}
                disabled={!!busy}
                style={styles.flex}
              />
            </>
          ) : (
            <TButton label="Save changes" onPress={() => save(false)} loading={busy === 'save'} disabled={!!busy} style={styles.flex} />
          )}
        </View>
      </KeyboardAvoidingView>

      <Popup visible={orgOpen} onClose={() => setOrgOpen(false)} title="Issuing organisation" text="Pick a company or type a new name">
        <View style={styles.orgSearch}>
          <SearchIcon size={18} color={theme.textMuted} />
          <TextInput
            value={orgQ}
            onChangeText={setOrgQ}
            placeholder="Search companies or type a name"
            placeholderTextColor={theme.textMuted}
            style={styles.orgInput}
            autoFocus
            accessibilityLabel="Search organisations"
          />
        </View>
        <ScrollView style={styles.orgList} keyboardShouldPersistTaps="handled">
          {!!typed && !exact && (
            <Pressable
              onPress={() => {
                setForm((f) => ({ ...f, company_id: null, organisation_name: typed }));
                setErrors((e) => ({ ...e, organisation_name: undefined }));
                setOrgOpen(false);
              }}
              style={styles.orgItem}
              accessibilityRole="button"
            >
              <BuildingIcon size={18} color={theme.primary} />
              <Text style={styles.orgNew} numberOfLines={2}>
                Use “{typed}”
              </Text>
            </Pressable>
          )}
          {orgs === null ? (
            <SkeletonGroup style={styles.orgSkel}>
              {[0, 1, 2].map((i) => (
                <View key={i} style={styles.orgSkelRow}>
                  <Bone width={34} height={34} radius={12} />
                  <Bone width={i === 1 ? '50%' : '65%'} height={13} />
                </View>
              ))}
            </SkeletonGroup>
          ) : orgs.length === 0 ? (
            <Text style={styles.muted}>{typed ? 'No company with that name - use the name you typed.' : 'Type to search companies.'}</Text>
          ) : (
            orgs.map((o) => {
              const on = form.company_id === o.id;
              return (
                <Pressable
                  key={o.id}
                  onPress={() => {
                    setForm((f) => ({ ...f, company_id: o.id, organisation_name: o.name }));
                    setErrors((e) => ({ ...e, organisation_name: undefined }));
                    setOrgOpen(false);
                  }}
                  style={styles.orgItem}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                >
                  <BuildingIcon size={18} color={theme.textMuted} />
                  <Text style={styles.orgName} numberOfLines={2}>
                    {o.name}
                  </Text>
                  {on && <CheckIcon size={18} color={theme.primary} />}
                </Pressable>
              );
            })
          )}
        </ScrollView>
      </Popup>

      <DateSheet
        visible={!!dateFor}
        onClose={() => setDateFor(null)}
        value={dateFor && form[dateFor] ? String(form[dateFor]).slice(0, 10) : null}
        onPick={(d) => dateFor && pickDate(dateFor, d)}
        title={dateFor === 'submission_deadline' ? 'Submission deadline' : dateFor === 'prebid_at' ? 'Pre-bid meeting' : 'Technical opening'}
      />
      <TimeSheet
        visible={!!timeFor}
        onClose={() => setTimeFor(null)}
        allowNone={false}
        value={timeFor && form[timeFor.key] ? String(form[timeFor.key]).slice(11, 16) : timeFor?.key === 'submission_deadline' ? '17:00' : '11:00'}
        onPick={(time) => {
          if (!timeFor) return;
          const value = `${timeFor.date} ${time || '17:00'}`;
          if (parseDateTime(value)) set(timeFor.key, value);
        }}
      />

      <ConfirmPopup
        visible={confirmSend}
        art={<IllusSubmitted size={76} />}
        title="Send to the PA?"
        text="After sending you can still see it, but not change it."
        confirmLabel="Send"
        onConfirm={() => save(true)}
        onCancel={() => setConfirmSend(false)}
        loading={busy === 'send'}
      />
      <BrandLoaderOverlay visible={!!busy} message={busy === 'send' ? 'Sending to the PA' : 'Saving'} />
      {toastView}
    </SafeAreaView>
  );
}
