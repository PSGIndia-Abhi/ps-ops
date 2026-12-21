import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  AlertCircleIcon,
  BriefcaseIcon,
  CalendarIcon,
  CameraIcon,
  CloseIcon,
  DocumentIcon,
  EmailIcon,
  ExternalLinkIcon,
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
import { reverseGeocode } from '../../utils/reverseGeocode';
import { useAuth } from '../../auth/AuthContext';
import { loadLastChoices, saveLastChoices } from '../draft';
import { canSetLeadDate, leadAssignees, roleName, setLeadTemperature, todayYmd } from '../../leads/api';
import { FlameIcon, SnowIcon, TEMPERATURES, TEMPERATURE_LABEL } from '../../leads/Temperature';
import { GradientFill } from '../../leads/ui';
import { SunIcon } from '../../components/icons';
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
import { industryLabel, industryOptions, isActiveIndustry, RESIDENCE_INDUSTRY, useIndustryTypes } from '../industryTypes';
import { useContactDesignations } from '../contactDesignations';
import { useLeadSources } from '../leadSources';
import { useQuoteServices } from '../quoteServices';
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
  pincodeIn,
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
import { ExistingLeadSheet } from '../../leads/ExistingLeadSheet';
import { CrmErrorBanner, CrmScreen } from '../ui/CrmScreen';
import { CrmTextField } from '../ui/CrmTextField';
import { SectionHeader } from '../ui/LeadFormParts';
import { LeadPhotoPicker, LocalLeadPhotos, SavedLeadPhotos } from '../ui/LeadPhotos';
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
    color: t.textSecondary,
    marginBottom: spacing.xxs,
  },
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

  reviewIntro: {
    ...typography.body,
    color: t.textSecondary,
    marginBottom: spacing.md,
  },
  reviewHead: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginBottom: spacing.xs,
  },
  reviewTitle: { ...typography.overline, color: t.primary },
  reviewEdit: { ...typography.captionMedium, color: t.primary },
  reviewRow: { paddingVertical: spacing.sm },
  reviewDivider: { borderTopWidth: 1, borderTopColor: t.border },
  reviewLabel: { ...typography.captionMedium, color: t.textMuted },
  reviewValue: { ...typography.body, color: t.textPrimary, marginTop: 2 },
  reviewValueStrong: { ...typography.subtitle, color: t.textPrimary },
  reviewValueEmpty: { color: t.textMuted },
  reviewPhotos: { paddingTop: spacing.sm },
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

  // Hot / Warm / Cold: three tiles at the top of the form - an icon in a soft circle of its colour
  // and the name; the picked one fills with its colour (a gradient) and glows.
  tempWrap: { marginBottom: spacing.md },
  tempRow: { flexDirection: 'row' as const, gap: spacing.sm },
  tempPill: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: spacing.xs + 2,
    paddingVertical: spacing.sm,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: t.border,
    backgroundColor: t.surface,
    overflow: 'hidden' as const,
  },
  tempPillOn: { borderColor: 'transparent', elevation: 6, shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 5 } },
  tempIcon: { width: 28, height: 28, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const },
  tempIconOn: { backgroundColor: 'rgba(255,255,255,0.25)' },
  tempPillText: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary },
  tempPillTextOn: { color: '#FFFFFF' },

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
/** Who may mark Hot / Warm / Cold (the server checks the same - see leads/Temperature). */
const TEMPERATURE_ROLES = ['Sales Executive', 'sales_manager', 'Managing Director', 'Personal Assistant', 'admin'];
/** At most this many contacts besides the first. */
const MAX_EXTRA_CONTACTS = 4;

