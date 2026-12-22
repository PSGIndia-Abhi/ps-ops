import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Image, KeyboardAvoidingView, Linking, Modal, PermissionsAndroid, Platform, Pressable, ScrollView, StatusBar, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { launchCamera, launchImageLibrary, type ImagePickerResponse } from 'react-native-image-picker';
import { CameraIcon, CloseIcon, GalleryIcon, PhoneIcon } from '../../components/icons';
import { formatINR } from '../../crm/format';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { PrimaryButton } from '../../crm/ui/PrimaryButton';
import { StatusBadge } from '../../crm/ui/StatusBadge';
import { initials, todayStr } from '../../tasks/format';
import { errorMessage } from '../../tasks/TasksContext';
import { FieldLabel, inputStyle, ScreenHeader } from '../../tasks/ui/parts';
import { Sheet } from '../../tasks/ui/sheets';
import { CheckIcon, ChevronDownIcon, SearchIcon } from '../../tasks/ui/taskIcons';
import { radii, spacing, typography } from '../../theme';
import * as api from '../api';
import { showDate } from '../format';
import type { ReminderStackParamList } from '../navigation';
import { useReminders } from '../RemindersContext';
import type { CustomerContact, Invoice } from '../types';

const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: t.background },
  flex: { flex: 1 },
  content: { padding: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.xxl, gap: spacing.md },
  input: inputStyle(t),
  multi: { minHeight: 90, paddingTop: spacing.sm, textAlignVertical: 'top' as const },
  picker: { ...inputStyle(t), flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.xs },
  pickerText: { ...typography.body, color: t.textPrimary, flex: 1 },
  muted: { color: t.textMuted },
  disabled: { opacity: 0.5 },
  hint: { ...typography.caption, color: t.textSecondary, marginTop: spacing.xs },
  error: { ...typography.captionMedium, color: t.dangerText, textAlign: 'center' as const },
  footer: { flexDirection: 'row' as const, gap: spacing.sm, padding: spacing.lg, paddingTop: spacing.sm },
  search: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.xs,
    backgroundColor: t.surfaceAlt,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  searchInput: { flex: 1, minHeight: 46, ...typography.body, color: t.textPrimary },
  list: { maxHeight: 300 },
  // The open dropdown, right under its field.
  dropdown: {
    marginTop: spacing.xs,
    backgroundColor: t.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: t.primary,
    padding: spacing.sm,
    ...t.cardShadow,
  },
  pickerOpen: { borderColor: t.primary },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, minHeight: 56, borderRadius: radii.md, paddingHorizontal: spacing.xxs },
  pressedRow: { backgroundColor: t.surfaceAlt },
  rowTitle: { ...typography.bodyMedium, color: t.textPrimary },
  rowSub: { ...typography.caption, color: t.textSecondary },
  added: { ...typography.captionMedium, color: t.successText },
  amount: { ...typography.bodyMedium, color: t.dangerText },
  empty: { ...typography.body, textAlign: 'center' as const, color: t.textMuted, padding: spacing.lg },
  buttons: { flexDirection: 'row' as const, gap: spacing.sm },
  addButton: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: spacing.xs,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: t.primary,
    borderStyle: 'dashed' as const,
    backgroundColor: t.primarySoftBg,
  },
  addText: { ...typography.captionMedium, fontSize: 14, color: t.primary },
  grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: spacing.sm, marginTop: spacing.sm },
  thumb: { width: 92, height: 92, borderRadius: radii.md, backgroundColor: t.surfaceAlt },
  // Full-screen photo viewer (same look as the helpdesk one).
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.94)' },
  viewerClose: { position: 'absolute' as const, right: spacing.md, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center' as const, justifyContent: 'center' as const },
  viewerCount: { position: 'absolute' as const, left: 0, right: 0, color: '#FFFFFF', textAlign: 'center' as const, ...typography.caption },
  remove: {
    position: 'absolute' as const,
    top: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  // "Who to call" - the customer's saved numbers (same list as on a reminder).
  card: {
    backgroundColor: t.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: t.border,
    padding: spacing.md,
    gap: spacing.sm,
    ...t.cardShadow,
  },
  cardHead: { flexDirection: 'row' as const, alignItems: 'center' as const },
  cardTitle: { ...typography.bodyMedium, color: t.textPrimary, flex: 1 },
  link: { ...typography.bodyMedium, color: t.primary },
  contact: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    backgroundColor: t.primarySoftBg,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  avatarText: { ...typography.bodyMedium, color: t.primary },
  callBtn: {
    width: 44,
    height: 44,
    borderRadius: radii.pill,
    backgroundColor: t.success,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  pressed: { opacity: 0.85 },
  field: { marginBottom: spacing.md },
  check: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginBottom: spacing.md },
  box: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: t.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  boxOn: { backgroundColor: t.primary, borderColor: t.primary },
  body: { ...typography.body, color: t.textPrimary },
  sheetButtons: { flexDirection: 'row' as const, gap: spacing.sm },
});

