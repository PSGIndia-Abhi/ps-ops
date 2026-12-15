import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, StatusBar, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';
import { useAuth } from '../../auth/AuthContext';
import { countNewInvoices, getNewCounts, type NewCounts } from '../newItems';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';
import { BrandMark } from '../../components/BrandMark';
import { brandRefreshControl, RefreshOverlay } from '../../components/BrandRefresh';
import { ChevronRightIcon } from '../../components/icons';
import { PinMark } from '../ui/JobArt';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner } from '../../crm/ui/CrmScreen';
import { shadows, spacing, typography } from '../../theme';
import { getClientDashboard, type ClientDashboard } from '../api';
import { useClientPortal } from '../ClientPortalContext';
import { RISK_STYLE, SUPPORT_CONTACT, periodRange } from '../format';
import type { ClientStackParamList } from '../navigation';
import { ICON_DEEP, SearchGlyph } from '../ui/ClientIcons';
import { CompanyMonogram } from '../ui/CompanyMonogram';
import { UserAvatar } from '../ui/UserAvatar';
import { AuditArt, BookServiceArt, HomeHeroArt, ComplaintArt, DocumentsArt, InvoiceArt, JobsArt, PhotosArt, SupportArt, VisitsArt } from '../ui/IllustratedIcons';
import { OutletSheet } from '../ui/OutletPicker';
import { PAGE_BG } from '../ui/page';
import { HomeOverview, HomeOverviewSkeleton } from '../ui/HomeOverview';

type Nav = NavigationProp<ClientStackParamList>;
type Art = React.ComponentType<{ size?: number }>;

/** Hero colours: top, bottom, and a soft lavender glow (light and dark). */
const HERO = {
  light: ['#C9DCFF', '#EEF3FF', '#E4D9FF'],
  dark: ['#1B2B4A', '#121B2E', '#2A2350'],
} as const;
/** Height of the curved edge at the bottom of the hero. */
const HERO_CURVE = 26;


const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: PAGE_BG(t) },
  flex1: { flex: 1 },
  pressed: { opacity: 0.7 },
  statusStrip: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
    backgroundColor: PAGE_BG(t),
    borderBottomWidth: 1,
    borderBottomColor: t.isDark ? 'rgba(255,255,255,0.06)' : '#EEF1F6',
    shadowColor: '#0B1230',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 3,
  },
  statusFrost: {
    backgroundColor: t.isDark ? 'rgba(18,27,46,0.9)' : 'rgba(244,247,255,0.9)',
    borderBottomWidth: 0,
    shadowOpacity: 0,
    elevation: 0,
  },
  statusFade: { position: 'absolute' as const, left: 0, right: 0, bottom: -14 },

  // Hero
  hero: { paddingBottom: spacing.xs + HERO_CURVE },
  heroBg: { position: 'absolute' as const, top: 0, left: 0 },
  topRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  logoDisc: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: '#FFFFFF',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    shadowColor: '#1A3A7A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 3,
  },
  brandName: { fontSize: 20, fontWeight: '800' as const, color: t.isDark ? '#E6E9F2' : '#16224A', letterSpacing: 0.2 },
  searchRow: { paddingHorizontal: spacing.lg, marginTop: 12 },
  search: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    height: 50,
    borderRadius: 25,
    paddingLeft: 16,
    paddingRight: 16,
    backgroundColor: t.isDark ? t.surface : '#FFFFFF',
    ...shadows.card,
  },
  searchText: { ...typography.body, fontSize: 15, color: t.textMuted, flex: 1 },
  tileRing: { borderRadius: 999, borderWidth: 2.5, borderColor: t.isDark ? t.surface : '#FFFFFF', overflow: 'hidden' as const },
  banner: { flexDirection: 'row' as const, alignItems: 'flex-end' as const, paddingLeft: spacing.lg, paddingRight: spacing.sm, marginTop: spacing.md },
  brandRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, alignSelf: 'flex-start' as const, paddingLeft: 6, paddingRight: 12, paddingVertical: 5, borderRadius: 999, backgroundColor: t.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.75)' },
  brandText: { ...typography.captionMedium, fontSize: 12, color: t.textSecondary },
  company: { fontSize: 23, lineHeight: 28, fontWeight: '800' as const, color: t.textPrimary, marginTop: 4 },
  outlet: { ...typography.body, fontSize: 15, color: t.textSecondary, flexShrink: 1 },
  outletRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 5, marginTop: 4 },
  link: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, marginTop: spacing.sm + 2, alignSelf: 'flex-start' as const },
  linkText: { fontSize: 15, fontWeight: '600' as const, color: t.isDark ? '#8AB4F8' : ICON_DEEP },
  linkCircle: { width: 30, height: 30, borderRadius: 15, backgroundColor: t.isDark ? '#8AB4F8' : ICON_DEEP, alignItems: 'center' as const, justifyContent: 'center' as const },

  // Actions
  actions: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, paddingHorizontal: spacing.sm, marginTop: spacing.md },
  action: { width: '25%' as const, alignItems: 'center' as const, paddingVertical: 6 },
  artTile: { width: 58, height: 58, borderRadius: 29, backgroundColor: t.isDark ? 'rgba(138,180,248,0.12)' : '#EEF3FD', alignItems: 'center' as const, justifyContent: 'center' as const },
  // "New" count on a tile: green circle, white number, ringed in the page colour.
  badge: {
    position: 'absolute' as const,
    top: -2,
    right: -4,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 5,
    borderRadius: 11,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: '#1E8E3E',
    borderWidth: 2,
    borderColor: t.isDark ? '#0F1420' : '#FFFFFF',
  },
  badgeText: { color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' as const, lineHeight: 14 },
  actionLabel: { ...typography.body, fontSize: 12.5, lineHeight: 16, color: t.textPrimary, marginTop: 6, textAlign: 'center' as const },

  section: { paddingHorizontal: spacing.lg, marginTop: spacing.xl },

  footer: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 6, marginTop: spacing.xxl },
  footerText: { ...typography.caption, color: t.textMuted },
});

