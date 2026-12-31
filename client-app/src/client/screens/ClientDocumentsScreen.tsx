import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { brandRefreshControl, RefreshBanner } from '../../components/BrandRefresh';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { useAuth } from '../../auth/AuthContext';
import { markSectionSeen } from '../newItems';
import { AlertTriangleIcon, ChevronRightIcon, CloseIcon, DownloadIcon, ExternalLinkIcon, SendIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner, CrmSkeleton } from '../../crm/ui/CrmScreen';
import { useToast } from '../ui/Toast';
import { listDocuments, type ClientDocument, type DocKind } from '../api';
import { useClientPortal } from '../ClientPortalContext';
import { downloadPortalFile, openLocalFile, saveLocalFile, shareLocalFile } from '../files';
import { RISK_STYLE, formatDate, formatMoney, plural } from '../format';
import type { ClientStackParamList } from '../navigation';
import { OutletCircles } from '../ui/JobsDashboard';
import { ClientPage, PhotoViewer } from '../ui/page';
import { Popup } from '../ui/Popup';
import { ANY_TIME, DateFilterPopup, rangeLabel as dateRangeLabel, type DateRange } from '../ui/DateFilter';
import { AuditArt, CertificateArt, DocumentsArt, InvoiceArt, MsdsArt, PhotosArt, QuotationArt } from '../ui/IllustratedIcons';
import { BrandLoaderOverlay } from '../../components/BrandLoader';

type ArtType = React.ComponentType<{ size?: number }>;

const BLUE = '#0B57D0';

// Document type tiles (audit reports and service photos have their own pages).
// No "All": the page always shows one type. Invoices first (head office only); outlet logins start on Agreement.
const KIND_TILES: { key: DocKind; label: string; count: DocKind; Art: ArtType; bg: string; border: string; fg: string }[] = [
  { key: 'invoice', label: 'Invoices', count: 'invoice', Art: InvoiceArt, bg: '#FFF5E8', border: '#E37400', fg: '#B45309' },
  { key: 'agreement', label: 'Agreement', count: 'agreement', Art: CertificateArt, bg: '#F1EEFF', border: '#6D4FE0', fg: '#5B3FD0' },
  { key: 'bestserve', label: 'BestServe docs', count: 'bestserve', Art: AuditArt, bg: '#F3EEFF', border: '#7C3AED', fg: '#6D28D9' },
  { key: 'quotation', label: 'Quotation', count: 'quotation', Art: QuotationArt, bg: '#E6F6F4', border: '#0D8A7E', fg: '#0B7A70' },
  { key: 'msds', label: 'MSDS', count: 'msds', Art: MsdsArt, bg: '#E8F6EE', border: '#0E9F5A', fg: '#0B7A45' },
];

/** The Invoices page's two tabs: the invoices, and the return copies (signed / stamped copies) attached to them. */
const INVOICE_TILES: typeof KIND_TILES = [
  KIND_TILES[0],
  { key: 'return_copy', label: 'Return copies', count: 'return_copy', Art: InvoiceArt, bg: '#E6F4EA', border: '#188038', fg: '#188038' },
];

const EMPTY_TITLE: Partial<Record<DocKind, string>> = {
  invoice: 'No invoices yet',
  agreement: 'No agreement yet',
  bestserve: 'No BestServe documents yet',
  quotation: 'No quotations yet',
  msds: 'No MSDS sheets yet',
  return_copy: 'No return copies yet',
};

/** Illustrated icon + soft circle colour per kind (rows and the file popup). */
const KIND_ART: Record<DocKind, { Art: ArtType; bg: string }> = {
  agreement: { Art: CertificateArt, bg: '#F1EEFF' },
  bestserve: { Art: AuditArt, bg: '#F3EEFF' },
  quotation: { Art: QuotationArt, bg: '#E6F6F4' },
  invoice: { Art: InvoiceArt, bg: '#FFF5E8' },
  msds: { Art: MsdsArt, bg: '#E8F6EE' },
  audit: { Art: AuditArt, bg: '#EFF6EE' },
  photos: { Art: PhotosArt, bg: '#ECF3FF' },
  return_copy: { Art: InvoiceArt, bg: '#E6F4EA' },
};

