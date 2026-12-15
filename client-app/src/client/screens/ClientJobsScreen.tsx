import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { brandRefreshControl, RefreshBanner } from '../../components/BrandRefresh';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { BriefcaseIcon, CloseIcon, ShieldIcon, SparkleIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner } from '../../crm/ui/CrmScreen';
import { spacing, typography } from '../../theme';
import { listJobs, listVisits, type ClientJob, type ClientVisit, type JobListResponse, type JobStatusFilter } from '../api';
import { useClientPortal } from '../ClientPortalContext';
import { ymd } from '../format';
import type { ClientStackParamList } from '../navigation';
import { ANY_TIME, DateFilterButton, DateFilterChip, rangeLabel, type DateRange } from '../ui/DateFilter';
import { JobsSummary, OutletCircles } from '../ui/JobsDashboard';
import { JobCard, JobCardSkeleton, VisitCard } from '../ui/JobCard';
import { ChipRow, ClientPage, SOFT, type ToneKey } from '../ui/page';

const JobGap = () => <View style={{ height: 12 }} />;

// Job filters list jobs; Upcoming and Missed list visits (each opens its job), over the same
// period as the Overview so their counts match it.
type VisitMode = 'upcoming' | 'missed';
type Filter = JobStatusFilter | VisitMode;
const isVisitMode = (f: Filter): f is VisitMode => f === 'upcoming' || f === 'missed';
const CHIPS: { key: Filter; label: string }[] = [
  { key: 'active', label: 'Active' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'missed', label: 'Missed' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'completed', label: 'Completed' },
  { key: '', label: 'All' },
];

/** This calendar month, first to last day (so visits still to come this month count as upcoming). */
function wholeMonth(): { from: string; to: string } {
  const now = new Date();
  return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to: ymd(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
}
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
  skeletons: { gap: 12, marginTop: spacing.md },
  empty: { alignItems: 'center' as const, paddingTop: spacing.xxxl, paddingHorizontal: spacing.xl, gap: spacing.sm },
  emptyCircle: { width: 72, height: 72, borderRadius: 36, backgroundColor: SOFT(t), alignItems: 'center' as const, justifyContent: 'center' as const },
  emptyTitle: { ...typography.subtitle, color: t.textPrimary },
  emptySub: { ...typography.body, color: t.textMuted, textAlign: 'center' as const },
  footer: { paddingVertical: spacing.lg, alignItems: 'center' as const },
  error: { paddingHorizontal: spacing.lg, marginTop: spacing.sm },
});