export function ClientDashboardScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const { styles, theme } = useCrmStyles(factory);
  const { portal, outlets, outletId, setOutletId, outletName, companyName, isCompanyAdmin } = useClientPortal();

  const [outletSheet, setOutletSheet] = useState(false);
  // Home always covers the last 30 days (the "Service health" card with its period picker was removed).
  const range = useMemo(() => periodRange('30d'), []);

  const [data, setData] = useState<ClientDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const { user, session } = useAuth();
  const seenScope = String(user?.id ?? session?.userId ?? '');
  const [fresh, setFresh] = useState<NewCounts | null>(null);
  const [newInvoices, setNewInvoices] = useState(0);

  // New-item badges: checked each time Home comes into view (e.g. back from a page that cleared them).
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getNewCounts(seenScope).then((c) => alive && setFresh(c));
      if (isCompanyAdmin) countNewInvoices(seenScope).then((n) => alive && setNewInvoices(n));
      return () => {
        alive = false;
      };
    }, [seenScope, isCompanyAdmin]),
  );
  const [heroSize, setHeroSize] = useState<{ w: number; h: number } | null>(null);
  const [pastHero, setPastHero] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getClientDashboard({ from: range.from, to: range.to, siteId: outletId || undefined })
      .then((body) => {
        if (!alive) return;
        setData(body);
        setError(null);
      })
      .catch((err: Error) => alive && setError(err.message || 'Failed to load your dashboard'))
      .finally(() => {
        if (!alive) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      alive = false;
    };
  }, [range.from, range.to, outletId, reloadKey]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setReloadKey((n) => n + 1);
    getNewCounts(seenScope).then(setFresh);
    if (isCompanyAdmin) countNewInvoices(seenScope).then(setNewInvoices);
  }, [seenScope, isCompanyAdmin]);

  const k = data?.kpis;
  const nextVisit = data?.upcoming_visits?.[0];
  const multi = outlets.length > 1;
  const single = outlets[0];
  const firstLoad = loading && !data;
  const heroColors = theme.isDark ? HERO.dark : HERO.light;
  // Worst audit risk across the outlets in view.
  const RISK_ORDER = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  const risks = (data?.outlets || [])
    .filter((o) => !outletId || o.id === outletId)
    .map((o) => String(o.audit_risk || '').toUpperCase())
    .filter((r) => RISK_ORDER.includes(r));
  const worst = risks.sort((x, y) => RISK_ORDER.indexOf(x) - RISK_ORDER.indexOf(y))[0];
  const auditRisk = worst ? RISK_STYLE[worst]?.label || null : null;

  const outletTitle = multi ? (outletId ? outletName(outletId) : `All ${outlets.length} outlets`) : [single?.name, single?.city].filter(Boolean).join(', ') || 'Your outlet';
  const openOutlet = () => (multi ? setOutletSheet(true) : single ? navigation.navigate('ClientOutletDetail', { siteId: single.id }) : navigation.navigate('ClientOutlets'));
  // Overview "View all": the full page for what is in view - that outlet's detail, or every outlet.
  const viewAll = () => {
    const siteId = multi ? outletId : single?.id;
    if (siteId) navigation.navigate('ClientOutletDetail', { siteId });
    else navigation.navigate('ClientOutlets');
  };

  // Order the client asked for: Jobs, Photos, Audit reports, Complaints, Book a service, Documents, Invoices, Support.
  const actions: { key: string; label: string; Icon: Art; onPress: () => void; badge?: number }[] = [
    { key: 'jobs', label: 'Jobs', Icon: JobsArt, onPress: () => navigation.navigate('Jobs') },
    { key: 'photos', label: 'Service\nphotos', Icon: PhotosArt, onPress: () => navigation.navigate('ClientPhotos'), badge: fresh?.photos },
    { key: 'audits', label: 'Audit\nreports', Icon: AuditArt, onPress: () => navigation.navigate('ClientAudits'), badge: fresh?.audits },
    { key: 'complaint', label: 'Complaints', Icon: ComplaintArt, onPress: () => navigation.navigate('Complaints'), badge: fresh?.complaints },
    { key: 'request', label: 'Book a\nservice', Icon: BookServiceArt, onPress: () => navigation.navigate('ClientRequestService') },
    { key: 'docs', label: 'Documents', Icon: DocumentsArt, onPress: () => navigation.navigate('ClientDocuments'), badge: fresh?.docs },
    // Head office: Invoices (with a "new" badge); outlet logins (no invoices): the Job report.
    isCompanyAdmin
      ? { key: 'invoices', label: 'Invoices', Icon: InvoiceArt, onPress: () => navigation.navigate('ClientDocuments', { kind: 'invoice' }), badge: newInvoices }
      : { key: 'report', label: 'Job\nreport', Icon: VisitsArt, onPress: () => navigation.navigate('ClientJobReport', { from: '', to: '', label: '' }) },
    { key: 'support', label: 'Support', Icon: SupportArt, onPress: () => Linking.openURL(`tel:${SUPPORT_CONTACT.phone}`) },
  ];


  return (
    <View style={styles.screen}>
      <StatusBar barStyle={theme.isDark ? 'light-content' : 'dark-content'} />
      {/* The hero runs behind the status bar and scrolls away naturally. Once the page is scrolled
          past it, a white bar sits behind the clock so content never runs under it. */}
      {scrolled && (
        <View style={[styles.statusStrip, !pastHero && styles.statusFrost, { height: insets.top }]} pointerEvents="none">
          {/* A short fade under the frosted bar, so it has no hard edge over the hero. */}
          {!pastHero && (
            <Svg style={styles.statusFade} width="100%" height={14}>
              <Defs>
                <LinearGradient id="statusFade" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={theme.isDark ? '#121B2E' : '#F4F7FF'} stopOpacity="0.9" />
                  <Stop offset="1" stopColor={theme.isDark ? '#121B2E' : '#F4F7FF'} stopOpacity="0" />
                </LinearGradient>
              </Defs>
              <Path d="M0 0 H2000 V14 H0 Z" fill="url(#statusFade)" />
            </Svg>
          )}
        </View>
      )}

      <ScrollView
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 48) + spacing.xl }}
        showsVerticalScrollIndicator={false}
        refreshControl={brandRefreshControl(refreshing, onRefresh)}
        scrollEventThrottle={32}
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y;
          const past = !!heroSize && y > heroSize.h - insets.top - 12;
          if (past !== pastHero) setPastHero(past);
          const moved = y > 6;
          if (moved !== scrolled) setScrolled(moved);
        }}
      >
        {/* Hero: search, company, illustration */}
        <View style={[styles.hero, { paddingTop: insets.top }]} onLayout={(e) => setHeroSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
          {!!heroSize && (
            <Svg style={styles.heroBg} width={heroSize.w} height={heroSize.h} pointerEvents="none">
              <Defs>
                <LinearGradient id="homeHero" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={heroColors[0]} stopOpacity="1" />
                  <Stop offset="1" stopColor={heroColors[1]} stopOpacity="1" />
                </LinearGradient>
                <RadialGradient id="homeGlow" cx="0.85" cy="0.78" r="0.55">
                  <Stop offset="0" stopColor={heroColors[2]} stopOpacity="0.9" />
                  <Stop offset="1" stopColor={heroColors[2]} stopOpacity="0" />
                </RadialGradient>
              </Defs>
              {/* The hero, with a gentle curve into the white page at the bottom. */}
              <Path
                d={`M0 0 H${heroSize.w} V${heroSize.h - HERO_CURVE} Q${heroSize.w * 0.5} ${heroSize.h + HERO_CURVE * 0.6} 0 ${heroSize.h - HERO_CURVE} Z`}
                fill="url(#homeHero)"
              />
              <Path
                d={`M0 0 H${heroSize.w} V${heroSize.h - HERO_CURVE} Q${heroSize.w * 0.5} ${heroSize.h + HERO_CURVE * 0.6} 0 ${heroSize.h - HERO_CURVE} Z`}
                fill="url(#homeGlow)"
              />
              {/* soft decorative bubbles and rings */}
              <Circle cx={heroSize.w * 0.95} cy={heroSize.h * 0.5} r={64} fill="#FFFFFF" fillOpacity={theme.isDark ? 0.03 : 0.22} />
              <Circle cx={heroSize.w * 0.95} cy={heroSize.h * 0.5} r={96} fill="none" stroke="#FFFFFF" strokeOpacity={theme.isDark ? 0.05 : 0.35} strokeWidth={1.2} />
              <Circle cx={heroSize.w * 0.06} cy={heroSize.h * 0.62} r={34} fill="#FFFFFF" fillOpacity={theme.isDark ? 0.03 : 0.18} />
            </Svg>
          )}
          {/* Brand row: logo + name, notifications, profile */}
          <View style={styles.topRow}>
            <View style={styles.logoDisc}>
              <BrandMark size={28} />
            </View>
            <View style={styles.flex1}>
              <Text style={styles.brandName}>BestServe</Text>
            </View>
            <Pressable onPress={() => navigation.navigate('ClientProfile')} style={({ pressed }) => [styles.tileRing, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Profile">
              <UserAvatar size={40} fallback={<CompanyMonogram name={companyName} colorKey={portal?.companies?.[0]?.id} size={40} style={{ borderRadius: 20 }} />} />
            </Pressable>
          </View>

          {/* Search */}
          <View style={styles.searchRow}>
            <Pressable onPress={() => navigation.navigate('ClientSearch')} style={({ pressed }) => [styles.search, pressed && styles.pressed]} accessibilityRole="search" accessibilityLabel="Search jobs, services and documents">
              <SearchGlyph size={19} color={theme.textPrimary} />
              <Text style={styles.searchText} numberOfLines={1}>
                Search jobs, services...
              </Text>
            </Pressable>
          </View>

          <View style={styles.banner}>
            <View style={[styles.flex1, { paddingBottom: spacing.sm }]}>
              <Text style={styles.company} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.7}>
                {companyName}
              </Text>
              <View style={styles.outletRow}>
                <PinMark size={20} />
                <Text style={styles.outlet} numberOfLines={1}>
                  {outletTitle}
                </Text>
              </View>
              <Pressable onPress={openOutlet} style={({ pressed }) => [styles.link, pressed && styles.pressed]} accessibilityRole="button">
                <Text style={styles.linkText}>{multi ? 'Change outlet' : 'View outlet'}</Text>
                <View style={styles.linkCircle}>
                  <ChevronRightIcon size={17} color={theme.isDark ? '#0B1220' : '#FFFFFF'} />
                </View>
              </Pressable>
            </View>
            <HomeHeroArt width={132} height={106} />
          </View>
        </View>

        {/* Quick actions - BestServe illustrated icons on soft circles */}
        <View style={styles.actions}>
          {actions.map((a) => (
            <Pressable
              key={a.key}
              onPress={a.onPress}
              style={({ pressed }) => [styles.action, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`${a.label.replace('\n', ' ')}${a.badge ? `, ${a.badge} new` : ''}`}
            >
              <View style={styles.artTile}>
                <a.Icon size={42} />
                {!!a.badge && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{a.badge > 9 ? '9+' : a.badge}</Text>
                  </View>
                )}
              </View>
              <Text style={styles.actionLabel} numberOfLines={2}>
                {a.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {!!error && (
          <View style={styles.section}>
            <CrmErrorBanner message={error} onRetry={() => setReloadKey((n) => n + 1)} />
          </View>
        )}

        {/* Overview - complaints, audit, documents, and the next visit */}
        <View style={styles.section}>
          {firstLoad ? (
            <HomeOverviewSkeleton />
          ) : k ? (
            <HomeOverview
              openComplaints={k.open_complaints}
              auditRisk={auditRisk}
              pendingInvoices={k.pending_invoices}
              overdueInvoices={k.overdue_invoices}
              pendingAmount={k.pending_amount}
              showInvoices={isCompanyAdmin}
              missedVisits={k.visits_missed}
              onMissed={() => navigation.navigate('Jobs')}
              nextVisit={nextVisit}
              onViewAll={viewAll}
              onComplaints={() => navigation.navigate('Complaints')}
              onAudits={() => navigation.navigate('ClientAudits')}
              onInvoices={() => navigation.navigate('ClientDocuments', { kind: 'invoice' })}
              onOpenJob={(jobId) => navigation.navigate('ClientJobDetail', { jobId })}
              onBook={() => navigation.navigate('ClientRequestService')}
            />
          ) : null}
        </View>

        <View style={styles.footer}>
          <BrandMark size={16} />
          <Text style={styles.footerText}>Serviced by BestServe</Text>
        </View>
      </ScrollView>

      {/* Pull-to-refresh: a floating loader over the page, so the page itself does not move. */}
      <RefreshOverlay refreshing={refreshing} top={insets.top + 18} />

      <OutletSheet visible={outletSheet} onClose={() => setOutletSheet(false)} outlets={outlets} value={outletId} onChange={setOutletId} />
    </View>
  );
}