const DOC_TYPE_LABELS: Record<string, string> = {
  CERTIFICATE: 'Certificate',
  CONTRACT: 'Agreement',
  AGREEMENT: 'Agreement',
  QUOTATION: 'Final quotation',
  MSDS: 'MSDS / Safety sheet',
  REPORT: 'Report',
  OTHER: 'BestServe document',
};

/** Pill colours (light / dark aware via opacity on dark). */
const PILL = {
  green: { fg: '#188038', bg: '#E6F4EA' },
  amber: { fg: '#B06000', bg: '#FEF3E2' },
  red: { fg: '#C5221F', bg: '#FCE8E6' },
  slate: { fg: '#5F6368', bg: '#F1F3F4' },
  blue: { fg: '#0B57D0', bg: '#E3ECFD' },
};
type PillTone = keyof typeof PILL;

const INVOICE_STATUS: Record<string, { label: string; tone: PillTone }> = {
  PAID: { label: 'Paid', tone: 'green' },
  PENDING: { label: 'Pending', tone: 'amber' },
  PARTIAL: { label: 'Part paid', tone: 'amber' },
  OVERDUE: { label: 'Overdue', tone: 'red' },
};
const RISK_PILL: Record<string, PillTone> = { success: 'green', warning: 'amber', danger: 'red', info: 'blue', neutral: 'slate', accent: 'blue' };


