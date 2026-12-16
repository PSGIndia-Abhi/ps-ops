import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Dimensions, FlatList, Image, Modal, PermissionsAndroid, Platform, Pressable, StyleSheet, Text,
  TextInput, View,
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
  AlertCircleIcon, BuildingIcon, CalendarIcon, CameraIcon, CheckCircleIcon, ClockIcon, CloseIcon, DocumentIcon,
  EyeIcon, GalleryIcon, PencilIcon, TrashIcon, UploadIcon,
} from '../../components/icons';
import { useRefreshOnForeground } from '../../hooks/useRefreshOnForeground';
import { ApiError } from '../../api';
import { getToken } from '../../auth/tokenStorage';
import { API_BASE_URL } from '../../config/env';
import * as serviceCardsApi from '../../api/serviceCards';
import {
  MAX_CARD_PHOTOS, MAX_NOTE_LENGTH,
  type LocalPhoto, type ServiceCardCustomer, type ServiceCardMonth, type ServiceCardStatus,
} from '../../api/serviceCards';
import { formatDate } from '../../utils/date';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { TechnicianTabParamList } from '../../navigation/types';

type Route = RouteProp<TechnicianTabParamList, 'ServiceCards'>;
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

/**
 * Monthly service cards (a bottom tab for technicians): choose the month, choose the customer served
 * that month, add photos of the signed card (up to 4), upload. Below, that month's customers with
 * each card's status - View opens the uploaded photos.
 */
