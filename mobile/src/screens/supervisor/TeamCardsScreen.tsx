import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { ChevronRightIcon, DocumentIcon } from '../../components/icons';
import { ApiError } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { CardStatus, TeamCard } from '../../api/supervisor';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { ApiPhoto, useAuthHeader } from './supervisorShared';

type Nav = NativeStackNavigationProp<AuthenticatedStackParamList>;

const TABS: { key: CardStatus; label: string }[] = [
  { key: 'PENDING', label: 'Waiting' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
];

/** The team's monthly service cards: Waiting (oldest first, Approve all), Approved, Rejected. */
export function TeamCardsScreen() {
  const navigation = useNavigation<Nav>();
  const auth = useAuthHeader();
  const [tab, setTab] = useState<CardStatus>('PENDING');
  const [cards, setCards] = useState<TeamCard[] | null>(null);
  const [counts, setCounts] = useState<Record<CardStatus, number> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [approving, setApproving] = useState(false);

  const load = useCallback(async (status: CardStatus, isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const data = await supervisorApi.listTeamCards(status);
      setCards(data.cards);
      setCounts(data.counts);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the service cards.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load(tab);
    }, [load, tab]),
  );

  const switchTab = (next: CardStatus) => {
    if (next === tab) return;
    setCards(null);
    setNotice(null);
    setTab(next);
  };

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
      await load(tab);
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
          <Pressable key={t.key} onPress={() => switchTab(t.key)} style={[styles.tab, tab === t.key && styles.tabOn]}>
            <Text style={[styles.tabText, tab === t.key && styles.tabTextOn]}>
              {t.label}
              {counts ? ` (${counts[t.key]})` : ''}
            </Text>
          </Pressable>
        ))}
      </View>
      <ScreenContainer onRefresh={() => load(tab, true)} refreshing={refreshing}>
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
            title={tab === 'PENDING' ? 'No cards waiting' : tab === 'APPROVED' ? 'No approved cards' : 'No rejected cards'}
            subtitle={tab === 'PENDING' ? "Cards your technicians upload appear here for your approval." : undefined}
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
              <ChevronRightIcon size={18} color={colors.textMuted} />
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
