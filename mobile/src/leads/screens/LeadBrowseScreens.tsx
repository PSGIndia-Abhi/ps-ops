import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmEmptyState, CrmErrorBanner, } from '../../crm/ui/CrmScreen';
import { CrmTextField } from '../../crm/ui/CrmTextField';
import { SearchIcon } from '../../crm/ui/crmIcons';
import { toneColors } from '../../crm/ui/StatusBadge';
import { fmtDateShort, initials, toDateStr, todayStr } from '../../tasks/format';
import { radii, spacing, typography } from '../../theme';
import * as api from '../api';
import type { LeadStackParamList } from '../navigation';
import { countByGroup, inGroup, STAGE_GROUP_ORDER, STAGE_GROUPS, type StageGroup } from '../stage';
import type { LeadTemperature, Person, PipelineLead } from '../types';
import { needsQuotation, TEMPERATURE_LABEL, TEMPERATURES } from '../Temperature';
import { ActiveFilterChips, ANY_TIME, FilterButton, LeadFilterSheet, whenDay, whenLabel, whenRange, type WhenFilter, type WhoOption } from '../LeadFilterSheet';
import { LeadRow, personTone, useLoad, useMe, LeadTopBar as TopBar, LeadScreen } from '../ui';
import { LeadListSkeleton } from '../skeletons';
import { SegmentedControl } from '../../crm/ui/SegmentedControl';
import { ResidentialLeadList, type ResidentialFilter } from '../ResidentialLeadList';

const factory = (t: CrmTheme) => ({
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 },
  title: { ...typography.display, color: t.textPrimary, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xs },
  kindSwitch: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md },
  searchRow: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: spacing.sm, paddingHorizontal: spacing.lg },
  searchField: { flex: 1 },
  chips: { paddingHorizontal: spacing.lg, gap: spacing.xs, paddingBottom: spacing.sm },
  chip: {
    minHeight: 36,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surface,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  chipOn: { backgroundColor: t.primary, borderColor: t.primary },
  chipText: { ...typography.captionMedium, color: t.textSecondary },
  chipTextOn: { color: t.textOnPrimary },
  tempChip: { flexDirection: 'row' as const, gap: 6 },
  tempDot: { width: 7, height: 7, borderRadius: 4 },
  taskRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
  taskIcon: { width: 38, height: 38, borderRadius: radii.pill, backgroundColor: t.warningBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  taskBody: { flex: 1 },
  taskTitle: { ...typography.bodyMedium, color: t.textPrimary },
  taskSub: { ...typography.caption, color: t.textMuted, marginTop: 2 },
  done: {
    minHeight: 40,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: t.successBg,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
  },
  doneText: { ...typography.captionMedium, color: t.successText },
});

// ---------------------------------------------------------------------------
// Lead list - a tab for telecaller / manager, a pushed screen for sales
// ---------------------------------------------------------------------------

type ListRoute = RouteProp<{ Leads: { group?: StageGroup; at?: number; kind?: LeadKind; temperature?: LeadTemperature } | undefined }, 'Leads'>;
type LeadKind = 'commercial' | 'residential';
const KINDS: { value: LeadKind; label: string }[] = [
  { value: 'commercial', label: 'Commercial' },
  { value: 'residential', label: 'Residential' },
];

/** The list's order: Hot leads first, then Warm, then Cold, then leads without one (as the chip shows); newest first within each. */
const TEMP_RANK: Record<LeadTemperature, number> = { HOT: 0, WARM: 1, COLD: 2 };
const tempRank = (l: PipelineLead) => (l.temperature ? TEMP_RANK[l.temperature] : 3);
const byTemperatureThenDate = (a: PipelineLead, b: PipelineLead) =>
  tempRank(a) - tempRank(b) || (b.createdAt || '').localeCompare(a.createdAt || '');