type Pick = api.LocalPhoto & { key: string };

// Resized on the phone: a photo of an invoice copy does not need full camera resolution.
const PICKER_OPTIONS = { mediaType: 'photo' as const, quality: 0.7 as const, maxWidth: 1920, maxHeight: 1920 };

function toPicks(response: ImagePickerResponse): Pick[] {
  return (response.assets ?? [])
    .filter((a) => !!a.uri)
    .map((a, i) => ({
      key: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
      uri: a.uri as string,
      name: a.fileName || `return-copy-${Date.now()}-${i}.jpg`,
      type: a.type || 'image/jpeg',
    }));
}

/** The added photos full screen: swipe left / right between them, X or Back closes. */
function PhotoViewer({ photos, start, onClose }: { photos: Pick[]; start: number | null; onClose: () => void }) {
  const { styles } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (start !== null) setIndex(start);
  }, [start]);
  return (
    <Modal visible={start !== null} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={styles.viewer}>
        {start !== null && (
          <FlatList
            data={photos}
            keyExtractor={(p) => p.key}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={Math.min(start, photos.length - 1)}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
            renderItem={({ item, index: i }) => (
              <Image source={{ uri: item.uri }} style={{ width, height }} resizeMode="contain" accessibilityLabel={`Photo ${i + 1}`} />
            )}
          />
        )}
        <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close photo" style={[styles.viewerClose, { top: insets.top + spacing.sm }]}>
          <CloseIcon size={22} color="#FFFFFF" />
        </Pressable>
        {photos.length > 1 && (
          <Text style={[styles.viewerCount, { bottom: insets.bottom + spacing.lg }]}>
            {index + 1} / {photos.length}
          </Text>
        )}
      </View>
    </Modal>
  );
}

/**
 * Add Return Copy (the centre "+" of Payment Reminders): pick a customer, one of their
 * invoices, and attach photos of the customer's signed / stamped copy of it.
 * Same upload as the web's "Add return copy" (POST /api/return-copies).
 */
