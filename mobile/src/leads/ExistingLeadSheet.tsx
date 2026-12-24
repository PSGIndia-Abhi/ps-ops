import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BriefcaseIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, PinIcon, UsersIcon } from '../components/icons';
import { radii, spacing, typography } from '../theme';
import { SearchIcon } from '../crm/ui/crmIcons';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import * as api from './api';
import { RowListSkeleton } from './skeletons';
import { TemperatureChip } from './Temperature';
import { isConvertedStage, isTerminal } from './stage';
import { LeadAvatar, StageBadge, errorMessage } from './ui';
import type { PipelineLead } from './types';

/** A customer without a lead, picked to start a new lead for it (its name and site address fill in). */
export interface CustomerPick {
  companyId: string;
  name: string;
  address: string;
  pincode: string;
}

/** "Bengaluru · 3 sites" - a customer's sites in a line. */
const sitesLine = (c: api.CustomerMatch) =>
  c.sites.length === 0 ? 'No site on record' : c.sites.length === 1 ? c.sites[0].address || c.sites[0].name || '1 site' : `${c.sites.length} sites`;

/**
 * "Existing lead?" on the New Lead form: when the person calling is already a lead (or a customer),
 * find them here and open their lead - the follow-up is added there - instead of adding a duplicate.
 * The list is the server's own lead list, so it holds only the leads this person may see.
 *
 * With `onPickCustomer` (the sales manager, MD and PA) it has a Customer tab too: our customers (the
 * companies table). One that already has a lead opens that lead (`onOpenLeadId`) - the revised
 * quotation or agreement is made there; one without starts the new lead with its name and site
 * address, linked to it, so its conversion uses that company instead of adding a duplicate.
 */
