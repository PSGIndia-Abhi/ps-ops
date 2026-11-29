import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { brandRefreshControl, RefreshBanner } from '../../components/BrandRefresh';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { BriefcaseIcon, CloseIcon, PinIcon, ShieldIcon, SparkleIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner, CrmSkeleton } from '../../crm/ui/CrmScreen';
import { ActionSheet } from '../../tasks/ui/sheets';
import { spacing, typography } from '../../theme';
import { getClientDashboard, listJobs, type ClientJob, type DashboardKpis, type JobListResponse, type JobStatusFilter, type OutletSummary } from '../api';
import { useClientPortal } from '../ClientPortalContext';
import { formatDate, periodRange, relativeDay, serviceLabel, statusInfo } from '../format';
import type { ClientStackParamList } from '../navigation';
import { FilterPill } from '../ui/home';
import { ANY_TIME, DateFilterButton, DateFilterChip, rangeLabel, type DateRange } from '../ui/DateFilter';
import { JobsSummary, OutletCircles } from '../ui/JobsDashboard';
import { ChipRow, ClientPage, SOFT, TONES, type ToneKey } from '../ui/page';

// Visits are not listed on their own: each job shows its visit progress and next visit, and the
// job detail page lists every visit.
const JOB_CHIPS: { key: JobStatusFilter; label: string; count: keyof JobListResponse['counts'] }[] = [
  { key: 'active', label: 'Active', count: 'active' },
  { key: 'in_progress', label: 'In progress', count: 'in_progress' },
  { key: 'completed', label: 'Completed', count: 'completed' },
  { key: '', label: 'All', count: 'all' },
];
/** Status tone -> Google-style tonal colour. */
export const STATUS_TONE: Record<string, ToneKey> = { info: 'blue', warning: 'amber', success: 'green', danger: 'red', neutral: 'slate', accent: 'violet' };

export function serviceIcon(code: string | null | undefined): { Icon: React.ComponentType<{ size?: number; color?: string }>; tone: ToneKey } {
  const c = String(code || '').toUpperCase();
  if (c === 'PEST') return { Icon: ShieldIcon, tone: 'green' };
  if (c === 'DEEP') return { Icon: SparkleIcon, tone: 'teal' };
  if (c === 'BOTH') return { Icon: SparkleIcon, tone: 'indigo' };
  return { Icon: BriefcaseIcon, tone: 'blue' };
}

function SearchGlyph({ color }: { color: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24">
      <Circle cx={11} cy={11} r={6.5} stroke={color} strokeWidth={2.2} fill="none" />
      <Path d="M16 16l4 4" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
    </Svg>
  );
}

const factory = (t: CrmTheme) => ({
  flex1: { flex: 1 },
  pressed: { opacity: 0.7 },
  searchRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, marginHorizontal: spacing.lg, marginTop: 14 },
  search: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    height: 50,
    paddingHorizontal: 16,
    borderRadius: 25,
    backgroundColor: t.isDark ? t.surface : '#FFFFFF',
    borderWidth: 1.5,
    borderColor: t.isDark ? 'rgba(168,199,250,0.35)' : '#A9C4F5',
  },
  searchInput: { flex: 1, ...typography.body, color: t.textPrimary, paddingVertical: 0 },
  filters: { flexDirection: 'row' as const, gap: spacing.xs, paddingHorizontal: spacing.lg, marginTop: spacing.sm },
  list: { paddingBottom: spacing.xxxl },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  divider: { height: 1, backgroundColor: t.border, marginLeft: spacing.lg + 44 + spacing.md },
  circle: { width: 44, height: 44, borderRadius: 22, alignItems: 'center' as const, justifyContent: 'center' as const },
  title: { ...typography.bodyMedium, color: t.textPrimary },
  sub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  meta: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginTop: 6 },
  track: { width: 64, height: 5, borderRadius: 3, backgroundColor: SOFT(t), overflow: 'hidden' as const },
  fill: { height: 5, borderRadius: 3, backgroundColor: TONES.green.fg },
  metaText: { ...typography.caption, fontSize: 12, color: t.textSecondary },
  right: { alignItems: 'flex-end' as const, gap: 4 },
  status: { ...typography.captionMedium, fontSize: 12.5 },
  when: { ...typography.caption, fontSize: 12, color: t.textMuted },
  empty: { alignItems: 'center' as const, paddingTop: spacing.xxxl, paddingHorizontal: spacing.xl, gap: spacing.sm },
  emptyCircle: { width: 72, height: 72, borderRadius: 36, backgroundColor: SOFT(t), alignItems: 'center' as const, justifyContent: 'center' as const },
  emptyTitle: { ...typography.subtitle, color: t.textPrimary },
  emptySub: { ...typography.body, color: t.textMuted, textAlign: 'center' as const },
  footer: { paddingVertical: spacing.lg, alignItems: 'center' as const },
  skeletonRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  error: { paddingHorizontal: spacing.lg, marginTop: spacing.sm },
});