/** Each Hot / Warm / Cold tile's icon and colours (the picked tile's gradient). */
const TEMP_LOOK = {
  HOT: { Icon: FlameIcon, from: '#F87171', to: '#DC2626' },
  WARM: { Icon: SunIcon, from: '#FDBA74', to: '#EA580C' },
  COLD: { Icon: SnowIcon, from: '#60A5FA', to: '#2563EB' },
} as const;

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
  source: null,
  sourceOther: '',
  referenceBy: '',
  temperature: null,
  services: [],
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
    source,
    sourceOther,
    referenceBy: lead.referenceBy ?? '',
    // Hot / Warm / Cold is changed on the lead's own page once it exists.
    temperature: null,
    services: lead.servicesRequested ?? [],
    amount: Number.isFinite(lead.amount) && lead.amount >= 0 ? String(Math.round(lead.amount)) : '',
    // An older lead without one takes the pincode written in its address, if there is one.
    pincode: lead.pincode || pincodeIn(lead.location),
    notes: remarks,
  };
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
}: {
  label: string;
  value: string;
  first?: boolean;
  /** For the one figure worth standing out (the quote). */
  strong?: boolean;
}) {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={[styles.reviewRow, !first && styles.reviewDivider]}>
      <Text style={styles.reviewLabel}>{label}</Text>
      <Text
        style={[
          styles.reviewValue,
          strong && styles.reviewValueStrong,
          !value && styles.reviewValueEmpty,
        ]}
      >
        {value || 'Not provided'}
      </Text>
    </View>
  );
}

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
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.section}>
      <View style={styles.reviewHead}>
        <Text style={styles.reviewTitle}>{title}</Text>
        <Pressable
          onPress={onEdit}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`Edit ${title.toLowerCase()}`}
        >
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
  onCreated?: (lead: Lead) => void;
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
  const initialValues = useRef(editLead ? valuesOf(editLead) : INITIAL_VALUES).current;

  const [step, setStep] = useState<Step>('details');
  const [existingOpen, setExistingOpen] = useState(false);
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
  // Hot / Warm / Cold: asked first on a new lead, of those who may set it (the server refuses others).
  const askTemperature = !editLead && TEMPERATURE_ROLES.includes(user?.role ?? '');
  // Cold: the basics are enough - segment, contact and (optional) competitor; no lead details or photos.
  const isCold = askTemperature && values.temperature === 'COLD';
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
   * The address the lookup last filled in - so a later lookup never overwrites what the rep typed.
   * When editing it starts as the saved address: asking for the current location replaces that,
   * unless the rep has changed it by hand.
   */
  const filledAddress = useRef(editLead?.location?.trim() ?? '');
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
    'temperature', 'industryType', 'companyName', 'address', 'pincode', 'customerName', 'designationOther',
    'phone', 'alternatePhone', 'email', 'contacts', 'source', 'sourceOther', 'services', 'competitorEnd',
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

  const amountNumber = parseAmount(values.amount);
  const hasErrors = Object.values(errors).some(Boolean);
  const hasLocation = location.status === 'ok';
  const hasLocationRef = useRef(hasLocation);
  hasLocationRef.current = hasLocation;

  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const [hasTriedLocation, setHasTriedLocation] = useState(false);
  const readLocation = useCallback(async (replaceAddress = false) => {
    setHasTriedLocation(true);
    setLocation({ status: 'locating' });
    // Fill in the written address for a spot - unless the rep has typed their own.
    const fillAddress = async (latitude: number, longitude: number, replace: boolean) => {
      setFindingAddress(true);
      const found = await reverseGeocode(latitude, longitude);
      if (!mounted.current) return;
      setFindingAddress(false);
      const current = latest.current.address.trim();
      if (found && (replace || !current || current === filledAddress.current)) {
        const address = found.slice(0, 255);
        filledAddress.current = address;
        latest.current = { ...latest.current, address };
        setValues(prev => ({ ...prev, address }));
        pincodeFromAddress(address);
      }
    };
    // 1) A quick fix (a second or two - one the phone already has, or the first within ~100m), so
    //    the address is there straight away ...
    let quick: { latitude: number; longitude: number; accuracy?: number | null };
    try {
      quick = await getQuickLocation();
    } catch {
      // Permission refused, location switched off, or no fix indoors: the rep types the address instead.
      if (!mounted.current) return;
      setLocation({ status: 'failed' });
      return;
    }
    if (!mounted.current) return;
    setLocation({ status: 'ok', latitude: quick.latitude, longitude: quick.longitude, accuracy: quick.accuracy ?? null });
    setErrors(prev => (prev.address ? { ...prev, address: undefined } : prev));
    await fillAddress(quick.latitude, quick.longitude, replaceAddress);
    if (!mounted.current) return;

    // 2) ... then, quietly, the precise fix (as before: up to ~15s, within 25m) for the lead's saved
    //    spot. The address is looked up again only when the spot moved noticeably and the rep has
    //    not changed the address meanwhile.
    if ((quick.accuracy ?? Infinity) <= PRECISE_ENOUGH_M) return;
    try {
      const fine = await getCurrentLocation();
      if (!mounted.current) return;
      if ((fine.accuracy ?? Infinity) >= (quick.accuracy ?? Infinity)) return;
      setLocation({ status: 'ok', latitude: fine.latitude, longitude: fine.longitude, accuracy: fine.accuracy ?? null });
      const current = latest.current.address.trim();
      if (metersBetween(quick, fine) > READDRESS_AFTER_M && current === filledAddress.current) {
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

  // A new lead opens with the industry type and lead source picked last time (still changeable).
  useEffect(() => {
    if (editing) return;
    let cancelled = false;
    loadLastChoices(scope).then(last => {
      if (cancelled) return;
      const industryType = isActiveIndustry(last.industryType) ? last.industryType : null;
      // The source used last time, if it is Cold call, Referral or Telecall (Other needs typing again).
      const lastSource = sourceChoice(last.commercialSource);
      const source = lastSource && lastSource !== 'other' && SOURCE_OPTIONS.some(o => o.value === lastSource) ? lastSource : null;
      setValues(prev => {
        const next = {
          ...prev,
          industryType: prev.industryType ?? (industryType as IndustryType | null),
          source: prev.source ?? (source as LeadSource | null),
        };
        latest.current = next;
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [editing, scope]);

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
    if (key === 'address') pincodeFromAddress(String(value));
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

  /** Checks a field as the user leaves it: the error appears right there, not only on Next. */
  function checkField(key: keyof CommercialLeadFormValues) {
    const message = validateCommercialLead(
      latest.current,
      hasLocationRef.current,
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
    const found = validateCommercialLead(values, hasPlace, {
      askTemperature,
      basic: isCold,
      competitorName: competitor.name,
      competitorEnd: competitor.contractEnd,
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
    if (location.status === 'locating') {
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
      latitude: location.status === 'ok' ? location.latitude : null,
      longitude: location.status === 'ok' ? location.longitude : null,
      location: values.address.trim(),
      // A Cold lead is not asked its source; the server needs one, so it is saved as "other".
      source: isCold ? 'other' : (sourceToSave(values.source as string, leadSources.sources) as LeadSource),
      // Referred By is asked only for a referral.
      referenceBy: !isCold && values.source === 'referral' ? values.referenceBy.trim() : '',
      servicesRequested: isCold ? [] : (values.services as CommercialService[]),
      // The approximate quote is no longer asked (as on the web): a new lead saves 0, an edit keeps its own.
      amount: editing && Number.isFinite(amountNumber) && amountNumber >= 0 ? amountNumber : 0,
      pincode: values.pincode.trim(),
      // The remarks, with a typed "Other" source and any extra contacts (the server has no fields for them).
      notes: composeRemarks(
        isCold ? '' : values.notes,
        !isCold && values.source === 'other' ? values.sourceOther : '',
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
      competitorName: competitor.name.trim(),
      competitorAmount: competitor.amount ? Number(competitor.amount) : null,
      competitorContractEnd: competitor.contractEnd,
      competitorNotes: competitor.notes.trim(),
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
        navigation.goBack();
        return;
      }
      const saved = await addLead(input, isCold ? [] : photos);
      saveLastChoices(scope, { industryType: input.industryType ?? undefined, commercialSource: input.source ?? undefined }).catch(() => {});
      // Hot / Warm / Cold is set by its own request once the lead exists on the server.
      if (askTemperature && values.temperature) {
        const label = TEMPERATURE_LABEL[values.temperature];
        if (saved.pendingSync) {
          showNotice(`Saved on this phone - mark it ${label} on the lead once it is sent`, 'warning');
        } else {
          await setLeadTemperature(saved.id, values.temperature).catch(() =>
            showNotice(`Lead saved, but ${label} did not go through - mark it on the lead`, 'warning'),
          );
        }
      }
      if (onCreated) {
        onCreated(saved);
        return;
      }
      navigation.replace('CrmLeadSaved', { leadId: saved.id });
    } catch (err) {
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
  const addressStatus =
    location.status === 'locating'
      ? 'Reading your location...'
      : findingAddress
      ? 'Finding the address for your location...'
      : location.status === 'failed'
      ? hasTriedLocation
        ? 'Could not read your location - type the address, or tap Refresh.'
        : undefined
      : undefined;

  // Industry Type "Residential": the residential lead details carry on below the Segment card, on
  // this same page (no Residential / Commercial tabs). Picking another type brings the commercial
  // details back as they were. Hot / Warm / Cold stays on top and is set once the lead is saved.
  // Hot / Warm / Cold, first on the page - for a commercial and a residential lead alike.
  const temperatureCard = askTemperature ? (
    <View style={styles.tempWrap} ref={anchor('temperature')} collapsable={false}>
      <View style={styles.tempRow} accessibilityRole="radiogroup">
        {TEMPERATURES.map(t => {
          const on = values.temperature === t;
          const look = TEMP_LOOK[t];
          return (
            <Pressable
              key={t}
              onPress={() => setField('temperature', t)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={TEMPERATURE_LABEL[t]}
              testID={`commercial-temp-${t}`}
              style={({ pressed }) => [styles.tempPill, on && styles.tempPillOn, on && { shadowColor: look.to }, pressed && styles.chipPressed]}
            >
              {on && <GradientFill from={look.from} to={look.to} />}
              <View style={[styles.tempIcon, on ? styles.tempIconOn : { backgroundColor: `${look.to}1A` }]}>
                <look.Icon size={15} color={on ? '#FFFFFF' : look.to} />
              </View>
              <Text style={[styles.tempPillText, on && styles.tempPillTextOn]}>{TEMPERATURE_LABEL[t]}</Text>
            </Pressable>
          );
        })}
      </View>
      {!!errors.temperature && <Text style={styles.fieldError}>{errors.temperature}</Text>}
    </View>
  ) : null;

  /** A residential lead is saved by its own form: then its Hot / Warm / Cold, then where to go. */
  async function residentialSaved(leadId: string, note?: string) {
    if (askTemperature && values.temperature) {
      const label = TEMPERATURE_LABEL[values.temperature];
      await setLeadTemperature(leadId, values.temperature).catch(() =>
        showNotice(`Lead saved, but ${label} did not go through - mark it on the lead`, 'warning'),
      );
    }
    // The Lead Management app has no "Saved" screen: it opens the new lead instead.
    if (onCreated) navigation.replace('CrmLeadDetail', { leadId });
    else navigation.replace('CrmLeadSaved', { leadId, note });
  }

  /** Before the residential form saves: Hot / Warm / Cold must be picked (when it is asked). */
  function residentialCheck() {
    if (!askTemperature || values.temperature) return true;
    setErrors(prev => ({ ...prev, temperature: 'Select Hot, Warm or Cold.' }));
    return false;
  }

  if (isResidential) {
    return (
      <CrmNewLeadScreen
        beforeSave={residentialCheck}
        onSaved={residentialSaved}
        header={
          <>
          {temperatureCard}
          <View style={styles.section}>
            <SectionHeader icon={<BriefcaseIcon size={20} color={theme.primary} />} title="Business" />
            <SelectField
              inline
              label="Segment *"
              sheetTitle="Segment"
              icon={<TagIcon size={18} color={theme.textMuted} />}
              placeholder="Select segment"
              options={industryChoices}
              value={values.industryType}
              onChange={value => setField('industryType', value)}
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
        title={editing ? 'Edit Lead' : 'New Lead'}
        subtitle={
          reviewing
            ? 'Check the details, then save'
            : editing
            ? 'Change what you need, then save'
            : undefined
        }
        icon={reviewing ? 'back' : 'close'}
        onBack={() => (reviewing ? setStep('details') : navigation.goBack())}
        action={
          onOpenExisting && !editing && !reviewing
            ? { label: 'Existing lead', icon: <SearchIcon size={16} color={theme.primary} />, onPress: () => setExistingOpen(true) }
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
            <Text style={styles.reviewIntro}>
              Please check every detail below. Tap Edit to change anything, then Save Lead.
            </Text>

            {askTemperature && (
              <ReviewSection title="HOT / WARM / COLD" onEdit={() => editSection('temperature')}>
                <ReviewRow first label="Lead is" value={values.temperature ? TEMPERATURE_LABEL[values.temperature] : ''} />
              </ReviewSection>
            )}

            <ReviewSection title="BUSINESS" onEdit={() => editSection('secBusiness')}>
              <ReviewRow
                first
                label="Segment"
                value={industryLabel(values.industryType)}
              />
              <ReviewRow label="Company / Business Name" value={values.companyName.trim()} />
              <ReviewRow label="Address" value={values.address.trim()} />
              <ReviewRow label="Pincode" value={values.pincode.trim()} />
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

            {(!isCold || (!!assign && !editing) || askLeadDate) && (
            <ReviewSection title="LEAD DETAILS" onEdit={() => editSection('secLeadDetails')}>
              {!isCold && (
                <>
                  <ReviewRow
                    first
                    label="Source of Lead"
                    value={
                      values.source === 'other'
                        ? `Other - ${values.sourceOther.trim()}`
                        : optionLabel(sourceOptions, values.source as LeadSource)
                    }
                  />
                  {values.source === 'referral' && <ReviewRow label="Referred By" value={values.referenceBy.trim()} />}
                  <ReviewRow
                    label="Service Requested"
                    value={servicesLabel(values.services as CommercialService[])}
                  />
                </>
              )}
              {!!assign && !editing && <ReviewRow first={isCold} label="Assigned To" value={assignLabel} />}
              {askLeadDate && (
                <ReviewRow
                  first={isCold && !(assign && !editing)}
                  label="Lead Date"
                  value={`${fmtDateShort(leadDate)}${leadDate === today ? ' (today)' : ''}`}
                />
              )}
              {!isCold && <ReviewRow label="Remarks" value={values.notes.trim()} />}
            </ReviewSection>
            )}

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

            {!isCold && (
            <ReviewSection
              title={`PHOTOS (${savedCount + photos.length} of ${MAX_LEAD_PHOTOS})`}
              onEdit={() => editSection('secPhotos')}
            >
              {editing && (
                <ReviewRow
                  first
                  label="Saved photos"
                  value={
                    removedPhotoIds.length > 0
                      ? `${savedCount} kept, ${removedPhotoIds.length} to be removed`
                      : `${savedCount} kept`
                  }
                />
              )}
              {photos.length > 0 ? (
                <View style={styles.reviewPhotos}>
                  <LocalLeadPhotos photos={photos} />
                </View>
              ) : (
                <ReviewRow first={!editing} label={editing ? 'New photos' : 'Photos'} value="" />
              )}
            </ReviewSection>
            )}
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

            {temperatureCard}

            <View style={styles.section} ref={anchor('secBusiness')} collapsable={false}>
              <SectionHeader
                icon={<BriefcaseIcon size={20} color={theme.primary} />}
                title="Business"
              />
              <View ref={anchor('industryType')} collapsable={false}>
              <SelectField
                inline
                label="Segment *"
                sheetTitle="Segment"
                icon={<TagIcon size={18} color={theme.textMuted} />}
                placeholder="Select segment"
                options={industryChoices}
                value={values.industryType as IndustryType | null}
                onChange={value => setField('industryType', value)}
                error={errors.industryType}
              />
              </View>
              <View ref={anchor('companyName')} collapsable={false}>
              <CrmTextField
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

              <View style={styles.addressWrap}>
                <View ref={anchor('address')} collapsable={false}>
                <CrmTextField
                  label={hasLocation ? 'Address' : 'Address *'}
                  placeholder={location.status === 'locating' || findingAddress ? 'Reading your location...' : 'Building, area, city'}
                  hint={addressStatus}
                  value={values.address}
                  onChangeText={text => setField('address', text)}
                  onBlur={() => checkField('address')}
                  error={errors.address}
                  icon={<PinIcon size={18} color={theme.textMuted} />}
                  maxLength={255}
                  multiline
                  testID="commercial-address"
                  accessory={
                    <View style={styles.addressIcons}>
                      <Pressable
                        onPress={() => readLocation(true)}
                        disabled={location.status === 'locating' || findingAddress}
                        hitSlop={6}
                        accessibilityRole="button"
                        accessibilityLabel="Use my current location"
                        style={({ pressed }) => [styles.addressIcon, styles.addressIconLocate, pressed && styles.addressIconPressed]}
                        testID="commercial-location-retry"
                      >
                        {location.status === 'locating' || findingAddress ? (
                          <ActivityIndicator size="small" color={theme.primary} />
                        ) : (
                          <LocateIcon size={17} color={theme.primary} />
                        )}
                      </Pressable>
                      {!!values.address && (
                        <Pressable
                          onPress={() => setField('address', '')}
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel="Clear the address"
                          style={({ pressed }) => [styles.addressIcon, styles.addressIconClear, pressed && styles.addressIconPressed]}
                          testID="commercial-address-clear"
                        >
                          <CloseIcon size={14} color={theme.textSecondary} />
                        </Pressable>
                      )}
                    </View>
                  }
                />
                </View>
              </View>
              <View ref={anchor('pincode')} collapsable={false}>
              <CrmTextField
                label="Pincode *"
                placeholder="6-digit pincode"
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
            </View>

            <View style={styles.section} ref={anchor('secContact')} collapsable={false}>
              <SectionHeader
                icon={<PhoneIcon size={20} color={theme.success} />}
                title="Contact"
              />
              <View ref={anchor('customerName')} collapsable={false}>
              <CrmTextField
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
                ref={emailRef}
                label="Email"
                placeholder="name@company.com (optional)"
                value={values.email}
                onChangeText={text => setField('email', text)}
                onBlur={() => checkField('email')}
                error={errors.email}
                icon={<EmailIcon size={18} color={theme.textMuted} />}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                returnKeyType="done"
                testID="commercial-email"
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

            {/* Cold: no lead details - only who gets it / the lead date, for the managers who choose those. */}
            {(!isCold || (!!assign && !editing) || askLeadDate) && (
            <View style={styles.section} ref={anchor('secLeadDetails')} collapsable={false}>
              <SectionHeader
                icon={<RupeeIcon size={20} color={theme.accent} />}
                title="Lead Details"
              />
              {!!assign && !editing && (
                <SelectField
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
              {!isCold && (
              <>
              <View ref={anchor('source')} collapsable={false}>
              <SelectField
                inline
                label="Source of Lead *"
                sheetTitle="Source of Lead"
                icon={<ExternalLinkIcon size={18} color={theme.textMuted} />}
                placeholder="Select source of lead"
                options={sourceOptions}
                value={values.source as LeadSource | null}
                onChange={value => setField('source', value)}
                error={errors.source}
              />
              </View>
              {values.source === 'other' && (
                <View ref={anchor('sourceOther')} collapsable={false}>
                <CrmTextField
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

              <View ref={anchor('services')} collapsable={false}>
                <Text style={styles.fieldLabel}>Service Requested *</Text>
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

              <CrmTextField
                label="Remarks"
                icon={<DocumentIcon size={18} color={theme.textMuted} />}
                placeholder="e.g. Interested in an annual pest control contract"
                value={values.notes}
                onChangeText={text => setField('notes', text)}
                multiline
                testID="commercial-notes"
              />
              </>
              )}
            </View>
            )}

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

            {!isCold && (
            <View style={styles.section} ref={anchor('secPhotos')} collapsable={false}>
              <SectionHeader
                icon={<CameraIcon size={20} color={theme.warning} />}
                title="Photos"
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
                <LeadPhotoPicker
                  photos={photos}
                  max={MAX_LEAD_PHOTOS - savedCount}
                  onChange={next => {
                    setPhotoProblem(null);
                    setPhotos(next);
                  }}
                  onProblem={setPhotoProblem}
                />
              )}
            </View>
            )}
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
              label={editing ? 'Save Changes' : 'Save Lead'}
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
    </CrmScreen>
  );
}