export function matchLeads(leads: PipelineLead[], text: string, limit = 30): PipelineLead[] {
  const q = text.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  if (q.length < 2) return [];
  // Open leads first, then customers, then closed ones; newest first within each.
  const rank = (l: PipelineLead) => (isConvertedStage(l.stage) ? 1 : isTerminal(l.stage) ? 2 : 0);
  return leads
    .filter(
      (l) =>
        (l.companyName || '').toLowerCase().includes(q) ||
        (l.contactPerson || '').toLowerCase().includes(q) ||
        (l.address || '').toLowerCase().includes(q) ||
        (digits.length >= 3 && ((l.phone || '').includes(digits) || (l.alternatePhone || '').includes(digits))),
    )
    .sort((a, b) => rank(a) - rank(b) || (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, limit);
}

export function ExistingLeadSheet({
  visible,
  onClose,
  onPick,
  onOpenLeadId,
  onPickCustomer,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (lead: PipelineLead) => void;
  /** A customer that already has a lead: open it. */
  onOpenLeadId?: (leadId: string) => void;
  /** Offered only to the sales manager / MD / PA: a customer without a lead was picked. */
  onPickCustomer?: (customer: CustomerPick) => void;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const [leads, setLeads] = useState<PipelineLead[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!visible) return undefined;
    let alive = true;
    setError(null);
    api
      .listLeads()
      .then((list) => alive && setLeads(list))
      .catch((err) => alive && setError(errorMessage(err, 'Could not load the leads.')));
    return () => {
      alive = false;
    };
  }, [visible]);

  const shown = useMemo(() => (leads ? matchLeads(leads, query) : []), [leads, query]);
  const typed = query.trim().length >= 2;

  // ---- the Customer tab
  const customers = !!onPickCustomer;
  const [tab, setTab] = useState<'lead' | 'customer'>('lead');
  const [result, setResult] = useState<{ q: string; rows: api.CustomerMatch[]; error: string }>({ q: '', rows: [], error: '' });
  const [sitesOf, setSitesOf] = useState<api.CustomerMatch | null>(null);
  const q = query.trim();
  useEffect(() => {
    if (!visible || !customers || tab !== 'customer' || q.length < 2 || result.q === q) return undefined;
    let alive = true;
    const timer = setTimeout(() => {
      api
        .searchCustomers(q)
        .then((rows) => alive && setResult({ q, rows, error: '' }))
        .catch((err) => alive && setResult({ q, rows: [], error: errorMessage(err, 'Could not search customers.') }));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [visible, customers, tab, q, result.q]);
  const searching = tab === 'customer' && q.length >= 2 && result.q !== q;

  function chooseSite(c: api.CustomerMatch, site?: api.CustomerMatch['sites'][number]) {
    onPickCustomer?.({ companyId: c.id, name: c.name, address: site?.address ?? '', pincode: site?.pincode ?? '' });
    setSitesOf(null);
    setQuery('');
  }
  function pickCustomer(c: api.CustomerMatch) {
    if (c.lead) {
      onOpenLeadId?.(c.lead.id); // it already has a lead: the work goes there
      return;
    }
    if (c.sites.length > 1) setSitesOf(c);
    else chooseSite(c, c.sites[0]);
  }
  const customerTab = tab === 'customer';

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={modalStyles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.title}>{customers ? 'Existing' : 'Existing lead'}</Text>
              <Text style={styles.sub}>
                {customerTab ? 'A revised quotation or agreement for a customer we already have.' : 'Find the lead and open it to add the follow-up.'}
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
              <CloseIcon size={18} color={theme.textSecondary} />
            </Pressable>
          </View>

          {customers && (
            <View style={styles.tabs} accessibilityRole="tablist">
              {(
                [
                  ['lead', 'Lead', (c: string) => <UsersIcon size={16} color={c} />],
                  ['customer', 'Customer', (c: string) => <BriefcaseIcon size={16} color={c} />],
                ] as const
              ).map(([key, label, icon]) => {
                const on = tab === key;
                return (
                  <Pressable
                    key={key}
                    onPress={() => {
                      setTab(key);
                      setSitesOf(null);
                    }}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    style={[styles.tab, on && styles.tabOn]}
                  >
                    {icon(on ? theme.primary : theme.textMuted)}
                    <Text style={[styles.tabText, on && styles.tabTextOn]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          <View style={styles.search}>
            <SearchIcon size={18} color={theme.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={customerTab ? 'Customer name or code' : 'Company, contact or phone'}
              placeholderTextColor={theme.textMuted}
              style={styles.searchInput}
              autoCorrect={false}
              autoFocus
              accessibilityLabel="Search leads"
            />
            {!!query && (
              <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear">
                <CloseIcon size={16} color={theme.textMuted} />
              </Pressable>
            )}
          </View>

          {customerTab ? (
            sitesOf ? (
              <FlatList
                data={sitesOf.sites}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.list}
                ListHeaderComponent={
                  <Pressable onPress={() => setSitesOf(null)} accessibilityRole="button" style={({ pressed }) => [styles.back, pressed && styles.rowPressed]}>
                    <ChevronLeftIcon size={18} color={theme.textPrimary} />
                    <Text style={styles.backText} numberOfLines={1}>
                      {sitesOf.name} - pick the site
                    </Text>
                  </Pressable>
                }
                renderItem={({ item }) => (
                  <Pressable
                    onPress={() => chooseSite(sitesOf, item)}
                    accessibilityRole="button"
                    accessibilityLabel={`Use ${item.name || 'this site'}`}
                    style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                  >
                    <View style={styles.siteIcon}>
                      <PinIcon size={18} color={theme.primary} />
                    </View>
                    <View style={styles.rowText}>
                      <Text style={styles.name} numberOfLines={1}>
                        {item.name || 'Site'}
                      </Text>
                      <Text style={styles.meta} numberOfLines={2}>
                        {item.address || 'No address on record'}
                      </Text>
                    </View>
                    <ChevronRightIcon size={18} color={theme.textMuted} />
                  </Pressable>
                )}
              />
            ) : q.length < 2 ? (
              <View style={styles.center}>
                <Text style={styles.message}>Type at least 2 letters of the customer&apos;s name.</Text>
              </View>
            ) : searching ? (
              <RowListSkeleton count={4} />
            ) : result.error ? (
              <View style={styles.center}>
                <Text style={styles.message}>{result.error}</Text>
              </View>
            ) : (
              <FlatList
                data={result.rows}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.list}
                ListEmptyComponent={
                  <View style={styles.center}>
                    <Text style={styles.message}>{`No customer matches "${q}". Use the Lead tab, or fill in the form for a new customer.`}</Text>
                  </View>
                }
                renderItem={({ item }) => (
                  <Pressable
                    onPress={() => pickCustomer(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.lead ? 'Open the lead of' : 'Add as a customer:'} ${item.name}`}
                    style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                  >
                    <View style={styles.customerAvatar}>
                      <Text style={styles.customerAvatarText}>{(item.name || '?').trim().charAt(0).toUpperCase()}</Text>
                    </View>
                    <View style={styles.rowText}>
                      <Text style={styles.name} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={styles.meta} numberOfLines={1}>
                        {[item.code, sitesLine(item)].filter(Boolean).join(' · ')}
                      </Text>
                      <View style={styles.tags}>
                        <View style={[styles.chip, item.lead ? styles.chipLead : styles.chipNew]}>
                          <Text style={[styles.chipText, item.lead ? styles.chipLeadText : styles.chipNewText]}>
                            {item.lead ? `Open lead${item.lead.leadNumber ? ` · ${item.lead.leadNumber}` : ''}` : 'Add as customer'}
                          </Text>
                        </View>
                      </View>
                    </View>
                    <ChevronRightIcon size={18} color={theme.textMuted} />
                  </Pressable>
                )}
              />
            )
          ) : error ? (
            <View style={styles.center}>
              <Text style={styles.message}>{error}</Text>
            </View>
          ) : !leads ? (
            <RowListSkeleton count={5} />
          ) : (
            <FlatList
              data={shown}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.list}
              ListEmptyComponent={
                <View style={styles.center}>
                  <Text style={styles.message}>
                    {typed
                      ? `No lead matches "${query.trim()}". Close this and fill in the form to add it as a new lead.`
                      : 'Type at least 2 letters or 3 digits of the phone number.'}
                  </Text>
                </View>
              }
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => onPick(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${item.companyName}`}
                  style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                >
                  <LeadAvatar name={item.companyName} stage={item.stage} />
                  <View style={styles.rowText}>
                    <Text style={styles.name} numberOfLines={1}>
                      {item.companyName}
                    </Text>
                    <Text style={styles.meta} numberOfLines={1}>
                      {[item.contactPerson, item.phone].filter(Boolean).join(' · ')}
                    </Text>
                    <View style={styles.tags}>
                      <StageBadge stage={item.stage} />
                      {!isTerminal(item.stage) && !isConvertedStage(item.stage) && <TemperatureChip value={item.temperature} />}
                    </View>
                  </View>
                  <ChevronRightIcon size={18} color={theme.textMuted} />
                </Pressable>
              )}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const factory = (t: CrmTheme) => ({
  sheet: {
    flex: 1,
    marginTop: 60,
    backgroundColor: t.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingTop: spacing.sm,
  },
  handle: { alignSelf: 'center' as const, width: 40, height: 4, borderRadius: 2, backgroundColor: t.border, marginBottom: spacing.sm },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },
  headerText: { flex: 1 },
  title: { ...typography.title, color: t.textPrimary },
  sub: { ...typography.caption, color: t.textMuted, marginTop: 2 },
  close: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: t.surfaceAlt,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  search: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    minHeight: 48,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    backgroundColor: t.surfaceAlt,
    borderWidth: 1,
    borderColor: t.border,
  },
  searchInput: { flex: 1, ...typography.body, color: t.textPrimary, paddingVertical: spacing.xs },
  list: { paddingBottom: spacing.xl },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border,
  },
  rowPressed: { backgroundColor: t.surfaceAlt },
  rowText: { flex: 1, minWidth: 0 },
  name: { ...typography.bodyMedium, color: t.textPrimary },
  meta: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  tags: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginTop: 6 },
  center: { alignItems: 'center' as const, justifyContent: 'center' as const, padding: spacing.xl },
  message: { ...typography.body, color: t.textSecondary, textAlign: 'center' as const },
  // Lead / Customer tabs (sales manager, MD, PA)
  tabs: { flexDirection: 'row' as const, gap: spacing.sm, marginHorizontal: spacing.lg, marginBottom: spacing.sm },
  tab: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: 6,
    minHeight: 42,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.surface,
  },
  tabOn: { borderColor: t.primary, backgroundColor: t.primarySoftBg },
  tabText: { ...typography.bodyMedium, color: t.textMuted },
  tabTextOn: { color: t.primary, fontWeight: '700' as const },
  customerAvatar: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.successBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  customerAvatarText: { ...typography.bodyMedium, fontWeight: '800' as const, color: t.successText },
  siteIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.primarySoftBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  chip: { paddingHorizontal: 9, paddingVertical: 2, borderRadius: radii.pill },
  chipLead: { backgroundColor: t.successBg },
  chipNew: { backgroundColor: t.primarySoftBg },
  chipText: { ...typography.caption, fontSize: 11, fontWeight: '800' as const },
  chipLeadText: { color: t.successText },
  chipNewText: { color: t.primary },
  back: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border,
    backgroundColor: t.surfaceAlt,
  },
  backText: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary, flex: 1 },
});

const modalStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(8, 12, 24, 0.5)' },
});