export function ClientJobsScreen() {
  const navigation = useNavigation<NavigationProp<ClientStackParamList>>();
  const { styles, theme } = useCrmStyles(factory);
  const { outlets, outletId, setOutletId, outletName } = useClientPortal();

  const [jobStatus, setJobStatus] = useState<JobStatusFilter>('active');
  const [summaries, setSummaries] = useState<OutletSummary[]>([]);
  const [service, setService] = useState('');
  const [serviceSheet, setServiceSheet] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');

  const [jobs, setJobs] = useState<ClientJob[]>([]);
  const [jobMeta, setJobMeta] = useState<{ total: number; counts: Partial<JobListResponse['counts']>; services: string[] }>({ total: 0, counts: {}, services: [] });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [dates, setDates] = useState<DateRange>(ANY_TIME);
  const [kpis, setKpis] = useState<DashboardKpis | null>(null);

  // Visit numbers need a period: the chosen dates, else this month.
  const visitRange = useMemo(() => (dates.from && dates.to ? { from: dates.from, to: dates.to } : periodRange('month')), [dates.from, dates.to]);
  const periodLabel = dates.preset === 'any' ? 'This month' : rangeLabel(dates);

  // Summary numbers for the outlet in view (and, for "All", each outlet's flags on the circles).
  useEffect(() => {
    let alive = true;
    setKpis(null);
    getClientDashboard({ from: visitRange.from, to: visitRange.to, siteId: outletId || undefined })
      .then((d) => {
        if (!alive) return;
        setKpis(d.kpis);
        if (!outletId) setSummaries(d.outlets);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [outletId, visitRange.from, visitRange.to, reloadKey]);

  // Debounce the search box.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Any filter change starts again from page 1.
  const filterKey = `${jobStatus}|${service}|${search}|${outletId}|${dates.from}|${dates.to}|${reloadKey}`;
  const lastKey = useRef(filterKey);
  if (lastKey.current !== filterKey) {
    lastKey.current = filterKey;
    if (page !== 1) setPage(1);
  }

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const siteId = outletId || undefined;
    listJobs({ page, siteId, status: jobStatus, service, search, from: dates.from || undefined, to: dates.to || undefined })
      .then((body) => {
        if (!alive) return;
        setJobs((prev) => (page === 1 ? body.jobs : [...prev, ...body.jobs]));
        setJobMeta({ total: body.total, counts: body.counts, services: body.services });
      })
      .then(() => alive && setError(null))
      .catch((err: Error) => alive && setError(err.message || 'Could not load'))
      .finally(() => {
        if (!alive) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      alive = false;
    };
  }, [filterKey, page, jobStatus, service, search, outletId, dates.from, dates.to]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setReloadKey((n) => n + 1);
  }, []);

  const items = jobs;
  const total = jobMeta.total;
  const canLoadMore = !loading && items.length < total;
  const openJob = (jobId: string) => navigation.navigate('ClientJobDetail', { jobId });

  const header = (
    <View>
      <OutletCircles outlets={outlets} value={outletId} onChange={setOutletId} summaries={summaries} />
      <JobsSummary
        active={jobMeta.counts.active}
        upcoming={kpis?.upcoming_visits}
        missed={kpis?.visits_missed}
        loading={!kpis}
        periodLabel={periodLabel}
        onActive={() => setJobStatus('active')}
        onReport={() => navigation.navigate('ClientJobReport', { from: dates.from, to: dates.to, label: dates.preset === 'any' ? '' : rangeLabel(dates) })}
      />
      <View style={styles.searchRow}>
        <View style={styles.search}>
          <SearchGlyph color={theme.isDark ? '#A8C7FA' : '#0B57D0'} />
          <TextInput
            value={searchInput}
            onChangeText={setSearchInput}
            placeholder="Search jobs"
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
        <DateFilterButton value={dates} onChange={setDates} />
      </View>
      {(dates.preset !== 'any' || jobMeta.services.length > 1) && (
        <View style={styles.filters}>
          <DateFilterChip value={dates} onClear={() => setDates(ANY_TIME)} />
          {jobMeta.services.length > 1 && <FilterPill label={service ? serviceLabel(service) : 'All services'} onPress={() => setServiceSheet(true)} />}
        </View>
      )}
      <ChipRow options={JOB_CHIPS.map((c) => ({ key: c.key, label: c.label, count: jobMeta.counts[c.count] }))} value={jobStatus} onChange={setJobStatus} style={{ marginTop: spacing.sm }} />
      {!!error && (
        <View style={styles.error}>
          <CrmErrorBanner message={error} onRetry={() => setReloadKey((n) => n + 1)} />
        </View>
      )}
    </View>
  );

  const renderJob = (j: ClientJob) => {
    const st = statusInfo(j.status);
    const tone = TONES[STATUS_TONE[st.tone] || 'slate'];
    const svc = serviceIcon(j.service_type);
    const pct = j.visits_total ? Math.round((j.visits_done / j.visits_total) * 100) : 0;
    return (
      <Pressable onPress={() => openJob(j.id)} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button">
        <View style={[styles.circle, { backgroundColor: TONES[svc.tone].bg }]}>
          <svc.Icon size={20} color={TONES[svc.tone].fg} />
        </View>
        <View style={styles.flex1}>
          <Text style={styles.title} numberOfLines={1}>
            {serviceLabel(j.service_type)}
            {j.sub_service ? ` · ${j.sub_service}` : ''}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            #{j.code || '—'} · {j.site_name || '—'}
          </Text>
          {j.visits_total > 0 && (
            <View style={styles.meta}>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${pct}%` }]} />
              </View>
              <Text style={styles.metaText}>
                {j.visits_done}/{j.visits_total} visits
              </Text>
            </View>
          )}
        </View>
        <View style={styles.right}>
          <Text style={[styles.status, { color: tone.fg }]}>{st.label}</Text>
          <Text style={styles.when}>
            {j.status === 'COMPLETED' ? formatDate(j.completed_at || j.last_visit, { day: 'numeric', month: 'short' }) : j.next_visit ? relativeDay(j.next_visit) : 'No visit yet'}
          </Text>
        </View>
      </Pressable>
    );
  };

  const firstLoad = loading && page === 1 && items.length === 0;

  return (
    <ClientPage back title="Jobs" subtitle={outletId ? outletName(outletId) : outlets.length > 1 ? 'All outlets' : outlets[0]?.name || undefined}>
      <FlatList
        data={firstLoad ? [] : items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => renderJob(item)}
        ItemSeparatorComponent={() => <View style={styles.divider} />}
        ListHeaderComponent={
          <>
            <RefreshBanner refreshing={refreshing} />
            {header}
          </>
        }
        contentContainerStyle={[styles.list, { paddingBottom: spacing.xxl }]}
        keyboardShouldPersistTaps="handled"
        onEndReachedThreshold={0.4}
        onEndReached={() => canLoadMore && setPage((p) => p + 1)}
        refreshControl={brandRefreshControl(refreshing, onRefresh)}
        ListEmptyComponent={
          firstLoad ? (
            <View>
              {Array.from({ length: 6 }).map((_, i) => (
                <View key={i} style={styles.skeletonRow}>
                  <CrmSkeleton width={44} height={44} radius={22} />
                  <View style={styles.flex1}>
                    <CrmSkeleton height={14} width="70%" />
                    <CrmSkeleton height={12} width="45%" style={{ marginTop: 8 }} />
                  </View>
                </View>
              ))}
            </View>
          ) : error ? undefined : (
            <View style={styles.empty}>
              <View style={styles.emptyCircle}>
                <BriefcaseIcon size={28} color={theme.textMuted} />
              </View>
              <Text style={styles.emptyTitle}>No jobs here</Text>
              <Text style={styles.emptySub}>{search ? 'Nothing matches your search.' : 'Try another filter, or request a new service.'}</Text>
            </View>
          )
        }
        ListFooterComponent={
          loading && page > 1 ? (
            <View style={styles.footer}>
              <ActivityIndicator color={theme.primary} />
            </View>
          ) : undefined
        }
      />

      <ActionSheet
        visible={serviceSheet}
        onClose={() => setServiceSheet(false)}
        title="Service"
        actions={[
          { key: '', label: 'All services', selected: !service, icon: <PinIcon size={18} color={theme.primary} />, onPress: () => (setService(''), setServiceSheet(false)) },
          ...jobMeta.services.map((s) => {
            const svc = serviceIcon(s);
            return {
              key: s,
              label: serviceLabel(s),
              selected: service === s,
              icon: <svc.Icon size={18} color={TONES[svc.tone].fg} />,
              iconBg: TONES[svc.tone].bg,
              onPress: () => {
                setService(s);
                setServiceSheet(false);
              },
            };
          }),
        ]}
      />
    </ClientPage>
  );
}
