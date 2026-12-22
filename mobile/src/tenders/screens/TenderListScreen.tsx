import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute, type NavigationProp, type RouteProp } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CalendarIcon, CloseIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner } from '../../crm/ui/CrmScreen';
import { SearchIcon } from '../../crm/ui/crmIcons';
import { radii, spacing, typography } from '../../theme';
import { DateSheet } from '../../tasks/ui/sheets';
import { listTenders } from '../api';
import { fmtDate, parseDateTime } from '../format';
import type { TenderStackParamList, TenderTabParamList } from '../navigation';
import { useTenderAccess } from '../TenderAccessContext';
import type { Tender } from '../types';
import { IllusEmpty, IllusTrophy } from '../illustrations';
import { IllusCalendar } from '../illustrations';
import { brandRefreshControl, RefreshBanner } from '../../components/BrandRefresh';
import { EmptyIllus, NAVBAR_SPACE, NAVY, Popup, SoftWash, SOFT_BLUE, stageLabel, TButton, TenderCard, TenderCardSkeleton } from '../ui';

const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: t.background },
  head: { paddingHorizontal: spacing.md, paddingTop: spacing.md },
  title: { ...typography.title, fontSize: 26, lineHeight: 32, color: t.isDark ? t.textPrimary : NAVY },
  sub: { ...typography.caption, color: t.textMuted, marginTop: 2 },
  search: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.xs,
    backgroundColor: t.surface,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    marginTop: spacing.md,
    minHeight: 52,
    shadowColor: NAVY,
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  searchInput: { flex: 1, ...typography.body, color: t.textPrimary, paddingVertical: 10 },
  chips: { gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  chip: {
    height: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: t.surface,
    justifyContent: 'center' as const,
  },
  chipOn: { backgroundColor: NAVY },
  chipText: { ...typography.captionMedium, color: t.textSecondary },
  chipTextOn: { color: t.textOnPrimary, fontWeight: '700' as const },
  headRow: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: spacing.sm },
  headText: { flex: 1, minWidth: 0 },
  // The date filter: one chip in the top-right corner (a fixed radius - "999" is drawn square on Android).
  dateChip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, height: 40, maxWidth: 190, paddingHorizontal: 14, borderRadius: 20, backgroundColor: t.surface, marginTop: 4, shadowColor: NAVY, shadowOpacity: 0.08, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  dateChipOn: { backgroundColor: NAVY },
  dateText: { ...typography.caption, fontSize: 13, fontWeight: '700' as const, color: NAVY, flexShrink: 1 },
  dateTextOn: { color: '#FFFFFF' },
  opt: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, minHeight: 50, paddingHorizontal: spacing.sm, borderRadius: 16 },
  optOn: { backgroundColor: SOFT_BLUE },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: '#C9D3EA', alignItems: 'center' as const, justifyContent: 'center' as const },
  radioOn: { borderColor: NAVY },
  radioDot: { width: 11, height: 11, borderRadius: 6, backgroundColor: NAVY },
  optText: { ...typography.bodyMedium, color: t.isDark ? t.textPrimary : NAVY, flex: 1 },
  optSub: { ...typography.caption, color: t.textMuted },
  optCol: { flex: 1, justifyContent: 'center' as const },
  optLabel: { ...typography.bodyMedium, color: t.isDark ? t.textPrimary : NAVY },
  opts: { marginTop: spacing.md, gap: 2 },
  popupButtons: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: spacing.lg },
  list: { paddingHorizontal: spacing.md, paddingBottom: NAVBAR_SPACE, gap: spacing.sm, paddingTop: spacing.xs },
  skeletons: { paddingHorizontal: spacing.md, gap: spacing.sm },
});

