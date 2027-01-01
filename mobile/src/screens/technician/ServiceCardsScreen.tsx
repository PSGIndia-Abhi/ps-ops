import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Dimensions, FlatList, Image, KeyboardAvoidingView, Modal, PermissionsAndroid, Platform, Pressable, StyleSheet, Text,
  ScrollView, TextInput, useWindowDimensions, View,
} from 'react-native';
import { useFocusEffect, useRoute, type RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { launchCamera, launchImageLibrary, type Asset } from 'react-native-image-picker';
import Svg, { Circle } from 'react-native-svg';
import { ScreenContainer } from '../../components/ScreenContainer';
import { GradientCard } from '../../components/GradientCard';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { Toast, type ToastMessage } from '../../components/Toast';
import {
  AlertCircleIcon, BuildingIcon, CalendarIcon, CameraIcon, CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon,
  CloseIcon, DocumentIcon,
  EyeIcon, GalleryIcon, PencilIcon, SparkleIcon, TrashIcon, UploadIcon,
} from '../../components/icons';
import { useRefreshOnForeground } from '../../hooks/useRefreshOnForeground';
import { ApiError } from '../../api';
import { getToken } from '../../auth/tokenStorage';
import { API_BASE_URL } from '../../config/env';
import * as serviceCardsApi from '../../api/serviceCards';
import {
  MAX_NOTE_LENGTH,
  type LocalPhoto, type ServiceCardCustomer, type ServiceCardMonth, type ServiceCardPhoto, type ServiceCardStatus,
} from '../../api/serviceCards';
import { formatDate } from '../../utils/date';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';

type Route = RouteProp<AuthenticatedStackParamList, 'ServiceCards'>;
type IconComp = (p: { size?: number; color?: string }) => React.ReactElement;

// About 1600 px and 70 % quality: the signed card stays readable, the upload stays small.
const PICKER_OPTIONS = { mediaType: 'photo' as const, quality: 0.7 as const, maxWidth: 1600, maxHeight: 1600 };

const STATUS_META: Record<ServiceCardStatus | 'NONE', { label: string; bg: string; text: string; Icon: IconComp }> = {
  NONE: { label: 'Not uploaded', bg: colors.surfaceAlt, text: colors.textSecondary, Icon: UploadIcon },
  PENDING: { label: 'Waiting', bg: colors.warningBg, text: colors.warningText, Icon: ClockIcon },
  APPROVED: { label: 'Approved', bg: colors.successBg, text: colors.successText, Icon: CheckCircleIcon },
  REJECTED: { label: 'Rejected', bg: colors.dangerBg, text: colors.dangerText, Icon: AlertCircleIcon },
};

const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const outletLine = (c: ServiceCardCustomer) =>
  [c.company_name && c.company_name !== c.site_name ? c.company_name : null, c.city].filter(Boolean).join(' · ');

async function cameraAllowed(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
    title: 'Camera permission',
    message: 'BestServe needs the camera to photograph the signed service card.',
    buttonPositive: 'Allow',
    buttonNegative: 'Deny',
  });
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

/** "Bearer <token>" for photos streamed from the API. */
function useAuthHeader() {
  const [header, setHeader] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getToken().then((t) => alive && t && setHeader(`Bearer ${t}`));
    return () => {
      alive = false;
    };
  }, []);
  return header;
}

const ALL = 'ALL';

/**
 * Monthly service cards (technicians open it from More; the stack header shows the title). At the top: the Upload button, which opens the
 * form (month, customer served that month, photos of the signed card, note), and the month filter
 * (All months by default). Below: the summary and the customers of the filtered months, with each
 * card's status - View opens the uploaded photos.
 */