export function ClientJobsScreen() {
  const navigation = useNavigation<NavigationProp<ClientStackParamList>>();
  const { styles, theme } = useCrmStyles(factory);
  const { outlets, outletId, setOutletId, outletName } = useClientPortal();

  const [filter, setFilter] = useState<Filter>('active');
  const visitMode = isVisitMode(filter);
  const jobStatus: JobStatusFilter = visitMode ? 'active' : filter;
  // The service filter was removed from this screen; jobs list every service.
  const service = '';
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');

  const [jobs, setJobs] = useState<ClientJob[]>([]);
  const [visits, setVisits] = useState<ClientVisit[]>([]);
  const [visitTotal, setVisitTotal] = useState(0);
  const [jobMeta, setJobMeta] = useState<{ total: number; counts: Partial<JobListResponse['counts']>; services: string[] }>({ total: 0, counts: {}, services: [] });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [dates, setDates] = useState<DateRange>(ANY_TIME);
  const [visitCounts, setVisitCounts] = useState<{ upcoming: number; missed: number } | null>(null);

  // Visit numbers need a period: the chosen dates, else the whole of this month.
  const visitRange = useMemo(() => (dates.from && dates.to ? { from: dates.from, to: dates.to } : wholeMonth()), [dates.from, dates.to]);
  const periodLabel = dates.preset === 'any' ? 'This month' : rangeLabel(dates);

  // Upcoming / Missed for the outlet in view, from the same list the two filters show.
  useEffect(() => {
    let alive = true;
    setVisitCounts(null);
    listVisits({ status: 'upcoming', siteId: outletId || undefined, from: visitRange.from, to: visitRange.to })
      .then((d) => alive && setVisitCounts({ upcoming: d.counts.upcoming, missed: d.counts.missed }))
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
  const filterKey = `${filter}|${service}|${search}|${outletId}|${dates.from}|${dates.to}|${reloadKey}`;
  const lastKey = useRef(filterKey);
  if (lastKey.current !== filterKey) {
    lastKey.current = filterKey;
    if (page !== 1) setPage(1);
  }

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const siteId = outletId || undefined;
    // Job chip counts stay current while a visit filter is showing.
    const jobsReq = listJobs({ page: visitMode ? 1 : page, siteId, status: jobStatus, service, search, from: dates.from || undefined, to: dates.to || undefined }).then((body) => {
      if (!alive) return;
      if (!visitMode) setJobs((prev) => (page === 1 ? body.jobs : [...prev, ...body.jobs]));
      setJobMeta({ total: body.total, counts: body.counts, services: body.services });
    });
    const visitsReq = visitMode
      ? listVisits({ page, siteId, status: filter, from: visitRange.from, to: visitRange.to }).then((body) => {
          if (!alive) return;
          setVisits((prev) => (page === 1 ? body.visits : [...prev, ...body.visits]));
          setVisitTotal(body.total);
        })
      : Promise.resolve();
    Promise.all([jobsReq, visitsReq])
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
  }, [filterKey, page, filter, visitMode, jobStatus, service, search, outletId, dates.from, dates.to, visitRange.from, visitRange.to]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setReloadKey((n) => n + 1);
  }, []);

  // The visits list has no server search, so the search box filters the loaded visits here.
  const q = search.toLowerCase();
  const shownVisits = q ? visits.filter((v) => [v.sub_service, v.job_code, v.site_name].some((x) => (x || '').toLowerCase().includes(q))) : visits;
  const items: (ClientJob | ClientVisit)[] = visitMode ? shownVisits : jobs;
  const total = visitMode ? visitTotal : jobMeta.total;
  const canLoadMore = !loading && (visitMode ? visits.length : jobs.length) < total;
  const openJob = (jobId: string) => navigation.navigate('ClientJobDetail', { jobId });

  const header = (
    <View>
      <OutletCircles outlets={outlets} value={outletId} onChange={setOutletId} />
      <JobsSummary
        active={jobMeta.counts.active}
        upcoming={visitCounts?.upcoming}
        missed={visitCounts?.missed}
        loading={!visitCounts}
        periodLabel={periodLabel}
        onActive={() => setFilter('active')}
        onUpcoming={() => setFilter('upcoming')}
        onMissed={() => setFilter('missed')}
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
      {dates.preset !== 'any' && (
        <View style={styles.filters}>
          <DateFilterChip value={dates} onClear={() => setDates(ANY_TIME)} />
        </View>
      )}
      <ChipRow
        options={CHIPS.map((c) => ({
          key: c.key,
          label: c.label,
          count: c.key === 'upcoming' ? visitCounts?.upcoming : c.key === 'missed' ? visitCounts?.missed : jobMeta.counts[(c.key || 'all') as keyof JobListResponse['counts']],
        }))}
        value={filter}
        onChange={setFilter}
        style={{ marginTop: spacing.sm, marginBottom: spacing.md }}
      />
      {!!error && (
        <View style={styles.error}>
          <CrmErrorBanner message={error} onRetry={() => setReloadKey((n) => n + 1)} />
        </View>
      )}
    </View>
  );

  const renderItem = (item: ClientJob | ClientVisit) =>
    'job_id' in item ? <VisitCard visit={item} onPress={() => openJob(item.job_id)} /> : <JobCard job={item} onPress={() => openJob(item.id)} />;

  const firstLoad = loading && page === 1 && items.length === 0;

  return (
    <ClientPage back title="Jobs" subtitle={outletId ? outletName(outletId) : outlets.length > 1 ? 'All outlets' : outlets[0]?.name || undefined}>
      <FlatList
        data={firstLoad ? [] : items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => renderItem(item)}
        ItemSeparatorComponent={JobGap}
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
            <View style={styles.skeletons}>
              {Array.from({ length: 5 }).map((_, i) => (
                <JobCardSkeleton key={i} />
              ))}
            </View>
          ) : error ? undefined : (
            <View style={styles.empty}>
              <View style={styles.emptyCircle}>
                <BriefcaseIcon size={28} color={theme.textMuted} />
              </View>
              <Text style={styles.emptyTitle}>{filter === 'upcoming' ? 'No upcoming visits' : filter === 'missed' ? 'No missed visits' : 'No jobs here'}</Text>
              <Text style={styles.emptySub}>
                {search ? 'Nothing matches your search.' : visitMode ? `Nothing in ${periodLabel.toLowerCase() === 'this month' ? 'this month' : periodLabel}.` : 'Try another filter, or request a new service.'}
              </Text>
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

    </ClientPage>
  );
}