type Filter = { key: string; label: string };
const ACTIVE_FILTERS: Filter[] = [
  { key: 'ACTIVE', label: 'All live' },
  { key: 'WITH_PA', label: 'Received' },
  { key: 'PREPARING', label: 'Preparing' },
  { key: 'SUBMITTED', label: 'Submitted' },
  { key: 'IN_REVIEW', label: 'In Review' },
];
const CLOSED_FILTERS: Filter[] = [
  { key: 'CLOSED', label: 'All results' },
  { key: 'WON', label: 'Won' },
  { key: 'LOST', label: 'Lost' },
  { key: 'NOT_BIDDING', label: 'Not Bidding' },
  { key: 'CANCELLED', label: 'Cancelled' },
];

/** Date filters: Tenders by submission deadline, Results by the day they closed. */
type DateKey = 'ANY' | 'WEEK' | 'MONTH' | 'OVERDUE' | 'LAST3' | 'YEAR' | 'CUSTOM';
const ACTIVE_DATES: { key: DateKey; label: string }[] = [
  { key: 'ANY', label: 'Any date' },
  { key: 'WEEK', label: 'Due this week' },
  { key: 'MONTH', label: 'Due this month' },
  { key: 'OVERDUE', label: 'Overdue' },
];
const CLOSED_DATES: { key: DateKey; label: string }[] = [
  { key: 'ANY', label: 'Any date' },
  { key: 'MONTH', label: 'This month' },
  { key: 'LAST3', label: 'Last 3 months' },
  { key: 'YEAR', label: 'This year' },
];
const OPEN_STAGES = ['DRAFT', 'WITH_PA', 'PREPARING'];

function matchesDate(t: Tender, closed: boolean, key: DateKey, range: { from: string; to: string } | null): boolean {
  if (key === 'ANY') return true;
  const d = parseDateTime(closed ? t.closed_at || t.updated_at : t.submission_deadline);
  if (!d) return false;
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (key === 'CUSTOM' && range) {
    const from = parseDateTime(range.from);
    const to = parseDateTime(range.to);
    if (!from || !to) return true;
    return d >= from && d < new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);
  }
  if (!closed) {
    if (key === 'OVERDUE') return d < now && OPEN_STAGES.includes(t.stage);
    // This week runs to the end of Sunday; this month to its last day.
    const endWeek = new Date(startToday.getFullYear(), startToday.getMonth(), startToday.getDate() + (7 - ((startToday.getDay() + 6) % 7)));
    const endMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    if (key === 'WEEK') return d >= startToday && d < endWeek;
    if (key === 'MONTH') return d >= startToday && d < endMonth;
    return true;
  }
  if (key === 'MONTH') return d >= new Date(now.getFullYear(), now.getMonth(), 1);
  if (key === 'LAST3') return d >= new Date(now.getFullYear(), now.getMonth() - 3, now.getDate());
  if (key === 'YEAR') return d >= new Date(now.getFullYear(), 0, 1);
  return true;
}