export function ReturnCopyScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<ReminderStackParamList>>();
  const { styles, theme } = useCrmStyles(factory);
  const { invoices, showToast } = useReminders();
  const [customerId, setCustomerId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [photos, setPhotos] = useState<Pick[]>([]);
  const [viewing, setViewing] = useState<number | null>(null); // index of the photo open full screen
  const [note, setNote] = useState('');
  const [sheet, setSheet] = useState<null | 'customer' | 'invoice'>(null);
  const [q, setQ] = useState('');
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // The chosen customer's saved phone numbers (null while loading) and the "Add number" form.
  const [contacts, setContacts] = useState<CustomerContact[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [cName, setCName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cPrimary, setCPrimary] = useState(false);
  const [cBusy, setCBusy] = useState(false);
  const [cErr, setCErr] = useState('');

  // Every customer with at least one invoice that is not cancelled (paid ones too), A-Z.
  const customers = useMemo(() => {
    const map = new Map<string, { id: string; name: string; invoices: Invoice[] }>();
    for (const inv of invoices) {
      if (inv.status === 'CANCELLED') continue;
      let c = map.get(inv.customer_id);
      if (!c) {
        c = { id: inv.customer_id, name: inv.customer_name, invoices: [] };
        map.set(inv.customer_id, c);
      }
      c.invoices.push(inv);
    }
    for (const c of map.values()) c.invoices.sort((a, b) => (b.invoice_date || '').localeCompare(a.invoice_date || ''));
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [invoices]);

  const customer = customers.find((c) => c.id === customerId) || null;
  const invoice = customer?.invoices.find((i) => i.id === invoiceId) || null;
  const shownCustomers = customers.filter((c) => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()));
  const shownInvoices = (customer?.invoices || []).filter((i) => !q.trim() || i.invoice_number.toLowerCase().includes(q.trim().toLowerCase()));

  // Which invoices already have a return copy - all of them, so the customer list can show a count.
  const allIds = customers.flatMap((c) => c.invoices.map((i) => i.id)).join(',');
  useEffect(() => {
    if (!allIds) return;
    let alive = true;
    setChecking(true);
    api
      .returnCopyStatus(allIds.split(','))
      .then((set) => alive && setAdded(set))
      .catch(() => alive && setAdded(new Set()))
      .finally(() => alive && setChecking(false));
    return () => {
      alive = false;
    };
  }, [allIds]);
  const copiesOf = (c: { invoices: Invoice[] }) => c.invoices.filter((i) => added.has(i.id)).length;

  // Who to call for the chosen customer (primary number first).
  useEffect(() => {
    if (!customerId) return;
    let alive = true;
    setContacts(null);
    api
      .getCustomerContacts(customerId)
      .then((c) => alive && setContacts(c.contacts))
      .catch(() => alive && setContacts([]));
    return () => {
      alive = false;
    };
  }, [customerId]);
  const shownContacts = [...(contacts || [])].sort((a, b) => Number(b.is_primary) - Number(a.is_primary));

  function openAddNumber() {
    setCName('');
    setCPhone('');
    setCPrimary(!contacts?.length);
    setCErr('');
    setAdding(true);
  }

  async function saveNumber() {
    if (!cName.trim()) return setCErr('Please enter the contact name.');
    if (cPhone.replace(/\D/g, '').length < 10) return setCErr('Enter a valid phone number (at least 10 digits).');
    setCBusy(true);
    setCErr('');
    try {
      const list = await api.addCustomerContact(customerId, { name: cName, phone: cPhone, primary: cPrimary });
      setContacts(list.contacts);
      setAdding(false);
      showToast('Number saved');
    } catch (e) {
      setCErr(errorMessage(e));
    } finally {
      setCBusy(false);
    }
  }

  const call = (phone: string) =>
    Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => showToast('Could not open the phone dialer.', 'error'));

  // Tapping a field opens its dropdown; tapping it again closes it.
  function openSheet(which: 'customer' | 'invoice') {
    setQ('');
    setSheet((s) => (s === which ? null : which));
  }

  function addPhotos(response: ImagePickerResponse) {
    if (response.didCancel) return;
    if (response.errorCode) {
      setErr(response.errorCode === 'camera_unavailable' ? 'No camera is available on this device.' : 'Could not get the photo. Please try again.');
      return;
    }
    setErr('');
    setPhotos((p) => [...p, ...toPicks(response)]);
  }

  async function takePhoto() {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) return setErr('Camera permission was denied.');
    }
    try {
      addPhotos(await launchCamera(PICKER_OPTIONS));
    } catch {
      setErr('Could not open the camera.');
    }
  }

  async function pickFromGallery() {
    try {
      addPhotos(await launchImageLibrary({ ...PICKER_OPTIONS, selectionLimit: 0 }));
    } catch {
      setErr('Could not open the gallery.');
    }
  }

  function problem(): string {
    if (!customer) return 'Please select a customer.';
    if (!invoice) return 'Please select the invoice.';
    if (added.has(invoice.id)) return `A return copy is already added for ${invoice.invoice_number}.`;
    if (!photos.length) return 'Add at least one photo of the return copy.';
    return '';
  }

  async function submit() {
    const message = problem();
    if (message) return setErr(message);
    setBusy(true);
    setErr('');
    try {
      // Received on is not asked in the app: it is the day the copy is added.
      await api.uploadReturnCopy({ invoiceId: invoice!.id, receivedOn: todayStr(), note, photos });
      showToast(`Return copy attached to ${invoice!.invoice_number}`);
      navigation.goBack();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  // Photos are taken only once the invoice is chosen; there is no limit on how many.
  const full = !invoice;

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScreenHeader title="Add Return Copy" onBack={() => navigation.goBack()} />
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View>
            <FieldLabel required>Customer</FieldLabel>
            <Pressable style={[styles.picker, sheet === 'customer' && styles.pickerOpen]} onPress={() => openSheet('customer')} accessibilityRole="button" testID="rc-customer">
              <Text style={[styles.pickerText, !customer && styles.muted]} numberOfLines={1}>
                {customer ? customer.name : 'Select customer'}
              </Text>
              <ChevronDownIcon size={18} color={theme.textSecondary} />
            </Pressable>
            {sheet === 'customer' && (
              <View style={styles.dropdown}>
                <View style={styles.search}>
                  <SearchIcon size={18} color={theme.textMuted} />
                  <TextInput value={q} onChangeText={setQ} placeholder="Search customers..." placeholderTextColor={theme.textMuted} style={styles.searchInput} />
                </View>
                <ScrollView style={styles.list} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                  {shownCustomers.map((c) => (
                    <Pressable
                      key={c.id}
                      onPress={() => {
                        if (c.id !== customerId) {
                          setCustomerId(c.id);
                          setInvoiceId('');
                          setPhotos([]);
                        }
                        setErr('');
                        setSheet(null);
                      }}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.row, pressed && styles.pressedRow]}
                    >
                      <View style={styles.flex}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {c.name}
                        </Text>
                        <Text style={styles.rowSub}>
                          {c.invoices.length} invoice{c.invoices.length === 1 ? '' : 's'}
                          {!checking && ` · ${copiesOf(c)} return cop${copiesOf(c) === 1 ? 'y' : 'ies'}`}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                  {shownCustomers.length === 0 && <Text style={styles.empty}>{customers.length ? `No customer matches “${q}”.` : 'No customers found.'}</Text>}
                </ScrollView>
              </View>
            )}
          </View>

          <View>
            <FieldLabel required>Invoice Number</FieldLabel>
            <Pressable
              style={[styles.picker, !customer && styles.disabled, sheet === 'invoice' && styles.pickerOpen]}
              disabled={!customer}
              onPress={() => openSheet('invoice')}
              accessibilityRole="button"
              testID="rc-invoice"
            >
              <Text style={[styles.pickerText, !invoice && styles.muted]} numberOfLines={1}>
                {invoice ? invoice.invoice_number : customer ? 'Select invoice' : 'Select a customer first'}
              </Text>
              {checking ? <ActivityIndicator size="small" color={theme.primary} /> : <ChevronDownIcon size={18} color={theme.textSecondary} />}
            </Pressable>
            {sheet === 'invoice' && (
              <View style={styles.dropdown}>
                <View style={styles.search}>
                  <SearchIcon size={18} color={theme.textMuted} />
                  <TextInput value={q} onChangeText={setQ} placeholder="Search invoice number..." placeholderTextColor={theme.textMuted} style={styles.searchInput} />
                </View>
                <ScrollView style={styles.list} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                  {shownInvoices.map((inv) => {
                    const has = added.has(inv.id);
                    return (
                      <Pressable
                        key={inv.id}
                        disabled={has}
                        onPress={() => {
                          setInvoiceId(inv.id);
                          setErr('');
                          setSheet(null);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: has }}
                        style={({ pressed }) => [styles.row, pressed && styles.pressedRow, has && styles.disabled]}
                      >
                        <View style={styles.flex}>
                          <Text style={styles.rowTitle}>{inv.invoice_number}</Text>
                          <Text style={styles.rowSub}>Dated {showDate(inv.invoice_date)}</Text>
                        </View>
                        {has ? (
                          <Text style={styles.added}>Added</Text>
                        ) : (
                          <Text style={styles.amount}>{inv.pending_amount > 0 ? formatINR(inv.pending_amount) : 'Paid'}</Text>
                        )}
                      </Pressable>
                    );
                  })}
                  {shownInvoices.length === 0 && <Text style={styles.empty}>No invoice matches “{q}”.</Text>}
                </ScrollView>
              </View>
            )}
            {!!invoice && sheet !== 'invoice' && (
              <Text style={styles.hint}>
                Dated {showDate(invoice.invoice_date)} · {formatINR(invoice.invoice_amount)}
                {invoice.pending_amount > 0 ? ` · ${formatINR(invoice.pending_amount)} pending` : ' · Paid'}
              </Text>
            )}
          </View>

          <View>
            <FieldLabel required>Return Copy Photos</FieldLabel>
            <View style={styles.buttons}>
              <Pressable onPress={takePhoto} disabled={full} accessibilityRole="button" style={[styles.addButton, full && styles.disabled]}>
                <CameraIcon size={18} color={theme.primary} />
                <Text style={styles.addText}>Take photo</Text>
              </Pressable>
              <Pressable onPress={pickFromGallery} disabled={full} accessibilityRole="button" style={[styles.addButton, full && styles.disabled]}>
                <GalleryIcon size={18} color={theme.primary} />
                <Text style={styles.addText}>From gallery</Text>
              </Pressable>
            </View>
            {photos.length > 0 && (
              <View style={styles.grid}>
                {photos.map((p, i) => (
                  <View key={p.key}>
                    <Pressable onPress={() => setViewing(i)} accessibilityRole="imagebutton" accessibilityLabel={`View photo ${i + 1}`}>
                      <Image source={{ uri: p.uri }} style={styles.thumb} />
                    </Pressable>
                    <Pressable
                      onPress={() => setPhotos((all) => all.filter((x) => x.key !== p.key))}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove photo ${i + 1}`}
                      style={styles.remove}
                    >
                      <CloseIcon size={12} color="#FFFFFF" />
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
            <Text style={styles.hint}>
              {invoice ? `${photos.length} photo${photos.length === 1 ? '' : 's'} added.` : 'Select the invoice first.'}
            </Text>
          </View>

          {photos.length > 0 && !!customer && (
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <Text style={styles.cardTitle}>Who to call (optional)</Text>
                <Text style={styles.link} onPress={openAddNumber} accessibilityRole="button" testID="rc-add-number">
                  Add number
                </Text>
              </View>
              {contacts === null ? (
                <ActivityIndicator color={theme.primary} />
              ) : contacts.length === 0 ? (
                <Text style={styles.rowSub}>No phone number saved for this customer yet.</Text>
              ) : (
                shownContacts.map((c) => (
                  <View key={c.id} style={styles.contact}>
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>{initials(c.name)}</Text>
                    </View>
                    <View style={styles.flex}>
                      <View style={styles.cardHead}>
                        <Text style={[styles.rowTitle, styles.flex]} numberOfLines={1}>
                          {c.name}
                        </Text>
                        {c.is_primary && <StatusBadge label="Primary" tone="success" dot={false} />}
                      </View>
                      <Text style={styles.rowSub}>{c.phone}</Text>
                    </View>
                    <Pressable
                      onPress={() => call(c.phone)}
                      accessibilityRole="button"
                      accessibilityLabel={`Call ${c.name}`}
                      style={({ pressed }) => [styles.callBtn, pressed && styles.pressed]}
                    >
                      <PhoneIcon size={20} color="#FFFFFF" />
                    </Pressable>
                  </View>
                ))
              )}
            </View>
          )}

          <View>
            <FieldLabel>Note (optional)</FieldLabel>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="Enter text"
              placeholderTextColor={theme.textMuted}
              style={[styles.input, styles.multi]}
              maxLength={api.RETURN_COPY_MAX_NOTE}
              multiline
            />
          </View>

          {!!err && <Text style={styles.error}>{err}</Text>}
        </ScrollView>
        <View style={styles.footer}>
          <PrimaryButton label="Cancel" variant="secondary" style={styles.flex} onPress={() => navigation.goBack()} disabled={busy} />
          <PrimaryButton label="Save Return Copy" style={styles.flex} onPress={submit} loading={busy} testID="rc-save" />
        </View>
      </KeyboardAvoidingView>

      <Sheet visible={adding} onClose={() => !cBusy && setAdding(false)} title="Add number">
        <View style={styles.field}>
          <FieldLabel required>Contact Name</FieldLabel>
          <TextInput value={cName} onChangeText={setCName} placeholder="e.g. Ramesh Kumar" placeholderTextColor={theme.textMuted} style={styles.input} maxLength={150} />
        </View>
        <View style={styles.field}>
          <FieldLabel required>Phone Number</FieldLabel>
          <TextInput
            value={cPhone}
            onChangeText={setCPhone}
            placeholder="10-digit mobile number"
            placeholderTextColor={theme.textMuted}
            style={styles.input}
            keyboardType="phone-pad"
            maxLength={20}
          />
        </View>
        <Pressable onPress={() => setCPrimary((p) => !p)} accessibilityRole="checkbox" accessibilityState={{ checked: cPrimary }} style={styles.check}>
          <View style={[styles.box, cPrimary && styles.boxOn]}>{cPrimary && <CheckIcon size={16} color="#FFFFFF" />}</View>
          <Text style={[styles.body, styles.flex]}>Primary number (ticked first on every reminder)</Text>
        </Pressable>
        {!!cErr && <Text style={[styles.error, styles.field]}>{cErr}</Text>}
        <View style={styles.sheetButtons}>
          <PrimaryButton label="Cancel" variant="secondary" style={styles.flex} onPress={() => setAdding(false)} disabled={cBusy} />
          <PrimaryButton label="Save Number" style={styles.flex} onPress={saveNumber} loading={cBusy} />
        </View>
      </Sheet>
      <PhotoViewer photos={photos} start={viewing} onClose={() => setViewing(null)} />
    </SafeAreaView>
  );
}
