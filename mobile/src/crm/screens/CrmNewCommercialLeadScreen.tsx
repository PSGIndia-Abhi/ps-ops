import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  AlertCircleIcon,
  BriefcaseIcon,
  CheckCircleIcon,
  CalendarIcon,
  CameraIcon,
  DocumentIcon,
  EmailIcon,
  ExternalLinkIcon,
  PencilIcon,
  PersonIcon,
  PhoneIcon,
  PinIcon,
  PlusIcon,
  TagIcon,
  TrashIcon,
  UsersIcon,
} from '../../components/icons';
import { ApiError, crmApi } from '../../api';
import { radii, spacing, typography } from '../../theme';
import { getCurrentLocation, getQuickLocation } from '../../utils/location';
import { pincodeForAddress, reverseGeocode } from '../../utils/reverseGeocode';
import { useAuth } from '../../auth/AuthContext';
import {
  clearCommercialDraft,
  isCommercialDraftEmpty,
  loadCommercialDraft,
  saveCommercialDraft,
  type CommercialDraft,
} from '../draft';
import { canPickCustomer, canSetLeadDate, leadAssignees, roleName, todayYmd } from '../../leads/api';
import {
  designationOptions,
  SOURCE_OPTIONS,
  composeRemarks,
  designationText,
  emptyContact,
  sourceChoice,
  sourceChoiceLabel,
  sourceToSave,
  splitDesignation,
  splitRemarks,
} from '../commercialLeadForm';
import { fmtDateShort } from '../../tasks/format';
import { DateSheet } from '../../tasks/ui/sheets';
import type { Person } from '../../leads/types';
import { formatINR } from '../format';
import { useLeads } from '../LeadsContext';
import { industryLabel, industryOptions, RESIDENCE_INDUSTRY, useIndustryTypes } from '../industryTypes';
import { useContactDesignations } from '../contactDesignations';
import { useLeadSources } from '../leadSources';
import { useQuoteServices } from '../quoteServices';
import { closingTemperature, loadPricingMaster, usePricingMaster, type PricingMaster } from '../pricing';
import { ClosingDateField } from '../ui/ClosingDateField';
import type { CrmStackParamList } from '../navigation';
import { useCrmStyles, type CrmTheme } from '../theme';
import {
  LEAD_TYPES,
  MAX_LEAD_PHOTOS,
  optionLabel,
  type CommercialService,
  type IndustryType,
  type Lead,
  type LeadPhoto,
  type LeadSource,
  type LeadStatus,
  type LeadType,
  type LocalLeadPhoto,
  type NewLeadInput,
} from '../types';
import {
  cleanPhoneInput,
  normalizePhone,
  parseAmount,
  cleanGst,
  pincodeIn,
  MANPOWER_SITE,
  areaOf,
  areasFor,
  manpowerPicked,
  siteArea,
  validateCommercialLead,
  validateExtraContact,
  type CommercialErrorKey,
  type CommercialLeadFormErrors,
  type CommercialLeadFormValues,
  type ExtraContact,
  type ExtraContactErrors,
} from '../validation';
import { ContactPickerSheet } from '../ui/ContactPickerSheet';
import { CrmNewLeadScreen } from './CrmNewLeadScreen';
import { CheckIcon, ChevronDownIcon, LocateIcon, RupeeIcon, SearchIcon } from '../ui/crmIcons';
import { ExistingLeadSheet, type CustomerPick } from '../../leads/ExistingLeadSheet';
import { appAlert } from '../../leads/AppDialog';
import { CrmErrorBanner, CrmScreen } from '../ui/CrmScreen';
import { CrmTextField } from '../ui/CrmTextField';
import { SectionHeader } from '../ui/LeadFormParts';
import { KeptLeadPhotos, LeadPhotoPicker, LocalLeadPhotos, SavedLeadPhotos } from '../ui/LeadPhotos';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SegmentedControl } from '../ui/SegmentedControl';
import { SelectField } from '../ui/SelectField';
import { TopBar } from '../ui/TopBar';

const factory = (t: CrmTheme) => ({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xl },
  typeSwitch: { marginBottom: spacing.md },
  section: {
    backgroundColor: t.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: t.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...t.cardShadow,
  },
  sectionError: { borderWidth: 1.5, borderColor: t.danger },
  formError: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.xs,
    backgroundColor: t.dangerBg,
    borderRadius: radii.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  formErrorText: { ...typography.captionMedium, color: t.dangerText, flex: 1 },
  contactsPill: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    minHeight: 34,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: t.primarySoftBg,
  },
  contactsPillText: { ...typography.captionMedium, color: t.primary },
  amountInput: { ...typography.subtitle },

  fieldLabel: {
    ...typography.captionMedium,
    fontWeight: '700' as const,
    color: t.textPrimary,
    marginBottom: spacing.xxs,
  },
  chipBad: { borderColor: t.danger },
  fieldError: {
    ...typography.caption,
    color: t.dangerText,
    marginTop: spacing.xxs,
  },
  fieldErrorAbove: {
    ...typography.caption,
    color: t.dangerText,
    marginBottom: spacing.xxs,
  },
  locationBox: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    minHeight: 56,
    borderRadius: radii.lg,
    backgroundColor: t.surfaceAlt,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  locationBoxOk: { backgroundColor: t.successBg },
  locationBoxFailed: { backgroundColor: t.warningBg },
  locationText: { flex: 1 },
  locationTitle: { ...typography.bodyMedium, color: t.textPrimary },
  locationSub: { ...typography.caption, color: t.textSecondary, marginTop: 1 },
  locationAction: { ...typography.captionMedium, color: t.primary },
  locationGap: { marginBottom: spacing.md },
  typeLink: {
    ...typography.captionMedium,
    color: t.primary,
    marginTop: spacing.sm,
  },
  addressWrap: { marginTop: spacing.md },
  // The executive's own location: read from the phone, shown read-only.
  myLocation: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: spacing.sm,
    minHeight: 56,
    borderRadius: radii.lg,
    backgroundColor: t.surfaceAlt,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
  },
  myLocationIcon: {
    width: 32,
    height: 32,
    borderRadius: radii.md,
    backgroundColor: t.primarySoftBg,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  myPinLabel: { marginTop: spacing.md },
  myLocationText: { ...typography.body, color: t.textPrimary, flex: 1, paddingTop: 4 },
  myLocationEmpty: { color: t.textMuted },
  myLocationSpinner: { marginTop: 6 },
  myLocationRefresh: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: t.primarySoftBg,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  sameRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    minHeight: 48,
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
  },
  sameRowOff: { opacity: 0.5 },
  sameBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: t.border,
    backgroundColor: t.surface,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  sameBoxOn: { backgroundColor: t.primary, borderColor: t.primary },
  sameText: { ...typography.bodyMedium, color: t.textPrimary, flex: 1 },
  // "Existing customer: X" - a lead for a customer we already have
  customerNote: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: t.successBg,
  },
  customerNoteIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: t.surface, alignItems: 'center' as const, justifyContent: 'center' as const },
  customerNoteText: { flex: 1, minWidth: 0 },
  customerNoteTitle: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary },
  customerNoteSub: { ...typography.caption, color: t.textSecondary, marginTop: 2 },
  customerNoteClose: { paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: radii.md, backgroundColor: t.surface },
  customerNoteCloseText: { ...typography.caption, fontWeight: '700' as const, color: t.textSecondary },
  // Continue / Start over for an unfinished lead, when the form opens.
  draftOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center' as const, padding: spacing.lg },
  draftCard: { backgroundColor: t.surface, borderRadius: radii.xl, padding: spacing.lg, ...t.cardShadow },
  draftIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: t.primarySoftBg,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginBottom: spacing.md,
  },
  draftTitle: { ...typography.subtitle, fontWeight: '700' as const, color: t.textPrimary },
  draftText: { ...typography.body, color: t.textSecondary, marginTop: spacing.xs },
  draftWho: { ...typography.bodyMedium, color: t.textPrimary, marginTop: spacing.md },
  draftWhen: { ...typography.caption, color: t.textMuted, marginTop: 2 },
  draftActions: { flexDirection: 'row' as const, gap: spacing.md, marginTop: spacing.lg },
  draftAction: { flex: 1 },
  competitorHint: { ...typography.caption, color: t.textMuted, marginTop: spacing.md, marginBottom: spacing.sm },
  collapseHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
  collapseIcon: { width: 36, height: 36, borderRadius: radii.md, backgroundColor: t.primarySoftBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  collapseText: { flex: 1, minWidth: 0 },
  collapseTitle: { ...typography.subtitle, color: t.textPrimary },
  collapseSub: { ...typography.caption, color: t.textMuted, marginTop: 2 },
  chevronOpen: { transform: [{ rotate: '180deg' }] },
  dateField: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    minHeight: 52,
    paddingHorizontal: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: t.surfaceAlt,
    marginBottom: spacing.md,
  },
  dateFieldPressed: { opacity: 0.85 },
  dateFieldText: { ...typography.body, color: t.textPrimary, flex: 1 },
  dateFieldPlaceholder: { color: t.textMuted },
  dateClear: { ...typography.captionMedium, color: t.primary },
  // Use-my-location and clear, as two small round buttons inside the address box (top right).
  addressIcons: { flexDirection: 'row' as const, gap: 6, marginTop: spacing.xs },
  addressIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  addressIconLocate: { backgroundColor: t.primarySoftBg },
  addressIconClear: { backgroundColor: t.surface, borderWidth: 1, borderColor: t.border },
  addressIconPressed: { opacity: 0.7 },

  // A two-column grid of equal tiles with a tick circle - the same as the quotation form.
  chips: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    justifyContent: 'space-between' as const,
    rowGap: spacing.sm,
  },
  chip: {
    width: '48.5%' as const,
    height: 56, // every tile the same size, whether the name takes one line or two
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surface,
  },
  chipOn: { borderColor: t.primary, backgroundColor: t.primarySoftBg },
  chipPressed: { opacity: 0.7 },
  servicesLoading: { paddingVertical: spacing.lg },
  tick: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: t.border, alignItems: 'center' as const, justifyContent: 'center' as const },
  tickOn: { backgroundColor: t.primary, borderColor: t.primary },
  chipText: { ...typography.captionMedium, color: t.textPrimary, flex: 1 },
  chipTextOn: { color: t.primary },
  chipsWrap: { marginBottom: spacing.md },

  // Review step: a summary banner, then one card per form section.
  reviewIntro: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: t.primarySoftBg,
  },
  reviewIntroIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: t.surface,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  reviewIntroText: { flex: 1, minWidth: 0 },
  reviewIntroTitle: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary },
  reviewIntroSub: { ...typography.caption, color: t.textSecondary, marginTop: 2 },
  reviewCard: {
    backgroundColor: t.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: t.border,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
    marginBottom: spacing.md,
    ...t.cardShadow,
  },
  reviewHead: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    paddingBottom: spacing.sm,
    marginBottom: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border,
  },
  reviewIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: t.primarySoftBg,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  reviewTitle: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary, flex: 1 },
  reviewEditBtn: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.pill,
    backgroundColor: t.primarySoftBg,
  },
  reviewEdit: { ...typography.captionMedium, fontWeight: '700' as const, color: t.primary },
  reviewRow: { paddingVertical: 10 },
  reviewDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border },
  reviewLabel: { ...typography.caption, color: t.textMuted, letterSpacing: 0.2 },
  reviewValue: { ...typography.body, fontWeight: '600' as const, color: t.textPrimary, marginTop: 3 },
  reviewValueStrong: { ...typography.subtitle, fontWeight: '700' as const, color: t.textPrimary },
  reviewValueEmpty: { fontWeight: '400' as const, fontStyle: 'italic' as const, color: t.textMuted },
  reviewChip: { flexDirection: 'row' as const, marginTop: 6 },
  reviewPhotos: { paddingTop: spacing.sm },
  reviewPhotoNote: { ...typography.caption, color: t.dangerText, paddingTop: spacing.sm },
  footer: {
    flexDirection: 'row' as const,
    gap: spacing.md,
    padding: spacing.md,
    paddingHorizontal: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: t.border,
    backgroundColor: t.surface,
  },
  footerButton: { flex: 1 },
  footerButtonWide: { flex: 1.6 },

  // A further contact, inside the Contact card.
  extraContact: { borderTopWidth: 1, borderTopColor: t.border, marginTop: spacing.sm, paddingTop: spacing.md },
  extraHead: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginBottom: spacing.sm,
  },
  extraTitle: { ...typography.overline, color: t.primary },
  extraRemove: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
    minHeight: 32,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: t.dangerBg,
  },
  extraRemoveText: { ...typography.captionMedium, color: t.dangerText },
  addContactRow: { flexDirection: 'row' as const, justifyContent: 'flex-end' as const, marginTop: spacing.xs },
  addContact: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: t.primarySoftBg,
  },
  addContactText: { ...typography.captionMedium, color: t.primary },
});