function TenderListBase({ closed }: { closed: boolean }) {
  const { styles, theme } = useCrmStyles(factory);
  const navigation = useNavigation<NavigationProp<TenderStackParamList>>();
  const route = useRoute<RouteProp<TenderTabParamList, 'Tenders'>>();
  const { access } = useTenderAccess();
  // The tender person also has drafts (only they see them).
  const baseFilters = closed ? CLOSED_FILTERS : access?.canCreate ? [...ACTIVE_FILTERS.slice(0, 1), { key: 'DRAFT', label: 'Drafts' }, ...ACTIVE_FILTERS.slice(1)] : ACTIVE_FILTERS;
  // "New" for the PA, "Received" for the MD, "Sent to PA" for the tender person.
  const filters = baseFilters.map((f) => (f.key === 'WITH_PA' ? { ...f, label: stageLabel('WITH_PA', !!access?.canManage, !!access?.canViewAll) } : f));
  const [stage, setStage] = useState(filters[0].key);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Tender[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(0);
  const [dateKey, setDateKey] = useState<DateKey>('ANY');
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [pickStep, setPickStep] = useState<'from' | 'to' | null>(null);
  const [pickFrom, setPickFrom] = useState<string | null>(null);
  // The pop-up keeps its own choice until Apply.
  const [dateOpen, setDateOpen] = useState(false);
  const [draftKey, setDraftKey] = useState<DateKey>('ANY');
  const chipLabel =
    dateKey === 'CUSTOM' && range ? `${fmtDate(range.from).replace(/ \d{4}$/, '')} – ${fmtDate(range.to).replace(/ \d{4}$/, '')}` : dateKey === 'ANY' ? 'Any date' : (closed ? CLOSED_DATES : ACTIVE_DATES).find((o) => o.key === dateKey)?.label ?? 'Any date';
  const dateOptions = closed ? CLOSED_DATES : ACTIVE_DATES;
  const shown = useMemo(() => (items ? items.filter((t) => matchesDate(t, closed, dateKey, range)) : null), [items, closed, dateKey, range]);

  // Opened from a Home tile: start on that stage.
  const askedStage = route.params?.stage;
  const askedAt = route.params?.at;
  useEffect(() => {
    if (!closed && askedStage) setStage(askedStage);
  }, [closed, askedStage, askedAt]);

  const load = useCallback(async () => {
    const mine = ++request.current;
    try {
      setError(null);
      const list = await listTenders({ stage, q: q.trim() || undefined });
      if (mine === request.current) setItems(list);
    } catch (err) {
      if (mine === request.current) setError((err as Error).message || 'Could not load tenders.');
    } finally {
      if (mine === request.current) setRefreshing(false);
    }
  }, [stage, q]);

  // Reload when the filter changes (search waits for typing to pause) and whenever the tab is shown.
  useEffect(() => {
    const timer = setTimeout(load, q ? 350 : 0);
    return () => clearTimeout(timer);
  }, [load, q]);
  // Coming back to the tab (e.g. after changing a tender) refreshes it; the first showing is the effect above.
  const loadRef = useRef(load);
  loadRef.current = load;
  const shownOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (shownOnce.current) loadRef.current();
      shownOnce.current = true;
    }, []),
  );

  const pick = (key: string) => {
    if (key === stage) return;
    setItems(null);
    setStage(key);
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <SoftWash height={220} />
      <View style={styles.head}>
        <View style={styles.headRow}>
          <View style={styles.headText}>
            <Text style={styles.title}>{closed ? 'Results' : 'Tenders'}</Text>
            <Text style={styles.sub}>{closed ? 'Won, lost and closed tenders' : 'Every tender still in progress'}</Text>
          </View>
          <Pressable
            onPress={() => {
              setDraftKey(dateKey);
              setDateOpen(true);
            }}
            style={[styles.dateChip, dateKey !== 'ANY' && styles.dateChipOn]}
            accessibilityRole="button"
            accessibilityLabel={`Date filter: ${chipLabel}`}
          >
            <CalendarIcon size={16} color={dateKey !== 'ANY' ? '#FFFFFF' : NAVY} />
            <Text style={[styles.dateText, dateKey !== 'ANY' && styles.dateTextOn]} numberOfLines={1}>
              {chipLabel}
            </Text>
          </Pressable>
        </View>
        <View style={styles.search}>
          <SearchIcon size={18} color={theme.textMuted} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search title, number or organisation"
            placeholderTextColor={theme.textMuted}
            style={styles.searchInput}
            returnKeyType="search"
            accessibilityLabel="Search tenders"
          />
          {!!q && (
            <Pressable onPress={() => setQ('')} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear search">
              <CloseIcon size={18} color={theme.textMuted} />
            </Pressable>
          )}
        </View>
      </View>
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {filters.map((f) => {
            const on = f.key === stage;
            return (
              <Pressable
                key={f.key}
                onPress={() => pick(f.key)}
                style={[styles.chip, on && styles.chipOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{f.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      <View style={{ paddingHorizontal: spacing.md }}>
        <CrmErrorBanner message={error} onRetry={load} />
      </View>
      {shown === null ? (
        <View style={styles.skeletons}>
          <TenderCardSkeleton />
          <TenderCardSkeleton />
          <TenderCardSkeleton />
          <TenderCardSkeleton />
        </View>
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(t) => t.id}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => <TenderCard tender={item} onPress={() => navigation.navigate('TenderDetail', { tenderId: item.id })} />}
          refreshControl={brandRefreshControl(refreshing, () => {
            setRefreshing(true);
            load();
          })}
          ListHeaderComponent={<RefreshBanner refreshing={refreshing} />}
          ListEmptyComponent={
            <EmptyIllus
              art={closed && !q ? <IllusTrophy size={96} /> : <IllusEmpty size={96} />}
              title={q ? 'No tender matches your search' : dateKey !== 'ANY' ? 'Nothing in these dates' : closed ? 'No results yet' : 'No tenders here'}
              subtitle={q ? 'Try another word.' : dateKey !== 'ANY' ? 'Try another date filter.' : closed ? 'Won and lost tenders will show here.' : 'Tenders in this stage will show here.'}
            />
          }
        />
      )}
      <Popup visible={dateOpen} onClose={() => setDateOpen(false)} art={<IllusCalendar size={64} />} title="Filter by date" text={closed ? 'By the day the tender closed' : 'By the submission deadline'}>
        <View style={styles.opts}>
          {dateOptions.map((o) => {
            const on = draftKey === o.key;
            return (
              <Pressable key={o.key} onPress={() => setDraftKey(o.key)} style={[styles.opt, on && styles.optOn]} accessibilityRole="radio" accessibilityState={{ checked: on }}>
                <View style={[styles.radio, on && styles.radioOn]}>{on && <View style={styles.radioDot} />}</View>
                <Text style={styles.optText}>{o.label}</Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => {
              setDateOpen(false);
              // The calendar opens once the pop-up has faded away.
              setTimeout(() => setPickStep('from'), 300);
            }}
            style={[styles.opt, draftKey === 'CUSTOM' && styles.optOn]}
            accessibilityRole="button"
          >
            <CalendarIcon size={20} color={NAVY} />
            <View style={styles.optCol}>
              <Text style={styles.optLabel}>Pick dates…</Text>
              {dateKey === 'CUSTOM' && range && <Text style={styles.optSub}>{`${fmtDate(range.from)} – ${fmtDate(range.to)}`}</Text>}
            </View>
          </Pressable>
        </View>
        <View style={styles.popupButtons}>
          <TButton
            label="Clear"
            variant="soft"
            onPress={() => {
              setDateKey('ANY');
              setRange(null);
              setDateOpen(false);
            }}
            style={{ flex: 1 }}
          />
          <TButton
            label="Apply"
            onPress={() => {
              if (draftKey !== 'CUSTOM') {
                setDateKey(draftKey);
                setRange(null);
              }
              setDateOpen(false);
            }}
            style={{ flex: 1 }}
          />
        </View>
      </Popup>
      <DateSheet
        visible={pickStep === 'from'}
        onClose={() => setPickStep((s) => (s === 'from' ? null : s))}
        value={range?.from.slice(0, 10) ?? null}
        title="From date"
        onPick={(d) => {
          setPickFrom(d);
          // The "to" calendar opens once the "from" one has slid away.
          setTimeout(() => setPickStep('to'), 380);
        }}
      />
      <DateSheet
        visible={pickStep === 'to'}
        onClose={() => setPickStep((s) => (s === 'to' ? null : s))}
        value={range?.to.slice(0, 10) ?? pickFrom}
        minDate={pickFrom ?? undefined}
        title="To date"
        onPick={(d) => {
          if (!pickFrom) return;
          setRange({ from: pickFrom, to: d });
          setDateKey('CUSTOM');
        }}
      />
    </SafeAreaView>
  );
}

export function TenderListScreen() {
  return <TenderListBase closed={false} />;
}

export function TenderResultsScreen() {
  return <TenderListBase closed />;
}
