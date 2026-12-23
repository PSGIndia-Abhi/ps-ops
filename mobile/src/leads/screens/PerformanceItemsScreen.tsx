import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { CalendarIcon, ClockIcon, DocumentIcon, PinIcon } from '../../components/icons';
import { GlossyBadge } from '../../components/GlossyBadge';
import { formatINR } from '../../crm/format';
import { softTint, useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmEmptyState, CrmErrorBanner, } from '../../crm/ui/CrmScreen';
import { CrmTextField } from '../../crm/ui/CrmTextField';
import { SearchIcon } from '../../crm/ui/crmIcons';
import { toneColors, type Tone } from '../../crm/ui/StatusBadge';
import { initials, MONTHS_LONG } from '../../tasks/format';
import { radii, spacing, typography } from '../../theme';
import * as api from '../api';
import type { LeadStackParamList } from '../navigation';
import { STAGE_META } from '../stage';
import { teamItems } from '../teamTotals';
import type { PipelineLead, PipelineStage } from '../types';
import { LeadRow, StageBadge, useLoad, LeadScreen, LeadTopBar } from '../ui';
import { LeadListSkeleton, RowListSkeleton } from '../skeletons';

/** Numbers that count leads: their rows are the Leads list's own lead cards. */
const LEAD_METRICS: api.PerformanceMetric[] = ['hotLeads', 'warmLeads', 'coldLeads', 'leadsGenerated', 'genuineLeads', 'leadsConverted', 'leadsLost'];

const factory = (t: CrmTheme) => ({
  list: { padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 },
  periodBar: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    marginBottom: spacing.md,
    paddingVertical: 8,
    paddingLeft: 8,
    paddingRight: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surface,
  },
  periodIcon: { width: 30, height: 30, borderRadius: 9, backgroundColor: t.primarySoftBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  periodText: { flex: 1, ...typography.captionMedium, fontSize: 13.5, fontWeight: '700' as const, color: t.textPrimary },
  countPill: { flexDirection: 'row' as const, alignItems: 'baseline' as const, gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.pill, backgroundColor: t.primarySoftBg },
  countNum: { fontSize: 14, fontWeight: '800' as const, color: t.primary },
  countWord: { fontSize: 12, fontWeight: '600' as const, color: t.primary },
  pressed: { opacity: 0.9 },
  // A record: the Leads list's card, with what happened in a tinted strip
  rCard: {
    backgroundColor: t.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: t.border,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    marginBottom: spacing.sm + 2,
    ...t.cardShadow,
  },
  rTop: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm + 2 },
  rInitials: { ...typography.captionMedium, fontSize: 13, fontWeight: '800' as const, color: '#fff' },
  rHead: { flex: 1, minWidth: 0 },
  rCompany: { ...typography.bodyMedium, fontSize: 16, fontWeight: '700' as const, color: t.textPrimary },
  rWhen: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  rAmount: { ...typography.subtitle, fontWeight: '800' as const, color: t.textPrimary },
  rStrip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, marginTop: spacing.sm + 2, padding: 8, borderRadius: 12 },
  rStripIcon: { width: 28, height: 28, borderRadius: 8, backgroundColor: t.isDark ? 'rgba(255,255,255,0.08)' : '#FFFFFF', alignItems: 'center' as const, justifyContent: 'center' as const },
  rStripText: { flex: 1, ...typography.caption, fontSize: 13, lineHeight: 18, fontWeight: '600' as const, color: t.textSecondary },
  rBottom: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    marginTop: spacing.sm + 2,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: t.border,
  },
  rBy: { flex: 1, ...typography.bodyMedium, fontSize: 14, fontWeight: '700' as const, color: t.textSecondary },
  // Search and stage chips, fixed above the list.
  tools: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  chips: { gap: spacing.xs, paddingBottom: spacing.sm },
  chip: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    minHeight: 34,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surface,
  },
  chipOn: { borderColor: t.primary, backgroundColor: t.primarySoftBg },
  chipText: { ...typography.captionMedium, color: t.textSecondary },
  chipTextOn: { color: t.primary },
  chipCount: { ...typography.caption, color: t.textMuted },
  dot: { width: 8, height: 8, borderRadius: 4 },
});

