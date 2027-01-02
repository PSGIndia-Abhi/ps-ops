import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { AppDialog, appAlert } from '../AppDialog';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { CalendarIcon, CloseIcon, DocumentIcon, PhoneIcon, PinIcon, PlusIcon } from '../../components/icons';
import { fmtDateShort, todayStr } from '../../tasks/format';
import { DateSheet } from '../../tasks/ui/sheets';
import { CheckIcon } from '../../crm/ui/crmIcons';
import { formatINR } from '../../crm/format';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner, } from '../../crm/ui/CrmScreen';
import { CrmTextField } from '../../crm/ui/CrmTextField';
import { areaOf, areasFor, siteArea } from '../../crm/validation';
import { calculatePrice, loadPricingMaster, type CalcInput, type CalcResult, type PricingMaster, type ServiceRate } from '../../crm/pricing';
import { SegmentedControl } from '../../crm/ui/SegmentedControl';
import { SelectField } from '../../crm/ui/SelectField';
import { radii, spacing, typography } from '../../theme';
import { useAuth } from '../../auth/AuthContext';
import * as api from '../api';
import type { LeadStackParamList } from '../navigation';
import * as quote from '../quotation';
import { PriceTableEditor, priceTableForSave, priceTableFromContent, priceTableTotal, type PriceTable } from '../PriceTableEditor';
import { QuotationPdfDialog, SendQuotationDialog } from '../QuotationDialogs';
import { isDailyPlan, isOtherPlan, planVisits, planVisitsOn, servicePrice, startPlanFor, type Billing, type ContractType, type MasterPlan, type MasterService, type QuoteMaster, type SavedQuotationContent, type TreatmentRow } from '../quotation';
import { isConvertedStage } from '../stage';
import { clearQuoteDraft, loadQuoteDraft, quoteDraftKey, saveQuoteDraft, type QuoteDraft } from '../quoteDraft';
import { errorMessage, FieldRow, LeadButton, LeadScreen, LeadTopBar, PickField, useLoad, useMe } from '../ui';
import { BuilderSkeleton } from '../skeletons';
import { BrandLoaderOverlay } from '../../components/BrandLoader';

/**
 * Build a quotation from the quotation master - the phone version of the web's Create Quotation.
 * One page of numbered sections (customer, services, specific request, price, discount, details) with the
 * total and the Preview / Save buttons pinned to the bottom. The server draws the PDF and
 * checks everything again.
 */

type Nav = NativeStackNavigationProp<LeadStackParamList>;
/**
 * visits: the Frequency - services in the plan's period. rate: one service's price (from the master,
 * can be changed here). price = visits x rate, and can still be typed over.
 */
type Pick = {
  planId: string;
  visits: string;
  /** The Frequency came from the plan (not typed): a Daily one follows a new quotation date's month. */
  visitsAuto?: boolean;
  rate: string;
  price: string;
  /** The "Other" plan: the plan as typed, printed on the quotation in place of "Other". */
  planText?: string;
  rows: TreatmentRow[];
  open: boolean;
};

const hasRate = (rate: string) => rate !== '' && Number(rate) >= 0;
/** visits x rate; with no rate, the older price chart's price for the plan. */
function priceFor(service: MasterService, plan: MasterPlan | undefined | null, visits: string | number, rate: string): number | undefined {
  if (hasRate(rate)) return Math.round(Number(rate) * (Number(visits) || 0) * 100) / 100;
  return servicePrice({ ...service, servicePrice: null }, plan, visits);
}

/**
 * A picked service set up for the Pricing Master (the same rules as the web): termite on a one-time
 * plan; any other priced service on its plan from the Price Table, its Frequency that plan's visits.
 * No rate or price until the calculator has worked them out.
 */
function fitPricedPick(pick: Pick, rate: ServiceRate | undefined, plans: MasterPlan[]): Pick {
  if (!rate) return pick;
  const own = rate.isTermite ? undefined : plans.find((p) => p.id === rate.planId);
  const fits = plans.filter((p) => p.billing === (rate.isTermite ? 'ONE_TIME' : 'MONTHLY'));
  const plan = own || fits.find((p) => rate.isTermite || Number(p.visits_per_month) > 0) || fits[0];
  if (!plan) return pick;
  const visits = rate.isTermite ? '1' : String(Number(plan.visits_per_month) || 1);
  return { ...pick, planId: plan.id, visits, visitsAuto: false, rate: '', price: '', rows: pick.rows.map((r) => ({ ...r, frequency: plan.name })) };
}

/**
 * What the Pricing Master prices are worked out from; areas: sq ft per service id, as typed;
 * siteType: the site type whose Price Table is used ('' = the first).
 */
type CalcIn = { technicians: string; infestation: string; areas: Record<string, string>; siteType: string };
const NO_CALC: CalcIn = { technicians: '', infestation: '', areas: {}, siteType: '' };

/** The Specific request box on the quotation (hidden for now - set true to bring it back). */
const SHOW_SPECIFIC_REQUEST = false;

const BLANK_ROW: TreatmentRow = { defense_area: '', material_used: '', treatment_area: '', frequency: '' };
const ROW_KEYS: (keyof TreatmentRow)[] = ['defense_area', 'material_used', 'treatment_area', 'frequency'];
const PER: Record<Billing, string> = { MONTHLY: '/ month', YEARLY: '/ year', ONE_TIME: 'one-time' };
const MAIN_WORD: Record<Billing, string> = { MONTHLY: 'monthly', YEARLY: 'yearly (AMC)', ONE_TIME: 'one-time' };
const PER_UNIT: Record<Billing, string> = { MONTHLY: 'month', YEARLY: 'year', ONE_TIME: '' };
// The contract period printed for a one-time / fixed service when no other text is typed.
const ONE_TIME_TEXT = 'One-time Service';