const fileSize = (bytes?: number | null) => {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? '#E6E7EA' : '#1B1C1F';
  const sub = t.isDark ? '#A3A7AE' : '#5E6470';
  const faint = t.isDark ? '#6E737C' : '#9AA1AD';
  const line = t.isDark ? 'rgba(255,255,255,0.10)' : '#E6EBF3';
  const blue = t.isDark ? '#A8C7FA' : BLUE;
  return {
    flex1: { flex: 1 },
    pressed: { opacity: 0.7 },
    // search + date
    top: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingHorizontal: 16, marginTop: 4 },
    search: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, height: 50, paddingHorizontal: 16, borderRadius: 25, backgroundColor: t.isDark ? t.surface : '#FFFFFF', borderWidth: 1.5, borderColor: t.isDark ? 'rgba(168,199,250,0.35)' : '#A9C4F5' },
    searchFocused: { borderColor: blue, shadowColor: BLUE, shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.14, shadowRadius: 8, elevation: 3 },
    searchInput: { flex: 1, fontSize: 15, color: ink, paddingVertical: 0 },
    dateBtn: { width: 50, height: 50, borderRadius: 25, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? t.surface : '#FFFFFF', borderWidth: 1.5, borderColor: t.isDark ? 'rgba(168,199,250,0.35)' : '#A9C4F5' },
    dateBtnOn: { backgroundColor: blue, borderColor: blue },
    chips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, paddingHorizontal: 16, marginTop: 10 },
    chip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, paddingLeft: 12, paddingRight: 8, height: 32, borderRadius: 16, backgroundColor: t.isDark ? 'rgba(168,199,250,0.16)' : '#E3ECFD' },
    chipText: { fontSize: 13, fontWeight: '600' as const, color: blue },
    topGap: { marginTop: 8 },
    // type tiles
    tiles: { gap: 10, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4 },
    tile: { width: 104, alignItems: 'center' as const, paddingTop: 12, paddingBottom: 10, paddingHorizontal: 6, borderRadius: 20, borderWidth: 1.5 },
    tileArt: { width: 48, height: 48, borderRadius: 24, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? 'rgba(255,255,255,0.08)' : '#FFFFFF' },
    tileCount: { fontSize: 20, fontWeight: '800' as const, color: ink, marginTop: 8 },
    tileLabel: { fontSize: 12.5, fontWeight: '600' as const, marginTop: 1, textAlign: 'center' as const },
    tileCheck: { position: 'absolute' as const, top: 7, right: 7 },
    tileZero: { opacity: 0.55 },
    // notices
    expiring: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, marginHorizontal: 16, marginTop: 14, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 16, backgroundColor: t.isDark ? 'rgba(253,214,99,0.12)' : '#FEF7E0' },
    expiringText: { flex: 1, fontSize: 13, color: t.isDark ? '#FDD663' : '#8A5300', fontWeight: '500' as const },
    banner: { paddingHorizontal: 16, marginTop: 10 },
    sectionHead: { flexDirection: 'row' as const, alignItems: 'baseline' as const, gap: 8, paddingHorizontal: 20, marginTop: 20, marginBottom: 4 },
    sectionTitle: { fontSize: 16, fontWeight: '700' as const, color: ink },
    sectionCount: { fontSize: 13.5, color: faint, fontWeight: '600' as const },
    // rows
    list: { paddingBottom: 40 },
    card: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 14, marginHorizontal: 16, marginTop: 10, padding: 14, borderRadius: 20, backgroundColor: t.isDark ? t.surface : '#FFFFFF', borderWidth: 1, borderColor: line },
    art: { width: 52, height: 52, borderRadius: 26, alignItems: 'center' as const, justifyContent: 'center' as const },
    title: { fontSize: 15, fontWeight: '700' as const, color: ink },
    sub: { fontSize: 12.5, color: sub, marginTop: 3 },
    right: { alignItems: 'flex-end' as const, gap: 6 },
    amount: { fontSize: 15.5, fontWeight: '800' as const, color: ink },
    pill: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 5, alignSelf: 'flex-start' as const, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 },
    pillDot: { width: 6, height: 6, borderRadius: 3 },
    pillText: { fontSize: 11.5, fontWeight: '700' as const },
    pillBelow: { marginTop: 7 },
    // empty / loading
    empty: { alignItems: 'center' as const, paddingTop: 36, paddingHorizontal: 28 },
    emptyArt: { width: 104, height: 104, borderRadius: 52, backgroundColor: t.isDark ? t.surfaceAlt : '#F2F5FB', alignItems: 'center' as const, justifyContent: 'center' as const },
    emptyTitle: { fontSize: 18, fontWeight: '700' as const, color: ink, marginTop: 16 },
    emptySub: { fontSize: 14.5, color: sub, textAlign: 'center' as const, marginTop: 6, lineHeight: 21 },
    more: { paddingVertical: 20, alignItems: 'center' as const },
    skeletonCard: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 14, marginHorizontal: 16, marginTop: 10, padding: 14, borderRadius: 20, borderWidth: 1, borderColor: line },
    // file popup
    fileHead: { alignItems: 'center' as const, paddingTop: 4 },
    fileArt: { width: 72, height: 72, borderRadius: 36, alignItems: 'center' as const, justifyContent: 'center' as const },
    fileTitle: { fontSize: 17, fontWeight: '700' as const, color: ink, textAlign: 'center' as const, marginTop: 12, paddingHorizontal: 12 },
    fileMeta: { fontSize: 13.5, color: sub, textAlign: 'center' as const, marginTop: 4 },
    iconRow: { flexDirection: 'row' as const, justifyContent: 'center' as const, gap: 22, marginTop: 22 },
    iconBtn: { width: 60, height: 60, borderRadius: 30, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? 'rgba(168,199,250,0.16)' : '#E8F0FE' },
    iconBtnMain: { backgroundColor: blue, shadowColor: BLUE, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.25, shadowRadius: 8, elevation: 4 },
    copyBtn: {
      marginTop: 20,
      paddingVertical: 12,
      paddingHorizontal: 16,
      borderRadius: 14,
      alignItems: 'center' as const,
      backgroundColor: t.isDark ? 'rgba(129,201,149,0.14)' : '#E6F4EA',
    },
    copyBtnText: { fontSize: 15, fontWeight: '700' as const, color: t.isDark ? '#81C995' : '#188038' },
    copyBtnSub: { fontSize: 12.5, color: sub, marginTop: 2 },
  };
};