/** Segment "Residence" (the master's fixed row): opens the residential form instead. */
const RESIDENTIAL = RESIDENCE_INDUSTRY;
/** At most this many contacts besides the first. */
const MAX_EXTRA_CONTACTS = 4;

/** A quick location this close needs no second, precise read. */
const PRECISE_ENOUGH_M = 25;
/** The precise read moved the spot this far from the quick one: look the address up again. */
const READDRESS_AFTER_M = 40;
/** Straight-line metres between two spots (close enough for a few hundred metres). */
function metersBetween(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const k = Math.PI / 180;
  const x = (b.longitude - a.longitude) * k * Math.cos(((a.latitude + b.latitude) / 2) * k);
  const y = (b.latitude - a.latitude) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}

const INITIAL_VALUES: CommercialLeadFormValues = {
  industryType: null,
  companyName: '',
  address: '',
  customerName: '',
  designation: '',
  designationOther: '',
  phone: '',
  alternatePhone: '',
  email: '',
  gstNumber: '',
  source: null,
  sourceOther: '',
  referenceBy: '',
  services: [],
  expectedClosingDate: '',
  siteType: '',
  manpower: '',
  serviceAreas: {},
  amount: '',
  pincode: '',
  notes: '',
};

type Step = 'details' | 'review';

/** The form's values for a lead that is being edited. */
function valuesOf(lead: Lead): CommercialLeadFormValues {
  // Cold call / Referral / Telecall / Other - or the lead's own older source, kept as it is.
  const source = sourceChoice(lead.source);
  // The typed "Other" source and any extra contacts are kept in the notes (see commercialLeadForm).
  const { remarks, sourceOther } = splitRemarks(lead.notes, source === 'other');
  return {
    industryType: lead.industryType ?? null,
    companyName: lead.companyName ?? '',
    address: lead.location ?? '',
    customerName: lead.customerName,
    ...splitDesignation(lead.designation),
    phone: lead.phone,
    alternatePhone: lead.alternatePhone ?? '',
    email: lead.email ?? '',
    gstNumber: lead.gstNumber ?? '',
    expectedClosingDate: '', // changed on the lead's own page, not here
    siteType: Number(lead.manpower) > 0 ? MANPOWER_SITE : lead.siteType ?? '',
    manpower: lead.manpower ? String(lead.manpower) : '',
    serviceAreas: Object.fromEntries(Object.entries(lead.serviceAreas ?? {}).map(([id, area]) => [id, String(area)])),
    source,
    sourceOther,
    referenceBy: lead.referenceBy ?? '',
    services: lead.servicesRequested ?? [],
    amount: Number.isFinite(lead.amount) && lead.amount >= 0 ? String(Math.round(lead.amount)) : '',
    // An older lead without one takes the pincode written in its address, if there is one.
    pincode: lead.pincode || pincodeIn(lead.location),
    notes: remarks,
  };
}

/** "today, 3:45 pm" / "21 Dec, 3:45 pm" - when an unfinished lead was last changed. */
function draftWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  const time = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `today, ${time}`;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]}, ${time}`;
}

/** Where the phone is: read automatically when the form opens. */
type LocationState =
  | { status: 'locating' }
  | { status: 'ok'; latitude: number; longitude: number; accuracy: number | null }
  | { status: 'failed' };

/** One field on the review step. An optional field left blank still shows, as "Not provided". */
function ReviewRow({
  label,
  value,
  first,
  strong,
  children,
}: {
  label: string;
  value: string;
  first?: boolean;
  /** For the one figure worth standing out (the quote). */
  strong?: boolean;
  /** Shown in place of the value text (e.g. a Hot / Warm / Cold chip). */
  children?: React.ReactNode;
}) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={[styles.reviewRow, !first && styles.reviewDivider]}>
      <Text style={styles.reviewLabel}>{label}</Text>
      {children ? <View style={styles.reviewChip}>{children}</View> : <Text
        style={[
          styles.reviewValue,
          strong && styles.reviewValueStrong,
          !value && styles.reviewValueEmpty,
        ]}
      >
        {value || 'Not provided'}
      </Text>}
    </View>
  );
}

/** Each review card's heading and icon (the card titles stay those of the form's sections). */
const REVIEW_HEADS: Record<string, { label: string; icon: (color: string) => React.ReactNode }> = {
  'CUSTOMER INFO': { label: 'Customer Info', icon: (c) => <BriefcaseIcon size={17} color={c} /> },
  CONTACT: { label: 'Contact', icon: (c) => <PersonIcon size={17} color={c} /> },
  'LEAD DETAILS': { label: 'Lead Details', icon: (c) => <DocumentIcon size={17} color={c} /> },
  COMPETITOR: { label: 'Competitor', icon: (c) => <UsersIcon size={17} color={c} /> },
  PHOTOS: { label: 'Photos', icon: (c) => <CameraIcon size={17} color={c} /> },
};

/** A review card: the same heading the form used for these fields, with an Edit link back to them. */
function ReviewSection({
  title,
  onEdit,
  children,
}: {
  title: string;
  onEdit: () => void;
  children: React.ReactNode;
}) {
  const { styles, theme } = useCrmStyles(factory);
  // "PHOTOS (2 of 5)" -> the Photos heading, keeping the count.
  const key = title.split(' (')[0];
  const base = REVIEW_HEADS[key];
  const head = base ? { ...base, label: base.label + title.slice(key.length) } : undefined;
  return (
    <View style={styles.reviewCard}>
      <View style={styles.reviewHead}>
        {!!head && <View style={styles.reviewIcon}>{head.icon(theme.primary)}</View>}
        <Text style={styles.reviewTitle} numberOfLines={1}>
          {head?.label ?? title}
        </Text>
        <Pressable
          onPress={onEdit}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${(head?.label ?? title).toLowerCase()}`}
          style={({ pressed }) => [styles.reviewEditBtn, pressed && { opacity: 0.7 }]}
        >
          <PencilIcon size={13} color={theme.primary} />
          <Text style={styles.reviewEdit}>Edit</Text>
        </Pressable>
      </View>
      {children}
    </View>
  );
}

/**
 * New commercial lead: a business enquiry. Two steps - fill in the details, then review and save.
 * There is no house type / plan and no payment here; the amount is only an approximate quote.
 * Where the business is comes from the phone's own location, read when the form opens; the
 * address for that spot is then filled in for the rep, who can correct it. The rep types the
 * address from scratch only if the location (or the address lookup) fails.
 *
 * Opened with `editLeadId` it is the same form filled in with that lead, to change it: the saved
 * location is kept unless the rep asks for the current one, the lead status can be changed, and
 * saved photos can be removed as well as new ones added.
 *
 * The Lead Management app reuses this same form for its commercial roles: `commercialOnly` hides
 * the Residential tab, and `onCreated` replaces the CRM's "lead saved" screen after a new lead.
 */