export function ServiceCardsScreen() {
  const route = useRoute<Route>();

  const [months, setMonths] = useState<ServiceCardMonth[] | null>(null);
  const [month, setMonth] = useState<string | null>(route.params?.month ?? null);
  const [customers, setCustomers] = useState<ServiceCardCustomer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // The form.
  const [siteId, setSiteId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'month' | 'customer' | null>(null);

  const [toDelete, setToDelete] = useState<ServiceCardCustomer | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [viewing, setViewing] = useState<ServiceCardCustomer | null>(null);

  // A month passed in later (e.g. from the reminder while this tab is open) wins.
  useEffect(() => {
    if (route.params?.month) setMonth(route.params.month);
  }, [route.params?.month]);

  const load = useCallback(async () => {
    try {
      const list = await serviceCardsApi.listMonths();
      setMonths(list);
      const chosen = month && list.some((m) => m.month === month) ? month : list[0]?.month ?? null;
      if (chosen !== month) setMonth(chosen);
      setCustomers(chosen ? await serviceCardsApi.listCustomers(chosen) : []);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Service cards are not available for your account.'
          : errorText(e, 'Could not load the service cards.'),
      );
    }
  }, [month]);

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

  function pickMonth(m: string) {
    setSheet(null);
    if (m === month) return;
    resetForm();
    setCustomers(null);
    setMonth(m);
  }

  function pickCustomer(id: string) {
    setSheet(null);
    setSiteId(id);
    setFormError(null);
  }

  async function addPhotos(source: 'camera' | 'gallery') {
    setFormError(null);
    const room = MAX_CARD_PHOTOS - photos.length;
    if (room <= 0) return;
    if (source === 'camera' && !(await cameraAllowed())) {
      setFormError('Camera permission was denied. Enable it in Settings, or pick from the gallery.');
      return;
    }
    const res = source === 'camera'
      ? await launchCamera(PICKER_OPTIONS)
      : await launchImageLibrary({ ...PICKER_OPTIONS, selectionLimit: room });
    if (res.didCancel) return;
    if (res.errorMessage) {
      setFormError('Could not open the camera or gallery.');
      return;
    }
    const picked = (res.assets || [])
      .filter((a: Asset) => !!a.uri)
      .slice(0, room)
      .map((a: Asset, i: number) => ({
        uri: a.uri as string,
        name: a.fileName || `service-card-${Date.now()}-${i + 1}.jpg`,
        type: a.type || 'image/jpeg',
      }));
    setPhotos((list) => [...list, ...picked].slice(0, MAX_CARD_PHOTOS));
  }

  const selected = customers?.find((c) => c.site_id === siteId) ?? null;
  // A waiting or rejected card gets its photos replaced; otherwise it is a new card.
  const replaceId = selected?.card && selected.card.status !== 'APPROVED' ? selected.card.id : null;

  async function submit() {
    if (!month || !selected || !photos.length || busy) return;
    setBusy(true);
    setFormError(null);
    try {
      if (replaceId) {
        await serviceCardsApi.replaceCard(replaceId, { note, photos });
      } else {
        await serviceCardsApi.uploadCard({ month, siteId: selected.site_id, note, photos });
      }
      setToast({ message: `Sent for approval: ${selected.site_name}.`, variant: 'success' });
      resetForm();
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

  const current = months?.find((m) => m.month === month) ?? null;
  const total = current?.customers ?? 0;
  const uploaded = current?.uploaded ?? 0;
  const approved = current?.approved ?? 0;
  const waiting = Math.max(uploaded - approved, 0);
  const pct = total ? uploaded / total : 0;

  return (
    <View style={styles.flex}>
      <ScreenContainer onRefresh={onRefresh} refreshing={refreshing} edges={['top', 'bottom']}>
        <Text style={styles.pageTitle}>Service cards</Text>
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
        ) : months && current ? (
          <>
            {/* ---- Month summary ---- */}
            <GradientCard color={colors.primary} style={styles.hero}>
              <View style={styles.heroRow}>
                <View style={styles.flex1}>
                  <Text style={styles.heroOverline}>This month</Text>
                  <Text style={styles.heroTitle}>{current.label}</Text>
                  <Text style={styles.heroSub}>{uploaded} of {total} uploaded</Text>
                </View>
                <ProgressRing value={pct} />
              </View>
              <View style={styles.heroChips}>
                <HeroChip Icon={ClockIcon} label={`${waiting} waiting`} />
                <HeroChip Icon={CheckCircleIcon} label={`${approved} approved`} />
                <HeroChip Icon={AlertCircleIcon} label={`${current.missing} to do`} />
              </View>
            </GradientCard>

            {/* ---- Upload form ---- */}
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <View style={[styles.iconBubble, { backgroundColor: colors.primarySoftBg }]}>
                  <UploadIcon size={18} color={colors.primary} />
                </View>
                <Text style={styles.cardTitle}>{replaceId ? 'Replace card photos' : 'Upload a card'}</Text>
              </View>

              <DropdownField
                Icon={CalendarIcon}
                label="Month"
                value={current.label}
                hint={current.missing ? `${current.missing} pending` : 'All uploaded'}
                hintTone={current.missing ? 'warn' : 'ok'}
                onPress={() => !busy && setSheet('month')}
              />
              <DropdownField
                Icon={BuildingIcon}
                label="Customer"
                value={selected ? selected.site_name : null}
                placeholder={customers === null ? 'Loading customers…' : 'Choose customer'}
                hint={selected ? outletLine(selected) : undefined}
                onPress={() => !busy && customers && setSheet('customer')}
              />

              {selected?.card?.status === 'REJECTED' && selected.card.reject_reason ? (
                <View style={styles.rejectBox}>
                  <AlertCircleIcon size={16} color={colors.dangerText} />
                  <Text style={styles.rejectText}>Rejected: {selected.card.reject_reason}</Text>
                </View>
              ) : null}

              {selected && (
                <>
                  <View style={styles.photosHead}>
                    <Text style={styles.label}>Photos of the signed card</Text>
                    <View style={styles.counter}><Text style={styles.counterText}>{photos.length}/{MAX_CARD_PHOTOS}</Text></View>
                  </View>
                  <View style={styles.grid}>
                    {photos.map((p, i) => (
                      <View key={`${p.uri}-${i}`} style={styles.thumbWrap}>
                        <Image source={{ uri: p.uri }} style={styles.thumb} />
                        {!busy && (
                          <Pressable
                            style={styles.remove}
                            onPress={() => setPhotos((list) => list.filter((_, j) => j !== i))}
                            hitSlop={8}
                            accessibilityLabel={`Remove photo ${i + 1}`}
                          >
                            <CloseIcon size={14} color={colors.textOnPrimary} />
                          </Pressable>
                        )}
                      </View>
                    ))}
                    {photos.length < MAX_CARD_PHOTOS && !busy && (
                      <>
                        <AddTile Icon={CameraIcon} label="Camera" onPress={() => addPhotos('camera')} />
                        <AddTile Icon={GalleryIcon} label="Gallery" onPress={() => addPhotos('gallery')} />
                      </>
                    )}
                  </View>
                  <Text style={styles.hint}>One card for the whole month - make sure the signature and stamp are clear.</Text>

                  <Text style={styles.label}>Note (optional)</Text>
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

                  {formError && <View style={styles.formError}><Banner message={formError} variant="error" /></View>}
                  <Button
                    label={formError ? 'Try again' : 'Submit for approval'}
                    onPress={submit}
                    loading={busy}
                    disabled={!photos.length}
                    style={styles.submit}
                  />
                </>
              )}
            </View>

            {/* ---- This month's customers ---- */}
            <Text style={styles.sectionTitle}>Customers · {current.label}</Text>
            {customers === null ? (
              <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
            ) : customers.length === 0 ? (
              <Text style={styles.hint}>No completed visits this month.</Text>
            ) : (
              customers.map((c) => (
                <CustomerCard
                  key={c.site_id}
                  customer={c}
                  onView={() => setViewing(c)}
                  onUpload={() => pickCustomer(c.site_id)}
                  onDelete={() => setToDelete(c)}
                />
              ))
            )}
          </>
        ) : null}
      </ScreenContainer>

      <OptionSheet
        visible={sheet === 'month'}
        title="Choose month"
        Icon={CalendarIcon}
        onClose={() => setSheet(null)}
        options={(months || []).map((m) => ({
          key: m.month,
          title: m.label,
          subtitle: `${m.customers} customer${m.customers === 1 ? '' : 's'} · ${m.missing ? `${m.missing} pending` : 'all uploaded'}`,
          selected: m.month === month,
        }))}
        onPick={pickMonth}
      />

      {/* Customer dropdown: a waiting or approved card is already in (replace a waiting one from the list). */}
      <OptionSheet
        visible={sheet === 'customer'}
        title={`Customers served · ${current?.label ?? ''}`}
        Icon={BuildingIcon}
        searchable
        onClose={() => setSheet(null)}
        options={(customers || []).map((c) => {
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
      />

      <CardViewer customer={viewing} monthLabel={current?.label ?? ''} onClose={() => setViewing(null)} />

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

function AddTile({ Icon, label, onPress }: { Icon: IconComp; label: string; onPress: () => void }) {
  return (
    <Pressable style={({ pressed }) => [styles.addTile, pressed && styles.pressed]} onPress={onPress} accessibilityRole="button">
      <View style={styles.addIcon}><Icon size={22} color={colors.primary} /></View>
      <Text style={styles.addText}>{label}</Text>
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

/** A tappable field that looks like a dropdown and opens an OptionSheet. */
function DropdownField({
  Icon, label, value, placeholder, hint, hintTone, onPress,
}: {
  Icon: IconComp;
  label: string;
  value: string | null;
  placeholder?: string;
  hint?: string;
  hintTone?: 'ok' | 'warn';
  onPress: () => void;
}) {
  const hintColor = hintTone === 'warn' ? colors.warningText : hintTone === 'ok' ? colors.successText : colors.textMuted;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.field, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={label}>
      <View style={styles.fieldIcon}><Icon size={18} color={colors.primary} /></View>
      <View style={styles.flex1}>
        <Text style={styles.fieldLabel}>{label}</Text>
        <Text style={value ? styles.fieldValue : styles.fieldPlaceholder} numberOfLines={1}>{value || placeholder}</Text>
        {!!hint && <Text style={[styles.fieldHint, { color: hintColor }]} numberOfLines={1}>{hint}</Text>}
      </View>
      <Text style={styles.caret}>▾</Text>
    </Pressable>
  );
}

interface SheetOption {
  key: string;
  title: string;
  subtitle?: string;
  search?: string;
  disabled?: boolean;
  selected?: boolean;
}

/** Bottom-sheet list of options, with an optional search box. */
function OptionSheet({
  visible, title, Icon, options, searchable, onPick, onClose,
}: {
  visible: boolean;
  title: string;
  Icon: IconComp;
  options: SheetOption[];
  searchable?: boolean;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (!visible) setQuery('');
  }, [visible]);
  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => (o.search || o.title).toLowerCase().includes(q)) : options;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onPress={(e) => e.stopPropagation()}>
          <View style={styles.handle} />
          <Text style={styles.sheetTitle}>{title}</Text>
          {searchable && (
            <TextInput
              style={styles.search}
              placeholder="Search customer or city"
              placeholderTextColor={colors.textMuted}
              value={query}
              onChangeText={setQuery}
            />
          )}
          <FlatList
            data={shown}
            keyExtractor={(o) => o.key}
            keyboardShouldPersistTaps="handled"
            style={styles.sheetList}
            ListEmptyComponent={<Text style={styles.hint}>Nothing matches.</Text>}
            renderItem={({ item }) => (
              <Pressable
                disabled={item.disabled}
                onPress={() => onPick(item.key)}
                style={({ pressed }) => [
                  styles.option,
                  item.selected && styles.optionOn,
                  item.disabled && styles.optionOff,
                  pressed && styles.pressed,
                ]}
              >
                <View style={[styles.fieldIcon, item.selected && { backgroundColor: colors.primary }]}>
                  <Icon size={16} color={item.selected ? colors.textOnPrimary : colors.primary} />
                </View>
                <View style={styles.flex1}>
                  <Text style={[styles.optionTitle, item.selected && { color: colors.primary }]} numberOfLines={2}>{item.title}</Text>
                  {!!item.subtitle && <Text style={styles.optionSub} numberOfLines={1}>{item.subtitle}</Text>}
                </View>
                {item.selected && <CheckCircleIcon size={18} color={colors.primary} />}
              </Pressable>
            )}
          />
        </Pressable>
      </Pressable>
    </Modal>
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
  const width = Dimensions.get('window').width;
  const card = customer?.card;

  useEffect(() => {
    setIndex(0);
  }, [customer]);

  if (!customer || !card) return null;
  const photos = card.photos || [];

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
          <FlatList
            data={photos}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(p) => p.id}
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
  pageTitle: { ...typography.title, color: colors.textPrimary },
  pageSub: { ...typography.caption, color: colors.textMuted, marginBottom: spacing.md },

  hero: { padding: spacing.lg, marginBottom: spacing.md },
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

  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 60,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    marginTop: spacing.xs,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  },
  fieldIcon: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    backgroundColor: colors.primarySoftBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldLabel: { ...typography.overline, color: colors.textMuted },
  fieldValue: { ...typography.bodyMedium, color: colors.textPrimary },
  fieldPlaceholder: { ...typography.body, color: colors.textMuted },
  fieldHint: { ...typography.caption },
  caret: { fontSize: 18, color: colors.textMuted, paddingHorizontal: spacing.xxs },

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

  label: { ...typography.captionMedium, color: colors.textSecondary, marginTop: spacing.md, marginBottom: spacing.xs },
  photosHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  counter: { marginTop: spacing.md - 2, paddingHorizontal: spacing.xs, paddingVertical: 2, borderRadius: radii.pill, backgroundColor: colors.primarySoftBg },
  counterText: { ...typography.captionMedium, color: colors.primary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  thumbWrap: { width: '31.5%', aspectRatio: 3 / 4, borderRadius: radii.md, overflow: 'hidden', backgroundColor: colors.surfaceAlt },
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
  addTile: {
    width: '31.5%',
    aspectRatio: 3 / 4,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    backgroundColor: colors.primarySoftBg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  addIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  addText: { ...typography.captionMedium, color: colors.primary },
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
  submit: { marginTop: spacing.md },

  sectionTitle: { ...typography.subtitle, color: colors.textPrimary, marginBottom: spacing.sm },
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

  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    maxHeight: '75%',
  },
  handle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: spacing.sm },
  sheetTitle: { ...typography.subtitle, color: colors.textPrimary, marginBottom: spacing.sm },
  search: {
    ...typography.body,
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.background,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  sheetList: { flexGrow: 0 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    minHeight: 56,
  },
  optionOn: { backgroundColor: colors.primarySoftBg },
  optionOff: { opacity: 0.45 },
  optionTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  optionSub: { ...typography.caption, color: colors.textMuted },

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