/** The day a lead was added, on this phone's calendar ('YYYY-MM-DD'). */
const addedOn = (l: PipelineLead) => {
  const d = new Date(l.createdAt.includes('T') ? l.createdAt : l.createdAt.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? l.createdAt.slice(0, 10) : toDateStr(d);
};

export function LeadListScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<LeadStackParamList>>();
  const route = useRoute<ListRoute>();
  const pushed = (route.name as string) === 'LeadList';
  const { styles, theme } = useCrmStyles(factory);
  const [group, setGroup] = useState<StageGroup>(route.params?.group ?? 'all');
  // Hot / Warm / Cold chips sit in the same row as the stages: picking one shows all leads with that tag.
  // Hot / Warm / Cold, or 'NEEDS_QUOTE' = Hot with no quotation yet (as on the web).
  const [temp, setTemp] = useState<LeadTemperature | 'NEEDS_QUOTE' | null>(route.params?.temperature ?? null);
  const [query, setQuery] = useState('');
  // Commercial (the pipeline) or Residential (home-service leads) - not for the telecaller.
  const [kind, setKind] = useState<LeadKind>(route.params?.kind ?? 'commercial');

  // A home tile re-opens this (already mounted) tab with a new group.
  const wanted = route.params?.group;
  const wantedKind = route.params?.kind;
  const at = route.params?.at;
  const wantedTemp = route.params?.temperature;
  const wantedResidential = (route.params as { residentialFilter?: ResidentialFilter } | undefined)?.residentialFilter;
  useEffect(() => {
    if (wanted) {
      setGroup(wanted);
      setTemp(null);
      setKind('commercial');
    }
    if (wantedTemp) {
      setGroup('all');
      setTemp(wantedTemp);
      setKind('commercial');
    }
    if (wantedKind) setKind(wantedKind);
  }, [wanted, wantedKind, wantedTemp, at]);

  const { persona, myId } = useMe();
  const residentialToo = persona === 'sales' || persona === 'sales_manager';
  const residential = residentialToo && kind === 'residential';
  const manager = persona === 'sales_manager';
  const loader = useCallback(
    () => Promise.all([api.listLeads(), manager ? api.leadAssignees().catch(() => [] as Person[]) : Promise.resolve([] as Person[])]),
    [manager],
  );
  const { data: loaded, loading, refreshing, error, refresh, reload } = useLoad(loader, 'Could not load leads.');
  const people = useMemo(() => loaded?.[1] ?? [], [loaded]);

  // The filters behind the filter icon. Whose leads (sales manager only): 'all', 'mine' (added by me),
  // 'none' (unassigned) or a person's id. When: the day they were added.
  const [who, setWho] = useState<string>('all');
  const [when, setWhen] = useState<WhenFilter>(ANY_TIME);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterLeads = useCallback(
    (list: PipelineLead[], w: string, wh: WhenFilter) => {
      let out = list;
      if (manager && w !== 'all') {
        if (w === 'mine') out = out.filter((l) => l.createdById === myId);
        else if (w === 'none') out = out.filter((l) => !l.salesEmployeeId);
        else out = out.filter((l) => l.salesEmployeeId === w);
      }
      const range = whenRange(wh);
      return range ? out.filter((l) => addedOn(l) >= range.from && addedOn(l) <= range.to) : out;
    },
    [manager, myId],
  );
  // The stage chips, their counts, the list and the search all follow the filters.
  const data = useMemo(() => (loaded?.[0] ? filterLeads(loaded[0], who, when) : undefined), [loaded, who, when, filterLeads]);
  const onDay = whenDay(when);
  const whoLabel =
    who === 'mine' ? 'Added by me' : who === 'none' ? 'Unassigned' : people.find((p) => String(p.id) === who)?.name ?? 'Someone';
  const whoOptions: WhoOption[] = [
    { key: 'all', label: 'Everyone' },
    { key: 'mine', label: 'Added by me' },
    { key: 'none', label: 'Unassigned' },
    ...people.map((p) => {
      const id = String(p.id);
      const tint = toneColors(theme, personTone(p.name));
      return { key: id, label: id === myId ? `${p.name} (me)` : p.name, avatar: { text: initials(p.name), bg: tint.bg, fg: tint.fg } };
    }),
  ];
  const activeFilters = [
    ...(manager && who !== 'all' ? [{ key: 'who', label: whoLabel, onRemove: () => setWho('all') }] : []),
    ...(when.kind !== 'any' ? [{ key: 'when', label: `Added ${when.kind !== 'range' ? whenLabel(when).toLowerCase() : whenDay(when) ? `on ${whenLabel(when)}` : whenLabel(when)}`, onRemove: () => setWhen(ANY_TIME) }] : []),
  ];

  const counts = useMemo(() => countByGroup(data ?? []), [data]);
  // Sales executives and managers get their leads verified already: the calling-queue filters
  // (New / To call) are only for the telecaller - or while an older lead still sits there.
  const groups = STAGE_GROUP_ORDER.filter((g) => persona === 'telecaller' || !['new', 'to_call'].includes(g) || counts[g] > 0);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter(
      (l: PipelineLead) =>
        inGroup(l, group) &&
        (!temp || (temp === 'NEEDS_QUOTE' ? needsQuotation(l) : l.temperature === temp)) &&
        (!q ||
          l.companyName.toLowerCase().includes(q) ||
          l.contactPerson.toLowerCase().includes(q) ||
          l.phone.includes(q) ||
          (l.leadNumber ?? '').toLowerCase().includes(q) ||
          (l.pincode ?? '').includes(q)),
    ).sort(byTemperatureThenDate);
  }, [data, group, temp, query]);
  const tempCounts = useMemo(() => {
    const out: Record<LeadTemperature, number> = { HOT: 0, WARM: 0, COLD: 0 };
    for (const l of data ?? []) if (l.temperature) out[l.temperature] += 1;
    return out;
  }, [data]);
  const needQuoteCount = useMemo(() => (data ?? []).filter((l: PipelineLead) => needsQuotation(l)).length, [data]);
  /** A Hot / Warm / Cold chip (not for telecallers - they do not mark Hot / Warm / Cold). */
  const tempChip = (k: LeadTemperature) => {
    const on = temp === k;
    const c = toneColors(theme, k === 'HOT' ? 'danger' : k === 'WARM' ? 'warning' : 'info');
    return (
      <Pressable
        key={k}
        onPress={() => {
          setTemp(on ? null : k);
          setGroup('all');
        }}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        style={[styles.chip, styles.tempChip, on ? { backgroundColor: c.fg, borderColor: c.fg } : { borderColor: c.bg }]}
      >
        <View style={[styles.tempDot, { backgroundColor: on ? '#FFFFFF' : c.fg }]} />
        <Text style={[styles.chipText, on ? styles.chipTextOn : { color: c.fg }]}>
          {TEMPERATURE_LABEL[k]} ({tempCounts[k]})
        </Text>
      </Pressable>
    );
  };

  return (
    // Pushed (no tab bar under it): keep the list clear of the phone's own bottom bar too.
    <LeadScreen edges={pushed ? ['top', 'bottom'] : ['top']}>
      {pushed ? <TopBar title="Leads" onBack={() => navigation.goBack()} /> : <Text style={styles.title}>Leads</Text>}
      {residentialToo && (
        <View style={styles.kindSwitch}>
          <SegmentedControl options={KINDS} value={kind} onChange={setKind} />
        </View>
      )}
      {residential ? (
        <ResidentialLeadList filter={wantedResidential} at={at} />
      ) : (
      <>
      {/* Search, with the filters (whose leads, day added) behind the icon at its end. */}
      <View style={styles.searchRow}>
        <View style={styles.searchField}>
          <CrmTextField
            value={query}
            onChangeText={setQuery}
            placeholder="Search company, contact, phone…"
            icon={<SearchIcon size={18} color={theme.textMuted} />}
            autoCorrect={false}
            returnKeyType="search"
          />
        </View>
        <FilterButton count={activeFilters.length} onPress={() => setFiltersOpen(true)} />
      </View>
      <ActiveFilterChips items={activeFilters} />
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {/* All, then Hot / Warm / Cold, then the stages - see the order below. */}
          {[...groups.filter((g) => g === 'all'), ...(persona !== 'telecaller' ? TEMPERATURES : []), ...groups.filter((g) => g !== 'all')].map((g) => {
            if (g === 'HOT' || g === 'WARM' || g === 'COLD') return tempChip(g);
            const on = !temp && group === g;
            return (
              <Pressable
                key={g}
                onPress={() => {
                  setGroup(g);
                  setTemp(null);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]}>
                  {STAGE_GROUPS[g].label} ({counts[g]})
                </Text>
              </Pressable>
            );
          })}
          {/* Hot leads with no quotation yet - the ones to send a quotation to. */}
          {persona !== 'telecaller' && (() => {
            const on = temp === 'NEEDS_QUOTE';
            const c = toneColors(theme, 'danger');
            return (
              <Pressable
                onPress={() => {
                  setTemp(on ? null : 'NEEDS_QUOTE');
                  setGroup('all');
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[styles.chip, styles.tempChip, on ? { backgroundColor: c.fg, borderColor: c.fg } : { borderColor: c.bg }]}
              >
                <Text style={[styles.chipText, on ? styles.chipTextOn : { color: c.fg }]}>Send quotation ({needQuoteCount})</Text>
              </Pressable>
            );
          })()}
        </ScrollView>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(l) => l.id}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.primary} colors={[theme.primary]} />}
        ListHeaderComponent={<CrmErrorBanner message={error} onRetry={reload} />}
        ListEmptyComponent={
          loading ? (
            <LeadListSkeleton count={4} />
          ) : error ? undefined : (
            <CrmEmptyState
              title="No leads here"
              subtitle={query ? 'Nothing matches your search.' : onDay ? `No leads were added on ${onDay === todayStr() ? 'today' : fmtDateShort(onDay)}.` : when.kind === 'range' ? `No leads were added ${whenLabel(when)}.` : 'There are no leads at this stage.'}
            />
          )
        }
        renderItem={({ item }) => <LeadRow lead={item} onPress={() => navigation.navigate('LeadDetail', { leadId: item.id })} />}
      />
      <LeadFilterSheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        showWho={manager}
        whoOptions={whoOptions}
        who={who}
        when={when}
        countWith={(w, wh) => filterLeads(loaded?.[0] ?? [], w, wh).length}
        onApply={(w, wh) => {
          setWho(w);
          setWhen(wh);
        }}
      />
      </>
      )}
    </LeadScreen>
  );
}