function TileCheck({ color }: { color: string }) {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Circle cx="12" cy="12" r="11" fill={color} />
      <Path d="M7.2 12.3l3.2 3.1 6.4-6.6" fill="none" stroke="#FFFFFF" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function SearchGlass({ color }: { color: string }) {
  return (
    <Svg width={19} height={19} viewBox="0 0 24 24">
      <Circle cx="11" cy="11" r="6.5" fill="none" stroke={color} strokeWidth={2} />
      <Path d="M16 16l4.5 4.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

function CalendarGlyph({ color }: { color: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24">
      <Rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="none" stroke={color} strokeWidth={1.9} />
      <Path d="M3.5 10h17M8 3v4M16 3v4" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Circle cx="8.5" cy="14.5" r="1.1" fill={color} />
      <Circle cx="12" cy="14.5" r="1.1" fill={color} />
    </Svg>
  );
}

function Pill({ tone, label, dot, style }: { tone: PillTone; label: string; dot?: boolean; style?: object }) {
  const { styles, theme } = useCrmStyles(factory);
  const p = PILL[tone];
  return (
    <View style={[styles.pill, { backgroundColor: theme.isDark ? 'rgba(255,255,255,0.08)' : p.bg }, style]}>
      {dot && <View style={[styles.pillDot, { backgroundColor: p.fg }]} />}
      <Text style={[styles.pillText, { color: p.fg }]}>{label}</Text>
    </View>
  );
}

/** Documents (all kinds but invoices), or with `fixedKind` the Audit reports / Invoices page. */
export function ClientDocumentsScreen({ fixedKind, initialKind, title = 'Documents' }: { fixedKind?: DocKind; initialKind?: DocKind; title?: string }) {
  const navigation = useNavigation<NavigationProp<ClientStackParamList>>();
  const { styles, theme } = useCrmStyles(factory);
  const { outlets, outletId, setOutletId, isCompanyAdmin } = useClientPortal();
  const toast = useToast();
  const { user, session } = useAuth();
  const seenScope = String(user?.id ?? session?.userId ?? '');

  // Opening the page clears its "new" badge on Home.
  useEffect(() => {
    if (fixedKind === 'invoice') return; // the Invoices page clears only the invoices badge (below)
    markSectionSeen(seenScope, fixedKind === 'audit' ? 'audits' : 'docs');
  }, [seenScope, fixedKind]);
  // Invoices have their own page (fixedKind="invoice", head-office logins only), so the Documents tiles leave them out.
  const tiles = KIND_TILES.filter((k) => k.key !== 'invoice');
  // The tabs shown: the Documents types, or on the Invoices page "Invoices" and "Return copies".
  const shownTiles = fixedKind === 'invoice' ? INVOICE_TILES : tiles;
  const blue = theme.isDark ? '#A8C7FA' : BLUE;

  const [kind, setKind] = useState<DocKind | ''>(() => {
    const start = fixedKind ?? initialKind ?? tiles[0].key;
    return start === 'invoice' && !isCompanyAdmin ? tiles[0].key : start;
  });
  // Showing Invoices clears the Invoices badge on Profile.
  useEffect(() => {
    if (kind === 'invoice') markSectionSeen(seenScope, 'invoices');
  }, [seenScope, kind]);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [focused, setFocused] = useState(false);
  // Date filter: the applied range (month, year or custom; see DateFilter).
  const [range, setRange] = useState<DateRange>(ANY_TIME);
  const [dateOpen, setDateOpen] = useState(false);

  const [items, setItems] = useState<ClientDocument[]>([]);
  const [meta, setMeta] = useState<{ total: number; counts: Partial<Record<DocKind | 'all', number>>; expiring: number }>({ total: 0, counts: {}, expiring: 0 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState<ClientDocument | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // The invoice's return copy photos, open full screen.
  const [copyView, setCopyView] = useState<{ doc: ClientDocument; index: number } | null>(null);
  const copyPhotos = copyView?.doc.return_copy?.photos || [];
  const copyPhoto = copyView ? copyPhotos[copyView.index] : null;
  const openReturnCopy = (d: ClientDocument) => {
    setSelected(null);
    // Let the popup finish closing first: opening one modal while another closes can leave the screen stuck on Android.
    setTimeout(() => setCopyView({ doc: d, index: 0 }), 300);
  };
  /** Saves the open return copy photo to Downloads / BestServe. */
  const downloadCopyPhoto = async () => {
    if (!copyView || !copyPhoto) return false;
    try {
      const base = String(copyView.doc.invoice_number || copyView.doc.id).replace(/[^\w.-]+/g, '-');
      const local = await downloadPortalFile(copyPhoto.path, copyPhoto.file_name || `return-copy-${base}-${copyView.index + 1}.jpg`);
      await saveLocalFile(local, copyPhoto.file_type || 'image/jpeg');
      return true;
    } catch {
      return false;
    }
  };

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const filterKey = `${kind}|${search}|${outletId}|${range.from}|${range.to}|${reloadKey}`;
  const lastKey = useRef(filterKey);
  if (lastKey.current !== filterKey) {
    lastKey.current = filterKey;
    if (page !== 1) setPage(1);
  }

  useEffect(() => {
    let alive = true;
    setLoading(true);
    listDocuments({ page, siteId: outletId || undefined, kind, search, from: range.from || undefined, to: range.to || undefined })
      .then((body) => {
        if (!alive) return;
        setItems((prev) => (page === 1 ? body.documents : [...prev, ...body.documents]));
        setMeta({ total: body.total, counts: body.counts, expiring: body.expiring_soon });
        setError(null);
      })
      .catch((err: Error) => alive && setError(err.message || 'Could not load documents'))
      .finally(() => {
        if (!alive) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      alive = false;
    };
  }, [filterKey, page, kind, search, outletId, range.from, range.to]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setReloadKey((n) => n + 1);
  }, []);

  const fileNameOf = (d: ClientDocument) => {
    if (d.kind === 'audit') return `AuditReport-${d.site_name || 'outlet'}-${d.audit_number || d.id}.pdf`;
    return d.file_name || `${d.title}.pdf`;
  };
  const mimeOf = (d: ClientDocument) => d.file_type || 'application/pdf';

  const act = async (d: ClientDocument, what: 'open' | 'save' | 'share') => {
    if (!d.download) return;
    setSelected(null);
    setBusy(d.key);
    setError(null);
    try {
      const local = await downloadPortalFile(d.download, fileNameOf(d));
      if (what === 'open') await openLocalFile(local, mimeOf(d));
      else if (what === 'save') {
        await saveLocalFile(local, mimeOf(d));
        toast.show('Saved to Downloads / BestServe');
        // Open it straight away as well, so the person sees what they downloaded.
        await openLocalFile(local, mimeOf(d));
      } else await shareLocalFile(local, mimeOf(d), d.title);
    } catch (err) {
      setError((err as Error).message || 'Could not open the file');
    } finally {
      setBusy(null);
    }
  };

  const onPressItem = (d: ClientDocument) => {
    if (d.kind === 'photos') return navigation.navigate('ClientJobDetail', { jobId: d.id });
    // Return copies tab: straight to the photos.
    if (kind === 'return_copy' && d.return_copy?.photos.length) return setCopyView({ doc: d, index: 0 });
    if (d.download) setSelected(d);
  };

  // ---- date popup ----
  const openDates = () => setDateOpen(true);
  const rangeLabel = dateRangeLabel(range);

  // ---- row text ----
  const describe = (d: ClientDocument) => {
    const date = formatDate(d.date, { day: 'numeric', month: 'short', year: 'numeric' });
    let sub = [date, d.site_name].filter(Boolean).join(' · ');
    let pill: { tone: PillTone; label: string } | null = null;
    if (d.shared) {
      sub = [DOC_TYPE_LABELS[String(d.doc_type || '').toUpperCase()] || 'Document', date].filter(Boolean).join(' · ');
      if (d.valid_until) {
        const expired = new Date(d.valid_until) < new Date();
        const soon = !expired && new Date(d.valid_until).getTime() - Date.now() < 30 * 86400000;
        pill = { label: `${expired ? 'Expired' : 'Valid till'} ${formatDate(d.valid_until, { day: 'numeric', month: 'short', year: 'numeric' })}`, tone: expired ? 'red' : soon ? 'amber' : 'green' };
      }
    } else if (d.kind === 'audit') {
      const r = RISK_STYLE[String(d.risk || '').toUpperCase()];
      if (r) pill = { label: `${r.label} risk`, tone: RISK_PILL[r.tone] || 'slate' };
      sub = [date, d.site_name, d.auditor ? `by ${d.auditor}` : null].filter(Boolean).join(' · ');
    } else if (d.kind === 'invoice' && kind === 'return_copy' && d.return_copy) {
      const received = formatDate(d.return_copy.received_on, { day: 'numeric', month: 'short', year: 'numeric' });
      sub = [`Received ${received}`, plural(d.return_copy.photos.length, 'photo')].join(' · ');
    } else if (d.kind === 'invoice') {
      sub = d.pending && d.status !== 'PAID' && d.due_date ? `${date} · due ${formatDate(d.due_date, { day: 'numeric', month: 'short' })}` : date;
      if (d.return_copy?.photos.length) pill = { label: '✓ Return copy', tone: 'green' };
    } else if (d.kind === 'photos') {
      sub = [d.site_name, d.photos ? plural(d.photos, 'photo') : null].filter(Boolean).join(' · ');
    }
    return { sub, pill };
  };
  const invoiceStatus = (d: ClientDocument) => INVOICE_STATUS[String(d.status || '').toUpperCase()] || { label: d.status || '—', tone: 'slate' as PillTone };

  const firstLoad = loading && page === 1 && items.length === 0;
  const canLoadMore = !loading && items.length < meta.total;
  const shownKind = [...KIND_TILES, ...INVOICE_TILES].find((k) => k.key === kind);
  const sectionTitle = fixedKind === 'audit' ? 'Reports' : kind ? shownKind?.label || 'Documents' : 'All documents';

  const header = (
    <View>
      <OutletCircles outlets={outlets} value={outletId} onChange={setOutletId} />
      <View style={[styles.top, outlets.length > 1 && styles.topGap]}>
        <View style={[styles.search, focused && styles.searchFocused]}>
          <SearchGlass color={focused ? blue : theme.textMuted} />
          <TextInput
            value={searchInput}
            onChangeText={setSearchInput}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={fixedKind === 'audit' ? 'Search audit reports' : fixedKind === 'invoice' ? 'Search invoices' : 'Search documents'}
            placeholderTextColor={theme.textMuted}
            style={styles.searchInput}
            returnKeyType="search"
          />
          {!!searchInput && (
            <Pressable onPress={() => setSearchInput('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
              <CloseIcon size={16} color={theme.textMuted} />
            </Pressable>
          )}
        </View>
        <Pressable onPress={openDates} style={({ pressed }) => [styles.dateBtn, !!rangeLabel && styles.dateBtnOn, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Filter by date">
          <CalendarGlyph color={rangeLabel ? (theme.isDark ? '#0B1B3A' : '#FFFFFF') : blue} />
        </Pressable>
      </View>

      {!!rangeLabel && (
        <View style={styles.chips}>
          <Pressable onPress={() => setRange({ preset: 'any', from: '', to: '' })} style={({ pressed }) => [styles.chip, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Remove date filter ${rangeLabel}`}>
            <Text style={styles.chipText}>{rangeLabel}</Text>
            <CloseIcon size={14} color={blue} />
          </Pressable>
        </View>
      )}


      {(!fixedKind || fixedKind === 'invoice') && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tiles} keyboardShouldPersistTaps="handled">
          {shownTiles.map((k) => {
            const on = kind === k.key;
            const n = meta.counts[k.count] ?? 0;
            return (
              <Pressable
                key={k.key || 'all'}
                onPress={() => setKind(k.key)}
                style={({ pressed }) => [
                  styles.tile,
                  { backgroundColor: theme.isDark ? theme.surfaceAlt : k.bg, borderColor: on ? k.border : 'transparent' },
                  !on && !n && styles.tileZero,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${k.label}, ${n}`}
              >
                {on && (
                  <View style={styles.tileCheck}>
                    <TileCheck color={k.border} />
                  </View>
                )}
                <View style={styles.tileArt}>
                  <k.Art size={34} />
                </View>
                <Text style={styles.tileCount}>{n}</Text>
                <Text style={[styles.tileLabel, { color: theme.isDark ? theme.textSecondary : k.fg }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                  {k.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {!fixedKind && meta.expiring > 0 && (
        <View style={styles.expiring}>
          <AlertTriangleIcon size={17} color={theme.isDark ? '#FDD663' : '#B06000'} />
          <Text style={styles.expiringText}>{plural(meta.expiring, 'document')} expiring within 30 days or already expired.</Text>
        </View>
      )}
      {!!error && (
        <View style={styles.banner}>
          <CrmErrorBanner message={error} onRetry={error && !busy ? () => setReloadKey((n) => n + 1) : undefined} />
        </View>
      )}
      {!firstLoad && items.length > 0 && (
        <View style={styles.sectionHead}>
          <Text style={styles.sectionTitle}>{sectionTitle}</Text>
          <Text style={styles.sectionCount}>{meta.total}</Text>
        </View>
      )}
    </View>
  );

  const renderItem = ({ item: d }: { item: ClientDocument }) => {
    const art = KIND_ART[d.kind] || KIND_ART.bestserve;
    const { sub, pill } = describe(d);
    const tappable = d.kind === 'photos' || !!d.download;
    const inv = d.kind === 'invoice' && kind !== 'return_copy' ? invoiceStatus(d) : null; // the Return copies tab shows a › instead
    return (
      <Pressable onPress={() => onPressItem(d)} disabled={!tappable} style={({ pressed }) => [styles.card, pressed && styles.pressed]} accessibilityRole={tappable ? 'button' : undefined} accessibilityLabel={d.title}>
        <View style={[styles.art, { backgroundColor: theme.isDark ? 'rgba(255,255,255,0.08)' : art.bg }]}>
          <art.Art size={34} />
        </View>
        <View style={styles.flex1}>
          <Text style={styles.title} numberOfLines={1}>
            {d.title}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            {sub}
          </Text>
          {!!pill && <Pill tone={pill.tone} label={pill.label} style={styles.pillBelow} />}
        </View>
        {busy === d.key ? (
          <ActivityIndicator color={blue} />
        ) : inv ? (
          <View style={styles.right}>
            <Text style={styles.amount}>{formatMoney(d.amount)}</Text>
            <Pill tone={inv.tone} label={inv.label} dot style={{ alignSelf: 'flex-end' }} />
          </View>
        ) : tappable ? (
          <ChevronRightIcon size={16} color={theme.textMuted} />
        ) : null}
      </Pressable>
    );
  };

  // File popup summary line.
  const fileMeta = (d: ClientDocument) => {
    if (d.kind === 'invoice') return [formatMoney(d.amount), invoiceStatus(d).label].join(' · ');
    const type = String(d.file_type || 'application/pdf').includes('pdf') ? 'PDF' : String(d.file_type || '').split('/').pop()?.toUpperCase();
    return [type, fileSize(d.size_bytes), formatDate(d.date, { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · ');
  };
  const selArt = selected ? KIND_ART[selected.kind] || KIND_ART.bestserve : null;
  const emptyFiltered = !!search || !!rangeLabel;

  return (
    <ClientPage title={title} back>
      <FlatList
        data={firstLoad ? [] : items}
        keyExtractor={(d) => d.key}
        renderItem={renderItem}
        ListHeaderComponent={
          <>
            <RefreshBanner refreshing={refreshing} />
            {header}
          </>
        }
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        onEndReachedThreshold={0.4}
        onEndReached={() => canLoadMore && setPage((p) => p + 1)}
        refreshControl={brandRefreshControl(refreshing, onRefresh)}
        ListEmptyComponent={
          firstLoad ? (
            <View style={{ marginTop: 10 }}>
              {Array.from({ length: 5 }).map((_, i) => (
                <View key={i} style={styles.skeletonCard}>
                  <CrmSkeleton width={52} height={52} radius={26} />
                  <View style={styles.flex1}>
                    <CrmSkeleton height={14} width="70%" />
                    <CrmSkeleton height={12} width="45%" style={{ marginTop: 8 }} />
                  </View>
                </View>
              ))}
            </View>
          ) : error ? undefined : (
            <View style={styles.empty}>
              <View style={styles.emptyArt}>{fixedKind === 'audit' ? <AuditArt size={64} /> : shownKind && kind ? <shownKind.Art size={64} /> : <DocumentsArt size={64} />}</View>
              <Text style={styles.emptyTitle}>{emptyFiltered ? 'Nothing found' : fixedKind === 'audit' ? 'No audit reports yet' : (kind && EMPTY_TITLE[kind as DocKind]) || 'No documents yet'}</Text>
              <Text style={styles.emptySub}>
                {emptyFiltered
                  ? fixedKind ? 'Try another search or date.' : 'Try another search, type or date.'
                  : fixedKind === 'audit'
                    ? 'Reports from our hygiene and pest audits will appear here.'
                    : kind === 'return_copy'
                      ? 'Signed or stamped copies of your invoices will appear here once BestServe receives them.'
                      : fixedKind === 'invoice'
                      ? 'Invoices from BestServe will appear here.'
                      : 'When BestServe shares one with you, it will appear here.'}
              </Text>
            </View>
          )
        }
        ListFooterComponent={loading && page > 1 ? <View style={styles.more}><ActivityIndicator color={blue} /></View> : undefined}
      />

      {/* Date filter */}
      <DateFilterPopup visible={dateOpen} value={range} onClose={() => setDateOpen(false)} onChange={setRange} allOption />

      {/* Open / save / share */}
      <Popup visible={!!selected} onClose={() => setSelected(null)}>
        {!!selected && !!selArt && (
          <>
            <View style={styles.fileHead}>
              <View style={[styles.fileArt, { backgroundColor: theme.isDark ? 'rgba(255,255,255,0.08)' : selArt.bg }]}>
                <selArt.Art size={46} />
              </View>
              <Text style={styles.fileTitle} numberOfLines={2}>
                {selected.title}
              </Text>
              <Text style={styles.fileMeta}>{fileMeta(selected)}</Text>
            </View>
            <View style={styles.iconRow}>
              <Pressable onPress={() => act(selected, 'open')} style={({ pressed }) => [styles.iconBtn, styles.iconBtnMain, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Open">
                <ExternalLinkIcon size={24} color={theme.isDark ? '#0B1B3A' : '#FFFFFF'} />
              </Pressable>
              <Pressable onPress={() => act(selected, 'save')} style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Save">
                <DownloadIcon size={24} color={blue} />
              </Pressable>
              <Pressable onPress={() => act(selected, 'share')} style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Share">
                <SendIcon size={23} color={blue} />
              </Pressable>
            </View>
            {!!selected.return_copy?.photos.length && (
              <Pressable onPress={() => openReturnCopy(selected)} style={({ pressed }) => [styles.copyBtn, pressed && styles.pressed]} accessibilityRole="button"
                accessibilityLabel={`View return copy, ${plural(selected.return_copy.photos.length, 'photo')}`}>
                <Text style={styles.copyBtnText}>View return copy ({plural(selected.return_copy.photos.length, 'photo')})</Text>
                <Text style={styles.copyBtnSub}>Received {formatDate(selected.return_copy.received_on, { day: 'numeric', month: 'short', year: 'numeric' })}</Text>
              </Pressable>
            )}
          </>
        )}
      </Popup>
      <PhotoViewer
        path={copyPhoto?.path ?? null}
        onClose={() => setCopyView(null)}
        onDownload={downloadCopyPhoto}
        counter={copyView && copyPhotos.length > 1 ? `${copyView.index + 1} / ${copyPhotos.length}` : undefined}
        onPrev={copyView && copyView.index > 0 ? () => setCopyView({ ...copyView, index: copyView.index - 1 }) : undefined}
        onNext={copyView && copyView.index < copyPhotos.length - 1 ? () => setCopyView({ ...copyView, index: copyView.index + 1 }) : undefined}
      />
      <BrandLoaderOverlay visible={!!busy} message="Preparing the document" />
    </ClientPage>
  );
}

export const ClientAuditsScreen = () => <ClientDocumentsScreen fixedKind="audit" title="Audit reports" />;