export function CrmNewCommercialLeadScreen({
  commercialOnly = false,
  onCreated,
  onResidential,
  assign,
  onOpenExisting,
}: {
  commercialOnly?: boolean;
  /** The Lead Management app: "Existing lead" in the top bar - find a lead already there and open it. */
  onOpenExisting?: (leadId: string) => void;
  /** After a new lead is saved: where to go next (awaited, so the form stays "saving" until then). */
  onCreated?: (lead: Lead) => void | Promise<void>;
  /** The Lead Management app: its own residential form for the Residential tab. */
  onResidential?: () => void;
  /** The sales manager: choose which sales executive the new lead goes to (`myId` is "Myself"). */
  assign?: { myId: number };
} = {}) {
  const navigation =
    useNavigation<NativeStackNavigationProp<CrmStackParamList>>();
  const route = useRoute<RouteProp<CrmStackParamList, 'CrmNewCommercialLead'>>();
  const { addLead, updateLead, getLead, showNotice } = useLeads();
  const { styles, theme } = useCrmStyles(factory);
  const { session, user } = useAuth();
  const scope = session?.userId ?? 'anon';

  // The lead being edited, as it was when the form opened (it does not change under the rep's hands).
  const editLeadId = route.params?.editLeadId;
  const editLead = useRef(editLeadId ? getLead(editLeadId) : undefined).current;
  const editing = !!editLead;
  // Opened by itself after a Cold lead got a nearer closing date: services and site are needed now.
  const warmed = editing ? route.params?.warmed : undefined;
  const thenQuote = !!warmed && !!route.params?.thenQuote;
  const initialValues = useRef(editLead ? valuesOf(editLead) : INITIAL_VALUES).current;
  // Hot / Warm now and its quotation follows: this form cannot be left until it is saved (then the
  // quotation, which is held the same way). Back, the top bar or a swipe only shows why; closing the
  // app is not stopped.
  const mayLeave = useRef(false);
  useEffect(() => {
    if (!thenQuote) return undefined;
    return navigation.addListener('beforeRemove', (e) => {
      if (mayLeave.current) return;
      e.preventDefault();
      appAlert(
        'Complete the lead first',
        `This lead is ${warmed === 'HOT' ? 'Hot' : 'Warm'} now. Check the services, add the site and save, then make its quotation.`,
        [{ text: 'Continue' }],
        { tone: 'primary', Icon: DocumentIcon, chip: editLead?.companyName },
      );
    });
  }, [thenQuote, warmed, navigation, editLead]);

  const [step, setStep] = useState<Step>('details');
  const [existingOpen, setExistingOpen] = useState(false);
  /** Sales manager / MD / PA: the existing customer this new lead is for ("Existing > Customer"). */
  const [customer, setCustomer] = useState<CustomerPick | null>(null);
  const [values, setValues] = useState<CommercialLeadFormValues>(initialValues);
  const latest = useRef<CommercialLeadFormValues>(initialValues);
  // The lead source master's names - only to send Cold call / Telecall in the master's own spelling.
  const leadSources = useLeadSources();
  useIndustryTypes();
  useContactDesignations();
  // The type the lead had when the form opened - still offered if it has since been switched off.
  const initialIndustry = useRef<string | null>(values.industryType ?? null);
  // Source of Lead: Cold call, Referral, Telecall or Other - plus, when editing, the lead's own older source.
  const ownSource = useRef(initialValues.source).current;
  const sourceOptions = useMemo(
    () =>
      ownSource && !SOURCE_OPTIONS.some(o => o.value === ownSource)
        ? [...SOURCE_OPTIONS, { value: ownSource, label: sourceChoiceLabel(ownSource) }]
        : SOURCE_OPTIONS,
    [ownSource],
  );
  // Segment: the master's types, plus "Residence" on a new lead (where the master puts it, while on).
  const industryChoices = industryOptions(initialIndustry.current, !editLead);
  latest.current = values;
  const [errors, setErrors] = useState<CommercialLeadFormErrors>({});
  // Further contacts (kept in the remarks): the same fields as the first one; email optional.
  const [contacts, setContacts] = useState<ExtraContact[]>(() =>
    editLead ? splitRemarks(editLead.notes, initialValues.source === 'other').contacts : [],
  );
  const [contactErrors, setContactErrors] = useState<ExtraContactErrors[]>([]);
  const setContactField = (index: number, key: keyof ExtraContact, value: string) => {
    setContacts(list => list.map((c, i) => (i === index ? { ...c, [key]: value } : c)));
    setContactErrors(list => list.map((e, i) => (i === index && e?.[key] ? { ...e, [key]: undefined } : e)));
  };
  // Industry Type "Residential": the residential details continue on this page (its own save).
  const isResidential = !editLead && values.industryType === RESIDENTIAL;
  // Not editable here: a commercial lead's status follows its pipeline (Convert / Mark as Lost). Saved unchanged.
  const leadStatus: LeadStatus = editLead?.leadStatus ?? 'new';
  const [location, setLocation] = useState<LocationState>(() => {
    if (!editLead) return { status: 'locating' };
    return typeof editLead.latitude === 'number' && typeof editLead.longitude === 'number'
      ? { status: 'ok', latitude: editLead.latitude, longitude: editLead.longitude, accuracy: null }
      : { status: 'failed' };
  });
  /** True while the written address for the location is being looked up. */
  const [findingAddress, setFindingAddress] = useState(false);
  /**
   * The executive's own address: looked up from the phone's location, shown read-only and saved
   * as the lead's exec_location. When editing it starts as the saved one.
   */
  const [myAddress, setMyAddress] = useState(editLead?.execLocation?.trim() ?? '');
  /**
   * Ticked: the lead is where the executive is, so the lead's address is the fetched one.
   * Unticked (e.g. added from the office): the lead's address is typed in its own box. A new lead
   * starts ticked (the rep is usually at the lead - they untick it, or just type, when not); an
   * edited one is ticked only when both saved addresses are the same.
   */
  const [sameAsMine, setSameAsMine] = useState(() =>
    editLead ? !!editLead.execLocation?.trim() && editLead.execLocation.trim() === (editLead.location ?? '').trim() : true,
  );
  const sameRef = useRef(sameAsMine);
  sameRef.current = sameAsMine;
  /**
   * The address the lookup last filled in - so a later lookup never overwrites a lead address the
   * rep typed. When editing it starts as the saved executive's address.
   */
  const filledAddress = useRef(editLead?.execLocation?.trim() ?? '');
  /** True while the pincode came from the address (so a new address may replace it); false once typed. */
  const pinAuto = useRef(!!initialValues.pincode && pincodeIn(initialValues.address) === initialValues.pincode);
  /** Editing only: the photos already on the server (minus any marked for removal), null until loaded. */
  const [savedPhotos, setSavedPhotos] = useState<LeadPhoto[] | null>(editing ? null : []);
  const [removedPhotoIds, setRemovedPhotoIds] = useState<string[]>([]);
  const [photos, setPhotos] = useState<LocalLeadPhoto[]>([]);
  const [photoProblem, setPhotoProblem] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Which phone the contact picker fills: null = the main contact, a number = that extra contact.
  const pickerFor = useRef<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Unfinished new lead (see draft.ts): offered back as Continue / Start over when the form opens.
  // Nothing is written until that is answered, so an old draft is never overwritten by mistake.
  const [draftOffer, setDraftOffer] = useState<CommercialDraft | null>(null);
  const [draftReady, setDraftReady] = useState(false);
  /** Set once the lead is saved, so the draft is not written back after it was cleared. */
  const submitted = useRef(false);
  // Competitor details (optional): who serves the customer now, their price, when the contract ends.
  const [competitor, setCompetitor] = useState(() => ({
    name: editLead?.competitorName ?? '',
    amount: editLead?.competitorAmount ? String(Math.round(editLead.competitorAmount)) : '',
    contractEnd: editLead?.competitorContractEnd ?? null,
    notes: editLead?.competitorNotes ?? '',
  }));
  const [contractSheet, setContractSheet] = useState(false);
  // The lead date (new commercial leads only): today, unless the MD / PA / sales manager / admin
  // picks the day the lead really came in (leads from before the app was in use).
  const askLeadDate = !editing && canSetLeadDate(user?.role);
  /** "Existing > Customer": the sales manager, MD and PA, on a new lead in the Lead app. */
  const pickCustomers = !editing && !!onOpenExisting && canPickCustomer(user?.role);
  const today = todayYmd();
  const [leadDate, setLeadDate] = useState(today);
  const [leadDateSheet, setLeadDateSheet] = useState(false);
  const setCompetitorField = (key: 'name' | 'amount' | 'notes', value: string) =>
    setCompetitor(prev => ({ ...prev, [key]: key === 'amount' ? value.replace(/\D/g, '').slice(0, 9) : value }));
  const hasCompetitor = !!(competitor.name.trim() || competitor.amount || competitor.contractEnd || competitor.notes.trim());
  // The Competitor block folds away: closed on a new lead, open when editing one that already has details.
  const [competitorOpen, setCompetitorOpen] = useState(hasCompetitor);
  const competitorSummary = [competitor.name.trim(), competitor.amount ? formatINR(Number(competitor.amount)) : ''].filter(Boolean).join('  ·  ');

  // Sales manager: who the new lead goes to - themselves unless they pick someone.
  const [people, setPeople] = useState<Person[]>([]);
  const [assignTo, setAssignTo] = useState<string | null>(assign ? String(assign.myId) : null);
  // Service Requested: the Quotation Master's services (a lead saves their ids).
  const quoteServices = useQuoteServices();
  // Pricing Master: a segment's default services, the site type and the sq ft its prices need.
  const pricing = usePricingMaster();
  const manpowerOn = manpowerPicked(values); // a site type choice: one monthly price for everything, no sq ft
  const pricedServices = (quoteServices.services ?? []).filter(s => values.services.includes(s.id) && !!pricing?.rates[s.id]);
  // Hot / Warm / Cold from the closing date as it is picked (a new lead, not an existing customer).
  // A Cold lead is not asked its services or site yet - they are added when it warms up; an edit of
  // a lead that is Cold today may still leave them empty.
  const closingTemp = editing || customer ? null : closingTemperature(values.expectedClosingDate, pricing?.temperature, today);
  const coldNew = closingTemp === 'COLD';
  const coldLead = editing ? editLead?.temperature === 'COLD' && !warmed : coldNew;
  /** The site type, or Manpower. Changing it clears what the other one asked for, so it is never saved by mistake. */
  function pickSite(code: string) {
    setField('siteType', code);
    if (code === MANPOWER_SITE) setField('serviceAreas', {});
    else setField('manpower', '');
    setErrors(prev => ({ ...prev, serviceAreas: undefined, manpower: undefined }));
    // A site type ticks its own services too (Pricing Master > Site Types), added to what is ticked.
    const adds = siteServices(code);
    if (adds.length) {
      const now = latest.current.services;
      setField('services', [...now, ...adds.filter(id => !now.includes(id))]);
    }
  }
  /** The services a site type ticks (none for Manpower or no type). */
  function siteServices(code: string, p: PricingMaster | null = pricing): string[] {
    if (!code || code === MANPOWER_SITE) return [];
    return p?.siteTypes.find(t => t.code === code)?.services ?? [];
  }
  /** The site's sq ft, typed once: every ticked service gets it (one ticked later too, see areaOf). */
  function setArea(text: string) {
    setField('serviceAreas', areasFor(text, latest.current.services));
  }
  /** The segment - and its default services ticked for them (they can still change them). */
  function pickSegment(code: IndustryType) {
    setField('industryType', code);
    const tick = (p: PricingMaster) => {
      const defaults = p.segmentServices[code] ?? [];
      // The site type already picked keeps its services ticked too.
      const site = siteServices(latest.current.siteType, p);
      if (defaults.length && latest.current.industryType === code) setField('services', [...defaults, ...site.filter(id => !defaults.includes(id))]);
    };
    if (pricing) tick(pricing);
    else loadPricingMaster().then(tick).catch(() => {}); // not read yet (slow network)
  }
  // Warmed up without services: tick the segment's default services and bring them into view.
  useEffect(() => {
    if (!warmed) return undefined;
    let alive = true;
    loadPricingMaster()
      .then(p => {
        if (!alive) return;
        const code = latest.current.industryType;
        const defaults = code ? p.segmentServices[code] ?? [] : [];
        if (defaults.length && latest.current.services.length === 0) setField('services', defaults);
        setTimeout(() => scrollToFirstError({ services: 'scroll' } as CommercialLeadFormErrors), 400);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the form opens
  }, [warmed]);
  const servicesLabel = (ids: CommercialService[]) =>
    ids.map(id => quoteServices.services?.find(s => s.id === id)?.name).filter(Boolean).join(', ');
  useEffect(() => {
    if (!assign || editing) return;
    let alive = true;
    leadAssignees()
      .then(list => alive && setPeople(list))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [assign, editing]);
  const assignOptions = assign
    ? [
        { value: String(assign.myId), label: 'Myself' },
        ...people.filter(p => p.id !== assign.myId).map(p => ({ value: String(p.id), label: `${p.name} · ${roleName(p.role)}` })),
      ]
    : [];
  const assignLabel = assignOptions.find(o => o.value === assignTo)?.label ?? '';

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  // A missing required field is scrolled to (not the top of the form): each field registers here.
  // ('sec…' = a whole form section, for the review page's Edit links)
  type AnchorKey = CommercialErrorKey | 'contacts' | 'secBusiness' | 'secContact' | 'secLeadDetails' | 'secCompetitor' | 'secPhotos';
  const anchors = useRef<Partial<Record<AnchorKey, React.ComponentRef<typeof View> | null>>>({});
  const anchor = (key: AnchorKey) => (v: React.ComponentRef<typeof View> | null) => {
    anchors.current[key] = v;
  };
  const scrollY = useRef(0);
  const FIELD_ORDER: (CommercialErrorKey | 'contacts')[] = [
    'industryType', 'companyName', 'address', 'pincode', 'customerName', 'designationOther',
    'phone', 'alternatePhone', 'email', 'gstNumber', 'contacts', 'expectedClosingDate', 'source', 'sourceOther', 'siteType', 'services', 'manpower', 'serviceAreas', 'competitorEnd', 'photos',
  ];
  /** Scrolls to the first field with a problem, a little below the top bar. */
  const scrollToFirstError = (found: CommercialLeadFormErrors, contactProblem = false) => {
    const key = FIELD_ORDER.find(k => (k === 'contacts' ? contactProblem : found[k]));
    const view = key ? anchors.current[key] : null;
    // after the errors have rendered (and, coming back from the review step, the form has laid out)
    setTimeout(() => {
      if (!view) return scrollRef.current?.scrollTo({ y: 0, animated: true });
      view.measureInWindow((_x: number, y: number) => scrollRef.current?.scrollTo({ y: Math.max(0, scrollY.current + y - 170), animated: true }));
    }, 120);
  };
  /** The review page's Edit: back to the form, scrolled to that section (not the top). */
  const editSection = (key: AnchorKey) => {
    if (key === 'secCompetitor') setCompetitorOpen(true);
    setStep('details');
    // once the form has laid out again (the step change first puts it at the top)
    setTimeout(() => {
      const view = anchors.current[key];
      if (!view) return;
      view.measureInWindow((_x: number, y: number) => scrollRef.current?.scrollTo({ y: Math.max(0, scrollY.current + y - 170), animated: true }));
    }, 250);
  };
  const designationRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const phoneRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const alternateRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const emailRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const gstRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const amountNumber = parseAmount(values.amount);
  const hasErrors = Object.values(errors).some(Boolean);
  const hasLocation = location.status === 'ok';
  const hasLocationRef = useRef(hasLocation);
  hasLocationRef.current = hasLocation;
  const readingMine = location.status === 'locating' || findingAddress;
  // The lead's address is the fetched one: ticked, and there is (or is about to be) a fetched address.
  // Otherwise the Lead Address box shows and must be filled in.
  const useMine = sameAsMine && (!!myAddress || readingMine);
  const useMineRef = useRef(useMine);
  useMineRef.current = useMine;

  const mounted = useRef(true);
  useEffect(() => {
    // Set here too: a live reload runs this again on the open form, which must not stay "closed"
    // (its location readings would be ignored and the spinner never stop).
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [hasTriedLocation, setHasTriedLocation] = useState(false);
  /** The last position read (or saved): kept when a refresh fails. */
  const lastFix = useRef<LocationState | null>(location.status === 'ok' ? location : null);
  if (location.status === 'ok') lastFix.current = location;
  /** Counts the reads, so an earlier one still refining never overwrites a refresh. */
  const readRun = useRef(0);
  const noticeRef = useRef(showNotice);
  noticeRef.current = showNotice;
  /** `refresh`: the round symbol was tapped - where the phone is now, not a position it already had. */
  const readLocation = useCallback(async (refresh = false) => {
    const run = ++readRun.current;
    const stale = () => !mounted.current || run !== readRun.current;
    setHasTriedLocation(true);
    setFindingAddress(false); // an earlier read still looking up its address no longer counts
    setLocation({ status: 'locating' });
    // Fill in the written address for a spot - unless the rep has typed their own.
    const fillAddress = async (latitude: number, longitude: number, replace: boolean) => {
      setFindingAddress(true);
      const found = await reverseGeocode(latitude, longitude);
      if (stale()) return;
      setFindingAddress(false);
      if (!found) {
        if (refresh) noticeRef.current('Could not find the address for your location. Check the internet and try again.', 'warning');
        return;
      }
      const address = found.slice(0, 255);
      const current = latest.current.address.trim();
      // The lead's address follows only while ticked, and never over one the rep typed.
      const follow = sameRef.current && (replace || !current || current === filledAddress.current);
      filledAddress.current = address;
      setMyAddress(address);
      if (follow) {
        latest.current = { ...latest.current, address };
        setValues(prev => ({ ...prev, address }));
        // The Pincode box is the lead address's: it follows only when that address does.
        pincodeFromAddress(address);
      }
    };
    // 1) A quick fix (a second or two - one the phone already has, or the first within ~100m), so
    //    the address is there straight away ...
    let quick: { latitude: number; longitude: number; accuracy?: number | null };
    try {
      quick = await getQuickLocation({ fresh: refresh });
    } catch {
      // Permission refused, location switched off, or no fix indoors: the rep types the address
      // instead. A refresh that fails keeps the position there was.
      if (stale()) return;
      setLocation(lastFix.current ?? { status: 'failed' });
      if (lastFix.current) noticeRef.current('Could not read your location - the last one is kept', 'warning');
      return;
    }
    if (stale()) return;
    setLocation({ status: 'ok', latitude: quick.latitude, longitude: quick.longitude, accuracy: quick.accuracy ?? null });
    setErrors(prev => (prev.address ? { ...prev, address: undefined } : prev));
    await fillAddress(quick.latitude, quick.longitude, refresh);
    if (stale()) return;

    // 2) ... then, quietly, the precise fix (as before: up to ~15s, within 25m) for the lead's saved
    //    spot. The address is looked up again only when the spot moved noticeably (a lead address
    //    the rep typed is never changed by it - see fillAddress).
    if ((quick.accuracy ?? Infinity) <= PRECISE_ENOUGH_M) return;
    try {
      const fine = await getCurrentLocation();
      if (stale()) return;
      if ((fine.accuracy ?? Infinity) >= (quick.accuracy ?? Infinity)) return;
      setLocation({ status: 'ok', latitude: fine.latitude, longitude: fine.longitude, accuracy: fine.accuracy ?? null });
      if (metersBetween(quick, fine) > READDRESS_AFTER_M) {
        await fillAddress(fine.latitude, fine.longitude, false);
      }
    } catch {
      // Keep the quick fix.
    }
  }, []);

  // A new lead: the location is read on its own as soon as the form opens. An edited lead keeps the
  // location it was saved with until the rep asks for the current one.
  useEffect(() => {
    if (!editing) readLocation();
  }, [editing, readLocation]);

  // The segment and the lead source start empty on a new lead: they are chosen for each one.

  useEffect(() => {
    if (!editLead) return;
    let cancelled = false;
    crmApi
      .listLeadPhotos(editLead.id)
      .then(list => {
        if (!cancelled) setSavedPhotos(list);
      })
      .catch(() => {
        if (!cancelled) setSavedPhotos([]);
      });
    return () => {
      cancelled = true;
    };
  }, [editLead]);

  // A new lead: is there an unfinished one on this phone? (Editing a lead never uses drafts.)
  useEffect(() => {
    if (editing) return;
    let cancelled = false;
    loadCommercialDraft(scope).then(draft => {
      if (cancelled) return;
      if (draft && !isCommercialDraftEmpty(draft)) setDraftOffer(draft);
      else setDraftReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [editing, scope]);

  // Keep the draft up to date (a moment after typing stops), so closing the app loses nothing.
  useEffect(() => {
    if (editing || !draftReady) return;
    const timer = setTimeout(() => {
      if (submitted.current) return;
      const draft: CommercialDraft = {
        values,
        contacts,
        competitor,
        sameAsMine,
        photos,
        assignTo,
        leadDate,
        customer,
        savedAt: new Date().toISOString(),
      };
      if (isCommercialDraftEmpty(draft)) clearCommercialDraft(scope);
      else saveCommercialDraft(scope, draft);
    }, 600);
    return () => clearTimeout(timer);
  }, [editing, draftReady, scope, values, contacts, competitor, sameAsMine, photos, assignTo, leadDate, customer]);

  /** Continue: put the unfinished lead back. The location is read afresh. */
  function continueDraft(draft: CommercialDraft) {
    const fetched = filledAddress.current;
    const address = draft.sameAsMine ? fetched || draft.values.address : draft.values.address;
    const next: CommercialLeadFormValues = { ...INITIAL_VALUES, ...draft.values, address };
    // Still waiting for the location: the draft's address stands in until the new one arrives.
    if (draft.sameAsMine && !fetched) filledAddress.current = address.trim();
    latest.current = next;
    setValues(next);
    pinAuto.current = !!next.pincode && pincodeIn(next.address) === next.pincode;
    setSameAsMine(draft.sameAsMine);
    sameRef.current = draft.sameAsMine;
    setContacts(draft.contacts ?? []);
    setContactErrors([]);
    if (draft.competitor) {
      setCompetitor(draft.competitor);
      if (draft.competitor.name || draft.competitor.amount || draft.competitor.contractEnd || draft.competitor.notes) {
        setCompetitorOpen(true);
      }
    }
    setPhotos((draft.photos ?? []).slice(0, MAX_LEAD_PHOTOS));
    if (assign && draft.assignTo) setAssignTo(draft.assignTo);
    if (askLeadDate && draft.leadDate && draft.leadDate <= today) setLeadDate(draft.leadDate);
    setCustomer(pickCustomers && draft.customer ? draft.customer : null);
    setErrors({});
    setDraftOffer(null);
    setDraftReady(true);
  }

  /** Start over: throw the unfinished lead away and begin with an empty form. */
  function startOver() {
    clearCommercialDraft(scope);
    setDraftOffer(null);
    setDraftReady(true);
  }

  // On the review step the phone's back button goes back to the details, not out of the form.
  useEffect(() => {
    if (step !== 'review') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setStep('details');
      return true;
    });
    return () => sub.remove();
  }, [step]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [step]);

  function setField<K extends keyof CommercialLeadFormValues>(
    key: K,
    value: CommercialLeadFormValues[K],
  ) {
    latest.current = { ...latest.current, [key]: value };
    setValues(prev => ({ ...prev, [key]: value }));
    setErrors(prev => (prev[key] ? { ...prev, [key]: undefined } : prev));
    // The pincode follows the lead address, unless one was typed by hand.
    if (key === 'address' && (pinAuto.current || !latest.current.pincode)) pincodeFromAddress(String(value));
    if (key === 'pincode') pinAuto.current = false; // typed by hand: an address change never overwrites it
  }

  /**
   * The pincode fills in from the address (the location lookup or a pincode written in it), as on
   * the web. It stays editable; one typed by hand is kept when the address has none.
   */
  function pincodeFromAddress(address: string) {
    const pin = pincodeIn(address);
    if (pin) {
      pinAuto.current = true;
      latest.current = { ...latest.current, pincode: pin };
      setValues(prev => ({ ...prev, pincode: pin }));
      setErrors(prev => (prev.pincode ? { ...prev, pincode: undefined } : prev));
    } else if (pinAuto.current) {
      pinAuto.current = false;
      latest.current = { ...latest.current, pincode: '' };
      setValues(prev => ({ ...prev, pincode: '' }));
    }
  }

  /**
   * "Existing > Customer" picked a customer without a lead: its name and the site's address fill in,
   * the address being the lead's own (so "same as my location" is unticked), and the lead is linked to
   * the customer - its conversion then uses that company instead of adding a duplicate.
   */
  function applyCustomer(c: CustomerPick) {
    setExistingOpen(false);
    setCustomer(c);
    setSameAsMine(false);
    sameRef.current = false;
    setField('companyName', c.name);
    pinAuto.current = true; // a new address altogether: the pincode goes with it
    setField('address', c.address);
    if (c.address && c.pincode) {
      setField('pincode', c.pincode);
      pinAuto.current = true;
    }
    setErrors(prev => ({ ...prev, companyName: undefined, address: undefined, pincode: undefined }));
    showNotice(`New lead for ${c.name}`, 'success');
  }

  /** Tick / untick "Lead address is the same as my location". */
  function toggleSameAsMine() {
    const next = !sameAsMine;
    setSameAsMine(next);
    sameRef.current = next;
    // Unticked, the boxes are empty again: an old pincode message no longer applies.
    if (!next) setErrors(prev => (prev.pincode ? { ...prev, pincode: undefined } : prev));
    // Ticked: the fetched address and its pincode. Unticked: empty boxes for the lead's own.
    pinAuto.current = true;
    setField('address', next ? myAddress : '');
  }

  /** Typing in Lead Address: it is no longer the fetched one, so "same as my location" unticks. */
  function typeAddress(text: string) {
    if (sameRef.current) {
      setSameAsMine(false);
      sameRef.current = false;
      setErrors(prev => (prev.pincode ? { ...prev, pincode: undefined } : prev));
    }
    setField('address', text);
  }

  // Lead Address typed by hand: a moment after typing stops, its pincode is looked up (Android's
  // geocoder, as for the fetched address) and filled in. A pincode written in the address, or one
  // the rep typed into the Pincode box, is kept.
  const [findingPin, setFindingPin] = useState(false);
  useEffect(() => {
    const typed = values.address.trim();
    if (useMine || typed.length < 8 || latest.current.pincode) return;
    let alive = true;
    const timer = setTimeout(async () => {
      setFindingPin(true);
      const pin = await pincodeForAddress(typed);
      if (!alive || !mounted.current) return;
      setFindingPin(false);
      if (!pin || latest.current.pincode) return; // none found, or typed by hand meanwhile
      pinAuto.current = true;
      latest.current = { ...latest.current, pincode: pin };
      setValues(prev => ({ ...prev, pincode: pin }));
    }, 900);
    return () => {
      alive = false;
      clearTimeout(timer);
      setFindingPin(false);
    };
  }, [useMine, values.address]);

  /** Checks a field as the user leaves it: the error appears right there, not only on Next. */
  function checkField(key: keyof CommercialLeadFormValues) {
    const message = validateCommercialLead(
      latest.current,
      hasLocationRef.current && useMineRef.current,
      { servicesOptional: coldLead },
    )[key];
    setErrors(prev =>
      prev[key] === message ? prev : { ...prev, [key]: message },
    );
  }

  function toggleService(service: CommercialService) {
    const chosen = latest.current.services;
    setField(
      'services',
      chosen.includes(service)
        ? chosen.filter(s => s !== service)
        : [...chosen, service],
    );
  }

  function applyContact(contact: { name: string; phone: string }) {
    const index = pickerFor.current;
    if (index !== null) {
      setContacts(list =>
        list.map((c, i) => (i === index ? { ...c, phone: contact.phone, name: c.name.trim() ? c.name : contact.name } : c)),
      );
      setContactErrors(list => list.map((e, i) => (i === index && e ? { ...e, phone: undefined, name: undefined } : e)));
      return;
    }
    setValues(prev => ({
      ...prev,
      phone: contact.phone,
      customerName: prev.customerName.trim() ? prev.customerName : contact.name,
    }));
    setErrors(prev => ({ ...prev, phone: undefined, customerName: undefined }));
  }

  function switchType(type: LeadType) {
    if (type !== 'consumer') return;
    if (onResidential) onResidential();
    else navigation.replace('CrmNewLead');
  }

  /** Every check for the details step: the form's own, then each extra contact's. */
  function checkAll(hasPlace: boolean) {
    const found = validateCommercialLead(values, hasPlace && useMine, {
      noSource: !!customer,
      competitorName: customer ? '' : competitor.name,
      competitorEnd: competitor.contractEnd,
      // Every new lead needs a photo. An older lead without one can still be edited.
      photoCount: editing ? undefined : photos.length,
      // A new lead (not an existing customer) says when it should close: Hot / Warm / Cold comes from it.
      closingFrom: editing || customer ? undefined : todayYmd(),
      // ...and its site type and sq ft, or the manpower. Older leads do not have them: not asked on an edit.
      site: (editing && !warmed) || !pricing?.on ? undefined : { hasTypes: pricing.siteTypes.length > 0, areaFor: pricedServices.map(s => s.id) },
      manpowerAsked: !!pricing?.on,
      // A Cold lead: services and site are added when it warms up.
      servicesOptional: coldLead,
    });
    // A number may appear once on the lead: each contact is checked against the main one and those above it.
    const perContact = contacts.map((c, i) =>
      validateExtraContact(c, [values.phone, values.alternatePhone, ...contacts.slice(0, i).flatMap(o => [o.phone, o.alternatePhone])]),
    );
    const contactProblem = perContact.some(e => Object.keys(e).length > 0);
    setErrors(found);
    setContactErrors(perContact);
    if (found.competitorEnd) setCompetitorOpen(true);
    const ok = Object.keys(found).length === 0 && !contactProblem;
    if (!ok) scrollToFirstError(found, contactProblem);
    return ok;
  }

  function goToReview() {
    Keyboard.dismiss();
    setSaveError(null);
    // While the location is still being read it is not a problem yet - Save checks it again.
    if (!checkAll(location.status !== 'failed')) return;
    setStep('review');
  }

  function addContact() {
    if (contacts.length >= MAX_EXTRA_CONTACTS) return;
    setContacts(list => [...list, emptyContact()]);
  }

  function removeContact(index: number) {
    setContacts(list => list.filter((_, i) => i !== index));
    setContactErrors(list => list.filter((_, i) => i !== index));
  }

  async function save() {
    if (saving) return;
    setSaveError(null);
    if (location.status === 'locating' || findingAddress) {
      setSaveError('Still reading your location. Wait a moment, then tap Save Lead again.');
      return;
    }
    // The location may have failed after the details were checked: an address is needed then.
    if (!checkAll(hasLocation)) {
      setStep('details');
      return;
    }
    const input: NewLeadInput = {
      leadType: 'commercial',
      industryType: values.industryType as IndustryType,
      companyName: values.companyName.trim(),
      customerName: values.customerName.trim(),
      designation: designationText(values.designation, values.designationOther),
      phone: normalizePhone(values.phone),
      alternatePhone: normalizePhone(values.alternatePhone),
      email: values.email.trim(),
      gstNumber: values.gstNumber,
      latitude: location.status === 'ok' ? location.latitude : null,
      longitude: location.status === 'ok' ? location.longitude : null,
      // The lead's address: the fetched one when ticked, else the one typed in Lead Address.
      location: (useMine ? myAddress : values.address).trim(),
      // Where the executive was (their fetched address), kept beside the lead's own address.
      execLocation: myAddress.trim(),
      // "Existing > Customer": the lead is for this customer (its conversion reuses the company).
      ...(customer ? { customerCompanyId: customer.companyId, existingCustomer: true } : {}),
      // An existing customer is not asked the source; the server needs one, so it is saved as "other".
      source: customer ? 'other' : (sourceToSave(values.source as string, leadSources.sources) as LeadSource),
      // Referred By is asked only for a referral.
      referenceBy: !customer && values.source === 'referral' ? values.referenceBy.trim() : '',
      servicesRequested: coldNew ? [] : (values.services as CommercialService[]), // Cold: added when it warms up
      // The approximate quote is no longer asked (as on the web): a new lead saves 0, an edit keeps its own.
      amount: editing && Number.isFinite(amountNumber) && amountNumber >= 0 ? amountNumber : 0,
      pincode: values.pincode.trim(),
      // The remarks, with a typed "Other" source and any extra contacts (the server has no fields for them).
      notes: composeRemarks(
        values.notes,
        !customer && values.source === 'other' ? values.sourceOther : '',
        contacts.map(c => ({ ...c, phone: normalizePhone(c.phone), alternatePhone: normalizePhone(c.alternatePhone) })),
      ),
      // A commercial lead has no house type / plan and no payment; these stay empty / unused.
      houseType: '',
      service: '',
      plan: '',
      coupon: '',
      paymentMethod: 'other',
      paymentStatus: 'pending',
      leadStatus,
      assignTo: assign && !editing && assignTo ? Number(assignTo) : undefined,
      leadDate: askLeadDate && leadDate < today ? leadDate : undefined,
      expectedClosingDate: editing || customer ? undefined : values.expectedClosingDate,
      // An edit of a lead whose saved ones are not known here leaves them as they are.
      ...(coldNew
        ? { siteType: '', manpower: null, serviceAreas: {} }
        : editLead && editLead.serviceAreas === undefined
        ? {}
        : {
            siteType: manpowerOn ? '' : values.siteType,
            manpower: manpowerOn ? Number(values.manpower) : null,
            serviceAreas: manpowerOn ? {} : Object.fromEntries(
              values.services.map(id => [id, Number(areaOf(values.serviceAreas, id))] as const).filter(([, area]) => area > 0),
            ),
          }),
      // an existing customer has no competitor
      competitorName: customer ? '' : competitor.name.trim(),
      competitorAmount: customer || !competitor.amount ? null : Number(competitor.amount),
      competitorContractEnd: customer ? null : competitor.contractEnd,
      competitorNotes: customer ? '' : competitor.notes.trim(),
    };

    setSaving(true);
    try {
      if (editLead) {
        await updateLead(editLead.id, input);
        // Photo changes follow the lead itself; one that fails does not undo the saved details.
        let failed = 0;
        for (const photoId of removedPhotoIds) {
          try {
            await crmApi.deleteLeadPhoto(editLead.id, photoId);
          } catch {
            failed += 1;
          }
        }
        for (const photo of photos) {
          try {
            await crmApi.uploadLeadPhoto(editLead.id, photo);
          } catch {
            failed += 1;
          }
        }
        if (failed > 0) {
          showNotice(
            failed === 1
              ? 'Changes saved, but 1 photo change did not go through'
              : `Changes saved, but ${failed} photo changes did not go through`,
            'warning',
          );
        } else {
          showNotice('Changes saved');
        }
        // Completed after warming up: straight on to its quotation.
        if (thenQuote) {
          mayLeave.current = true;
          (navigation as unknown as NativeStackNavigationProp<{ LeadQuoteBuild: { leadId: string; name: string; mustQuote?: 'HOT' | 'WARM' } }>).replace('LeadQuoteBuild', {
            leadId: editLead.id,
            name: values.companyName.trim(),
            mustQuote: warmed,
          });
        } else navigation.goBack();
        return;
      }
      const saved = await addLead(input, photos);
      // Saved (on the server, or on this phone to send later): the draft has done its job.
      submitted.current = true;
      clearCommercialDraft(scope);
      if (onCreated) {
        await onCreated(saved);
        return;
      }
      navigation.replace('CrmLeadSaved', { leadId: saved.id });
    } catch (err) {
      // The customer already has a lead in the app: open that one instead of making a second.
      const existingId = err instanceof ApiError && err.status === 409 ? err.details?.lead_id : undefined;
      if (typeof existingId === 'string' && onOpenExisting) {
        submitted.current = true;
        clearCommercialDraft(scope);
        showNotice('This customer already has a lead - opening it', 'success');
        onOpenExisting(existingId);
        return;
      }
      setSaveError(
        err instanceof ApiError
          ? err.message
          : 'Unable to save the lead. Please try again.',
      );
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      setSaving(false);
    }
  }

  const reviewing = step === 'review';
  const savedCount = savedPhotos?.length ?? 0;
  /** Your Location's pincode, as written in the fetched address ('' when it has none). */
  const myPin = pincodeIn(myAddress);
  const myLocationText = myAddress
    ? myAddress
    : location.status === 'locating'
    ? 'Reading your location...'
    : findingAddress
    ? 'Finding the address for your location...'
    : hasTriedLocation
    ? 'Could not read your location. Tap to try again.'
    : 'Tap to read your current location.';

  // Industry Type "Residential": the residential lead details carry on below the Segment card, on
  // this same page (no Residential / Commercial tabs). Picking another type brings the commercial
  // details back as they were.
  /** A residential lead is saved by its own form: then where to go. */
  async function residentialSaved(leadId: string, note?: string) {
    submitted.current = true;
    clearCommercialDraft(scope);
    // The Lead Management app has no "Saved" screen: it opens the new lead instead.
    if (onCreated) navigation.replace('CrmLeadDetail', { leadId });
    else navigation.replace('CrmLeadSaved', { leadId, note });
  }

  if (isResidential) {
    return (
      <CrmNewLeadScreen
        onSaved={residentialSaved}
        header={
          <>
          <View style={styles.section}>
            <SectionHeader icon={<BriefcaseIcon size={20} color={theme.primary} />} title="Customer Info" />
            <SelectField
              strongLabel
              inline
              label="Segment *"
              sheetTitle="Segment"
              icon={<TagIcon size={18} color={theme.textMuted} />}
              placeholder="Choose the segment"
              options={industryChoices}
              value={values.industryType}
              onChange={pickSegment}
            />
          </View>
          </>
        }
      />
    );
  }

  return (
    <CrmScreen scroll={false} edges={['top', 'bottom']}>
      <TopBar
        title={warmed ? 'Complete the Lead' : editing ? 'Edit Lead' : 'New Lead'}
        subtitle={
          warmed && !reviewing
            ? `${warmed === 'HOT' ? 'Hot' : 'Warm'} now - check the services, add the site`
            : reviewing
            ? 'Check the details, then save'
            : editing
            ? 'Change what you need, then save'
            : customer
            ? 'Existing customer - not counted as a new sale'
            : undefined
        }
        icon={reviewing ? 'back' : 'close'}
        onBack={() => (reviewing ? setStep('details') : navigation.goBack())}
        action={
          onOpenExisting && !editing && !reviewing
            ? { label: pickCustomers ? 'Existing' : 'Existing lead', icon: <SearchIcon size={16} color={theme.primary} />, onPress: () => setExistingOpen(true) }
            : undefined
        }
      />
      {!!onOpenExisting && (
        <ExistingLeadSheet
          visible={existingOpen}
          onClose={() => setExistingOpen(false)}
          onPick={(lead) => {
            setExistingOpen(false);
            onOpenExisting(lead.id);
          }}
          onOpenLeadId={(leadId) => {
            setExistingOpen(false);
            onOpenExisting(leadId);
          }}
          onPickCustomer={pickCustomers ? applyCustomer : undefined}
        />
      )}

      <ScrollView
        ref={scrollRef}
        onScroll={e => {
          scrollY.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {!reviewing && !editing && !commercialOnly && (
          <View style={styles.typeSwitch}>
            <SegmentedControl
              options={LEAD_TYPES}
              value="commercial"
              onChange={switchType}
            />
          </View>
        )}

        <CrmErrorBanner message={saveError} />

        {reviewing ? (
          <>
            <View style={styles.reviewIntro}>
              <View style={styles.reviewIntroIcon}>
                <CheckCircleIcon size={22} color={theme.primary} />
              </View>
              <View style={styles.reviewIntroText}>
                <Text style={styles.reviewIntroTitle}>Almost done</Text>
                <Text style={styles.reviewIntroSub}>Check the details below. Tap Edit to change anything, then Save Lead.</Text>
              </View>
            </View>

            <ReviewSection title="CUSTOMER INFO" onEdit={() => editSection('secBusiness')}>
              <ReviewRow
                first
                label="Segment"
                value={industryLabel(values.industryType)}
              />
              <ReviewRow label="Company / Business Name" value={values.companyName.trim()} />
              <ReviewRow
                label="Lead Address"
                value={useMine ? myAddress.trim() : values.address.trim()}
              />
              <ReviewRow label="Pincode" value={values.pincode.trim()} />
              {/* Your Location is still saved with the lead; the review shows only the lead's address. */}
            </ReviewSection>

            <ReviewSection title="CONTACT" onEdit={() => editSection('secContact')}>
              <ReviewRow first label="Contact Person Name" value={values.customerName.trim()} />
              <ReviewRow label="Designation" value={designationText(values.designation, values.designationOther)} />
              <ReviewRow label="Phone Number" value={`+91 ${normalizePhone(values.phone)}`} />
              <ReviewRow
                label="Alternate Number"
                value={
                  normalizePhone(values.alternatePhone)
                    ? `+91 ${normalizePhone(values.alternatePhone)}`
                    : ''
                }
              />
              <ReviewRow label="Email" value={values.email.trim()} />
              <ReviewRow label="GST Number" value={values.gstNumber} />
              {contacts.map((c, i) => (
                <ReviewRow
                  key={i}
                  label={`Contact ${i + 2}`}
                  value={[
                    c.name.trim(),
                    designationText(c.designation, c.designationOther),
                    `+91 ${normalizePhone(c.phone)}`,
                    normalizePhone(c.alternatePhone) ? `+91 ${normalizePhone(c.alternatePhone)}` : '',
                    c.email.trim(),
                  ].filter(Boolean).join('\n')}
                />
              ))}
            </ReviewSection>

            <ReviewSection title="LEAD DETAILS" onEdit={() => editSection('secLeadDetails')}>
                  {!customer && (
                    <ReviewRow
                      first
                      label="Source of Lead"
                      value={
                        values.source === 'other'
                          ? `Other - ${values.sourceOther.trim()}`
                          : optionLabel(sourceOptions, values.source as LeadSource)
                      }
                    />
                  )}
                  {!customer && values.source === 'referral' && <ReviewRow label="Referred By" value={values.referenceBy.trim()} />}
                  <ReviewRow
                    first={!!customer}
                    label="Service Requested"
                    value={coldNew ? 'Cold lead - added when it warms up' : servicesLabel(values.services as CommercialService[])}
                  />
              {!coldNew && !manpowerOn && !!values.siteType && (
                <ReviewRow label="Site Type" value={pricing?.siteTypes.find(x => x.code === values.siteType)?.name ?? values.siteType} />
              )}
              {!coldNew && manpowerOn && <ReviewRow label="Manpower" value={values.manpower} />}
              {!coldNew && !manpowerOn && pricedServices.length > 0 && !!siteArea(values.serviceAreas) && (
                <ReviewRow label="Area (sq ft)" value={Number(siteArea(values.serviceAreas)).toLocaleString('en-IN')} />
              )}
              {!editing && !customer && !!values.expectedClosingDate && (
                <ReviewRow label="Expected Closing Date" value={fmtDateShort(values.expectedClosingDate)} />
              )}
              {!!assign && !editing && <ReviewRow label="Assigned To" value={assignLabel} />}
              {askLeadDate && (
                <ReviewRow
                  label="Lead Date"
                  value={`${fmtDateShort(leadDate)}${leadDate === today ? ' (today)' : ''}`}
                />
              )}
              <ReviewRow label="Remarks" value={values.notes.trim()} />
            </ReviewSection>

            {!customer && (
            <ReviewSection title="COMPETITOR" onEdit={() => editSection('secCompetitor')}>
              {hasCompetitor ? (
                <>
                  <ReviewRow first label="Current Service Provider" value={competitor.name.trim()} />
                  <ReviewRow label="Their Price" value={competitor.amount ? formatINR(Number(competitor.amount)) : ''} />
                  <ReviewRow label="Contract Ends On" value={competitor.contractEnd ? fmtDateShort(competitor.contractEnd) : ''} />
                  <ReviewRow label="Notes" value={competitor.notes.trim()} />
                </>
              ) : (
                <ReviewRow first label="Competitor" value="" />
              )}
            </ReviewSection>
            )}

            <ReviewSection
              title={`PHOTOS (${savedCount + photos.length} of ${MAX_LEAD_PHOTOS})`}
              onEdit={() => editSection('secPhotos')}
            >
              {/* The photos themselves: the saved ones kept, then any new ones. */}
              {editLead && savedCount > 0 && (
                <View style={styles.reviewPhotos}>
                  <KeptLeadPhotos leadId={editLead.id} photos={savedPhotos ?? []} />
                </View>
              )}
              {photos.length > 0 && (
                <View style={styles.reviewPhotos}>
                  <LocalLeadPhotos photos={photos} />
                </View>
              )}
              {savedCount + photos.length === 0 && <ReviewRow first label="Photos" value="" />}
              {removedPhotoIds.length > 0 && (
                <Text style={styles.reviewPhotoNote}>
                  {removedPhotoIds.length} photo{removedPhotoIds.length === 1 ? '' : 's'} will be removed
                </Text>
              )}
            </ReviewSection>
          </>
        ) : (
          <>
            {hasErrors && (
              <View style={styles.formError} accessibilityLiveRegion="polite">
                <AlertCircleIcon size={18} color={theme.dangerText} />
                <Text style={styles.formErrorText}>
                  Please complete the highlighted fields.
                </Text>
              </View>
            )}

            {!!customer && (
              <View style={styles.customerNote}>
                <View style={styles.customerNoteIcon}>
                  <BriefcaseIcon size={18} color={theme.successText} />
                </View>
                <View style={styles.customerNoteText}>
                  <Text style={styles.customerNoteTitle} numberOfLines={1}>
                    Existing customer: {customer.name}
                  </Text>
                  <Text style={styles.customerNoteSub}>
                    Saved as a converted customer of this company - no new company, not counted as a new sale. Quotations and agreements can be made on it.
                  </Text>
                </View>
                <Pressable
                  onPress={() => setCustomer(null)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Not this customer"
                  style={styles.customerNoteClose}
                >
                  <Text style={styles.customerNoteCloseText}>Not this</Text>
                </Pressable>
              </View>
            )}

            <View style={styles.section} ref={anchor('secBusiness')} collapsable={false}>
              <SectionHeader
                icon={<BriefcaseIcon size={20} color={theme.primary} />}
                title="Customer Info"
              />
              <View ref={anchor('industryType')} collapsable={false}>
              <SelectField
                strongLabel
                inline
                label="Segment *"
                sheetTitle="Segment"
                icon={<TagIcon size={18} color={theme.textMuted} />}
                placeholder="Choose the segment"
                options={industryChoices}
                value={values.industryType as IndustryType | null}
                onChange={pickSegment}
                error={errors.industryType}
              />
              </View>
              <View ref={anchor('companyName')} collapsable={false}>
              <CrmTextField
                strongLabel
                label="Company / Business Name *"
                placeholder="e.g. Skyline Builders"
                value={values.companyName}
                onChangeText={text => setField('companyName', text)}
                onBlur={() => checkField('companyName')}
                error={errors.companyName}
                icon={<BriefcaseIcon size={18} color={theme.textMuted} />}
                autoCapitalize="words"
                maxLength={150}
                returnKeyType="done"
                testID="commercial-company"
              />
              </View>

              <View style={styles.addressWrap} ref={anchor('address')} collapsable={false}>
                {/* The lead's own address: the fetched one while ticked; typing in it unticks. */}
                <CrmTextField
                  strongLabel
                  label="Lead Address *"
                  placeholder={useMine && !myAddress ? myLocationText : 'Building, street, area, city'}
                  value={useMine && myAddress ? myAddress : values.address}
                  onChangeText={typeAddress}
                  onBlur={() => checkField('address')}
                  error={errors.address}
                  icon={<PinIcon size={18} color={theme.textMuted} />}
                  maxLength={255}
                  multiline
                  testID="commercial-address"
                />

                {/* The lead address's pincode (fills in from the address when it can; always needed). */}
                <View ref={anchor('pincode')} collapsable={false}>
                <CrmTextField
                  strongLabel
                  label="Pincode *"
                  placeholder="6-digit pincode"
                  hint={findingPin ? 'Finding the pincode for this address...' : undefined}
                  value={values.pincode}
                  onChangeText={text => setField('pincode', text.replace(/\D/g, '').slice(0, 6))}
                  onBlur={() => checkField('pincode')}
                  error={errors.pincode}
                  icon={<PinIcon size={18} color={theme.textMuted} />}
                  keyboardType="number-pad"
                  maxLength={6}
                  returnKeyType="done"
                  testID="commercial-pincode"
                />
                </View>

                {/* Ticked on a new lead: the address is where the rep is now. Untick (or just type)
                    for a different one. */}
                <Pressable
                  onPress={toggleSameAsMine}
                  disabled={!myAddress}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: useMine, disabled: !myAddress }}
                  style={[styles.sameRow, !myAddress && styles.sameRowOff]}
                  testID="commercial-same-address"
                >
                  <View style={[styles.sameBox, useMine && styles.sameBoxOn]}>
                    {useMine && <CheckIcon size={14} color="#FFFFFF" />}
                  </View>
                  <Text style={styles.sameText}>Lead address is the same as my location</Text>
                </Pressable>


                {/* Where the executive is now: read from the phone, not editable. A tap reads it again. */}
                <Text style={styles.fieldLabel}>Your Location</Text>
                <Pressable
                  onPress={() => readLocation(true)}
                  disabled={readingMine}
                  accessibilityRole="button"
                  accessibilityLabel={myAddress ? `Your location: ${myAddress}. Tap to read it again.` : myLocationText}
                  style={styles.myLocation}
                  testID="commercial-my-location"
                >
                  <View style={styles.myLocationIcon}>
                    <PinIcon size={17} color={theme.primary} />
                  </View>
                  <Text style={[styles.myLocationText, !myAddress && styles.myLocationEmpty]}>{myLocationText}</Text>
                  {readingMine ? (
                    <ActivityIndicator size="small" color={theme.primary} style={styles.myLocationSpinner} />
                  ) : (
                    <View style={styles.myLocationRefresh}>
                      <LocateIcon size={17} color={theme.primary} />
                    </View>
                  )}
                </Pressable>

                {/* That location's pincode: part of the fetched address, so read-only as well. */}
                <Text style={[styles.fieldLabel, styles.myPinLabel]}>Your Location Pincode</Text>
                <View style={styles.myLocation} testID="commercial-my-pincode">
                  <View style={styles.myLocationIcon}>
                    <PinIcon size={17} color={theme.primary} />
                  </View>
                  <Text style={[styles.myLocationText, !myPin && styles.myLocationEmpty]}>
                    {myPin || (readingMine ? 'Reading...' : myAddress ? 'No pincode found for this location' : 'Fills in from your location')}
                  </Text>
                </View>
              </View>
            </View>

            <View style={styles.section} ref={anchor('secContact')} collapsable={false}>
              <SectionHeader
                icon={<PhoneIcon size={20} color={theme.success} />}
                title="Contact"
              />
              <View ref={anchor('customerName')} collapsable={false}>
              <CrmTextField
                strongLabel
                label="Contact Person Name *"
                placeholder="Who you spoke to"
                value={values.customerName}
                onChangeText={text => setField('customerName', text)}
                onBlur={() => checkField('customerName')}
                error={errors.customerName}
                icon={<PersonIcon size={18} color={theme.textMuted} />}
                autoCapitalize="words"
                autoComplete="name"
                returnKeyType="done"
                testID="commercial-name"
              />
              </View>
              <SelectField
                strongLabel
                inline
                label="Designation"
                sheetTitle="Designation"
                icon={<BriefcaseIcon size={18} color={theme.textMuted} />}
                placeholder="Select designation (optional)"
                options={designationOptions()}
                value={values.designation || null}
                onChange={value => setField('designation', value)}
              />
              {values.designation === 'Other' && (
                <View ref={anchor('designationOther')} collapsable={false}>
                <CrmTextField
                  strongLabel
                  ref={designationRef}
                  label="Type the Designation *"
                  placeholder="e.g. Estate Manager"
                  value={values.designationOther}
                  onChangeText={text => setField('designationOther', text)}
                  onBlur={() => checkField('designationOther')}
                  error={errors.designationOther}
                  icon={<BriefcaseIcon size={18} color={theme.textMuted} />}
                  autoCapitalize="words"
                  maxLength={100}
                  returnKeyType="next"
                  onSubmitEditing={() => phoneRef.current?.focus()}
                  testID="commercial-designation-other"
                />
                </View>
              )}
              <View ref={anchor('phone')} collapsable={false}>
              <CrmTextField
                strongLabel
                ref={phoneRef}
                label="Phone Number *"
                placeholder="Mobile number"
                value={values.phone}
                onChangeText={text => setField('phone', cleanPhoneInput(text))}
                onBlur={() => checkField('phone')}
                error={errors.phone}
                prefix="+91"
                keyboardType="phone-pad"
                autoComplete="tel"
                returnKeyType="next"
                onSubmitEditing={() => alternateRef.current?.focus()}
                testID="commercial-phone"
                accessory={
                  <Pressable
                    onPress={() => {
                      Keyboard.dismiss();
                      pickerFor.current = null;
                      setPickerOpen(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Choose from contacts"
                    style={({ pressed }) => [
                      styles.contactsPill,
                      pressed && { opacity: 0.8 },
                    ]}
                  >
                    <UsersIcon size={15} color={theme.primary} />
                    <Text style={styles.contactsPillText}>Contacts</Text>
                  </Pressable>
                }
              />
              </View>
              <View ref={anchor('alternatePhone')} collapsable={false}>
              <CrmTextField
                strongLabel
                ref={alternateRef}
                label="Alternate Number"
                placeholder="Another number (optional)"
                value={values.alternatePhone}
                onChangeText={text => setField('alternatePhone', cleanPhoneInput(text))}
                onBlur={() => checkField('alternatePhone')}
                error={errors.alternatePhone}
                prefix="+91"
                keyboardType="phone-pad"
                returnKeyType="next"
                onSubmitEditing={() => emailRef.current?.focus()}
                testID="commercial-alternate"
              />
              </View>
              <View ref={anchor('email')} collapsable={false}>
              <CrmTextField
                strongLabel
                ref={emailRef}
                label="Email *"
                placeholder="name@company.com"
                value={values.email}
                onChangeText={text => setField('email', text)}
                onBlur={() => checkField('email')}
                error={errors.email}
                icon={<EmailIcon size={18} color={theme.textMuted} />}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                returnKeyType="next"
                onSubmitEditing={() => gstRef.current?.focus()}
                testID="commercial-email"
              />
              </View>
              <View ref={anchor('gstNumber')} collapsable={false}>
              <CrmTextField
                strongLabel
                ref={gstRef}
                label="GST Number"
                placeholder="15-character number (optional)"
                value={values.gstNumber}
                onChangeText={text => setField('gstNumber', cleanGst(text))}
                onBlur={() => checkField('gstNumber')}
                error={errors.gstNumber}
                autoCapitalize="characters"
                autoCorrect={false}
                returnKeyType="done"
                testID="commercial-gst"
              />
              </View>

              <View ref={anchor('contacts')} collapsable={false}>
              {contacts.map((c, i) => {
                const e = contactErrors[i] ?? {};
                return (
                  <View key={i} style={styles.extraContact}>
                    <View style={styles.extraHead}>
                      <Text style={styles.extraTitle}>CONTACT {i + 2}</Text>
                      <Pressable
                        onPress={() => removeContact(i)}
                        hitSlop={6}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove contact ${i + 2}`}
                        style={({ pressed }) => [styles.extraRemove, pressed && styles.chipPressed]}
                        testID={`commercial-contact-remove-${i}`}
                      >
                        <TrashIcon size={14} color={theme.dangerText} />
                        <Text style={styles.extraRemoveText}>Remove</Text>
                      </Pressable>
                    </View>
                    <CrmTextField
                      strongLabel
                      label="Contact Person Name *"
                      placeholder="Who else to talk to"
                      value={c.name}
                      onChangeText={text => setContactField(i, 'name', text)}
                      error={e.name}
                      icon={<PersonIcon size={18} color={theme.textMuted} />}
                      autoCapitalize="words"
                      maxLength={100}
                      testID={`commercial-contact-name-${i}`}
                    />
                    <SelectField
                      strongLabel
                      inline
                      label="Designation"
                      sheetTitle="Designation"
                      icon={<BriefcaseIcon size={18} color={theme.textMuted} />}
                      placeholder="Select designation (optional)"
                      options={designationOptions()}
                      value={c.designation || null}
                      onChange={value => setContactField(i, 'designation', value)}
                    />
                    {c.designation === 'Other' && (
                      <CrmTextField
                        strongLabel
                        label="Type the Designation *"
                        placeholder="e.g. Estate Manager"
                        value={c.designationOther}
                        onChangeText={text => setContactField(i, 'designationOther', text)}
                        error={e.designationOther}
                        icon={<BriefcaseIcon size={18} color={theme.textMuted} />}
                        autoCapitalize="words"
                        maxLength={100}
                        testID={`commercial-contact-designation-other-${i}`}
                      />
                    )}
                    <CrmTextField
                      strongLabel
                      label="Phone Number *"
                      placeholder="Mobile number"
                      value={c.phone}
                      onChangeText={text => setContactField(i, 'phone', cleanPhoneInput(text))}
                      error={e.phone}
                      prefix="+91"
                      keyboardType="phone-pad"
                      testID={`commercial-contact-phone-${i}`}
                      accessory={
                        <Pressable
                          onPress={() => {
                            Keyboard.dismiss();
                            pickerFor.current = i;
                            setPickerOpen(true);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Choose contact ${i + 2} from contacts`}
                          style={({ pressed }) => [styles.contactsPill, pressed && { opacity: 0.8 }]}
                        >
                          <UsersIcon size={15} color={theme.primary} />
                          <Text style={styles.contactsPillText}>Contacts</Text>
                        </Pressable>
                      }
                    />
                    <CrmTextField
                      strongLabel
                      label="Alternate Number"
                      placeholder="Another number (optional)"
                      value={c.alternatePhone}
                      onChangeText={text => setContactField(i, 'alternatePhone', cleanPhoneInput(text))}
                      error={e.alternatePhone}
                      prefix="+91"
                      keyboardType="phone-pad"
                      testID={`commercial-contact-alternate-${i}`}
                    />
                    <CrmTextField
                      strongLabel
                      label="Email"
                      placeholder="name@company.com (optional)"
                      value={c.email}
                      onChangeText={text => setContactField(i, 'email', text)}
                      error={e.email}
                      icon={<EmailIcon size={18} color={theme.textMuted} />}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      testID={`commercial-contact-email-${i}`}
                    />
                  </View>
                );
              })}
              </View>

              {contacts.length < MAX_EXTRA_CONTACTS && (
                <View style={styles.addContactRow}>
                  <Pressable
                    onPress={addContact}
                    accessibilityRole="button"
                    accessibilityLabel="Add another contact"
                    style={({ pressed }) => [styles.addContact, pressed && styles.chipPressed]}
                    testID="commercial-add-contact"
                  >
                    <PlusIcon size={16} color={theme.primary} />
                    <Text style={styles.addContactText}>Add another contact</Text>
                  </Pressable>
                </View>
              )}
            </View>

            {/* Its own card after the contact: the closing date makes the lead Hot / Warm / Cold, and a Cold one skips the services. */}
            {!customer && !editing && (
              <View style={styles.section} ref={anchor('expectedClosingDate')} collapsable={false}>
                <SectionHeader
                  icon={<CalendarIcon size={20} color={theme.accent} />}
                  title="Expected Closing"
                />
                <ClosingDateField
                  value={values.expectedClosingDate}
                  onChange={d => setField('expectedClosingDate', d)}
                  error={errors.expectedClosingDate}
                  temperature={closingTemp}
                />
              </View>
            )}

            <View style={styles.section} ref={anchor('secLeadDetails')} collapsable={false}>
              <SectionHeader
                icon={<RupeeIcon size={20} color={theme.accent} />}
                title="Lead Details"
              />
              {!!assign && !editing && (
                <SelectField
                  strongLabel
                  inline
                  label="Assign To *"
                  sheetTitle="Assign this lead to"
                  icon={<PersonIcon size={18} color={theme.textMuted} />}
                  placeholder="Choose who works this lead"
                  options={assignOptions}
                  value={assignTo}
                  onChange={value => setAssignTo(value)}
                />
              )}
              {askLeadDate && (
                <>
                  <Text style={styles.fieldLabel}>Lead Date *</Text>
                  <Pressable
                    onPress={() => setLeadDateSheet(true)}
                    accessibilityRole="button"
                    accessibilityLabel={`Lead date: ${fmtDateShort(leadDate)}`}
                    style={({ pressed }) => [styles.dateField, pressed && styles.dateFieldPressed]}
                    testID="commercial-lead-date"
                  >
                    <CalendarIcon size={18} color={theme.textMuted} />
                    <Text style={styles.dateFieldText}>
                      {fmtDateShort(leadDate)}
                      {leadDate === today ? ' (today)' : ''}
                    </Text>
                  </Pressable>
                  <DateSheet
                    visible={leadDateSheet}
                    onClose={() => setLeadDateSheet(false)}
                    value={leadDate}
                    maxDate={today}
                    title="Lead date"
                    onPick={d => {
                      setLeadDate(d);
                      setLeadDateSheet(false);
                    }}
                  />
                </>
              )}
              {!customer && (
              <>
              <View ref={anchor('source')} collapsable={false}>
              <SelectField
                strongLabel
                inline
                label="Source of Lead *"
                sheetTitle="Source of Lead"
                icon={<ExternalLinkIcon size={18} color={theme.textMuted} />}
                placeholder="Choose the source of lead"
                options={sourceOptions}
                value={values.source as LeadSource | null}
                onChange={value => setField('source', value)}
                error={errors.source}
              />
              </View>
              {values.source === 'other' && (
                <View ref={anchor('sourceOther')} collapsable={false}>
                <CrmTextField
                  strongLabel
                  label="Type the Source *"
                  placeholder="Where did this lead come from?"
                  value={values.sourceOther}
                  onChangeText={text => setField('sourceOther', text)}
                  onBlur={() => checkField('sourceOther')}
                  error={errors.sourceOther}
                  icon={<ExternalLinkIcon size={18} color={theme.textMuted} />}
                  autoCapitalize="sentences"
                  maxLength={100}
                  returnKeyType="done"
                  testID="commercial-source-other"
                />
                </View>
              )}
              {values.source === 'referral' && (
                <CrmTextField
                  strongLabel
                  label="Referred By"
                  placeholder="Who referred this lead? (optional)"
                  value={values.referenceBy}
                  onChangeText={text => setField('referenceBy', text)}
                  icon={<UsersIcon size={18} color={theme.textMuted} />}
                  autoCapitalize="words"
                  maxLength={100}
                  returnKeyType="done"
                  testID="commercial-referred-by"
                />
              )}
              </>
              )}

              {/* The site type first: it ticks its own services below (Pricing Master > Site Types). */}
              {!!pricing?.on && !coldNew && (
                <>
                  <View ref={anchor('siteType')} collapsable={false}>
                    <Text style={styles.fieldLabel}>{(editing && !warmed) || !pricing.siteTypes.length ? 'Site Type' : 'Site Type *'}</Text>
                  </View>
                  <View style={styles.chipsWrap}>
                    <View style={styles.chips}>
                      {[...pricing.siteTypes, { code: MANPOWER_SITE, name: 'Manpower' }].map(type => {
                        const on = type.code === MANPOWER_SITE ? manpowerOn : values.siteType === type.code;
                        return (
                          <Pressable
                            key={type.code}
                            onPress={() => pickSite(on ? '' : type.code)}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: on }}
                            accessibilityLabel={type.name}
                            style={({ pressed }) => [styles.chip, !!errors.siteType && styles.chipBad, on && styles.chipOn, pressed && styles.chipPressed]}
                          >
                            <View style={[styles.tick, on && styles.tickOn]}>
                              {on && <CheckIcon size={12} color={theme.textOnPrimary} />}
                            </View>
                            <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={2}>
                              {type.name}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    {!!errors.siteType && <Text style={styles.fieldError}>{errors.siteType}</Text>}
                  </View>
                </>
              )}
              {!coldNew && (
              <>
              <View ref={anchor('services')} collapsable={false}>
                <Text style={styles.fieldLabel}>{coldLead ? 'Service Requested' : 'Service Requested *'}</Text>
              </View>
              <View style={styles.chipsWrap}>
                {quoteServices.error && !quoteServices.services ? (
                  <CrmErrorBanner message={quoteServices.error} onRetry={quoteServices.retry} />
                ) : !quoteServices.services ? (
                  <ActivityIndicator color={theme.primary} style={styles.servicesLoading} />
                ) : (
                <View style={styles.chips}>
                  {quoteServices.services.map(service => {
                    const on = values.services.includes(service.id);
                    return (
                      <Pressable
                        key={service.id}
                        onPress={() => toggleService(service.id)}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        accessibilityLabel={service.name}
                        testID={`commercial-service-${service.id}`}
                        style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.chipPressed]}
                      >
                        <View style={[styles.tick, on && styles.tickOn]}>
                          {on && <CheckIcon size={12} color={theme.textOnPrimary} />}
                        </View>
                        <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={2}>
                          {service.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                )}
                {!!errors.services && (
                  <Text style={styles.fieldError}>{errors.services}</Text>
                )}
              </View>
              </>
              )}

              {/* One sq ft for the whole site: every service is priced from it. */}
              {!coldNew && !manpowerOn && pricedServices.length > 0 && (
                <View ref={anchor('serviceAreas')} collapsable={false}>
                  <CrmTextField
                    strongLabel
                    label={`Area (sq ft)${editing && !warmed ? '' : ' *'}`}
                    placeholder="e.g. 5000"
                    value={siteArea(values.serviceAreas)}
                    onChangeText={setArea}
                    error={errors.serviceAreas}
                    keyboardType="number-pad"
                    testID="commercial-area"
                  />
                </View>
              )}
              {!!pricing?.on && manpowerOn && !coldNew && (
                <View ref={anchor('manpower')} collapsable={false}>
                  <CrmTextField
                    strongLabel
                    label="Number of manpower *"
                    placeholder="e.g. 2"
                    value={values.manpower}
                    onChangeText={text => {
                      setField('siteType', MANPOWER_SITE);
                      setField('manpower', text.replace(/\D/g, '').slice(0, 3));
                    }}
                    error={errors.manpower}
                    icon={<UsersIcon size={18} color={theme.textMuted} />}
                    keyboardType="number-pad"
                    testID="commercial-manpower"
                  />
                </View>
              )}

              <CrmTextField
                strongLabel
                label="Remarks"
                icon={<DocumentIcon size={18} color={theme.textMuted} />}
                placeholder="Enter text"
                value={values.notes}
                onChangeText={text => setField('notes', text)}
                multiline
                testID="commercial-notes"
              />
            </View>

            {!customer && (
            <View style={styles.section} ref={anchor('secCompetitor')} collapsable={false}>
              <Pressable
                onPress={() => setCompetitorOpen(o => !o)}
                accessibilityRole="button"
                accessibilityState={{ expanded: competitorOpen }}
                style={({ pressed }) => [styles.collapseHead, pressed && styles.dateFieldPressed]}
                testID="commercial-competitor-toggle"
              >
                <View style={styles.collapseIcon}>
                  <UsersIcon size={18} color={theme.primary} />
                </View>
                <View style={styles.collapseText}>
                  <Text style={styles.collapseTitle}>Competitor (optional)</Text>
                  {!competitorOpen && !!competitorSummary && (
                    <Text style={styles.collapseSub} numberOfLines={1}>
                      {competitorSummary}
                    </Text>
                  )}
                </View>
                <View style={competitorOpen ? styles.chevronOpen : undefined}>
                  <ChevronDownIcon size={20} color={theme.textMuted} />
                </View>
              </Pressable>
              {competitorOpen && (
              <>
              <Text style={styles.competitorHint}>Who looks after the customer today? It helps price and time the offer.</Text>
              <CrmTextField
                strongLabel
                label="Current Service Provider"
                placeholder="e.g. ABC Pest Control"
                value={competitor.name}
                onChangeText={text => setCompetitorField('name', text)}
                icon={<BriefcaseIcon size={18} color={theme.textMuted} />}
                autoCapitalize="words"
                maxLength={150}
                testID="commercial-competitor-name"
              />
              <CrmTextField
                strongLabel
                label="Their Price / Contract Amount (₹)"
                placeholder="What the customer pays them"
                value={competitor.amount}
                onChangeText={text => setCompetitorField('amount', text)}
                prefix="₹"
                keyboardType="number-pad"
                maxLength={9}
                testID="commercial-competitor-amount"
              />
              <View ref={anchor('competitorEnd')} collapsable={false}>
                <Text style={styles.fieldLabel}>
                  {competitor.name.trim() ? 'Contract Ends On *' : 'Contract Ends On'}
                </Text>
              </View>
              {!!errors.competitorEnd && (
                <Text style={styles.fieldErrorAbove}>{errors.competitorEnd}</Text>
              )}
              <Pressable
                onPress={() => setContractSheet(true)}
                accessibilityRole="button"
                style={({ pressed }) => [styles.dateField, pressed && styles.dateFieldPressed]}
                testID="commercial-competitor-end"
              >
                <CalendarIcon size={18} color={theme.textMuted} />
                <Text style={[styles.dateFieldText, !competitor.contractEnd && styles.dateFieldPlaceholder]}>
                  {competitor.contractEnd
                    ? fmtDateShort(competitor.contractEnd)
                    : competitor.name.trim()
                    ? 'Pick a date'
                    : 'Pick a date (optional)'}
                </Text>
                {!!competitor.contractEnd && (
                  <Pressable onPress={() => setCompetitor(prev => ({ ...prev, contractEnd: null }))} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear the date">
                    <Text style={styles.dateClear}>Clear</Text>
                  </Pressable>
                )}
              </Pressable>
              <CrmTextField
                strongLabel
                label="Notes on the Competitor"
                placeholder="What the customer likes or dislikes about them"
                value={competitor.notes}
                onChangeText={text => setCompetitorField('notes', text)}
                multiline
                maxLength={500}
                testID="commercial-competitor-notes"
              />
              </>
              )}
              <DateSheet
                visible={contractSheet}
                onClose={() => setContractSheet(false)}
                value={competitor.contractEnd}
                title="Contract ends on"
                onPick={d => {
                  setCompetitor(prev => ({ ...prev, contractEnd: d }));
                  setErrors(prev => (prev.competitorEnd ? { ...prev, competitorEnd: undefined } : prev));
                  setContractSheet(false);
                }}
              />
            </View>
            )}

            <View style={[styles.section, !!errors.photos && styles.sectionError]} ref={anchor('secPhotos')} collapsable={false}>
              <SectionHeader
                icon={<CameraIcon size={20} color={theme.warning} />}
                title={editing ? 'Photos' : 'Photos *'}
              />
              <CrmErrorBanner message={photoProblem} />
              {editLead && savedPhotos !== null && (
                <SavedLeadPhotos
                  leadId={editLead.id}
                  photos={savedPhotos}
                  onRemove={photoId => {
                    setSavedPhotos(list => (list ?? []).filter(photo => photo.id !== photoId));
                    setRemovedPhotoIds(ids => [...ids, photoId]);
                  }}
                />
              )}
              {editing && savedPhotos === null ? (
                <ActivityIndicator color={theme.primary} />
              ) : (
                <View ref={anchor('photos')} collapsable={false}>
                  <LeadPhotoPicker
                    photos={photos}
                    max={MAX_LEAD_PHOTOS - savedCount}
                    required={!editing}
                    error={errors.photos}
                    onChange={next => {
                      setPhotoProblem(null);
                      setPhotos(next);
                      if (next.length > 0) setErrors(prev => (prev.photos ? { ...prev, photos: undefined } : prev));
                    }}
                    onProblem={setPhotoProblem}
                  />
                </View>
              )}
            </View>
          </>
        )}
      </ScrollView>

      <View style={styles.footer}>
        {reviewing ? (
          <>
            <PrimaryButton
              label="Back"
              variant="secondary"
              onPress={() => setStep('details')}
              disabled={saving}
              style={styles.footerButton}
              testID="commercial-back"
            />
            <PrimaryButton
              label={thenQuote ? 'Save & Continue' : editing ? 'Save Changes' : 'Save Lead'}
              onPress={save}
              loading={saving}
              style={styles.footerButtonWide}
              testID="commercial-save"
            />
          </>
        ) : (
          <PrimaryButton
            label="Review"
            onPress={goToReview}
            style={styles.footerButton}
            testID="commercial-next"
          />
        )}
      </View>

      <ContactPickerSheet
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={applyContact}
      />

      {/* An unfinished lead from before: Continue or Start over. Back / outside keeps it (Continue). */}
      <Modal
        visible={!!draftOffer}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (draftOffer) continueDraft(draftOffer);
        }}
      >
        <View style={styles.draftOverlay}>
          <View style={styles.draftCard} accessibilityViewIsModal>
            <View style={styles.draftIcon}>
              <DocumentIcon size={24} color={theme.primary} />
            </View>
            <Text style={styles.draftTitle}>Continue your unfinished lead?</Text>
            <Text style={styles.draftText}>
              You started a lead that was not saved. Continue where you left off, or start over with an empty form.
            </Text>
            {!!draftOffer && (
              <>
                <Text style={styles.draftWho} numberOfLines={2}>
                  {[draftOffer.values.companyName.trim(), draftOffer.values.customerName.trim()].filter(Boolean).join(' · ') ||
                    'New lead'}
                </Text>
                {!!draftWhen(draftOffer.savedAt) && (
                  <Text style={styles.draftWhen}>Last changed {draftWhen(draftOffer.savedAt)}</Text>
                )}
              </>
            )}
            <View style={styles.draftActions}>
              <PrimaryButton
                label="Start over"
                variant="secondary"
                onPress={startOver}
                style={styles.draftAction}
                testID="commercial-draft-start-over"
              />
              <PrimaryButton
                label="Continue"
                onPress={() => draftOffer && continueDraft(draftOffer)}
                style={styles.draftAction}
                testID="commercial-draft-continue"
              />
            </View>
          </View>
        </View>
      </Modal>
    </CrmScreen>
  );
}
