import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { GlossyBadge } from '../components/GlossyBadge';
import { HomeIcon } from '../components/icons';
import { formatINR } from '../crm/format';
import { useLeads } from '../crm/LeadsContext';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import type { Lead, LeadStatus } from '../crm/types';
import { CrmEmptyState, CrmErrorBanner } from '../crm/ui/CrmScreen';
import { CrmTextField } from '../crm/ui/CrmTextField';
import { SearchIcon } from '../crm/ui/crmIcons';
import { StatusBadge, toneColors, type Tone } from '../crm/ui/StatusBadge';
import { normalizePhone } from '../crm/validation';
import { initials } from '../tasks/format';
import { radii, spacing, typography } from '../theme';
import { formatDate } from '../utils/date';
import type { LeadRootStackParamList } from './navigation';
import { LeadListSkeleton } from './skeletons';
import { GradientFill, useMe } from './ui';

export type ResidentialFilter = 'all' | LeadStatus | 'unpaid';
type Filter = ResidentialFilter;

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'new', label: 'New' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'converted', label: 'Converted' },
  { key: 'lost', label: 'Lost' },
  { key: 'unpaid', label: 'Payment pending' },
];

const STATUS: Record<LeadStatus, { label: string; tone: Tone }> = {
  new: { label: 'New', tone: 'info' },
  contacted: { label: 'Contacted', tone: 'warning' },
  converted: { label: 'Converted', tone: 'success' },
  lost: { label: 'Lost', tone: 'danger' },
};

const factory = (t: CrmTheme) => ({
  flex: { flex: 1 },
  summary: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    borderRadius: radii.xl,
    overflow: 'hidden' as const,
    flexDirection: 'row' as const,
    paddingVertical: spacing.md,
    ...t.cardShadow,
  },
  cell: { flex: 1, paddingHorizontal: spacing.md },
  divider: { width: 1, backgroundColor: 'rgba(255,255,255,0.3)' },
  cellLabel: { ...typography.caption, color: 'rgba(255,255,255,0.85)' },
  cellValue: { ...typography.subtitle, fontWeight: '800' as const, color: '#FFFFFF', marginTop: 2 },
  search: { paddingHorizontal: spacing.lg },
  chips: { gap: spacing.xs, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  chip: {
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  chipOn: { backgroundColor: t.primary, borderColor: t.primary },
  chipText: { ...typography.captionMedium, color: t.textSecondary },
  chipTextOn: { color: t.textOnPrimary },
  list: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.xxl, flexGrow: 1 },
  card: {
    backgroundColor: t.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: t.border,
    padding: spacing.md,
    paddingBottom: spacing.sm + 2,
    marginBottom: spacing.sm + 2,
    ...t.cardShadow,
  },
  pressed: { opacity: 0.9 },
  top: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm + 2 },
  initials: { ...typography.captionMedium, fontSize: 13, fontWeight: '800' as const, color: '#fff' },
  head: { flex: 1, minWidth: 0 },
  name: { ...typography.bodyMedium, fontSize: 16, fontWeight: '700' as const, color: t.textPrimary },
  sub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  money: { alignItems: 'flex-end' as const },
  amount: { ...typography.subtitle, fontWeight: '800' as const, color: t.textPrimary },
  paid: { ...typography.caption, fontSize: 11, fontWeight: '700' as const },
  bottom: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: t.border,
  },
  byName: { ...typography.caption, fontWeight: '600' as const, color: t.textSecondary, flex: 1, marginRight: spacing.sm },
  waiting: { ...typography.caption, fontWeight: '600' as const, color: t.warning, flex: 1 },
});

function matches(l: Lead, q: string): boolean {
  if (!q) return true;
  const digits = normalizePhone(q);
  return l.customerName.toLowerCase().includes(q) || (digits.length > 0 && l.phone.includes(digits)) || (l.location || '').toLowerCase().includes(q);
}

/** One residential lead: name, service and date, amount with Paid / Pending, who added it, status. */
export function ResidentialLeadRow({ lead: l }: { lead: Lead }) {
  const navigation = useNavigation<NativeStackNavigationProp<LeadRootStackParamList>>();
  const { styles, theme } = useCrmStyles(factory);
  const { myId } = useMe();
  const status = STATUS[l.leadStatus] ?? STATUS.new;
  const paid = l.paymentStatus === 'paid';
  const mine = !!l.createdById && l.createdById === myId;
  const byName = mine ? 'You' : l.createdByName || '';
  const sub = [l.service, l.createdAt ? formatDate(l.createdAt) : ''].filter(Boolean).join(' · ');
  return (
    <Pressable
      onPress={() => !l.pendingSync && navigation.navigate('CrmLeadDetail', { leadId: l.id })}
      accessibilityRole="button"
      accessibilityLabel={`${l.customerName}, ${status.label}, ${formatINR(l.amount)}, ${paid ? 'paid' : 'payment pending'}`}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.top}>
        <GlossyBadge color={toneColors(theme, status.tone).fg} size={42} icon={<Text style={styles.initials}>{initials(l.customerName || '?')}</Text>} />
        <View style={styles.head}>
          <Text style={styles.name} numberOfLines={1}>
            {l.customerName}
          </Text>
          {!!sub && (
            <Text style={styles.sub} numberOfLines={1}>
              {sub}
            </Text>
          )}
        </View>
        {l.amount > 0 && (
          <View style={styles.money}>
            <Text style={styles.amount}>{formatINR(l.amount)}</Text>
            <Text style={[styles.paid, { color: paid ? theme.successText : theme.warning }]}>{paid ? 'Paid' : 'Pending'}</Text>
          </View>
        )}
      </View>
      <View style={styles.bottom}>
        {l.pendingSync ? (
          <Text style={styles.waiting}>Waiting for network - will be sent</Text>
        ) : (
          <Text style={[styles.byName, mine && { color: theme.primary }]} numberOfLines={1}>
            {byName}
          </Text>
        )}
        <StatusBadge label={status.label} tone={status.tone} />
      </View>
    </Pressable>
  );
}

