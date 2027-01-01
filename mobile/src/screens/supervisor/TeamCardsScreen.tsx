import React, { useCallback, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { DocumentIcon, EyeIcon } from '../../components/icons';
import { ApiError } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { CardStatus, TeamCard } from '../../api/supervisor';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { recentMonths } from '../../utils/serviceCardMonths';
import { ApiPhoto, useAuthHeader } from './supervisorShared';

type Nav = NativeStackNavigationProp<AuthenticatedStackParamList>;

type Tab = CardStatus | 'ALL';

const TABS: { key: Tab; label: string }[] = [
  { key: 'PENDING', label: 'Waiting' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'ALL', label: 'All' },
];

const EMPTY: Record<Tab, string> = { PENDING: 'No cards waiting', APPROVED: 'No approved cards', REJECTED: 'No rejected cards', ALL: 'No cards' };

/** On the All tab each card says where it is. */
const STATUS: Record<CardStatus, { label: string; bg: string; text: string }> = {
  PENDING: { label: 'Waiting', bg: colors.warningBg, text: colors.warningText },
  APPROVED: { label: 'Approved', bg: colors.successBg, text: colors.successText },
  REJECTED: { label: 'Rejected', bg: colors.dangerBg, text: colors.dangerText },
};

/** The team's monthly service cards: Waiting (oldest first, Approve all), Approved, Rejected, All - of every month or one. */
export function TeamCardsScreen() {
  const navigation = useNavigation<Nav>();
  const auth = useAuthHeader();
  const [tab, setTab] = useState<Tab>('PENDING');
  /** "YYYY-MM"; null = every month. */
  const [month, setMonth] = useState<string | null>(null);
  const months = recentMonths(12);
  // Only the newest request may fill the list, so a slow answer for another tab or month is dropped.
  const request = useRef(0);
  const [cards, setCards] = useState<TeamCard[] | null>(null);
  const [counts, setCounts] = useState<Record<CardStatus, number> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [approving, setApproving] = useState(false);

  const load = useCallback(async (status: Tab, ofMonth: string | null, isRefresh = false) => {
    const mine = ++request.current;
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const data = await supervisorApi.listTeamCards(status, ofMonth ?? undefined);
      if (mine !== request.current) return;
      setCards(data.cards);
      setCounts(data.counts);
    } catch (err) {
      if (mine === request.current) setError(err instanceof ApiError ? err.message : 'Could not load the service cards.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load(tab, month);
    }, [load, tab, month]),
  );

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setCards(null);
    setNotice(null);
    setTab(next);
  };
  const switchMonth = (next: string | null) => {
    if (next === month) return;
    setCards(null);
    setCounts(null);
    setNotice(null);
    setMonth(next);
  };
  const countOf = (key: Tab) => (!counts ? 0 : key === 'ALL' ? counts.PENDING + counts.APPROVED + counts.REJECTED : counts[key]);

  const pendingIds = tab === 'PENDING' ? (cards || []).slice(0, 50).map((c) => c.id) : [];

  async function approveAll() {
    setApproving(true);
    try {
      const res = await supervisorApi.approveCards(pendingIds);
      setConfirmAll(false);
      setNotice(
        `${res.approved.length} card${res.approved.length === 1 ? '' : 's'} approved` +
          (res.skipped.length ? ` · ${res.skipped.length} skipped (already reviewed)` : ''),
      );
      await load(tab, month);
    } catch (err) {
      setConfirmAll(false);
      setError(err instanceof ApiError ? err.message : 'Could not approve the cards.');
    } finally {
      setApproving(false);
    }
  }

  return (
    <View style={styles.flex}>
      <View style={styles.tabs}>
        {TABS.map((t) => (
          <Pressable
            key={t.key}
            onPress={() => switchTab(t.key)}
            style={[styles.tab, tab === t.key && styles.tabOn]}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === t.key }}
          >
            <Text style={[styles.tabText, tab === t.key && styles.tabTextOn]} numberOfLines={1} adjustsFontSizeToFit>
              {t.label}
              {counts ? ` (${countOf(t.key)})` : ''}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.months}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.monthRow}>
          {[{ key: null, label: 'All months' }, ...months].map((m) => (
            <Pressable
              key={m.key ?? 'ALL'}
              onPress={() => switchMonth(m.key)}
              style={[styles.month, month === m.key && styles.monthOn]}
              accessibilityRole="button"
              accessibilityState={{ selected: month === m.key }}
            >
              <Text style={[styles.monthText, month === m.key && styles.monthTextOn]}>{m.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      <ScreenContainer onRefresh={() => load(tab, month, true)} refreshing={refreshing}>
        {!!error && <Banner message={error} variant="error" />}
        {!!notice && <Banner message={notice} variant="success" />}
        {tab === 'PENDING' && pendingIds.length > 1 && (
          <Button
            label={`Approve all (${pendingIds.length})`}
            onPress={() => setConfirmAll(true)}
            style={styles.approveAll}
          />
        )}
        {cards === null && !error ? (
          <>
            <Skeleton height={88} radius={16} style={styles.gap} />
            <Skeleton height={88} radius={16} style={styles.gap} />
          </>
        ) : cards && cards.length === 0 ? (
          <EmptyState
            icon={<DocumentIcon size={28} color={colors.textMuted} />}
            title={`${EMPTY[tab]}${month ? ' in this month' : ''}`}
            subtitle={tab === 'PENDING' && !month ? "Cards your technicians upload appear here for your approval." : undefined}
          />
        ) : (
          (cards || []).map((c) => (
            <Pressable
              key={c.id}
              style={styles.card}
              onPress={() => navigation.navigate('TeamCardReview', { cardId: c.id })}
              accessibilityRole="button"
            >
              {c.thumb_path ? (
                <ApiPhoto path={c.thumb_path} auth={auth} style={styles.thumb} />
              ) : (
                <View style={[styles.thumb, styles.thumbEmpty]}>
                  <DocumentIcon size={22} color={colors.textMuted} />
                </View>
              )}
              <View style={styles.cardBody}>
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {c.site_name || c.company_name}
                </Text>
                <Text style={styles.cardMeta} numberOfLines={1}>
                  {c.company_name}
                  {c.city ? ` · ${c.city}` : ''}
                </Text>
                <Text style={styles.cardMeta} numberOfLines={1}>
                  {c.label} · {c.technician.name} · {c.photo_count} photo{c.photo_count === 1 ? '' : 's'}
                </Text>
                {c.status === 'REJECTED' && !!c.reject_reason && (
                  <Text style={styles.reason} numberOfLines={2}>
                    {c.reject_reason}
                  </Text>
                )}
              </View>
              <View style={styles.right}>
                {tab === 'ALL' && (
                  <Text style={[styles.status, { backgroundColor: STATUS[c.status].bg, color: STATUS[c.status].text }]}>{STATUS[c.status].label}</Text>
                )}
                <View style={styles.view}>
                  <EyeIcon size={16} color={colors.primary} />
                  <Text style={styles.viewText}>View</Text>
                </View>
              </View>
            </Pressable>
          ))
        )}
      </ScreenContainer>
      <ConfirmSheet
        visible={confirmAll}
        title={`Approve ${pendingIds.length} cards?`}
        description="All the cards waiting in this list are approved and shown to the customers in the client portal."
        confirmLabel="Approve all"
        loading={approving}
        onConfirm={approveAll}
        onCancel={() => setConfirmAll(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  tabs: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  tab: { flex: 1, paddingVertical: spacing.sm, alignItems: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent', minHeight: 48, justifyContent: 'center' },
  tabOn: { borderBottomColor: colors.primary },
  tabText: { ...typography.captionMedium, color: colors.textMuted },
  tabTextOn: { color: colors.primary },
  months: { backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  monthRow: { gap: spacing.xs, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  month: { minHeight: 40, justifyContent: 'center', borderRadius: radii.pill, paddingHorizontal: spacing.md, backgroundColor: colors.surfaceAlt },
  monthOn: { backgroundColor: colors.primary },
  monthText: { ...typography.captionMedium, color: colors.textSecondary },
  monthTextOn: { color: colors.textOnPrimary },
  status: { ...typography.captionMedium, borderRadius: radii.pill, overflow: 'hidden', paddingHorizontal: spacing.xs, paddingVertical: 3 },
  right: { alignItems: 'center', gap: spacing.xs },
  view: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 6, backgroundColor: colors.primarySoftBg },
  viewText: { ...typography.captionMedium, color: colors.primary },
  approveAll: { marginBottom: spacing.md },
  gap: { marginBottom: spacing.sm },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
    marginBottom: spacing.sm,
    ...shadows.card,
  },
  thumb: { width: 64, height: 64, borderRadius: radii.md },
  thumbEmpty: { backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  cardBody: { flex: 1 },
  cardTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  cardMeta: { ...typography.caption, color: colors.textMuted, marginTop: 1 },
  reason: { ...typography.caption, color: colors.dangerText, marginTop: 2 },
});
