import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRightIcon, CloseIcon } from '../components/icons';
import { radii, spacing, typography } from '../theme';
import { SearchIcon } from '../crm/ui/crmIcons';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import * as api from './api';
import { RowListSkeleton } from './skeletons';
import { TemperatureChip } from './Temperature';
import { isConvertedStage, isTerminal } from './stage';
import { LeadAvatar, StageBadge, errorMessage } from './ui';
import type { PipelineLead } from './types';

/**
 * "Existing lead?" on the New Lead form: when the person calling is already a lead (or a customer),
 * find them here and open their lead - the follow-up is added there - instead of adding a duplicate.
 * The list is the server's own lead list, so it holds only the leads this person may see.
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
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (lead: PipelineLead) => void;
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

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={modalStyles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerText}>
              <Text style={styles.title}>Existing lead</Text>
              <Text style={styles.sub}>Find the lead and open it to add the follow-up.</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
              <CloseIcon size={18} color={theme.textSecondary} />
            </Pressable>
          </View>

          <View style={styles.search}>
            <SearchIcon size={18} color={theme.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Company, contact or phone"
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

          {error ? (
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
});

const modalStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(8, 12, 24, 0.5)' },
});