export function ServiceCardsScreen() {
  const route = useRoute<Route>();
  const up = useUploadLayout();

  const [months, setMonths] = useState<ServiceCardMonth[] | null>(null);
  // Customers per month, for the months the filter shows and the month in the form.
  const [byMonth, setByMonth] = useState<Record<string, ServiceCardCustomer[]>>({});
  const [filter, setFilter] = useState<string>(route.params?.month ?? route.params?.show ?? ALL);
  // Year filter ("YYYY"): the month filter works inside it. Default: this year.
  const [year, setYear] = useState<string>((route.params?.month ?? route.params?.show)?.slice(0, 4) ?? String(new Date().getFullYear()));
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // The form.
  const [uploadOpen, setUploadOpen] = useState(!!route.params?.month);
  const [formMonth, setFormMonth] = useState<string | null>(route.params?.month ?? null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'year' | 'filter' | 'month' | 'customer' | null>(null);
  const yearRef = useRef<React.ComponentRef<typeof View>>(null);
  const filterRef = useRef<React.ComponentRef<typeof View>>(null);
  // Where the open year / month filter list floats (under its button).
  const [filterAt, setFilterAt] = useState<{ x: number; y: number; w: number } | null>(null);

  const [toDelete, setToDelete] = useState<ServiceCardCustomer | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [viewing, setViewing] = useState<{ customer: ServiceCardCustomer; label: string } | null>(null);

  // A month passed in later (e.g. "Upload now" on the reminder while this tab is open) wins.
  useEffect(() => {
    const m = route.params?.month;
    if (!m) return;
    setYear(m.slice(0, 4));
    setFilter(m);
    setFormMonth(m);
    setUploadOpen(true);
  }, [route.params?.month]);

  const load = useCallback(async () => {
    try {
      const list = await serviceCardsApi.listMonths();
      setMonths(list);
      const has = (m: string | null) => !!m && list.some((x) => x.month === m);
      // The year: kept if it has months, else the newest year that has.
      const y = list.some((x) => x.month.startsWith(year)) ? year : list[0]?.month.slice(0, 4) ?? year;
      if (y !== year) setYear(y);
      const f = filter === ALL || (has(filter) && filter.startsWith(y)) ? filter : ALL;
      if (f !== filter) setFilter(f);
      const fm = has(formMonth) ? formMonth : f !== ALL ? f : list[0]?.month ?? null;
      if (fm !== formMonth) setFormMonth(fm);

      const need = new Set(f === ALL ? list.filter((m) => m.month.startsWith(y)).map((m) => m.month) : [f]);
      if (fm) need.add(fm);
      const entries = await Promise.all(
        [...need].map(async (m) => [m, await serviceCardsApi.listCustomers(m)] as const),
      );
      setByMonth(Object.fromEntries(entries));
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Service cards are not available for your account.'
          : errorText(e, 'Could not load the service cards.'),
      );
    }
  }, [year, filter, formMonth]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );
  useRefreshOnForeground(load);

  async function onRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  function resetForm() {
    setSiteId(null);
    setPhotos([]);
    setNote('');
    setFormError(null);
  }

  function pickFilter(m: string) {
    setSheet(null);
    if (m === filter) return;
    setFilter(m);
    // The form follows the filter until a customer is chosen in it.
    if (m !== ALL && !siteId) setFormMonth(m);
  }

  function openUpload() {
    if (busy) return;
    setSheet(null);
    if (filter !== ALL) setFormMonth(filter);
    setUploadOpen(true);
  }

  function closeUpload() {
    if (busy) return;
    setSheet(null);
    setUploadOpen(false);
    resetForm();
  }

  /** A filter's list floats just under its button: measure where the button is on screen. */
  function openFloating(which: 'year' | 'filter') {
    (which === 'year' ? yearRef : filterRef).current?.measureInWindow((x, y, w, h) => {
      setFilterAt({ x, y: y + h + 4, w });
      setSheet(which);
    });
  }

  function pickYear(y: string) {
    setSheet(null);
    if (y === year) return;
    setYear(y);
    setFilter(ALL);
  }

  function pickFormMonth(m: string) {
    setSheet(null);
    if (m === formMonth) return;
    resetForm();
    setFormMonth(m);
  }

  function pickCustomer(id: string) {
    setSheet(null);
    setSiteId(id);
    setFormError(null);
  }

  /** "Upload" / "Upload again" / "Replace" on a customer: open the upload dialog for it. */
  function uploadFor(m: string, id: string) {
    if (busy) return;
    if (m !== formMonth) resetForm();
    setFormMonth(m);
    setSiteId(id);
    setFormError(null);
    setSheet(null);
    setUploadOpen(true);
  }

  async function addPhotos(source: 'camera' | 'gallery') {
    setFormError(null);
    if (source === 'camera' && !(await cameraAllowed())) {
      setFormError('Camera permission was denied. Enable it in Settings, or pick from the gallery.');
      return;
    }
    const res = source === 'camera'
      ? await launchCamera(PICKER_OPTIONS)
      : await launchImageLibrary({ ...PICKER_OPTIONS, selectionLimit: 0 }); // 0 = no limit
    if (res.didCancel) return;
    if (res.errorMessage) {
      setFormError('Could not open the camera or gallery.');
      return;
    }
    const picked = (res.assets || [])
      .filter((a: Asset) => !!a.uri)
      .map((a: Asset, i: number) => ({
        uri: a.uri as string,
        name: a.fileName || `service-card-${Date.now()}-${i + 1}.jpg`,
        type: a.type || 'image/jpeg',
      }));
    setPhotos((list) => [...list, ...picked]);
  }

  const formCurrent = months?.find((m) => m.month === formMonth) ?? null;
  const formCustomers = formMonth ? byMonth[formMonth] ?? null : null;
  const selected = formCustomers?.find((c) => c.site_id === siteId) ?? null;
  // A waiting or rejected card gets its photos replaced; otherwise it is a new card.
  const replaceId = selected?.card && selected.card.status !== 'APPROVED' ? selected.card.id : null;

  async function submit() {
    if (!formMonth || !selected || !photos.length || busy) return;
    setBusy(true);
    setFormError(null);
    try {
      if (replaceId) {
        await serviceCardsApi.replaceCard(replaceId, { note, photos });
      } else {
        await serviceCardsApi.uploadCard({ month: formMonth, siteId: selected.site_id, note, photos });
      }
      setToast({ message: `Sent for approval: ${selected.site_name}.`, variant: 'success' });
      resetForm();
      setUploadOpen(false);
      await load();
    } catch (e) {
      setFormError(errorText(e, 'Upload failed. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!toDelete?.card) return;
    setDeleting(true);
    try {
      await serviceCardsApi.deleteCard(toDelete.card.id);
      setToast({ message: 'Card deleted.', variant: 'success' });
      if (siteId === toDelete.site_id) resetForm();
      await load();
    } catch (e) {
      setToast({ message: errorText(e, 'Could not delete the card.'), variant: 'error' });
    } finally {
      setToDelete(null);
      setDeleting(false);
    }
  }

  // ---- The summary for the filter: one month, or all of them added up. ----
  const monthName = (label: string) => label.split(' ')[0]; // "December 2026" -> "December"
  const years = [...new Set([year, ...(months || []).map((m) => m.month.slice(0, 4))])].sort().reverse();
  const yearMonths = (months || []).filter((m) => m.month.startsWith(year));
  const shown = yearMonths.filter((m) => filter === ALL || m.month === filter);
  const sum = (k: 'customers' | 'uploaded' | 'approved' | 'missing') => shown.reduce((n, m) => n + (m[k] ?? 0), 0);
  const total = sum('customers');
  const uploaded = sum('uploaded');
  const approved = sum('approved');
  const missing = sum('missing');
  const waiting = Math.max(uploaded - approved, 0);
  const pct = total ? uploaded / total : 0;
  const heroOverline = filter === ALL ? 'All months' : shown[0] && !shown[0].ended ? 'This month' : 'Selected month';
  const heroTitle = filter === ALL
    ? shown.length > 1 ? `${shown[shown.length - 1].label} – ${shown[0].label}` : shown[0]?.label ?? ''
    : shown[0]?.label ?? '';
  const filterLabel = filter === ALL ? 'All months' : shown[0] ? monthName(shown[0].label) : '';

  return (
    <View style={styles.flex}>
      <ScreenContainer
        onRefresh={onRefresh}
        refreshing={refreshing}
        edges={['bottom']}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.pageSub}>Upload each customer's signed card for the month.</Text>

        {error && <Banner message={error} variant="error" />}

        {months === null && !error ? (
          <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
        ) : months && months.length === 0 ? (
          <EmptyState
            title="No service cards due"
            subtitle="Customers you serve will show here, month by month."
            icon={<DocumentIcon size={36} color={colors.textMuted} />}
          />
        ) : months ? (
          <>
            {/* ---- Year + month filters (left), Upload (right) ---- */}
            <View style={styles.topRow}>
              <View style={styles.filters}>
                <View ref={yearRef} collapsable={false}>
                  <Pressable
                    onPress={() => (sheet === 'year' ? setSheet(null) : openFloating('year'))}
                    style={({ pressed }) => [styles.pillBtn, styles.filterBtn, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel={`Year filter, ${year}`}
                    accessibilityState={{ expanded: sheet === 'year' }}
                  >
                    <Text style={styles.filterText}>{year}</Text>
                    <Text style={styles.filterCaret}>{sheet === 'year' ? '▴' : '▾'}</Text>
                  </Pressable>
                </View>
                <View ref={filterRef} collapsable={false} style={styles.flexShrink}>
                  <Pressable
                    onPress={() => (sheet === 'filter' ? setSheet(null) : openFloating('filter'))}
                    style={({ pressed }) => [styles.pillBtn, styles.filterBtn, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel="Month filter"
                    accessibilityState={{ expanded: sheet === 'filter' }}
                  >
                    <CalendarIcon size={16} color={colors.primary} />
                    <Text style={styles.filterText} numberOfLines={1}>{filterLabel}</Text>
                    <Text style={styles.filterCaret}>{sheet === 'filter' ? '▴' : '▾'}</Text>
                  </Pressable>
                </View>
              </View>
              <Pressable
                onPress={openUpload}
                style={({ pressed }) => [styles.pillBtn, styles.uploadBtn, pressed && styles.pressed]}
                accessibilityRole="button"
              >
                <UploadIcon size={16} color={colors.textOnPrimary} />
                <Text style={styles.uploadBtnText}>Upload</Text>
              </Pressable>
            </View>

            {/* ---- Year / month filter list: floats over the page, closes on a tap outside ---- */}
            <Modal visible={(sheet === 'year' || sheet === 'filter') && !!filterAt} transparent animationType="fade" onRequestClose={() => setSheet(null)} statusBarTranslucent>
              <Pressable style={styles.floatOverlay} onPress={() => setSheet(null)}>
                <View
                  style={[
                    styles.floatList,
                    filterAt && { top: filterAt.y, left: filterAt.x, minWidth: Math.max(filterAt.w, sheet === 'year' ? 140 : 220) },
                  ]}
                >
                  {sheet === 'year' ? (
                    <OptionList
                      options={years.map((y) => {
                        const pending = months.filter((m) => m.month.startsWith(y)).reduce((n, m) => n + (m.missing ?? 0), 0);
                        return {
                          key: y,
                          title: y,
                          note: pending ? `${pending} pending` : undefined,
                          noteTone: 'warn' as const,
                          selected: y === year,
                        };
                      })}
                      floating
                      onPick={pickYear}
                    />
                  ) : (
                    <OptionList
                      options={[
                        { key: ALL, title: 'All months', selected: filter === ALL },
                        ...yearMonths.map((m) => ({
                          key: m.month,
                          title: monthName(m.label),
                          note: m.missing ? `${m.missing} pending` : undefined,
                          noteTone: 'warn' as const,
                          selected: m.month === filter,
                        })),
                      ]}
                      floating
                      onPick={pickFilter}
                    />
                  )}
                </View>
              </Pressable>
            </Modal>

            {/* ---- Upload form: a dialog box opened by the Upload button ---- */}
            <Modal visible={uploadOpen && !!formCurrent} transparent animationType="fade" onRequestClose={closeUpload} statusBarTranslucent>
              <KeyboardAvoidingView style={styles.flex1} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
              <Pressable style={styles.dialogOverlay} onPress={closeUpload}>
              <Pressable style={[styles.dialog, { width: up.width, maxHeight: up.maxHeight }]} onPress={(e) => e.stopPropagation()}>
              {formCurrent && (
              <>
              {/* Header band: what is being uploaded, and a close button. */}
              <GradientCard color={colors.primary} radius={0} style={styles.upHead}>
                <View style={styles.upHeadRow}>
                  <View style={styles.upHeadIcon}>
                    <UploadIcon size={20} color={colors.primary} />
                  </View>
                  <View style={styles.flex1}>
                    <Text style={styles.upTitle}>{replaceId ? 'Replace card photos' : 'Upload service card'}</Text>
                    <Text style={styles.upSub} numberOfLines={1}>
                      {[formCurrent.label, selected?.site_name].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <Pressable
                    onPress={closeUpload}
                    disabled={busy}
                    hitSlop={8}
                    style={({ pressed }) => [styles.upClose, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel="Close"
                  >
                    <CloseIcon size={18} color={colors.textOnPrimary} />
                  </Pressable>
                </View>
              </GradientCard>

              {/* The whole form scrolls, with a scroll bar that stays visible. */}
              <ScrollView
                style={styles.upBody}
                contentContainerStyle={styles.upBodyPad}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator
                persistentScrollbar
                indicatorStyle="black"
              >
                <StepTitle n={1} label="Card details" />
                <View style={styles.group}>
                <DropdownField
                  Icon={CalendarIcon}
                  label="Month"
                  value={formCurrent.label}
                  hint={formCurrent.missing ? `${formCurrent.missing} pending` : 'All uploaded'}
                  hintTone={formCurrent.missing ? 'warn' : 'ok'}
                  open={sheet === 'month'}
                  onPress={() => !busy && setSheet(sheet === 'month' ? null : 'month')}
                />
                {sheet === 'month' && (
                  <OptionList
                    options={months.map((m) => ({
                      key: m.month,
                      title: m.label,
                      note: m.missing ? `${m.missing} pending` : undefined,
                      noteTone: 'warn' as const,
                      selected: m.month === formMonth,
                    }))}
                    onPick={pickFormMonth}
                    inGroup
                  />
                )}
                <View style={styles.groupLine} />
                <DropdownField
                  Icon={BuildingIcon}
                  label="Customer"
                  value={selected ? selected.site_name : null}
                  placeholder={formCustomers === null ? 'Loading customers…' : 'Choose customer'}
                  hint={selected ? outletLine(selected) : undefined}
                  open={sheet === 'customer'}
                  onPress={() => !busy && formCustomers && setSheet(sheet === 'customer' ? null : 'customer')}
                />
                {/* A waiting or approved card is already in (replace a waiting one from the list). */}
                {sheet === 'customer' && (
                  <OptionList
                    searchable
                    options={(formCustomers || []).map((c) => {
                      const status = c.card?.status;
                      return {
                        key: c.site_id,
                        title: c.site_name,
                        subtitle: [outletLine(c), status ? STATUS_META[status].label : null].filter(Boolean).join(' · '),
                        search: `${c.site_name} ${c.company_name ?? ''} ${c.city ?? ''}`,
                        disabled: status === 'APPROVED' || (status === 'PENDING' && c.site_id !== siteId),
                        selected: c.site_id === siteId,
                      };
                    })}
                    onPick={pickCustomer}
                    inGroup
                  />
                )}
                </View>

                {selected?.card?.status === 'REJECTED' && selected.card.reject_reason ? (
                  <View style={styles.rejectBox}>
                    <AlertCircleIcon size={16} color={colors.dangerText} />
                    <Text style={styles.rejectText}>Rejected: {selected.card.reject_reason}</Text>
                  </View>
                ) : null}

                {selected && (
                  <>
                    <View style={styles.stepRow}>
                      <StepTitle n={2} label="Photos of the signed card" />
                      <View style={styles.counter}><Text style={styles.counterText}>{photos.length} photo{photos.length === 1 ? '' : 's'}</Text></View>
                    </View>
                    {photos.length === 0 ? (
                      <View style={styles.photoEmpty}>
                        <View style={styles.photoEmptyIcon}><GalleryIcon size={24} color={colors.primary} /></View>
                        <Text style={styles.photoEmptyTitle}>No photos yet</Text>
                        <Text style={styles.photoEmptySub}>Add at least 1 photo of the signed card</Text>
                      </View>
                    ) : (
                      <View style={styles.grid}>
                        {photos.map((p, i) => (
                          <View key={`${p.uri}-${i}`} style={[styles.thumbWrap, { width: up.thumb, height: Math.round(up.thumb * 4 / 3) }]}>
                            <Image source={{ uri: p.uri }} style={styles.thumb} />
                            <View style={styles.thumbNo}><Text style={styles.thumbNoText}>{i + 1}</Text></View>
                            {!busy && (
                              <Pressable
                                style={styles.remove}
                                onPress={() => setPhotos((list) => list.filter((_, j) => j !== i))}
                                hitSlop={8}
                                accessibilityLabel={`Remove photo ${i + 1}`}
                              >
                                <CloseIcon size={13} color={colors.textOnPrimary} />
                              </Pressable>
                            )}
                          </View>
                        ))}
                      </View>
                    )}
                    {!busy && (
                      <View style={styles.pickRow}>
                        <PickButton Icon={CameraIcon} label="Camera" solid onPress={() => addPhotos('camera')} />
                        <PickButton Icon={GalleryIcon} label="Gallery" onPress={() => addPhotos('gallery')} />
                      </View>
                    )}
                    <View style={styles.tipBox}>
                      <SparkleIcon size={16} color={colors.warningText} />
                      <Text style={styles.tipText}>One card for the whole month. Make sure the signature and stamp are clear.</Text>
                    </View>

                    <StepTitle n={3} label="Note" optional />
                    <View>
                      <TextInput
                        style={styles.note}
                        value={note}
                        onChangeText={setNote}
                        maxLength={MAX_NOTE_LENGTH}
                        multiline
                        editable={!busy}
                        placeholder="Anything the office should know"
                        placeholderTextColor={colors.textMuted}
                      />
                      <Text style={styles.noteCount}>{note.length}/{MAX_NOTE_LENGTH}</Text>
                    </View>

                    {formError && <View style={styles.formError}><Banner message={formError} variant="error" /></View>}
                  </>
                )}
              </ScrollView>

              {/* Buttons stay at the bottom while the form scrolls. */}
              <View style={styles.upFoot}>
                <Button label="Cancel" variant="secondary" onPress={closeUpload} disabled={busy} style={styles.upCancel} />
                {selected && (
                  <Button
                    label={formError ? 'Try again' : photos.length ? `Submit ${photos.length} photo${photos.length === 1 ? '' : 's'}` : 'Submit'}
                    onPress={submit}
                    loading={busy}
                    disabled={!photos.length}
                    style={styles.upSubmit}
                  />
                )}
              </View>
              </>
              )}
              </Pressable>
              </Pressable>
              </KeyboardAvoidingView>
            </Modal>

            {/* ---- Summary for the filter ---- */}
            <GradientCard color={colors.primary} style={styles.hero}>
              <View style={styles.heroRow}>
                <View style={styles.flex1}>
                  <Text style={styles.heroOverline}>{heroOverline}</Text>
                  <Text style={styles.heroTitle} numberOfLines={1} adjustsFontSizeToFit>{heroTitle}</Text>
                  <Text style={styles.heroSub}>{uploaded} of {total} uploaded</Text>
                </View>
                <ProgressRing value={pct} />
              </View>
              <View style={styles.heroChips}>
                <HeroChip Icon={ClockIcon} label={`${waiting} waiting`} />
                <HeroChip Icon={CheckCircleIcon} label={`${approved} approved`} />
                <HeroChip Icon={AlertCircleIcon} label={`${missing} to do`} />
              </View>
            </GradientCard>

            {/* ---- Customers of the filtered months, newest month first (no month headings) ---- */}
            {shown.map((m) => {
              const list = byMonth[m.month];
              return (
                <View key={m.month} style={styles.monthBlock}>
                  {list === undefined ? (
                    <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
                  ) : list.length === 0 ? (
                    <Text style={styles.hint}>No completed visits this month.</Text>
                  ) : (
                    list.map((c) => (
                      <CustomerCard
                        key={`${m.month}-${c.site_id}`}
                        customer={c}
                        onView={() => setViewing({ customer: c, label: m.label })}
                        onUpload={() => uploadFor(m.month, c.site_id)}
                        onDelete={() => setToDelete(c)}
                      />
                    ))
                  )}
                </View>
              );
            })}
          </>
        ) : null}
      </ScreenContainer>

      <CardViewer customer={viewing?.customer ?? null} monthLabel={viewing?.label ?? ''} onClose={() => setViewing(null)} />

      <ConfirmSheet
        visible={!!toDelete}
        title="Delete this card?"
        description={`The photos you uploaded for ${toDelete?.site_name ?? 'this customer'} will be removed. You can upload the card again later.`}
        confirmLabel="Delete"
        destructive
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------

function ProgressRing({ value }: { value: number }) {
  const size = 68;
  const stroke = 7;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <View style={styles.ring}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,0.25)" strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke="#FFFFFF"
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={c * (1 - Math.min(Math.max(value, 0), 1))}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <Text style={styles.ringText}>{Math.round(value * 100)}%</Text>
    </View>
  );
}

function HeroChip({ Icon, label }: { Icon: IconComp; label: string }) {
  return (
    <View style={styles.heroChip}>
      <Icon size={13} color={colors.textOnPrimary} />
      <Text style={styles.heroChipText}>{label}</Text>
    </View>
  );
}

/**
 * Upload form size for the current screen: the popup is the screen width less a margin (at most 560 wide,
 * centred on tablets), as tall as the screen allows, and the photo grid has 3, 4 or 5 columns by width.
 */
function useUploadLayout() {
  const { width: w, height: h } = useWindowDimensions();
  const width = Math.min(w - spacing.md * 2, 560);
  const cols = width >= 520 ? 5 : width >= 400 ? 4 : 3;
  const inner = width - spacing.md * 2;
  const thumb = Math.floor((inner - (cols - 1) * spacing.xs) / cols);
  const maxHeight = Math.round(h * (h < 640 ? 0.96 : 0.9));
  return { width, thumb, maxHeight };
}

/** Upload form: a numbered step heading. */
function StepTitle({ n, label, optional }: { n: number; label: string; optional?: boolean }) {
  return (
    <View style={styles.stepTitle}>
      <View style={styles.stepNo}><Text style={styles.stepNoText}>{n}</Text></View>
      <Text style={styles.stepLabel}>{label}</Text>
      {optional && <Text style={styles.stepOptional}>optional</Text>}
    </View>
  );
}

/** Upload form: Camera (solid) / Gallery (soft) button. */
function PickButton({ Icon, label, solid, onPress }: { Icon: IconComp; label: string; solid?: boolean; onPress: () => void }) {
  const fg = solid ? colors.textOnPrimary : colors.primary;
  return (
    <Pressable
      style={({ pressed }) => [styles.pickBtn, solid ? styles.pickBtnSolid : styles.pickBtnSoft, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Add photo from ${label}`}
    >
      <Icon size={20} color={fg} />
      <Text style={[styles.pickText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

function StatusPill({ status }: { status: ServiceCardStatus | 'NONE' }) {
  const meta = STATUS_META[status];
  return (
    <View style={[styles.pill, { backgroundColor: meta.bg }]}>
      <meta.Icon size={12} color={meta.text} />
      <Text style={[styles.pillText, { color: meta.text }]}>{meta.label}</Text>
    </View>
  );
}

function CustomerCard({
  customer: c, onView, onUpload, onDelete,
}: {
  customer: ServiceCardCustomer;
  onView: () => void;
  onUpload: () => void;
  onDelete: () => void;
}) {
  const status = c.card?.status ?? 'NONE';
  return (
    <View style={styles.custCard}>
      <View style={styles.custTop}>
        <View style={[styles.iconBubble, { backgroundColor: STATUS_META[status].bg }]}>
          <BuildingIcon size={18} color={STATUS_META[status].text} />
        </View>
        <View style={styles.flex1}>
          <Text style={styles.custName} numberOfLines={1}>{c.site_name}</Text>
          <Text style={styles.custSub} numberOfLines={1}>{outletLine(c) || '—'}</Text>
        </View>
        <StatusPill status={status} />
      </View>
      <View style={styles.custMeta}>
        <View style={styles.metaItem}>
          <CalendarIcon size={13} color={colors.textMuted} />
          <Text style={styles.metaText}>{c.visits} visit{c.visits === 1 ? '' : 's'} · last {formatDate(c.last_visit_date)}</Text>
        </View>
        {c.card ? (
          <View style={styles.metaItem}>
            <GalleryIcon size={13} color={colors.textMuted} />
            <Text style={styles.metaText}>{c.card.photo_count} photo{c.card.photo_count === 1 ? '' : 's'}</Text>
          </View>
        ) : null}
      </View>
      {status === 'REJECTED' && c.card?.reject_reason ? (
        <Text style={styles.custReason} numberOfLines={2}>Reason: {c.card.reject_reason}</Text>
      ) : null}
      <View style={styles.actions}>
        {c.card ? <ActionButton Icon={EyeIcon} label="View" onPress={onView} /> : null}
        {status === 'NONE' && <ActionButton Icon={UploadIcon} label="Upload" onPress={onUpload} primary />}
        {status === 'REJECTED' && <ActionButton Icon={UploadIcon} label="Upload again" onPress={onUpload} primary />}
        {status === 'PENDING' && <ActionButton Icon={PencilIcon} label="Replace" onPress={onUpload} />}
        {status === 'PENDING' && <ActionButton Icon={TrashIcon} label="Delete" onPress={onDelete} danger />}
      </View>
    </View>
  );
}

function ActionButton({
  Icon, label, onPress, primary, danger,
}: {
  Icon: IconComp;
  label: string;
  onPress: () => void;
  primary?: boolean;
  danger?: boolean;
}) {
  const fg = primary ? colors.textOnPrimary : danger ? colors.danger : colors.primary;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        primary && styles.actionPrimary,
        danger && styles.actionDanger,
        pressed && styles.pressed,
      ]}
      accessibilityRole="button"
    >
      <Icon size={15} color={fg} />
      <Text style={[styles.actionText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

/** A tappable field that looks like a dropdown; its OptionList opens right below it. */
function DropdownField({
  Icon, label, value, placeholder, hint, hintTone, open, onPress,
}: {
  Icon: IconComp;
  label: string;
  value: string | null;
  placeholder?: string;
  hint?: string;
  hintTone?: 'ok' | 'warn';
  open?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.field, open && styles.fieldOpen, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: !!open }}
    >
      <View style={styles.fieldIcon}><Icon size={18} color={colors.primary} /></View>
      <View style={styles.flex1}>
        <Text style={styles.fieldLabel}>{label}</Text>
        <Text style={value ? styles.fieldValue : styles.fieldPlaceholder} numberOfLines={1}>{value || placeholder}</Text>
        {!!hint && !hintTone && <Text style={styles.fieldHint} numberOfLines={1}>{hint}</Text>}
        {!!hint && !!hintTone && (
          <View style={[styles.fieldPill, { backgroundColor: hintTone === 'warn' ? colors.warningBg : colors.successBg }]}>
            <Text style={[styles.fieldPillText, { color: hintTone === 'warn' ? colors.warningText : colors.successText }]}>{hint}</Text>
          </View>
        )}
      </View>
      <View style={[styles.caretWrap, open && styles.caretWrapOpen]}>
        <Text style={[styles.caret, open && styles.caretOpen]}>{open ? '▴' : '▾'}</Text>
      </View>
    </Pressable>
  );
}

interface SheetOption {
  key: string;
  title: string;
  /** Short text on the right of the row, e.g. "3 pending" or "Approved". */
  /** Second, smaller line under the title (customers: company · city · status). */
  subtitle?: string;
  note?: string;
  noteTone?: 'warn';
  search?: string;
  disabled?: boolean;
  selected?: boolean;
}

/** The options of a dropdown, shown right below its field, with an optional search box. */
function OptionList({
  options, searchable, floating, inGroup, onPick,
}: {
  options: SheetOption[];
  searchable?: boolean;
  /** Shown on its own (the month filter), not joined to a field: a plain border all round. */
  floating?: boolean;
  /** Inside the upload form's grouped card: an inset box under its row. */
  inGroup?: boolean;
  onPick: (key: string) => void;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => (o.search || o.title).toLowerCase().includes(q)) : options;

  return (
    <View style={floating ? styles.dropFloating : inGroup ? styles.dropInGroup : styles.dropList}>
      {searchable && (
        <TextInput
          style={styles.search}
          placeholder="Search customer or city"
          placeholderTextColor={colors.textMuted}
          value={query}
          onChangeText={setQuery}
        />
      )}
      <ScrollView style={styles.dropScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {shown.length === 0 ? (
          <Text style={styles.dropEmpty}>Nothing matches.</Text>
        ) : (
          shown.map((item, i) => (
            <Pressable
              key={item.key}
              disabled={item.disabled}
              onPress={() => onPick(item.key)}
              style={({ pressed }) => [
                styles.option,
                i > 0 && styles.optionLine,
                item.selected && styles.optionOn,
                item.disabled && styles.optionOff,
                pressed && styles.optionPressed,
              ]}
            >
              <View style={styles.flex1}>
                <Text style={[styles.optionTitle, item.selected && styles.optionTitleOn]} numberOfLines={1}>{item.title}</Text>
                {!!item.subtitle && <Text style={styles.optionSub} numberOfLines={1}>{item.subtitle}</Text>}
              </View>
              {!!item.note && (
                <Text style={[styles.optionNote, item.noteTone === 'warn' && styles.optionNoteWarn]} numberOfLines={1}>{item.note}</Text>
              )}
            </Pressable>
          ))
        )}
      </ScrollView>
    </View>
  );
}

/** Full-screen view of an uploaded card: swipe through the photos, with status, date, note and reason. */
function CardViewer({
  customer, monthLabel, onClose,
}: {
  customer: ServiceCardCustomer | null;
  monthLabel: string;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const auth = useAuthHeader();
  const [index, setIndex] = useState(0);
  const listRef = useRef<FlatList<ServiceCardPhoto>>(null);
  const width = Dimensions.get('window').width;
  const card = customer?.card;

  useEffect(() => {
    setIndex(0);
  }, [customer]);

  if (!customer || !card) return null;
  const photos = card.photos || [];

  // The arrows: move one photo back or forward (swiping still works too).
  function goTo(next: number) {
    if (next < 0 || next >= photos.length) return;
    listRef.current?.scrollToIndex({ index: next, animated: true });
    setIndex(next);
  }

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.viewer, { paddingTop: insets.top + spacing.xs, paddingBottom: insets.bottom + spacing.sm }]}>
        <View style={styles.viewerHead}>
          <View style={styles.flex1}>
            <Text style={styles.viewerTitle} numberOfLines={1}>{customer.site_name}</Text>
            <Text style={styles.viewerSub} numberOfLines={1}>{monthLabel}{photos.length ? ` · ${index + 1} / ${photos.length}` : ''}</Text>
          </View>
          <Pressable onPress={onClose} style={styles.viewerClose} hitSlop={8} accessibilityLabel="Close">
            <CloseIcon size={20} color={colors.textOnPrimary} />
          </Pressable>
        </View>

        {photos.length === 0 ? (
          <View style={styles.viewerEmpty}><Text style={styles.viewerSub}>No photos on this card.</Text></View>
        ) : (
          <View style={styles.flex1}>
          <FlatList
            ref={listRef}
            data={photos}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(p) => p.id}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
            renderItem={({ item }) => (
              <View style={[styles.viewerPage, { width }]}>
                {auth ? (
                  <Image
                    source={{ uri: `${API_BASE_URL}${item.path}`, headers: { Authorization: auth } }}
                    style={styles.viewerImage}
                    resizeMode="contain"
                  />
                ) : (
                  <ActivityIndicator color={colors.textOnPrimary} />
                )}
              </View>
            )}
          />
          {index > 0 && (
            <Pressable
              onPress={() => goTo(index - 1)}
              style={({ pressed }) => [styles.viewerArrow, styles.viewerArrowLeft, pressed && styles.pressed]}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Previous photo"
            >
              <ChevronLeftIcon size={24} color={colors.textOnPrimary} />
            </Pressable>
          )}
          {index < photos.length - 1 && (
            <Pressable
              onPress={() => goTo(index + 1)}
              style={({ pressed }) => [styles.viewerArrow, styles.viewerArrowRight, pressed && styles.pressed]}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Next photo"
            >
              <ChevronRightIcon size={24} color={colors.textOnPrimary} />
            </Pressable>
          )}
          </View>
        )}

        {photos.length > 1 && (
          <View style={styles.dots}>
            {photos.map((p, i) => <View key={p.id} style={[styles.dot, i === index && styles.dotOn]} />)}
          </View>
        )}

        <View style={styles.viewerInfo}>
          <View style={styles.viewerInfoRow}>
            <StatusPill status={card.status} />
            <Text style={styles.viewerMeta}>Uploaded {formatDate(card.uploaded_at)}</Text>
          </View>
          {card.status === 'REJECTED' && card.reject_reason ? (
            <Text style={styles.viewerReason}>Reason: {card.reject_reason}</Text>
          ) : null}
          {card.note ? <Text style={styles.viewerNote}>Note: {card.note}</Text> : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  flex1: { flex: 1 },
  pressed: { opacity: 0.7 },
  loading: { paddingVertical: spacing.xxl, alignItems: 'center' },
  pageSub: { ...typography.caption, color: colors.textMuted, marginBottom: spacing.md },

  hero: { padding: spacing.lg, marginBottom: spacing.md },

  // Year + month filters (left) and Upload (right): pill buttons of the same shape, above the summary.
  // Wraps on small phones / large text: Upload drops to its own line (on the right) so the month
  // name isn't squeezed down to "...".
  topRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginBottom: spacing.md },
  filters: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1 },
  flexShrink: { flexShrink: 1 },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    height: 42,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
  },
  filterBtn: { backgroundColor: colors.primarySoftBg, maxWidth: 220 },
  filterText: { ...typography.bodyMedium, fontSize: 14, color: colors.primary, flexShrink: 1 },
  filterCaret: { fontSize: 12, color: colors.primary },
  uploadBtn: { backgroundColor: colors.primary, paddingHorizontal: spacing.lg, marginLeft: 'auto' },
  uploadBtnText: { ...typography.bodyMedium, fontSize: 14, color: colors.textOnPrimary },
  // The filter's list floats over the page, under its button; a tap outside closes it.
  floatOverlay: { flex: 1 },
  floatList: { position: 'absolute', borderRadius: radii.md, overflow: 'hidden', backgroundColor: colors.surface, ...shadows.floating },
  // The upload dialog box.
  dialogOverlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', alignItems: 'center' },
  dialog: { backgroundColor: colors.surface, borderRadius: radii.xl + 4, overflow: 'hidden', ...shadows.floating },
  upHead: { paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.md },
  upHeadRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  upHeadIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  upTitle: { ...typography.subtitle, color: colors.textOnPrimary },
  upSub: { ...typography.caption, color: colors.textOnPrimary, opacity: 0.85, marginTop: 1 },
  upClose: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  upBody: { flexGrow: 0, flexShrink: 1 },
  upBodyPad: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  upFoot: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
    backgroundColor: colors.surface,
  },
  upCancel: { flex: 1 },
  upSubmit: { flex: 1.6 },
  stepTitle: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.md, marginBottom: spacing.xs },
  stepNo: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  stepNoText: { fontSize: 12, fontWeight: '800', color: colors.textOnPrimary },
  stepLabel: { ...typography.bodyMedium, color: colors.textPrimary },
  stepOptional: { ...typography.caption, color: colors.textMuted },
  stepRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  group: { borderRadius: radii.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, overflow: 'hidden' },
  groupLine: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 60 },
  photoEmpty: {
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderRadius: radii.lg,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primarySoft,
    backgroundColor: colors.primarySoftBg,
  },
  photoEmptyIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  photoEmptyTitle: { ...typography.bodyMedium, color: colors.textPrimary, marginTop: spacing.xs },
  photoEmptySub: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  thumbNo: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbNoText: { fontSize: 12, fontWeight: '800', color: colors.textOnPrimary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  thumbWrap: { borderRadius: radii.md, overflow: 'hidden', backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border },
  pickRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  pickBtn: { flex: 1, height: 50, borderRadius: radii.lg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  pickBtnSolid: { backgroundColor: colors.primary },
  pickBtnSoft: { backgroundColor: colors.primarySoftBg, borderWidth: 1.5, borderColor: colors.primary },
  pickText: { ...typography.bodyMedium },
  tipBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs,
    marginTop: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.warningBg,
  },
  tipText: { ...typography.caption, color: colors.warningText, flex: 1 },
  noteCount: { ...typography.caption, color: colors.textMuted, textAlign: 'right', marginTop: 4 },
  fieldPill: { alignSelf: 'flex-start', marginTop: 3, paddingHorizontal: 8, paddingVertical: 1, borderRadius: radii.pill },
  fieldPillText: { fontSize: 11.5, fontWeight: '700' },
  caretWrap: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  caretWrapOpen: { backgroundColor: colors.primary },
  caretOpen: { color: colors.textOnPrimary },
  dropInGroup: {
    marginHorizontal: spacing.sm,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  monthBlock: { marginBottom: spacing.sm },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  heroOverline: { ...typography.overline, color: 'rgba(255,255,255,0.8)' },
  heroTitle: { ...typography.title, color: colors.textOnPrimary, marginTop: 2 },
  heroSub: { ...typography.body, color: 'rgba(255,255,255,0.9)' },
  heroChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.md },
  heroChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  heroChipText: { ...typography.captionMedium, color: colors.textOnPrimary },
  ring: { width: 68, height: 68, alignItems: 'center', justifyContent: 'center' },
  ringText: { position: 'absolute', ...typography.captionMedium, color: colors.textOnPrimary },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    padding: spacing.md,
    marginBottom: spacing.lg,
    ...shadows.card,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  cardTitle: { ...typography.subtitle, color: colors.textPrimary },
  iconBubble: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },

  // A row of the upload form's grouped "Card details" card.
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 64,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  fieldIcon: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldLabel: { ...typography.overline, color: colors.textMuted },
  fieldValue: { ...typography.bodyMedium, color: colors.textPrimary },
  fieldPlaceholder: { ...typography.body, color: colors.textMuted },
  fieldHint: { ...typography.caption, color: colors.textMuted },
  caret: { fontSize: 14, color: colors.textMuted },
  fieldOpen: { backgroundColor: colors.primarySoftBg },
  dropList: {
    borderWidth: 1,
    borderTopWidth: 0,
    borderColor: colors.primary,
    borderBottomLeftRadius: radii.lg,
    borderBottomRightRadius: radii.lg,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  dropFloating: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.md, backgroundColor: colors.surface, overflow: 'hidden' },
  dropScroll: { maxHeight: 260 },
  dropEmpty: { ...typography.caption, color: colors.textMuted, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },

  rejectBox: {
    flexDirection: 'row',
    gap: spacing.xs,
    alignItems: 'flex-start',
    marginTop: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.dangerBg,
  },
  rejectText: { ...typography.caption, color: colors.dangerText, flex: 1 },

  counter: { marginTop: spacing.md - 6, paddingHorizontal: spacing.xs, paddingVertical: 2, borderRadius: radii.pill, backgroundColor: colors.primarySoftBg },
  counterText: { ...typography.captionMedium, color: colors.primary },
  thumb: { width: '100%', height: '100%' },
  remove: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: { ...typography.caption, color: colors.textMuted, marginTop: spacing.xs },
  note: {
    ...typography.body,
    minHeight: 72,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    padding: spacing.sm,
    backgroundColor: colors.background,
    color: colors.textPrimary,
  },
  formError: { marginTop: spacing.sm },

  custCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    padding: spacing.md,
    marginBottom: spacing.sm,
    ...shadows.card,
  },
  custTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  custName: { ...typography.bodyMedium, color: colors.textPrimary },
  custSub: { ...typography.caption, color: colors.textMuted },
  custMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.sm },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { ...typography.caption, color: colors.textMuted },
  custReason: { ...typography.caption, color: colors.dangerText, marginTop: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.sm },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoftBg,
  },
  actionPrimary: { backgroundColor: colors.primary },
  actionDanger: { backgroundColor: colors.dangerBg },
  actionText: { ...typography.captionMedium },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.xs, paddingVertical: 4, borderRadius: radii.pill },
  pillText: { fontSize: 11.5, fontWeight: '700' },

  search: {
    ...typography.caption,
    fontSize: 14,
    height: 38,
    paddingVertical: 0,
    paddingHorizontal: spacing.sm,
    margin: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.sm,
    backgroundColor: colors.background,
    color: colors.textPrimary,
  },
  option: {
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    minHeight: 42,
  },
  optionLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  optionOn: { backgroundColor: colors.primarySoftBg },
  optionPressed: { backgroundColor: colors.background },
  optionOff: { opacity: 0.45 },
  optionTitle: { ...typography.body, flex: 1, fontSize: 14, lineHeight: 20, color: colors.textPrimary },
  optionTitleOn: { color: colors.primary, fontWeight: '600' },
  optionNote: { ...typography.caption, fontSize: 12, lineHeight: 16, color: colors.textMuted },
  optionNoteWarn: { color: colors.warningText, fontWeight: '600' },
  optionSub: { ...typography.caption, fontSize: 12, lineHeight: 16, color: colors.textMuted },

  viewer: { flex: 1, backgroundColor: '#0B1220' },
  viewerHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  viewerTitle: { ...typography.subtitle, color: colors.textOnPrimary },
  viewerSub: { ...typography.caption, color: 'rgba(255,255,255,0.7)' },
  viewerClose: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  viewerPage: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.sm },
  viewerImage: { width: '100%', height: '100%' },
  viewerArrow: {
    position: 'absolute',
    top: '50%',
    marginTop: -22,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerArrowLeft: { left: spacing.sm },
  viewerArrowRight: { right: spacing.sm },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: spacing.sm },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.3)' },
  dotOn: { width: 18, backgroundColor: colors.textOnPrimary },
  viewerInfo: {
    marginHorizontal: spacing.md,
    padding: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: 'rgba(255,255,255,0.08)',
    gap: spacing.xs,
  },
  viewerInfoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  viewerMeta: { ...typography.caption, color: 'rgba(255,255,255,0.75)' },
  viewerReason: { ...typography.caption, color: '#FCA5A5' },
  viewerNote: { ...typography.caption, color: 'rgba(255,255,255,0.85)' },
});