const joinNames = (names: string[]) => (names.length <= 1 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const defaultSubject = (names: string[], customer: string) =>
  `Proposal, recommendation and treatment method for ${joinNames(names) || 'pest control'} at your ${customer ? `${customer} ` : ''}premises.`;
const digits = (v: string) => v.replace(/[^\d.]/g, '');

export function LeadQuoteBuilderScreen() {
  const navigation = useNavigation<Nav>();
  const { leadId, name, fromId, mode, mustQuote } = useRoute<RouteProp<LeadStackParamList, 'LeadQuoteBuild'>>().params;
  const { styles, theme } = useCrmStyles(factory);
  const { session } = useAuth();
  const scope = session?.userId ?? 'anon';
  const draftKey = quoteDraftKey(leadId, fromId, mode);
  // Edit: saves a new quotation that replaces this one. Revise (mode 'duplicate'): a new, revised one from its details.
  const editing = !!fromId && mode === 'edit';
  const title = editing ? 'Edit quotation' : fromId ? 'Revise quotation' : 'New quotation';

  const loader = useCallback(async () => {
    const [master, lead, saved, draft, pricing] = await Promise.all([
      quote.getQuoteMaster(),
      api.getLead(leadId),
      fromId ? quote.getQuotationContent(leadId, fromId) : Promise.resolve(null),
      loadQuoteDraft(scope, draftKey),
      // Without it (an older server) every price is typed as before.
      loadPricingMaster().catch(() => null),
    ]);
    return { master, lead, saved, draft, pricing };
  }, [leadId, fromId, scope, draftKey]);
  const { data, loading, error, reload } = useLoad(loader, fromId ? 'Could not load the quotation.' : 'Could not load the quotation master.');
  // Just made Hot / Warm (new lead, or a nearer closing date): the quotation must be saved before this
  // screen is left - back, the top bar's close or a swipe only shows why. Closing the app is not
  // stopped. When the form could not load at all, they may leave (nothing to make it with).
  const quoted = useRef(false);
  const loaded = useRef(false);
  loaded.current = !!data;
  useEffect(() => {
    if (!mustQuote) return undefined;
    return navigation.addListener('beforeRemove', (e) => {
      if (quoted.current || !loaded.current) return;
      e.preventDefault();
      appAlert(
        'Make the quotation first',
        `This lead is ${mustQuote === 'HOT' ? 'Hot' : 'Warm'} now, so its quotation has to be made and saved before you leave this screen.`,
        [{ text: 'Continue quotation' }],
        { tone: 'primary', Icon: DocumentIcon, chip: data?.lead.companyName || name },
      );
    });
  }, [mustQuote, navigation, data, name]);
  // An unfinished quotation was found: ask Continue / Start over before the form opens.
  const [choice, setChoice] = useState<'' | 'continue' | 'fresh'>('');
  const askDraft = !!data?.draft && !choice;

  if ((loading && !data) || askDraft) {
    return (
      <LeadScreen edges={['top', 'bottom']}>
        <LeadTopBar title={title} onBack={() => navigation.goBack()} icon="close" />
        <View style={styles.body}>
          <BuilderSkeleton />
        </View>
        {askDraft && data?.draft && (
          <AppDialog
            title={editing ? 'Continue your unfinished edit?' : 'Continue your unfinished quotation?'}
            chip={data.lead.companyName || name}
            message={draftSummary(data.draft, data.master)}
            Icon={DocumentIcon}
            buttons={[
              {
                text: 'Start over',
                style: 'cancel',
                onPress: () => {
                  clearQuoteDraft(scope, draftKey);
                  setChoice('fresh');
                },
              },
              { text: 'Continue', onPress: () => setChoice('continue') },
            ]}
            // Back or a tap outside leaves the screen and keeps the draft - it is never lost by accident.
            onClose={() => navigation.goBack()}
          />
        )}
      </LeadScreen>
    );
  }
  if (!data) {
    return (
      <LeadScreen edges={['top', 'bottom']}>
        <LeadTopBar title={title} onBack={() => navigation.goBack()} icon="close" />
        <View style={styles.body}>
          <CrmErrorBanner message={error} onRetry={reload} />
        </View>
      </LeadScreen>
    );
  }
  const leadName = data.lead.companyName || name;
  const restored = choice === 'continue' && data.draft ? data.draft : null;
  const start = restored
    ? startFromDraft(restored, data.master)
    : data.saved
    ? startFromSaved(data.saved, data.master)
    : blankStart(data.master, { name: leadName, address: data.lead.address || '', phone: data.lead.phone || '' }, data.lead, data.pricing);
  return (
    <Builder
      leadId={leadId}
      master={data.master}
      title={title}
      start={start}
      restored={!!restored}
      draft={{ scope, key: draftKey }}
      from={fromId ? { id: fromId, editing } : null}
      customerLead={isConvertedStage(data.lead.stage)}
      pricing={data.pricing}
      theme={theme}
      onQuoted={() => {
        quoted.current = true;
      }}
    />
  );
}

/**
 * A service as it starts on the quotation: its treatment rows from the master, on the plan named like
 * those rows' frequency (else the first monthly plan). The Frequency comes from that plan (Daily: the
 * days in the quotation date's month), else 0 to be typed; the price is Frequency x Rate.
 */
function startPick(service: MasterService, plans: QuoteMaster['plans'], quotationDate?: string): Pick {
  const plan = startPlanFor(service, plans);
  const filled = planVisitsOn(plan, quotationDate);
  const visits = filled === null ? 0 : filled;
  const rate = service.servicePrice !== null ? String(service.servicePrice) : '';
  const price = hasRate(rate) ? priceFor(service, plan, visits, rate) ?? 0 : 0;
  const frequency = plan?.name || '';
  return {
    planId: plan?.id || '',
    visits: String(visits),
    visitsAuto: filled !== null,
    rate,
    price: String(price),
    rows: service.treatments.length ? service.treatments.map((t) => ({ ...t, frequency: frequency || t.frequency })) : [{ ...BLANK_ROW, frequency }],
    open: false,
  };
}

/** What the form starts with - a blank quotation (the lead's services ticked) or a saved one's details. */
type Start = {
  customer: { name: string; address: string; phone: string };
  order: string[];
  picks: Record<string, Pick>;
  mode: 'PER_SERVICE' | 'PACKAGE';
  pkg: { amount: string; billing: Billing; planLabel: string; description: string };
  table: PriceTable | null;
  perOutlet: boolean;
  subject: string;
  /** The customer's specific request (optional), printed above the services. */
  specificRequest: string;
  /** The title printed on the quotation. */
  proposalType: quote.ProposalType;
  /** The package amount / billing were typed by hand (else they follow the services picked). */
  pkgEdited: boolean;
  billingEdited: boolean;
  validDays: string;
  contractMonths: string;
  oneTimeService: boolean;
  contractPeriodText: string;
  revised: boolean;
  /** The date printed at the top of the PDF, 'YYYY-MM-DD' ('' = not saved on an older quotation). */
  quotationDate: string;
  discount: string;
  /** Services on the saved quotation that are no longer in the master. */
  missing: string[];
  /** One-time or AMC, already chosen (a saved quotation opened again). */
  contractType: ContractType | null;
  calcIn: CalcIn;
};

function blankStart(
  master: QuoteMaster,
  customer: Start['customer'],
  lead: { services: string[]; serviceAreas?: Record<string, number>; manpower?: number | null; infestation?: string; siteType?: string },
  pricing: PricingMaster | null,
): Start {
  const asked = lead.services;
  const services = master.services.filter((s) => asked.includes(s.id));
  return {
    customer,
    order: asked.filter((id) => master.services.some((s) => s.id === id)),
    picks: Object.fromEntries(services.map((s) => [s.id, fitPricedPick(startPick(s, master.plans, todayStr()), pricing?.rates[s.id], master.plans)])),
    // A new quotation starts as one package price: the total of the picked services' prices (as on the web).
    mode: 'PACKAGE',
    pkg: { amount: '', billing: 'MONTHLY', planLabel: '', description: '' },
    table: null,
    perOutlet: false,
    subject: '',
    specificRequest: '',
    proposalType: 'PEST',
    pkgEdited: false,
    billingEdited: false,
    validDays: '30',
    contractMonths: '12',
    oneTimeService: false,
    contractPeriodText: ONE_TIME_TEXT,
    revised: false,
    quotationDate: todayStr(),
    discount: '',
    missing: [],
    contractType: null,
    // The lead form's sq ft, manpower and infestation.
    calcIn: {
      technicians: Number(lead.manpower) > 0 ? String(lead.manpower) : '',
      infestation: lead.infestation || '',
      areas: Object.fromEntries(Object.entries(lead.serviceAreas ?? {}).map(([id, area]) => [id, String(area)])),
      siteType: lead.siteType || '',
    },
  };
}

const sameText = (a?: string, b?: string) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/**
 * A saved quotation's details as the form's start (the same as the web builder): services and plans
 * are matched to the master by name; one no longer in the master goes to `missing`.
 */
function startFromSaved(content: SavedQuotationContent, master: QuoteMaster): Start {
  const picks: Record<string, Pick> = {};
  const order: string[] = [];
  const missing: string[] = [];
  for (const s of content.services || []) {
    const service = master.services.find((x) => sameText(x.name, s.name));
    if (!service || picks[service.id]) {
      if (!service) missing.push(s.name);
      continue;
    }
    const named = master.plans.find((p) => sameText(p.name, s.plan) && p.billing === s.billing) || master.plans.find((p) => sameText(p.name, s.plan));
    // A plan typed on "Other" (no plan of that name): back on the Other plan, with its text.
    const other = !named && s.plan ? master.plans.find((p) => isOtherPlan(p) && p.billing === s.billing) || master.plans.find((p) => isOtherPlan(p)) : undefined;
    const plan = named || other;
    // Saved before the frequency was kept: the plan's own. A package quotation saved no price per
    // service: it is worked out again from the master.
    const visits = s.visits ? Number(s.visits) : planVisits(plan);
    const again = servicePrice(service, plan, visits);
    picks[service.id] = {
      planId: plan?.id || '',
      visits: String(visits),
      // the rate this quotation used, else today's from the master
      rate: s.unitPrice !== undefined && s.unitPrice !== null ? String(s.unitPrice) : service.servicePrice !== null ? String(service.servicePrice) : '',
      price: s.price !== null && s.price !== undefined ? String(s.price) : other && s.unitPrice ? String(Math.round(s.unitPrice * visits * 100) / 100) : again !== undefined ? String(again) : '',
      ...(other ? { planText: s.plan } : {}),
      rows: (s.rows || []).map((r) => ({ defense_area: r.defense_area || '', material_used: r.material_used || '', treatment_area: r.treatment_area || '', frequency: r.frequency || '' })),
      open: false,
    };
    order.push(service.id);
  }
  // The areas it was priced from (matched by id, else by the service's name).
  const areas: Record<string, string> = {};
  for (const l of content.calculator?.lines || []) {
    const id = master.services.find((x) => x.id === String(l.service_id) || (!!l.name && sameText(x.name, l.name)))?.id;
    if (id) areas[id] = String(l.area || '');
  }
  const p = (content.pricing || { mode: 'PER_SERVICE' }) as Partial<{ mode: string; amount: number; billing: Billing; planLabel: string; description: string }>;
  const c = content.customer || { name: '', address: '', phone: '', attention: '' };
  return {
    customer: { name: c.name || '', address: c.address || '', phone: c.phone || '' },
    order,
    picks,
    mode: p.mode === 'PACKAGE' ? 'PACKAGE' : 'PER_SERVICE',
    pkg: {
      amount: p.amount ? String(p.amount) : '',
      billing: p.billing || 'MONTHLY',
      planLabel: p.planLabel || '',
      // The server's default wording ("services 1 to N") is left out so it follows the services picked now.
      description: /^Pest management services .* as per scope above$/.test(p.description || '') ? '' : p.description || '',
    },
    table: priceTableFromContent(content.priceTable),
    perOutlet: !!content.perOutlet,
    subject: content.subject || '',
    specificRequest: content.specificRequest || '',
    proposalType: content.proposalType === 'GENERAL' ? 'GENERAL' : 'PEST',
    // A saved quotation keeps its own package amount only when it was typed in by hand (it differs
    // from its services' total); otherwise it follows the services, so a price changed on Revise /
    // Edit changes the package amount too. Billing is kept.
    pkgEdited: Math.abs((Number(p.amount) || 0) - order.reduce((n, id) => n + (Number(picks[id]?.price) || 0), 0)) > 0.005,
    billingEdited: true,
    validDays: String(content.validDays || 30),
    contractMonths: String(content.contractMonths || 12),
    oneTimeService: !!content.oneTimeService,
    contractPeriodText: content.contractPeriodText || ONE_TIME_TEXT,
    revised: !!content.revised,
    quotationDate: content.quotationDate || '',
    discount: content.totals?.discount ? String(content.totals.discount) : '',
    missing,
    contractType: content.contractType === 'AMC' || content.contractType === 'ONE_TIME' ? content.contractType : null,
    calcIn: {
      technicians: content.calculator?.technicians ? String(content.calculator.technicians) : '',
      infestation: content.calculator?.infestation || '',
      areas,
      siteType: content.calculator?.site_type || '',
    },
  };
}

/** A saved draft as the form's start. Services since taken out of the master are dropped. */
function startFromDraft(d: QuoteDraft, master: QuoteMaster): Start {
  const known = new Set(master.services.map((s) => s.id));
  const order = (d.order || []).filter((id) => known.has(id) && d.picks?.[id]);
  return {
    customer: d.customer,
    order,
    picks: Object.fromEntries(
      order.map((id) => {
        const p = d.picks[id];
        const plan = master.plans.find((x) => x.id === p.planId);
        const service = master.services.find((x) => x.id === id);
        const rate = p.rate ?? (service?.servicePrice != null ? String(service.servicePrice) : '');
        return [id, { ...p, visits: p.visits ?? String(planVisits(plan)), rate, open: false }];
      }),
    ),
    mode: d.mode,
    pkg: d.pkg,
    table: d.table,
    perOutlet: d.perOutlet,
    subject: d.subjectEdited ? d.subject : '',
    specificRequest: d.specificRequest ?? '',
    proposalType: d.proposalType === 'GENERAL' ? 'GENERAL' : 'PEST',
    pkgEdited: d.pkgEdited ?? true,
    billingEdited: d.billingEdited ?? true,
    validDays: d.validDays,
    contractMonths: d.contractMonths,
    oneTimeService: d.oneTimeService,
    contractPeriodText: d.contractPeriodText,
    revised: d.revised,
    quotationDate: d.quotationDate,
    discount: d.discount,
    missing: [],
    contractType: null,
    calcIn: d.calcIn ? { ...NO_CALC, ...d.calcIn } : NO_CALC,
  };
}

/** The line in the Continue / Start over popup: when it was left, and what it holds. */
function draftSummary(d: QuoteDraft, master: QuoteMaster): string {
  const when = new Date(d.savedAt);
  const day = when.toDateString() === new Date().toDateString() ? 'today' : fmtDateShort([when.getFullYear(), String(when.getMonth() + 1).padStart(2, '0'), String(when.getDate()).padStart(2, '0')].join('-'));
  const h = when.getHours();
  const time = `${h % 12 || 12}:${String(when.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
  const names = (d.order || []).map((id) => master.services.find((s) => s.id === id)?.name).filter(Boolean) as string[];
  const what = names.length ? `${names.length} service${names.length === 1 ? '' : 's'}: ${joinNames(names)}` : 'No services picked yet';
  return `Left ${day} at ${time}. ${what}.\nContinue where you stopped, or start a new one?`;
}

function Builder({
  leadId,
  master,
  title,
  start,
  restored,
  draft,
  from,
  customerLead,
  pricing,
  theme,
  onQuoted,
}: {
  /** Called once the quotation is saved (the screen may then be left). */
  onQuoted?: () => void;
  leadId: string;
  master: QuoteMaster;
  title: string;
  /** Blank, or a saved quotation's details (Edit / Duplicate). */
  start: Start;
  /** The form was brought back from an unfinished draft. */
  restored: boolean;
  /** Where the unfinished quotation is kept on the phone while typing. */
  draft: { scope: string; key: string };
  /** The saved quotation it was opened from; `editing` saves a replacement for it. */
  from: { id: string; editing: boolean } | null;
  /** The lead is already a customer: saving does not move it back to "Quotation sent". */
  customerLead: boolean;
  /** The Pricing Master (null: not on this server, or it could not be read). */
  pricing: PricingMaster | null;
  theme: CrmTheme;
}) {
  const navigation = useNavigation<Nav>();
  const { styles } = useCrmStyles(factory);

  const [customer, setCustomer] = useState(start.customer);
  const [editCustomer, setEditCustomer] = useState(false);
  const [order, setOrder] = useState<string[]>(start.order);
  const [picks, setPicks] = useState<Record<string, Pick>>(start.picks);
  const [mode] = useState<'PER_SERVICE' | 'PACKAGE'>(start.mode); // kept in the draft only
  const [pkg, setPkg] = useState(start.pkg);
  // Optional price table in the client's format; its total row's amount is the package price.
  const [table, setTable] = useState<PriceTable | null>(start.table);
  const [perOutlet, setPerOutlet] = useState(start.perOutlet); // the price is for one outlet
  const [subject, setSubject] = useState(start.subject);
  // A saved quotation keeps its own subject; a new one is written from the services picked.
  const [subjectEdited, setSubjectEdited] = useState(!!start.subject);
  const [specificRequest, setSpecificRequest] = useState(start.specificRequest);
  const [proposalType, setProposalType] = useState<quote.ProposalType>(start.proposalType);
  const [pkgEdited, setPkgEdited] = useState(start.pkgEdited);
  const [billingEdited, setBillingEdited] = useState(start.billingEdited);
  // A sales executive may give at most the discount the sales manager set (rupees; null = no limit). The server checks the same.
  const { persona } = useMe();
  const maxDiscount = persona === 'sales' ? master.maxDiscount : null;
  const [validDays, setValidDays] = useState(start.validDays);
  const [contractMonths, setContractMonths] = useState(start.contractMonths);
  // One-time / fixed number of services: the PDF prints this text as the contract period, not the months.
  const [contractPeriodText, setContractPeriodText] = useState(start.contractPeriodText);
  // An edit or a Revise is always a revised proposal (REVISED QUOTATION on the PDF); a new one never is.
  const revised = !!from;
  // The date printed on the PDF - any date they like. An edit keeps the saved one; new and duplicate start at today.
  const [quotationDate, setQuotationDate] = useState((restored || from?.editing) && start.quotationDate ? start.quotationDate : todayStr());
  const [dateSheet, setDateSheet] = useState(false);
  const [discount, setDiscount] = useState(start.discount);
  const [calcIn, setCalcIn] = useState<CalcIn>(start.calcIn);
  // The Pricing Master's answer, and the inputs it was for.
  const [calc, setCalc] = useState<{ key: string; result: CalcResult | null; error: string }>({ key: '', result: null, error: '' });
  const [rowEdit, setRowEdit] = useState<{ serviceId: string; index: number | null; row: TreatmentRow } | null>(null);
  const [busy, setBusy] = useState<'' | 'preview' | 'send'>('');
  const [problem, setProblem] = useState<string | null>(null);
  // Set once Preview / Save found something missing: the empty Plan, Frequency, Rate and Price fields then show in red.
  const [tried, setTried] = useState(false);
  // Where each numbered section sits, so a problem scrolls to its section (not left for them to find).
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const sectionY = useRef<Record<number, number>>({});
  const onSectionY = useCallback((no: number, y: number) => {
    sectionY.current[no] = y;
  }, []);
  /** Shows a problem and scrolls to the section it is about. */
  const showProblem = (message: string | undefined) => {
    setProblem(message || null);
    if (!message) return;
    const m = message.toLowerCase();
    const no = m.includes('customer name')
      ? 1
      : m.includes('site details') && N.site
      ? N.site
      : m.includes('manpower') && N.manpower
      ? N.manpower
      : m.includes('price table') || m.includes('package amount') || m.includes('total must be') || m.includes('choose "')
      ? N.price
      : m.includes('discount')
      ? N.discount
      : m.includes('subject')
      ? N.proposal
      : N.services; // a service, its plan, price or treatment rows
    const y = sectionY.current[no];
    if (y !== undefined) scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
  };
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [askSend, setAskSend] = useState<quote.QuotationContent | null>(null); // "Save quotation?" open
  // just saved
  const [sent, setSent] = useState<{ id: string; number: string; name: string; fileName: string } | null>(null);

  // ---- keep the unfinished quotation on the phone (a moment after each change), so a call or the
  // app closing loses nothing. An untouched form is not kept; saving the quotation clears it.
  // (the calculator's rates and prices are left out: they are worked out again, and are not something typed)
  const typedPicks = Object.fromEntries(Object.entries(picks).map(([id, p]) => [id, pricing?.rates[id] && !isOtherPlan(master.plans.find((x) => x.id === p.planId)) ? { ...p, rate: '', price: '' } : p]));
  const snapshot = JSON.stringify({ customer, order, picks: typedPicks, mode, pkg, table, perOutlet, subject, subjectEdited, specificRequest, proposalType, pkgEdited, billingEdited, validDays, contractMonths, oneTimeService: pkg.billing === 'ONE_TIME', contractPeriodText, revised, quotationDate, discount, calcIn });
  const firstSnapshot = useRef(snapshot);
  const savedQuote = useRef(false);
  useEffect(() => {
    if (savedQuote.current || snapshot === firstSnapshot.current) return;
    const timer = setTimeout(() => {
      if (savedQuote.current) return;
      saveQuoteDraft(draft.scope, draft.key, { ...(JSON.parse(snapshot) as Omit<QuoteDraft, 'savedAt'>), savedAt: Date.now() });
    }, 600);
    return () => clearTimeout(timer);
  }, [snapshot, draft.scope, draft.key]);

  const serviceById = useMemo(() => new Map(master.services.map((s) => [s.id, s])), [master]);
  const planById = useMemo(() => new Map(master.plans.map((p) => [p.id, p])), [master]);
  const frequencyNames = useMemo(() => master.plans.map((p) => p.name), [master]);
  const pickedNames = order.map((id) => serviceById.get(id)?.name || '').filter(Boolean);
  const shownSubject = subjectEdited ? subject : defaultSubject(pickedNames, customer.name.trim());

  // ---- totals (the same rules as the server). A price table makes it one package price: its total.
  const tableTotal = priceTableTotal(table);
  // Always one package amount (Per service was taken out); an older per-service quotation opens as a package.
  const priceMode = 'PACKAGE' as 'PER_SERVICE' | 'PACKAGE';
  // ---- Pricing Master: the priced services' rate and price come from the server's calculator, from
  // the sq ft, the plan and the infestation - or, with manpower, one monthly price for everything.
  // A service on the "Other" plan is priced by hand (its own boxes), never from the Price Table.
  const rateFor = (id: string) => (isOtherPlan(planById.get(picks[id]?.planId)) ? undefined : pricing?.rates[id]);
  const pricedIds = order.filter((id) => rateFor(id));
  const technicians = Number(calcIn.technicians) || 0;
  // With manpower every service is in its price, also one that is not in the Price Table.
  const manpowerOn = !!pricing?.on && technicians > 0;
  // The numbered sections: with the Pricing Master, Site details and Manpower come before Services.
  const siteOn = !!pricing?.on;
  // Manpower ticked: the box for the number shows (ticked by itself when the lead came with manpower).
  const [manpowerBox, setManpowerBox] = useState<boolean | null>(null);
  const manpowerTicked = manpowerBox ?? technicians > 0;
  // Ticked, the manpower price is the whole price: the site, the rates and the counts are not asked,
  // and there is no price until the number of manpower is typed.
  const manpowerMode = siteOn && manpowerTicked;
  // With manpower ticked Site details is not shown, so the numbers close up.
  const base = !siteOn
    ? { site: 0, manpower: 0, services: 2, request: 3, price: 4, discount: 5, proposal: 6 }
    : manpowerMode
    ? { site: 0, manpower: 2, services: 3, request: 4, price: 5, discount: 6, proposal: 7 }
    : { site: 2, manpower: 3, services: 4, request: 5, price: 6, discount: 7, proposal: 8 };
  // Specific request hidden: the sections after it close up.
  const N = SHOW_SPECIFIC_REQUEST ? base : { ...base, request: 0, price: base.price - 1, discount: base.discount - 1, proposal: base.proposal - 1 };
  const calcIds = manpowerOn ? order : manpowerMode ? [] : pricedIds;
  // The site type priced for: the one picked if the master still has it, else the first.
  const siteTypes = pricing?.siteTypes ?? [];
  const siteType = (siteTypes.find((t) => t.code === calcIn.siteType) ?? siteTypes[0])?.code ?? '';
  const infestLevels = pricing?.infestationLevels ?? [];
  const infestation = infestLevels.some((x) => x.code === calcIn.infestation) ? calcIn.infestation : infestLevels[0]?.code ?? '';
  const calcLines = calcIds.map((id) => ({
    service_id: id,
    area: Number(areaOf(calcIn.areas, id)) || 0,
    // A plan with no number of its own counts as 1 service (the count is not asked).
    visits: Number(picks[id]?.visits) || (siteOn ? 1 : 0),
    billing: planById.get(picks[id]?.planId)?.billing || 'MONTHLY',
  }));
  // The first priced service still missing its area (or visits): no price until it is filled in.
  const calcMissing = manpowerOn ? undefined : calcLines.find((l) => !(l.area > 0) || (!rateFor(l.service_id)?.isTermite && !(l.visits >= 1)));
  const result = calcIds.length ? calc.result : null;
  const manpowerOnly = !!result && result.technicians > 0;
  // Manpower changes the month's bill from the services' sum to manpower x its price.
  const calcAdjust = result ? result.monthly.billing - result.monthly.services_total : 0;
  // The site's area, typed once: every service gets it.
  const setArea = (text: string) => {
    const areas = areasFor(text, order);
    setCalcIn((c) => ({ ...c, areas }));
    // Cleared: no calculated price until a new area is typed.
    if (!siteArea(areas)) setPicks((all) => Object.fromEntries(Object.entries(all).map(([id, p]) => [id, rateFor(id) ? { ...p, rate: '', price: '' } : p])));
  };
  // The picked services' prices added up (each on its plan), and how they are billed (the one billing
  // they share, else monthly) - the package price until it is typed in (as on the web).
  const servicesTotal = manpowerMode && !manpowerOn ? 0 : manpowerOnly ? result.monthly.billing : order.reduce((sum, id) => sum + (Number(picks[id]?.price) || 0), 0) + calcAdjust;
  const servicesBilling: Billing = (() => {
    if (manpowerOnly) return 'MONTHLY';
    const kinds = new Set(order.map((id) => planById.get(picks[id]?.planId)?.billing || 'MONTHLY'));
    return kinds.size === 1 ? ([...kinds][0] as Billing) : 'MONTHLY';
  })();
  // Priced from the Pricing Master: the package amount is the calculated total (locked).
  const pkgAmountText = pkgEdited && !result ? pkg.amount : servicesTotal > 0 ? String(Math.round(servicesTotal * 100) / 100) : '';
  const pkgBilling: Billing = billingEdited ? pkg.billing : servicesBilling;
  // One-time billing = a one-time quotation: the PDF prints the contract period text (One-time Service), not months.
  const oneTimeService = pkgBilling === 'ONE_TIME';
  const pkgAmount = table ? tableTotal : Number(pkgAmountText) || 0;
  const totals = useMemo(() => {
    if (priceMode === 'PACKAGE') {
      const a = pkgAmount;
      return { MONTHLY: pkgBilling === 'MONTHLY' ? a : 0, YEARLY: pkgBilling === 'YEARLY' ? a : 0, ONE_TIME: pkgBilling === 'ONE_TIME' ? a : 0 };
    }
    const t = { MONTHLY: 0, YEARLY: 0, ONE_TIME: 0 };
    if (manpowerOn) return t; // no service has a price of its own
    for (const id of order) {
      const p = picks[id];
      const plan = planById.get(p.planId);
      t[plan?.billing ?? 'MONTHLY'] += Number(p.price) || 0;
    }
    return t;
  }, [priceMode, pkgAmount, pkgBilling, order, picks, planById, manpowerOn]);
  const perText = (b: Billing) => `${PER[b]}${perOutlet ? ' + per outlet' : ''}`;
  const mainBilling: Billing = totals.MONTHLY > 0 ? 'MONTHLY' : totals.YEARLY > 0 ? 'YEARLY' : 'ONE_TIME';
  const mainTotal = totals[mainBilling];
  const discountValue = Number(discount) || 0;
  const overLimit = maxDiscount !== null && discountValue > maxDiscount;
  const finalTotal = Math.max(0, mainTotal - discountValue);
  const otherTotals = (['YEARLY', 'ONE_TIME'] as Billing[]).filter((b) => b !== mainBilling && totals[b] > 0);

  // ---- ask the calculator (a moment after the last change)
  const discountPct = mainTotal > 0 ? Math.round((discountValue / mainTotal) * 10000) / 100 : 0;
  const wantKey =
    calcIds.length && !calcMissing
      ? JSON.stringify({
          technicians,
          infestation: infestation || undefined,
          site_type: siteType || undefined,
          discount_pct: discountPct,
          lines: calcLines,
        } satisfies CalcInput)
      : '';
  const calcPending = !!wantKey && wantKey !== calc.key;
  const [calcTry, setCalcTry] = useState(0); // "Try again" after a failed one
  useEffect(() => {
    if (!wantKey) {
      setCalc({ key: '', result: null, error: '' });
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      calculatePrice(JSON.parse(wantKey) as CalcInput)
        .then((answer) => {
          if (!alive) return;
          setCalc({ key: wantKey, result: answer, error: '' });
          // Rate = the price of one visit (termite: its one-time price); Price = the calculated price.
          // A service not in the Price Table keeps its typed rate, for when the manpower is cleared.
          setPicks((all) => {
            const next = { ...all };
            for (const l of answer.lines) {
              if (next[l.service_id] && pricing?.rates[l.service_id] && !isOtherPlan(master.plans.find((x) => x.id === next[l.service_id].planId))) next[l.service_id] = { ...next[l.service_id], rate: String(l.is_termite ? l.price : l.price_per_visit), price: String(l.price) };
            }
            return next;
          });
        })
        .catch((err) => alive && setCalc({ key: '', result: null, error: errorMessage(err, 'Could not work out the price. Check your connection.') }));
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [wantKey, calcTry, pricing, master.plans]);

  // ---- services
  function toggleService(service: MasterService) {
    if (picks[service.id]) return removeService(service.id);
    setPicks((all) => ({ ...all, [service.id]: fitPricedPick(startPick(service, master.plans, quotationDate), rateFor(service.id), master.plans) }));
    setOrder((o) => [...o, service.id]);
  }
  function removeService(id: string) {
    setPicks((all) => {
      const next = { ...all };
      delete next[id];
      return next;
    });
    setOrder((o) => o.filter((x) => x !== id));
  }
  const updatePick = (id: string, patch: Partial<Pick>) => setPicks((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  // Picking a plan sets every row's frequency text and fills in the Frequency from the plan (Daily: the
  // days in the quotation date's month - see planVisitsOn); a plan with no number keeps the Frequency as
  // typed. The price = Frequency x the price per service. All can still be changed.
  // With the Pricing Master the plan sets the number of services (nothing typed): only plans that
  // have one are offered (the picked one stays listed, e.g. on an older quotation).
  const countedPlans = (keep?: string) => {
    const counted = master ? master.plans.filter((pl) => pl.id === keep || isOtherPlan(pl) || planVisitsOn(pl, quotationDate) !== null) : [];
    return counted.length ? counted : master?.plans ?? [];
  };
  const planName = (pl: MasterPlan) => {
    if (isOtherPlan(pl)) return `${pl.name} (type your own)`;
    const n = planVisitsOn(pl, quotationDate) ?? 1; // no number of its own: 1 service
    return n && !pl.name.includes(String(n)) ? `${pl.name} (${n}×)` : pl.name;
  };
  function choosePlan(service: MasterService, planId: string) {
    const plan = planById.get(planId);
    const p = picks[service.id];
    if (!plan) return updatePick(service.id, { planId });
    if (isOtherPlan(plan)) {
      // Typed by hand: the plan's text, the number of services and the price (kept when they were there).
      const visits = Number(p.visits) >= 1 ? p.visits : '1';
      const price = Number(p.price) > 0 ? p.price : '';
      const rate = price && Number(visits) > 0 ? String(Math.round((Number(price) / Number(visits)) * 100) / 100) : '';
      return updatePick(service.id, { planId, visits, visitsAuto: false, price, rate, planText: p.planText || '', rows: p.rows.map((r) => ({ ...r, frequency: p.planText || '' })) });
    }
    const filled = planVisitsOn(plan, quotationDate);
    const visits = filled === null ? (siteOn && !(Number(p.visits) >= 1) ? '1' : p.visits) : String(filled);
    const price = hasRate(p.rate) ? priceFor(service, plan, visits, p.rate) : undefined;
    updatePick(service.id, {
      planId,
      visits,
      visitsAuto: filled !== null,
      ...(price !== undefined ? { price: String(price) } : {}),
      rows: p.rows.map((r) => ({ ...r, frequency: plan.name })),
    });
  }
  // The "Other" plan's own boxes: the price is typed; the rate per service follows from it.
  function setOtherText(id: string, text: string) {
    const planText = text.slice(0, 60);
    updatePick(id, { planText, rows: picks[id].rows.map((r) => ({ ...r, frequency: planText })) });
  }
  function setOtherPrice(id: string, text: string, visitsText?: string) {
    const price = visitsText === undefined ? digits(text).slice(0, 10) : picks[id].price;
    const visits = visitsText === undefined ? picks[id].visits : visitsText.replace(/\D/g, '').slice(0, 4);
    const n = Number(visits) || 0;
    const rate = n > 0 && Number(price) > 0 ? String(Math.round((Number(price) / n) * 100) / 100) : '';
    updatePick(id, { price, visits, visitsAuto: false, rate });
  }
  function setVisits(service: MasterService, text: string) {
    if (isOtherPlan(planById.get(picks[service.id]?.planId))) return setOtherPrice(service.id, '', text);
    const visits = text.replace(/\D/g, '').slice(0, 4);
    const p = picks[service.id];
    const price = hasRate(p.rate) ? priceFor(service, planById.get(p.planId), visits, p.rate) : undefined;
    // Typed by hand: a later change of the quotation date no longer changes it.
    updatePick(service.id, { visits, visitsAuto: false, ...(price !== undefined ? { price: String(price) } : {}) });
  }
  // A new quotation date: a Daily plan's Frequency that came from the plan follows the new month
  // (e.g. 31 -> 28), and its price with it. A Frequency typed by hand is left alone.
  function changeQuotationDate(ymd: string) {
    setQuotationDate(ymd);
    setPicks((all) => {
      let changed = false;
      const next = { ...all };
      for (const [id, p] of Object.entries(all)) {
        const plan = planById.get(p.planId);
        if (!p.visitsAuto || !isDailyPlan(plan)) continue;
        const filled = planVisitsOn(plan, ymd);
        if (filled === null || String(filled) === p.visits) continue;
        const visits = String(filled);
        const service = serviceById.get(id);
        const price = service && hasRate(p.rate) ? priceFor(service, plan, visits, p.rate) : undefined;
        next[id] = { ...p, visits, ...(price !== undefined ? { price: String(price) } : {}) };
        changed = true;
      }
      return changed ? next : all;
    });
  }
  function setRate(service: MasterService, text: string) {
    const rate = digits(text).slice(0, 10);
    const p = picks[service.id];
    const visits = siteOn && !(Number(p.visits) >= 1) ? '1' : p.visits; // no number of its own: 1 service
    const price = hasRate(rate) ? priceFor(service, planById.get(p.planId), visits, rate) : undefined;
    updatePick(service.id, { rate, visits, ...(price !== undefined ? { price: String(price) } : {}) });
  }
  function saveRow(row: TreatmentRow) {
    if (!rowEdit) return;
    const p = picks[rowEdit.serviceId];
    const rows = rowEdit.index === null ? [...p.rows, row] : p.rows.map((r, i) => (i === rowEdit.index ? row : r));
    updatePick(rowEdit.serviceId, { rows });
    setRowEdit(null);
  }
  // Delete straight from the row list (asks first; a service keeps at least one row).
  function deleteRowAt(serviceId: string, index: number) {
    const p = picks[serviceId];
    if (p.rows.length === 1) {
      return setConfirm({ kind: 'info', title: 'Keep one row', message: 'A service needs at least one treatment row. Remove the service instead.' });
    }
    setConfirm({
      kind: 'delete',
      title: 'Delete this row?',
      name: p.rows[index].defense_area || 'This row',
      message: 'It will be removed from this quotation only. The master stays the same.',
      onConfirm: () => updatePick(serviceId, { rows: picks[serviceId].rows.filter((_, i) => i !== index) }),
    });
  }
  function deleteRow() {
    if (!rowEdit || rowEdit.index === null) return setRowEdit(null);
    const p = picks[rowEdit.serviceId];
    if (p.rows.length === 1) return appAlert('Keep one row', 'A service needs at least one treatment row. Remove the service instead.');
    updatePick(rowEdit.serviceId, { rows: p.rows.filter((_, i) => i !== rowEdit.index) });
    setRowEdit(null);
  }

  // ---- the request body, or what is missing
  function build(): { content?: quote.QuotationContent; problem?: string } {
    if (customer.name.trim().length < 2) return { problem: 'Enter the customer name.' };
    if (!order.length) return { problem: 'Tick at least one service.' };
    const services: quote.QuotationContent['services'] = [];
    if (manpowerMode && !manpowerOn) return { problem: 'Manpower: enter the number of manpower.' };
    for (const id of order) {
      const s = serviceById.get(id)!;
      const p = picks[id];
      const rows = p.rows.filter((r) => ROW_KEYS.some((k) => r[k].trim()));
      if (!rows.length) return { problem: `${s.name}: add at least one treatment row.` };
      if (rows.some((r) => ROW_KEYS.some((k) => !r[k].trim()))) return { problem: `${s.name}: a treatment row is not complete. Tap it to fill every field.` };
      const plan = planById.get(p.planId);
      if (!plan) return { problem: `${s.name}: choose a plan.` };
      const other = isOtherPlan(plan);
      if (other && !(p.planText || '').trim()) return { problem: `${s.name}: type the plan (e.g. Once in 45 days).` };
      // With manpower or the Pricing Master the count is not asked: 1 when the plan has no number of its own.
      const visits = Number(p.visits) || (manpowerOn || siteOn ? 1 : 0);
      if (!Number.isInteger(visits) || visits < 1 || visits > 1000) return { problem: `${s.name}: enter the frequency (number of services).` };
      const rate = rateFor(id);
      if (rate?.isTermite && plan.billing !== 'ONE_TIME') return { problem: `${s.name} is priced as a one-time termite job: pick a one-time plan.` };
      if (rate && !manpowerOn && !siteArea(calcIn.areas)) return { problem: 'Site details: enter the area (sq ft).' };
      if ((rate || manpowerOn) && calc.error) return { problem: `Price calculator: ${calc.error}` };
      if ((rate || manpowerOn) && (calcPending || !result)) return { problem: 'The price is still being worked out - try again in a moment.' };
      // With manpower no service has a price of its own (it is in the manpower price).
      if (!manpowerOn && !(Number(p.rate) > 0)) return { problem: `${s.name}: enter the rate per service.` };
      if (!manpowerOn && !(Number(p.price) > 0)) return { problem: `${s.name}: enter the price.` };
      services.push({
        name: s.name,
        plan: other ? (p.planText || '').trim() : plan.name,
        billing: plan.billing,
        price: priceMode === 'PER_SERVICE' ? Number(p.price) : null,
        visits,
        ...(!manpowerOn && hasRate(p.rate) ? { unitPrice: Number(p.rate) } : {}),
        rows: rows.map((r) => ({ defense_area: r.defense_area.trim(), material_used: r.material_used.trim(), treatment_area: r.treatment_area.trim(), frequency: r.frequency.trim() })),
      });
    }
    if (result) {
      const termite = result.lines.some((l) => l.is_termite);
      const recurring = result.lines.some((l) => !l.is_termite);
      if (calcAdjust !== 0 && termite && recurring) {
        return { problem: 'The month is one manpower price, and there is a one-time termite job too. Make the termite job a separate quotation.' };
      }
    }
    if (table) {
      if (!table.rows[0].some((c) => c.trim())) return { problem: 'Price table: fill in the headings (first row).' };
      if (!(tableTotal > 0)) return { problem: 'Price table: type the amounts in the last column.' };
    } else if (!(Number(pkgAmountText) > 0)) return { problem: 'Enter the package amount.' };
    if (mainTotal <= 0) return { problem: 'The total must be more than zero.' };
    if (overLimit) return { problem: `The most you can give as a discount is ${formatINR(maxDiscount ?? 0)} (set by the sales manager).` };
    if (discountValue > 0 && discountValue >= mainTotal) return { problem: `The discount must be less than the total (${formatINR(mainTotal)} ${PER[mainBilling]}).` };
    if (shownSubject.trim().length < 5) return { problem: 'Enter the subject.' };
    // The standard "always included" lines from the master (for the Word copy; the PDF does not print them).
    const standardLines = (kind: 'VALUE_ADDED' | 'TERMS') => master.clauses.filter((c) => c.kind === kind && c.is_default).map((c) => c.text);
    return {
      content: {
        customer: { name: customer.name.trim(), address: customer.address.trim(), attention: '', phone: customer.phone.trim() },
        subject: shownSubject.trim(),
        specificRequest: specificRequest.trim(),
        proposalType,
        revised,
        quotationDate,
        validDays: Number(validDays) || 30,
        contractMonths: Number(contractMonths) || 12,
        ...(oneTimeService ? { oneTimeService: true, contractPeriodText: contractPeriodText.trim() || ONE_TIME_TEXT } : {}),
        discount: discountValue,
        services,
        pricing:
          priceMode === 'PACKAGE'
            ? { mode: 'PACKAGE', amount: pkgAmount, billing: pkgBilling, planLabel: pkg.planLabel.trim(), description: pkg.description.trim() }
            : { mode: 'PER_SERVICE' },
        priceTable: table ? priceTableForSave(table) : null,
        perOutlet,
        // Pricing Master inputs: worked out again and kept by the server, never printed.
        ...(calcIds.length
          ? { calculator: { technicians, infestation: infestation || undefined, site_type: siteType || undefined, lines: calcLines } }
          : {}),
        valueAdded: standardLines('VALUE_ADDED'),
        terms: standardLines('TERMS'),
      },
    };
  }

  async function onPreview() {
    const { content, problem: p } = build();
    if (!content) {
      setTried(true);
      return showProblem(p);
    }
    setProblem(null);
    setBusy('preview');
    try {
      const file = await quote.previewQuotationPdf(leadId, content);
      await quote.openPdf(file);
    } catch (err) {
      setProblem(errorMessage(err, 'Could not make the preview. Check your connection and try again.'));
    } finally {
      setBusy('');
    }
  }

  function onSend() {
    const { content, problem: p } = build();
    if (!content) {
      setTried(true);
      return showProblem(p);
    }
    setProblem(null);
    setAskSend(content);
  }

  async function send(content: quote.QuotationContent) {
    setBusy('send');
    try {
      const q = await quote.generateQuotation(leadId, content, from?.editing ? from.id : undefined);
      savedQuote.current = true;
      onQuoted?.();
      clearQuoteDraft(draft.scope, draft.key);
      // Only saved: it is emailed to the customer when they tap Email, on this card or in the list.
      setBusy('');
      // Done / Open PDF on this card go back to the lead.
      setSent({ id: q.id, number: q.number, name: content.customer.name, fileName: q.fileName });
    } catch (err) {
      setBusy('');
      setProblem(errorMessage(err, 'Could not save the quotation. Check your connection and try again.'));
    }
  }

  return (
    <LeadScreen edges={['top', 'bottom']}>
      <LeadTopBar title={title} onBack={() => navigation.goBack()} icon="close" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scrollRef} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {/* Opened from a saved quotation: what saving does, and services it had that the master no longer has */}
          {!!from && (
            <View style={[styles.tableNote, styles.fromNote]}>
              <Text style={styles.tableNoteText}>
                {from.editing ? (
                  <>
                    Saving makes a <Text style={styles.tableNoteStrong}>new quotation</Text>. The current one is kept, marked Cancelled - replaced.
                  </>
                ) : (
                  <>
                    Saving makes a <Text style={styles.tableNoteStrong}>revised quotation</Text>. The one you revised stays as it is.
                  </>
                )}
              </Text>
            </View>
          )}
          {start.missing.length > 0 && (
            <View style={[styles.tableNote, styles.fromNote, styles.missingNote]}>
              <Text style={styles.tableNoteText}>
                Not in the Quotation Master any more, so not filled in: <Text style={styles.tableNoteStrong}>{start.missing.join(', ')}</Text>. Pick a replacement service below if needed.
              </Text>
            </View>
          )}
          {/* 1. Customer */}
          <Section onLayoutY={onSectionY} no={1} title="Customer" action={{ label: editCustomer ? 'Done' : 'Edit', onPress: () => setEditCustomer((v) => !v) }}>
            {editCustomer ? (
              <>
                <CrmTextField label="Customer / company name" value={customer.name} onChangeText={(v) => setCustomer({ ...customer, name: v })} maxLength={150} />
                <CrmTextField label="Address" value={customer.address} onChangeText={(v) => setCustomer({ ...customer, address: v })} multiline maxLength={400} />
                <CrmTextField label="Phone" value={customer.phone} onChangeText={(v) => setCustomer({ ...customer, phone: v })} keyboardType="phone-pad" maxLength={30} />
              </>
            ) : (
              // Plain rows: the name, then the phone and the site address with small icons.
              <View style={styles.custRows}>
                <Text style={[styles.customerName, !customer.name && styles.custEmpty]} numberOfLines={2}>
                  {customer.name || 'Add the customer name'}
                </Text>
                {!!customer.phone && (
                  <View style={styles.custLine}>
                    <PhoneIcon size={14} color={theme.textMuted} />
                    <Text style={styles.custLineText}>{customer.phone}</Text>
                  </View>
                )}
                {!!customer.address && (
                  <View style={styles.custLine}>
                    <PinIcon size={14} color={theme.textMuted} />
                    <Text style={styles.custLineText}>{customer.address}</Text>
                  </View>
                )}
              </View>
            )}
          </Section>

          {/* 2. Site details: what prices every service (from the lead form, can be changed here) */}
          {siteOn && !manpowerMode && (
            <Section onLayoutY={onSectionY} no={N.site} title="Site details">
              {siteTypes.length > 1 && (
                <SelectField
                  label="Site type"
                  placeholder="Choose the site type"
                  sheetTitle="Site type"
                  value={siteType || null}
                  options={siteTypes.map((t) => ({ value: t.code, label: t.name }))}
                  onChange={(v) => setCalcIn((c) => ({ ...c, siteType: v }))}
                />
              )}
              {infestLevels.length > 0 && pricedIds.length > 0 && !manpowerOn && (
                <SelectField
                  label="Infestation"
                  placeholder="Choose the level"
                  sheetTitle="Infestation"
                  value={infestation || null}
                  options={infestLevels.map((x) => ({ value: x.code, label: x.extraPct ? `${x.name} (+${x.extraPct}%)` : x.name }))}
                  onChange={(v) => setCalcIn((c) => ({ ...c, infestation: v }))}
                />
              )}
              {manpowerOn ? (
                <Text style={styles.muted}>No area needed: the manpower price covers the whole site.</Text>
              ) : (
                <CrmTextField
                  label={pricedIds.length > 0 ? 'Area (sq ft) *' : 'Area (sq ft)'}
                  value={siteArea(calcIn.areas)}
                  onChangeText={setArea}
                  keyboardType="number-pad"
                  placeholder="e.g. 5000"
                  hint="Every service is priced from it"
                  error={tried && pricedIds.length > 0 && !siteArea(calcIn.areas) ? 'Enter the area' : null}
                  testID="quote-area"
                />
              )}
              {!!calc.error && (
                <Pressable onPress={() => setCalcTry((n) => n + 1)} accessibilityRole="button">
                  <Text style={styles.warn}>{calc.error} Tap to try again.</Text>
                </Pressable>
              )}
              {!!result && result.approval !== 'SALES' && (
                <Text style={styles.warn}>{['Needs sales manager approval.', ...result.reasons].join(' ')}</Text>
              )}
            </Section>
          )}

          {/* 3. Manpower: a dedicated team changes the whole price (manpower x the monthly price of one). */}
          {siteOn && (
            <Section onLayoutY={onSectionY} no={N.manpower} title="Manpower">
              <Pressable
                onPress={() => {
                  const next = !manpowerTicked;
                  setManpowerBox(next);
                  if (!next) setCalcIn((c) => ({ ...c, technicians: '' }));
                }}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: manpowerTicked }}
                style={styles.checkRow}
                testID="quote-manpower-check"
              >
                <View style={[styles.checkBox, manpowerTicked && styles.checkBoxOn]}>
                  {manpowerTicked && <CheckIcon size={14} color="#FFFFFF" />}
                </View>
                <View style={styles.checkTextWrap}>
                  <Text style={styles.checkText}>Dedicated manpower at the site</Text>
                  <Text style={styles.muted}>
                    The whole price becomes manpower × {formatINR(pricing?.manpowerMonth || 0)} a month
                  </Text>
                </View>
              </Pressable>
              {manpowerTicked && (
                <CrmTextField
                  label="Number of manpower *"
                  value={calcIn.technicians}
                  onChangeText={(v) => setCalcIn((c) => ({ ...c, technicians: v.replace(/\D/g, '').slice(0, 3) }))}
                  keyboardType="number-pad"
                  placeholder="e.g. 2"
                  error={tried && !(technicians > 0) ? 'Enter the number of manpower' : null}
                  testID="quote-manpower"
                />
              )}
            </Section>
          )}

          {/* Services */}
          <Section onLayoutY={onSectionY} no={N.services} title="Services">
            {/* A two-column grid of equal tiles, each with a tick circle */}
            <View style={styles.tiles}>
              {master.services.map((s) => {
                const on = !!picks[s.id];
                return (
                  <Pressable
                    key={s.id}
                    onPress={() => toggleService(s)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    style={({ pressed }) => [styles.tile, on && styles.tileOn, pressed && styles.pressed]}
                  >
                    <View style={[styles.tick, on && styles.tickOn]}>{on && <CheckIcon size={12} color="#fff" />}</View>
                    <Text style={[styles.tileText, on && styles.tileTextOn]} numberOfLines={2}>
                      {s.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {order.map((id) => {
              const s = serviceById.get(id)!;
              const rate = rateFor(id);
              const p = picks[id];
              const plan = planById.get(p.planId);
              const other = isOtherPlan(plan);
              const noPrice = !!plan && !other && !rate && !manpowerOn && !hasRate(p.rate);
              // Priced: the Frequency is the plan's own number when it has one (termite: always 1).
              const fixedVisits = !!rate && (rate.isTermite || Number(plan?.visits_per_month) > 0);
              const period = plan?.billing === 'YEARLY' ? 'a year' : plan?.billing === 'ONE_TIME' ? 'in all' : 'a month';
              return (
                <View key={id} style={styles.serviceCard}>
                  <View style={styles.serviceHead}>
                    <View style={styles.serviceIcon}>
                      <DocumentIcon size={16} color={theme.primary} />
                    </View>
                    <Text style={styles.serviceName} numberOfLines={1}>
                      {s.name}
                    </Text>
                    <Pressable onPress={() => removeService(id)} hitSlop={10} accessibilityLabel={`Remove ${s.name}`} style={styles.iconButton}>
                      <CloseIcon size={16} color={theme.textMuted} />
                    </Pressable>
                  </View>

                  {/* Plan, then Frequency x price per service = Price (in both price modes) */}
                  <SelectField
                    label="Plan *"
                    placeholder="Choose plan"
                    sheetTitle={`Plan for ${s.name}`}
                    value={p.planId || null}
                    options={(siteOn ? countedPlans(p.planId) : master.plans).map((pl: MasterPlan) => ({ value: pl.id, label: planName(pl) }))}
                    onChange={(v) => choosePlan(s, v)}
                    error={tried && !plan ? 'Choose a plan' : null}
                  />
                  {/* "Other": the plan as it is printed, typed in */}
                  {other && (
                    <CrmTextField
                      label="Plan on the quotation *"
                      value={p.planText || ''}
                      onChangeText={(v) => setOtherText(id, v)}
                      placeholder="e.g. Once in 45 days"
                      maxLength={60}
                      error={tried && !(p.planText || '').trim() ? 'Type the plan' : null}
                      testID={`quote-other-plan-${id}`}
                    />
                  )}
                  {manpowerOn || manpowerMode ? (
                    <Text style={[styles.muted, styles.siteTitle]}>In the manpower price.</Text>
                  ) : other ? (
                    // "Other": the number of services and the price are typed (in both price modes).
                    <View style={styles.planRow}>
                      <View style={styles.freqCell}>
                        <CrmTextField
                          label="No. of services *"
                          value={p.visits}
                          onChangeText={(v) => setOtherPrice(id, '', v)}
                          keyboardType="number-pad"
                          maxLength={4}
                          hint={`services ${period}`}
                          error={tried && !(Number(p.visits) >= 1) ? 'Enter the number' : null}
                          testID={`quote-other-count-${id}`}
                        />
                      </View>
                      <View style={styles.freqCell}>
                        <CrmTextField
                          label={`Price ${plan ? PER[plan.billing] : ''} *`}
                          value={p.price}
                          onChangeText={(v) => setOtherPrice(id, v)}
                          prefix="₹"
                          keyboardType="decimal-pad"
                          hint={hasRate(p.rate) && Number(p.visits) > 1 ? `${formatINR(Number(p.rate))} per service` : undefined}
                          error={tried && !(Number(p.price) > 0) ? 'Enter the price' : null}
                          testID={`quote-other-price-${id}`}
                        />
                      </View>
                    </View>
                  ) : siteOn ? (
                    // Pricing Master: the price is the Price Table's x the plan's services - nothing to type,
                    // except the rate of a service the Price Table has no price for (and, on a plan with no
                    // number of its own, e.g. As and When Required, how many services).
                    <>
                    {!rate && (
                      <CrmTextField
                        label="Rate / service *"
                        value={p.rate}
                        onChangeText={(v) => setRate(s, v)}
                        prefix="₹"
                        keyboardType="decimal-pad"
                        hint={hasRate(p.rate) && Number(p.visits) > 0 ? `${p.visits} × ${formatINR(Number(p.rate))} = ${formatINR(Number(p.price) || 0)}` : 'Not in the Price Table: enter its rate'}
                        error={tried && !(Number(p.rate) > 0) ? 'Enter the rate' : null}
                      />
                    )}
                    </>
                  ) : (
                  <>
                  {/* Frequency x Rate side by side, then the Price they make */}
                  <View style={styles.planRow}>
                    <View style={styles.freqCell}>
                      <CrmTextField
                        label="Frequency *"
                        value={p.visits}
                        editable={!fixedVisits}
                        onChangeText={(v) => setVisits(s, v)}
                        keyboardType="number-pad"
                        maxLength={4}
                        hint={`services ${period}`}
                        error={tried && !(Number(p.visits) >= 1) ? 'Enter the frequency' : null}
                      />
                    </View>
                    <View style={styles.freqCell}>
                      <CrmTextField
                        label="Rate / service *"
                        value={p.rate}
                        editable={!rate}
                        onChangeText={(v) => setRate(s, v)}
                        prefix="₹"
                        keyboardType="decimal-pad"
                        hint="per service"
                        error={tried && !(Number(p.rate) > 0) ? 'Enter the rate' : noPrice ? ' ' : null}
                      />
                    </View>
                  </View>
                  <CrmTextField
                    label={`Price ${plan ? PER[plan.billing] : ''} *`}
                    value={p.price}
                    editable={!rate}
                    onChangeText={(v) => updatePick(id, { price: digits(v) })}
                    prefix="₹"
                    keyboardType="decimal-pad"
                    hint={hasRate(p.rate) ? `${Number(p.visits) || 0} × ${formatINR(Number(p.rate))}` : undefined}
                    error={tried && !(Number(p.price) > 0) ? 'Enter the price' : null}
                  />
                  </>
                  )}
                  {noPrice && !siteOn && <Text style={styles.warn}>No price per service in the master for {s.name}. Enter the rate.</Text>}

                  <Pressable onPress={() => updatePick(id, { open: !p.open })} style={styles.rowsToggle} accessibilityRole="button">
                    <Text style={styles.rowsToggleText}>
                      {p.rows.length} treatment row{p.rows.length === 1 ? '' : 's'}
                    </Text>
                    <Text style={styles.link}>{p.open ? 'Hide' : 'View & edit'}</Text>
                  </Pressable>
                  {p.open && (
                    <View style={styles.rows}>
                      {p.rows.map((r, i) => (
                        // Defence area with its frequency underneath; edit / delete right on the row.
                        <View key={i} style={styles.row}>
                          <View style={styles.rowText}>
                            <Text style={styles.rowTitle} numberOfLines={1}>
                              {r.defense_area || 'New row - tap edit to fill in'}
                            </Text>
                            {!!r.frequency && (
                              <View style={styles.freqLine}>
                                <View style={styles.freqDot} />
                                <Text style={styles.freqText}>{r.frequency}</Text>
                              </View>
                            )}
                          </View>
                          <Pressable
                            onPress={() => setRowEdit({ serviceId: id, index: i, row: { ...r } })}
                            hitSlop={6}
                            accessibilityRole="button"
                            accessibilityLabel={`Edit ${r.defense_area || 'row'}`}
                            style={({ pressed }) => [styles.rowIcon, styles.rowIconEdit, pressed && styles.pressed]}
                          >
                            <PencilIcon size={16} color={theme.primary} />
                          </Pressable>
                          <Pressable
                            onPress={() => deleteRowAt(id, i)}
                            hitSlop={6}
                            accessibilityRole="button"
                            accessibilityLabel={`Delete ${r.defense_area || 'row'}`}
                            style={({ pressed }) => [styles.rowIcon, styles.rowIconDelete, pressed && styles.pressed]}
                          >
                            <TrashIcon size={16} color={theme.danger} />
                          </Pressable>
                        </View>
                      ))}
                      <Pressable
                        onPress={() => setRowEdit({ serviceId: id, index: null, row: { ...BLANK_ROW, frequency: plan?.name || '' } })}
                        style={styles.addRow}
                        accessibilityRole="button"
                      >
                        <PlusIcon size={14} color={theme.primary} />
                        <Text style={styles.link}>Add row</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              );
            })}
          </Section>

          {/* Specific request: hidden for now (SHOW_SPECIFIC_REQUEST). An edited quotation keeps its text. */}
          {SHOW_SPECIFIC_REQUEST && (
            <Section onLayoutY={onSectionY} no={N.request} title="Specific request">
              <CrmTextField
                label="Specific request (optional)"
                value={specificRequest}
                onChangeText={setSpecificRequest}
                placeholder="e.g. Treatment only on Sundays; odourless chemicals in the kitchen"
                multiline
                maxLength={1000}
              />
            </Section>
          )}

          {/* 4. Price */}
          <Section onLayoutY={onSectionY} no={N.price} title="Price">
            {/* Only an older quotation still has a price table: it can be changed or removed here. */}
            {!!table && (
              <View style={{ marginBottom: spacing.md }}>
                <PriceTableEditor table={table} onChange={setTable} />
              </View>
            )}
            {table ? (
              <View style={styles.tableNote}>
                <Text style={styles.tableNoteText}>
                  One package price from the price table:{' '}
                  <Text style={styles.tableNoteStrong}>{tableTotal > 0 ? formatINR(tableTotal) : 'type the amounts in its last column'}</Text>
                </Text>
              </View>
            ) : null}
            {priceMode === 'PACKAGE' && (
              <View style={{ marginTop: spacing.md }}>
                {!table && (
                  <>
                    <CrmTextField
                      label="Package amount"
                      value={pkgAmountText}
                      editable={!result}
                      hint={result ? 'From the Pricing Master' : undefined}
                      onChangeText={(v) => {
                        setPkgEdited(true);
                        setPkg({ ...pkg, amount: digits(v) });
                      }}
                      prefix="₹"
                      keyboardType="decimal-pad"
                      placeholder="e.g. 158000"
                    />
                    {pkgEdited && !result && servicesTotal > 0 && Number(pkg.amount) !== servicesTotal && (
                      <Pressable onPress={() => setPkgEdited(false)} hitSlop={6} accessibilityRole="button" style={{ marginTop: -spacing.xs, marginBottom: spacing.sm }}>
                        <Text style={styles.link}>{`Use the services total (${formatINR(servicesTotal)})`}</Text>
                      </Pressable>
                    )}
                  </>
                )}
                <SegmentedControl
                  options={[
                    { value: 'MONTHLY', label: 'Per month' },
                    { value: 'YEARLY', label: 'Per year' },
                    { value: 'ONE_TIME', label: 'One-time' },
                  ]}
                  value={pkgBilling}
                  onChange={(v) => {
                    setBillingEdited(true);
                    setPkg({ ...pkg, billing: v as Billing });
                  }}
                />
              </View>
            )}
          </Section>

          {/* 5. Discount (right under the price) */}
          <Section onLayoutY={onSectionY} no={N.discount} title="Discount">
            <CrmTextField
              label="Special discount"
              value={discount}
              onChangeText={(v) => setDiscount(digits(v))}
              prefix="₹"
              keyboardType="decimal-pad"
              placeholder={maxDiscount !== null ? `Up to ${maxDiscount}` : 'e.g. 500'}
              error={overLimit ? `You can give at most ${formatINR(maxDiscount ?? 0)} (set by the sales manager).` : null}
            />
            {mainTotal > 0 && (
              <View style={styles.summary}>
                <View style={styles.sumLine}>
                  <Text style={styles.muted}>Subtotal</Text>
                  <Struck on={discountValue > 0} style={styles.sumOld}>
                    {`${formatINR(mainTotal)} ${perText(mainBilling)}`}
                  </Struck>
                </View>
                {discountValue > 0 && (
                  <View style={[styles.discountBar, discountValue >= mainTotal && { backgroundColor: theme.danger }]}>
                    <Text style={styles.discountLabel}>SPECIAL DISCOUNT</Text>
                    <Text style={styles.discountValue}>- {formatINR(discountValue)}</Text>
                  </View>
                )}
                <View style={[styles.sumLine, styles.sumFinal]}>
                  <Text style={styles.finalLabel}>Final amount</Text>
                  <Text style={styles.finalValue}>
                    {formatINR(finalTotal)} <Text style={styles.finalPer}>{perText(mainBilling)}</Text>
                  </Text>
                </View>
              </View>
            )}
            <Pressable
              onPress={() => setPerOutlet((v) => !v)}
              style={[styles.outlet, perOutlet && styles.outletOn]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: perOutlet }}
            >
              <View style={[styles.box, perOutlet && styles.boxOn]}>{perOutlet && <CheckIcon size={12} color="#fff" />}</View>
              <View style={{ flex: 1 }}>
                <Text style={styles.outletTitle}>Price is per outlet</Text>
                <Text style={styles.muted}>The quotation says &quot;{MAIN_WORD[mainBilling] === 'one-time' ? 'one-time' : `per ${PER_UNIT[mainBilling]}`} + per outlet&quot;</Text>
              </View>
            </Pressable>
          </Section>

          {/* 6. Details */}
          <Section onLayoutY={onSectionY} no={N.proposal} title="Proposal details">
            <Text style={styles.fieldLabel}>Proposal title</Text>
            <SegmentedControl
              options={quote.PROPOSAL_TYPES.map((o) => ({ value: o.key, label: o.key === 'PEST' ? 'Pest Control' : 'General Services' }))}
              value={proposalType}
              onChange={(v) => setProposalType(v as quote.ProposalType)}
            />
            <View style={{ height: spacing.md }} />
            <CrmTextField
              label="Subject"
              value={shownSubject}
              onChangeText={(v) => {
                setSubjectEdited(true);
                setSubject(v);
              }}
              multiline
              maxLength={500}
            />
            <PickField
              label="Quotation date"
              value={fmtDateShort(quotationDate)}
              placeholder="Pick a date"
              icon={<CalendarIcon size={18} color={theme.textMuted} />}
              onPress={() => setDateSheet(true)}
            />
            <DateSheet
              visible={dateSheet}
              onClose={() => setDateSheet(false)}
              value={quotationDate}
              title="Quotation date"
              onPick={(d) => {
                changeQuotationDate(d);
                setDateSheet(false);
              }}
            />
            {/* One-time billing (under Price): the contract period is a text (One-time Service), not months. */}
            <FieldRow>
              <CrmTextField label="Valid for (days)" value={validDays} onChangeText={(v) => setValidDays(v.replace(/\D/g, '').slice(0, 3))} keyboardType="number-pad" />
              {oneTimeService ? (
                <CrmTextField
                  label="Contract period"
                  value={contractPeriodText}
                  onChangeText={setContractPeriodText}
                  maxLength={30}
                  placeholder={ONE_TIME_TEXT}
                />
              ) : (
                <CrmTextField
                  label="Contract (months)"
                  value={contractMonths}
                  onChangeText={(v) => setContractMonths(v.replace(/\D/g, '').slice(0, 2))}
                  keyboardType="number-pad"
                />
              )}
            </FieldRow>
          </Section>

        </ScrollView>

        {/* pinned: the total and the two buttons */}
        <View style={styles.footer}>
          {!!problem && <Text style={styles.problem}>{problem}</Text>}
          <View style={styles.footerTotals}>
            {mainTotal > 0 ? (
              <>
                {discountValue > 0 && (
                  <Struck on style={styles.footerOld}>
                    {formatINR(mainTotal)}
                  </Struck>
                )}
                <Text style={styles.footerTotal}>
                  {formatINR(finalTotal)} <Text style={styles.finalPer}>{perText(mainBilling)}</Text>
                </Text>
                {otherTotals.map((b) => (
                  <Text key={b} style={styles.footerOther}>
                    + {formatINR(totals[b])} {PER[b]}
                  </Text>
                ))}
              </>
            ) : (
              <Text style={styles.muted}>{manpowerMode && !manpowerOn ? "Enter the number of manpower to see the total" : "Pick services to see the total"}</Text>
            )}
          </View>
          <View style={styles.footerButtons}>
            <LeadButton label="Preview" variant="secondary" onPress={onPreview} loading={busy === 'preview'} disabled={!!busy} style={{ flex: 1 }} />
            <LeadButton label="Save" onPress={onSend} loading={busy === 'send'} disabled={!!busy} style={{ flex: 1.4 }} />
          </View>
        </View>
      </KeyboardAvoidingView>

      {confirm && (
        <ConfirmCard
          state={confirm}
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            confirm.onConfirm?.();
            setConfirm(null);
          }}
        />
      )}

      {askSend && (
        <SendQuotationDialog
          name={askSend.customer.name}
          initial={start.contractType}
          fixed={pkgBilling === 'ONE_TIME' ? 'ONE_TIME' : 'AMC'}
          replacing={!!from?.editing}
          customer={customerLead}
          onCancel={() => setAskSend(null)}
          onSend={(contractType) => {
            const content = { ...askSend, contractType };
            setAskSend(null);
            send(content);
          }}
        />
      )}

      {/* The branded loader while the PDF is drawn or the quotation is saved. */}
      <BrandLoaderOverlay visible={busy === 'preview' || busy === 'send'} message={busy === 'send' ? 'Saving the quotation' : 'Making the preview'} />

      {sent && (
        <QuotationPdfDialog
          saved
          name={sent.name}
          sendEmail={() => quote.sendQuotationEmail(leadId, sent.id)}
          getFile={() => quote.savedQuotationPdf(leadId, sent.id, sent.fileName)}
          onOpened={() => navigation.goBack()}
          onClose={() => navigation.goBack()}
        />
      )}

      {rowEdit && (
        <RowEditor
          row={rowEdit.row}
          isNew={rowEdit.index === null}
          frequencies={frequencyNames}
          onSave={saveRow}
          onDelete={deleteRow}
          onClose={() => setRowEdit(null)}
        />
      )}
    </LeadScreen>
  );
}

/** A numbered section card. */
function Section({ no, title, hint, action, children, onLayoutY }: { no: number; title: string; hint?: string; action?: { label: string; onPress: () => void }; children: React.ReactNode; onLayoutY?: (no: number, y: number) => void }) {
  const { styles, theme } = useCrmStyles(factory);
  return (
    <View style={styles.section} onLayout={onLayoutY ? (e) => onLayoutY(no, e.nativeEvent.layout.y) : undefined}>
      <View style={styles.sectionHead}>
        <View style={styles.sectionNo}>
          <Text style={styles.sectionNoText}>{no}</Text>
        </View>
        <Text style={styles.sectionTitle}>{title}</Text>
        {!!action && (
          <Pressable
            onPress={action.onPress}
            hitSlop={8}
            accessibilityRole="button"
            style={({ pressed }) => [styles.sectionAction, pressed && styles.pressed]}
          >
            {action.label === 'Edit' && <PencilIcon size={13} color={theme.primary} />}
            <Text style={styles.sectionActionText}>{action.label}</Text>
          </Pressable>
        )}
      </View>
      {!!hint && <Text style={styles.hint}>{hint}</Text>}
      {children}
    </View>
  );
}

/**
 * The old amount, crossed out when a discount applies. Android does not draw textDecorationLine here,
 * so the line is drawn over the text, placed from the text's measured layout: through the middle of
 * the digits (baseline minus half the cap height) and as wide as the text.
 */
function Struck({ on, style, children }: { on: boolean; style: object; children: string }) {
  const { theme } = useCrmStyles(factory);
  const [line, setLine] = useState<{ top: number; width: number } | null>(null);
  return (
    <View>
      <Text
        style={style}
        onTextLayout={(e) => {
          const l = e.nativeEvent.lines[0];
          if (l) setLine({ top: l.y + l.ascender - l.capHeight / 2, width: l.width });
        }}
      >
        {children}
      </Text>
      {on && !!line && (
        <View pointerEvents="none" style={{ position: 'absolute', left: -1, top: line.top - 0.75, width: line.width + 2, height: 1.5, backgroundColor: theme.textMuted }} />
      )}
    </View>
  );
}

type ConfirmState = { kind: 'delete' | 'info'; title: string; message: string; name?: string; onConfirm?: () => void };

/** The screen's confirm popup, in the app's popup style (AppDialog). */
function ConfirmCard({ state, onClose, onConfirm }: { state: ConfirmState; onClose: () => void; onConfirm: () => void }) {
  const del = state.kind === 'delete';
  return (
    <AppDialog
      title={state.title}
      chip={state.name}
      message={state.message}
      tone={del ? 'danger' : 'primary'}
      Icon={del ? TrashIcon : DocumentIcon}
      buttons={del ? [{ text: 'Cancel', style: 'cancel', onPress: onClose }, { text: 'Delete', style: 'destructive', onPress: onConfirm }] : [{ text: 'Got it', onPress: onClose }]}
      onClose={onClose}
    />
  );
}

/** Pencil (edit) and bin (delete) for the treatment rows - same 24-grid line style as components/icons. */
function PencilIcon({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
      <Path d="M13.5 6.5l4 4" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
    </Svg>
  );
}
function TrashIcon({ size = 18, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Bottom sheet to fill in one treatment row. */
function RowEditor({
  row,
  isNew,
  frequencies,
  onSave,
  onDelete,
  onClose,
}: {
  row: TreatmentRow;
  isNew: boolean;
  frequencies: string[];
  onSave: (row: TreatmentRow) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets(); // keep the buttons above the phone's navigation bar
  const [r, setR] = useState(row);
  const [error, setError] = useState<string | null>(null);
  const options = (r.frequency && !frequencies.includes(r.frequency) ? [r.frequency, ...frequencies] : frequencies).map((f) => ({ value: f, label: f }));
  const save = () => {
    if (ROW_KEYS.some((k) => !r[k].trim())) return setError('Fill in every field.');
    onSave(r);
  };
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.sheetShade} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={{ flex: 1 }} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHead}>
            <Text style={styles.sectionTitle}>{isNew ? 'Add treatment row' : 'Edit treatment row'}</Text>
            <Pressable onPress={onClose} hitSlop={10}>
              <CloseIcon size={18} color={theme.textMuted} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            <CrmTextField label="Defence area" value={r.defense_area} onChangeText={(v) => setR({ ...r, defense_area: v })} placeholder="e.g. Kitchen premises" maxLength={120} />
            <CrmTextField label="Method / material" value={r.material_used} onChangeText={(v) => setR({ ...r, material_used: v })} placeholder="e.g. Residual chemical spray" maxLength={160} />
            <CrmTextField label="Treated area" value={r.treatment_area} onChangeText={(v) => setR({ ...r, treatment_area: v })} placeholder="e.g. Kitchen and dining area" multiline maxLength={255} />
            <SelectField label="Frequency" placeholder="Choose frequency" value={r.frequency || null} options={options} onChange={(v) => setR({ ...r, frequency: v })} />
            {!!error && <Text style={styles.problem}>{error}</Text>}
            <View style={styles.footerButtons}>
              {!isNew && <LeadButton label="Remove" variant="secondary" onPress={onDelete} style={{ flex: 1 }} />}
              <LeadButton label={isNew ? 'Add row' : 'Save row'} onPress={save} style={{ flex: 1.4 }} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const factory = (t: CrmTheme) => ({
  body: { padding: spacing.lg, paddingBottom: spacing.xxl },
  pressed: { opacity: 0.7 },
  muted: { ...typography.caption, color: t.textMuted },
  hint: { ...typography.caption, color: t.textMuted, marginTop: -spacing.xs, marginBottom: spacing.md },
  link: { ...typography.captionMedium, color: t.primary },
  warn: { ...typography.caption, color: t.dangerText, backgroundColor: t.dangerBg, padding: spacing.sm, borderRadius: radii.md, marginTop: -spacing.xs, marginBottom: spacing.sm },
  problem: { ...typography.captionMedium, color: t.dangerText, backgroundColor: t.dangerBg, padding: spacing.sm, borderRadius: radii.md, marginBottom: spacing.sm },

  section: { backgroundColor: t.surface, borderRadius: radii.xl, borderWidth: 1, borderColor: t.border, padding: spacing.lg, marginBottom: spacing.md },
  sectionHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginBottom: spacing.md },
  sectionNo: { width: 24, height: 24, borderRadius: 12, backgroundColor: t.crestRed, alignItems: 'center' as const, justifyContent: 'center' as const },
  sectionNoText: { ...typography.captionMedium, color: '#fff' },
  sectionTitle: { ...typography.subtitle, color: t.textPrimary, flex: 1 },

  customerName: { ...typography.subtitle, fontSize: 18, fontWeight: '800' as const, color: t.textPrimary, marginTop: 1 },
  // The Customer summary: who the quotation is for, with the address and phone on their own lines.
  custRows: { gap: 6 },
  custLine: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: 8 },
  custLineText: { ...typography.body, color: t.textSecondary, flex: 1, lineHeight: 20, marginTop: -2 },
  checkRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, minHeight: 48, marginBottom: spacing.sm },
  checkBox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: t.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: t.surface,
  },
  checkBoxOn: { backgroundColor: t.primary, borderColor: t.primary },
  checkTextWrap: { flex: 1, minWidth: 0 },
  checkText: { ...typography.bodyMedium, color: t.textPrimary },
  custEmpty: { color: t.textMuted, fontWeight: '400' as const, fontStyle: 'italic' as const },
  sectionAction: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, paddingHorizontal: 12, paddingVertical: 6, borderRadius: radii.pill, backgroundColor: t.primarySoftBg },
  sectionActionText: { ...typography.captionMedium, fontWeight: '700' as const, color: t.primary },

  tiles: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, justifyContent: 'space-between' as const, rowGap: spacing.sm, marginBottom: spacing.sm },
  tile: {
    width: '48.5%' as const,
    height: 62, // every tile the same size, whether the name takes one line or two
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surface,
  },
  tileOn: { borderColor: t.primary, backgroundColor: t.primarySoftBg },
  tick: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: t.border, alignItems: 'center' as const, justifyContent: 'center' as const },
  tickOn: { backgroundColor: t.primary, borderColor: t.primary },
  tileText: { ...typography.captionMedium, color: t.textPrimary, flex: 1 },
  tileTextOn: { color: t.primary },

  sumOld: { fontSize: 13, lineHeight: 18, color: t.textMuted, includeFontPadding: false, textAlignVertical: 'center' as const },
  footerOld: { fontSize: 15, lineHeight: 20, fontWeight: '500' as const, color: t.textMuted, includeFontPadding: false, textAlignVertical: 'center' as const },

  serviceCard: { borderWidth: 1, borderColor: t.border, borderRadius: radii.lg, padding: spacing.md, marginTop: spacing.sm, backgroundColor: t.surface },
  siteTitle: { flex: 0, marginBottom: spacing.sm },
  planRow: { flexDirection: 'row' as const, gap: spacing.sm },
  freqCell: { flex: 1 },
  serviceHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginBottom: spacing.md },
  serviceIcon: { width: 30, height: 30, borderRadius: radii.md, backgroundColor: t.primarySoftBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  serviceName: { ...typography.bodyMedium, color: t.textPrimary, flex: 1 },
  iconButton: { padding: 4 },

  rowsToggle: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, alignItems: 'center' as const, paddingVertical: spacing.xs },
  rowsToggleText: { ...typography.captionMedium, color: t.textSecondary },
  rows: { marginTop: spacing.xs, gap: spacing.xs },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, backgroundColor: t.surface, borderRadius: radii.md, borderWidth: 1, borderColor: t.border, padding: spacing.sm },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { ...typography.captionMedium, color: t.textPrimary },
  freqLine: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginTop: 3 },
  freqDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.primary },
  freqText: { ...typography.caption, color: t.primary },
  rowIcon: { width: 36, height: 36, borderRadius: radii.md, alignItems: 'center' as const, justifyContent: 'center' as const },
  rowIconEdit: { backgroundColor: t.primarySoftBg },
  rowIconDelete: { backgroundColor: t.dangerBg },
  addRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, paddingVertical: spacing.sm, justifyContent: 'center' as const },

  switchRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: spacing.md, minHeight: 52, borderTopWidth: 1, borderTopColor: t.border },
  switchFirst: { marginTop: spacing.sm },
  switchLabel: { ...typography.body, color: t.textPrimary, flex: 1 },
  fieldLabel: { ...typography.captionMedium, color: t.textSecondary, marginBottom: spacing.xs },

  summary: { borderWidth: 1, borderColor: t.border, borderRadius: radii.lg, padding: spacing.md, gap: spacing.sm, backgroundColor: t.surfaceAlt },
  sumLine: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, alignItems: 'center' as const },
  discountBar: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, alignItems: 'center' as const, backgroundColor: '#16a34a', borderRadius: radii.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  discountLabel: { ...typography.captionMedium, color: '#fff', letterSpacing: 1 },
  discountValue: { ...typography.subtitle, color: '#fff' },
  sumFinal: { borderTopWidth: 1, borderTopColor: t.border, paddingTop: spacing.sm },
  finalLabel: { ...typography.bodyMedium, color: t.textPrimary },
  finalValue: { ...typography.title, color: t.textPrimary },
  finalPer: { ...typography.caption, color: t.textMuted },

  // Price step note when a price table sets the package price
  tableNote: { padding: spacing.md, borderRadius: radii.md, backgroundColor: t.primarySoftBg },
  tableNoteText: { ...typography.body, color: t.textSecondary },
  tableNoteStrong: { color: t.textPrimary, fontWeight: '700' as const },
  fromNote: { marginBottom: spacing.md },
  missingNote: { backgroundColor: t.warningBg },
  // "Price is per outlet" under the discount summary
  outlet: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginTop: spacing.md, padding: spacing.md, borderRadius: radii.lg, borderWidth: 1, borderColor: t.border },
  outletOn: { borderColor: t.primary, backgroundColor: t.primarySoftBg },
  outletTitle: { ...typography.bodyMedium, color: t.textPrimary },
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: t.border, alignItems: 'center' as const, justifyContent: 'center' as const, marginTop: 1 },
  boxOn: { backgroundColor: t.primary, borderColor: t.primary },


  footer: { borderTopWidth: 1, borderTopColor: t.border, backgroundColor: t.surface, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md },
  footerTotals: { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: spacing.sm, marginBottom: spacing.sm },
  footerTotal: { ...typography.title, color: t.textPrimary },
  footerOther: { ...typography.captionMedium, color: t.textSecondary },
  footerButtons: { flexDirection: 'row' as const, gap: spacing.sm },


  sheetShade: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' as const },
  sheet: { backgroundColor: t.surface, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, padding: spacing.lg, maxHeight: '88%' as const },
  sheetHandle: { alignSelf: 'center' as const, width: 40, height: 4, borderRadius: 2, backgroundColor: t.border, marginBottom: spacing.md },
  sheetHead: { flexDirection: 'row' as const, alignItems: 'center' as const, marginBottom: spacing.md },
});