/** Each kind of record's icon and colours for its strip. */
type RecordKind = { Icon: React.ComponentType<{ size?: number; color?: string }>; fg: string; bg: string };
const RECORD_KIND: Partial<Record<api.PerformanceMetric, RecordKind>> = {
  visitsCompleted: { Icon: PinIcon, fg: '#7C3AED', bg: '#F4EFFF' },
  meetingsScheduled: { Icon: CalendarIcon, fg: '#DB2777', bg: '#FDF0F7' },
  quotationsSent: { Icon: DocumentIcon, fg: '#2563EB', bg: '#EEF4FF' },
  followUpsDue: { Icon: ClockIcon, fg: '#D97706', bg: '#FFF7E6' },
};
const DEFAULT_KIND: RecordKind = { Icon: DocumentIcon, fg: '#2563EB', bg: '#EEF4FF' };

/** "17 Oct, 11:00 AM" - or just "17 Oct" for a day (a follow-up's due date). */
function whenText(iso: string, dayOnly: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = `${d.getDate()} ${MONTHS_LONG[d.getMonth()].slice(0, 3)}${d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : ''}`;
  if (dayOnly) return day;
  const h = d.getHours();
  return `${day}, ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * The records behind one number of a performance report (Performance -> tap a tile): the leads,
 * meetings, quotations or follow-ups that make up the count, newest first. A row opens the lead.
 */
export function PerformanceItemsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<LeadStackParamList>>();
  const { metric, label, from, to, employeeId, team, name, periodLabel } = useRoute<RouteProp<LeadStackParamList, 'LeadPerformanceItems'>>().params;
  const { styles, theme } = useCrmStyles(factory);

  // "All team": everyone's records together, each marked with whose it is.
  const loader = useCallback(
    (): Promise<(api.PerformanceItem & { by?: string })[]> => (team ? teamItems(metric, team, from, to) : api.performanceItems(metric, from, to, employeeId)),
    [metric, from, to, employeeId, team],
  );
  const { data, loading, refreshing, error, refresh, reload } = useLoad(loader, 'Could not load the list.');
  // For lead numbers: the leads themselves, so each row is the same card as on the Leads list.
  const leadCards = LEAD_METRICS.includes(metric);
  const leadsLoader = useCallback(() => (leadCards ? api.listLeads().catch(() => [] as PipelineLead[]) : Promise.resolve([] as PipelineLead[])), [leadCards]);
  const { data: leads } = useLoad(leadsLoader, '');
  const leadById = useMemo(() => new Map((leads ?? []).map((l) => [l.id, l])), [leads]);
  const cardsReady = !leadCards || !!leads;
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState<PipelineStage | null>(null);

  // The stages present in this list, most common first, for the chips.
  const stages = useMemo(() => {
    const counts = new Map<PipelineStage, number>();
    (data ?? []).forEach((i) => i.stage && counts.set(i.stage, (counts.get(i.stage) ?? 0) + 1));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [data]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? [])
      .filter((i) => !stage || i.stage === stage)
      .filter(
        (i) =>
          !q ||
          [i.company, i.contact, i.leadNumber ?? '', i.detail, i.by ?? ''].some((v) => v.toLowerCase().includes(q)),
      );
  }, [data, query, stage]);
  const narrowed = !!query.trim() || !!stage;

  return (
    <LeadScreen edges={['top', 'bottom']}>
      <LeadTopBar title={label} subtitle={name} onBack={() => navigation.goBack()} />
      <View style={styles.tools}>
        <CrmTextField
          value={query}
          onChangeText={setQuery}
          placeholder="Search company, contact, lead no..."
          icon={<SearchIcon size={18} color={theme.textMuted} />}
          autoCorrect={false}
          returnKeyType="search"
        />
        {stages.length > 1 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
            <Pressable onPress={() => setStage(null)} accessibilityRole="button" accessibilityState={{ selected: !stage }} style={[styles.chip, !stage && styles.chipOn]}>
              <Text style={[styles.chipText, !stage && styles.chipTextOn]}>All</Text>
              <Text style={styles.chipCount}>{data?.length ?? 0}</Text>
            </Pressable>
            {stages.map(([key, count]) => {
              const on = stage === key;
              const meta = STAGE_META[key];
              return (
                <Pressable
                  key={key}
                  onPress={() => setStage(on ? null : key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  style={[styles.chip, on && styles.chipOn]}
                >
                  <View style={[styles.dot, { backgroundColor: toneColors(theme, meta?.tone ?? 'neutral').fg }]} />
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{meta?.label ?? key}</Text>
                  <Text style={styles.chipCount}>{count}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </View>
      <FlatList
        data={cardsReady ? shown : []}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item, i) => `${item.leadId}-${item.at}-${i}`}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.primary} colors={[theme.primary]} />}
        ListHeaderComponent={
          <>
            {/* The period on the left, how many on the right - one neat strip */}
            <View style={styles.periodBar}>
              <View style={styles.periodIcon}>
                <CalendarIcon size={15} color={theme.primary} />
              </View>
              <Text style={styles.periodText} numberOfLines={1}>
                {periodLabel}
              </Text>
              {!!data && (
                <View style={styles.countPill}>
                  <Text style={styles.countNum}>{narrowed ? `${shown.length}/${data.length}` : data.length}</Text>
                  <Text style={styles.countWord}>{leadCards ? (data.length === 1 && !narrowed ? 'lead' : 'leads') : data.length === 1 && !narrowed ? 'record' : 'records'}</Text>
                </View>
              )}
            </View>
            <CrmErrorBanner message={error} onRetry={reload} />
          </>
        }
        ListEmptyComponent={
          (loading && !data) || !cardsReady ? (
            leadCards ? <LeadListSkeleton count={4} /> : <RowListSkeleton count={5} />
          ) : !error ? (
            <CrmEmptyState
              title={narrowed ? 'No matches' : 'Nothing here'}
              subtitle={narrowed ? 'Try another search or stage.' : 'No records for this period.'}
            />
          ) : undefined
        }
        renderItem={({ item }) => {
          const lead = leadCards ? leadById.get(item.leadId) : undefined;
          if (lead) return <LeadRow lead={lead} onPress={() => navigation.navigate('LeadDetail', { leadId: item.leadId })} />;
          const tone: Tone = item.stage ? STAGE_META[item.stage]?.tone ?? 'neutral' : 'neutral';
          // A follow-up is a planned day; everything else happened at a moment.
          const when = whenText(item.at, metric === 'followUpsDue');
          const kind = RECORD_KIND[metric] ?? DEFAULT_KIND;
          const company = item.company || item.contact || 'Lead';
          // The status sits top right - or, when the money is there, at the end of the strip.
          // Quotations show no number (as elsewhere in the app), just that one was sent.
          const hasAmount = item.amount !== null;
          const stripText = metric === 'quotationsSent' ? 'Quotation' : item.detail;
          return (
            // The same card as a lead on the Leads list, with what happened in a tinted strip.
            <Pressable
              onPress={() => navigation.navigate('LeadDetail', { leadId: item.leadId })}
              accessibilityRole="button"
              accessibilityLabel={`${company}${item.detail ? `, ${item.detail}` : ''}${when ? `, ${when}` : ''}`}
              style={({ pressed }) => [styles.rCard, pressed && styles.pressed]}
            >
              <View style={styles.rTop}>
                <GlossyBadge color={toneColors(theme, tone).fg} size={42} icon={<Text style={styles.rInitials}>{initials(company)}</Text>} />
                <View style={styles.rHead}>
                  <Text style={styles.rCompany} numberOfLines={1}>
                    {company}
                  </Text>
                  {!!when && (
                    <Text style={styles.rWhen} numberOfLines={1}>
                      {when}
                    </Text>
                  )}
                </View>
                {hasAmount ? <Text style={styles.rAmount}>{formatINR(item.amount ?? 0)}</Text> : !!item.stage && <StageBadge stage={item.stage} />}
              </View>
              {(!!stripText || (hasAmount && !!item.stage)) && (
                <View style={[styles.rStrip, { backgroundColor: softTint(theme, kind.fg, kind.bg, 0.14) }]}>
                  <View style={styles.rStripIcon}>
                    <kind.Icon size={15} color={kind.fg} />
                  </View>
                  <Text style={styles.rStripText} numberOfLines={2}>
                    {stripText}
                  </Text>
                  {hasAmount && !!item.stage && <StageBadge stage={item.stage} />}
                </View>
              )}
              {/* Team view: whose record it is */}
              {!!item.by && (
                <View style={styles.rBottom}>
                  <Text style={styles.rBy} numberOfLines={1}>
                    {item.by}
                  </Text>
                </View>
              )}
            </Pressable>
          );
        }}
      />
    </LeadScreen>
  );
}