/**
 * Residential (home-service) leads inside Lead Management - the Leads page's Residential tab. The
 * same leads the old Residential app listed (GET /api/crm/leads): a sales executive's own, a sales
 * manager everyone's. A lead opens on its residential page (details, calls, payment).
 */
/** `filter`: open on this filter (a home tile); `at` re-applies it when the same tile is tapped again. */
export function ResidentialLeadList({ filter: wanted, at }: { filter?: Filter; at?: number } = {}) {
  const { styles, theme } = useCrmStyles(factory);
  const { leads, loading, refreshing, refresh, error } = useLeads();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>(wanted ?? 'all');
  // Where each chip sits in the row, so a chip picked from Home (e.g. Payment pending) is scrolled into view.
  const chipRow = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const chipX = useRef<Partial<Record<Filter, number>>>({});
  const scrollToChip = (key: Filter) => {
    const x = chipX.current[key];
    if (x !== undefined) chipRow.current?.scrollTo({ x: Math.max(0, x - 16), animated: true });
  };
  useEffect(() => {
    if (wanted) {
      setFilter(wanted);
      scrollToChip(wanted);
    }
  }, [wanted, at]);

  const counts = useMemo(() => {
    const out: Record<Filter, number> = { all: leads.length, new: 0, contacted: 0, converted: 0, lost: 0, unpaid: 0 };
    for (const l of leads) {
      out[l.leadStatus] += 1;
      if (l.paymentStatus !== 'paid' && l.leadStatus !== 'lost') out.unpaid += 1;
    }
    return out;
  }, [leads]);
  const totals = useMemo(
    () => ({
      collected: leads.filter((l) => l.paymentStatus === 'paid').reduce((n, l) => n + l.amount, 0),
      pending: leads.filter((l) => l.paymentStatus !== 'paid' && l.leadStatus !== 'lost').reduce((n, l) => n + l.amount, 0),
    }),
    [leads],
  );
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return leads.filter(
      (l) =>
        (filter === 'all' || (filter === 'unpaid' ? l.paymentStatus !== 'paid' && l.leadStatus !== 'lost' : l.leadStatus === filter)) &&
        matches(l, q),
    );
  }, [leads, filter, query]);

  const row = ({ item }: { item: Lead }) => <ResidentialLeadRow lead={item} />;

  return (
    <View style={styles.flex}>
      <View style={styles.summary}>
        <GradientFill from="#22C55E" to="#15803D" />
        <View style={styles.cell}>
          <Text style={styles.cellLabel}>Leads</Text>
          <Text style={styles.cellValue}>{counts.all}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.cell}>
          <Text style={styles.cellLabel}>Collected</Text>
          <Text style={styles.cellValue} numberOfLines={1} adjustsFontSizeToFit>
            {formatINR(totals.collected)}
          </Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.cell}>
          <Text style={styles.cellLabel}>To collect</Text>
          <Text style={styles.cellValue} numberOfLines={1} adjustsFontSizeToFit>
            {formatINR(totals.pending)}
          </Text>
        </View>
      </View>
      <View style={styles.search}>
        <CrmTextField
          value={query}
          onChangeText={setQuery}
          placeholder="Search name, phone, area…"
          icon={<SearchIcon size={18} color={theme.textMuted} />}
          autoCorrect={false}
          returnKeyType="search"
        />
      </View>
      <View>
        <ScrollView ref={chipRow} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {FILTERS.map((f) => {
            const on = filter === f.key;
            return (
              <Pressable
                key={f.key}
                onLayout={(e) => {
                  chipX.current[f.key] = e.nativeEvent.layout.x;
                  if (f.key === wanted && f.key !== 'all') scrollToChip(f.key);
                }}
                onPress={() => setFilter(f.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[styles.chip, on && styles.chipOn]}
              >
                <Text style={[styles.chipText, on && styles.chipTextOn]}>
                  {f.label} ({counts[f.key]})
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      <FlatList
        data={loading ? [] : rows}
        keyExtractor={(l) => l.id}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.primary} colors={[theme.primary]} />}
        ListHeaderComponent={<CrmErrorBanner message={error} onRetry={refresh} />}
        ListEmptyComponent={
          loading ? (
            <LeadListSkeleton count={4} />
          ) : (
            <CrmEmptyState
              title={query || filter !== 'all' ? 'No matching leads' : 'No residential leads yet'}
              subtitle={query || filter !== 'all' ? 'Try another name or phone, or another filter.' : 'Tap + and choose Segment "Residential" to add one.'}
              icon={<HomeIcon size={30} color={theme.textMuted} />}
            />
          )
        }
        renderItem={row}
      />
    </View>
  );
}
