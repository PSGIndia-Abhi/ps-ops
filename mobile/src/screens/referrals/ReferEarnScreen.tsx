import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { RichActionTile } from '../../components/RichActionTile';
import { Banner } from '../../components/Banner';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { BuildingIcon, UsersIcon } from '../../components/icons';
import { ApiError } from '../../api';
import {
  BUSINESS_STATUS,
  EMPLOYEE_STATUS,
  jobLabel,
  listMyReferrals,
  type BusinessReferral,
  type EmployeeReferral,
} from '../../api/referrals';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import { ReferralPhoto, StatusPill } from './referralParts';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'ReferEarn'>;
type Tab = 'employee' | 'business';

const day = (v: string) => {
  const d = new Date(String(v).replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** Technician / supervisor (More): refer a person for a job or a business, and what they referred so far. */
export function ReferEarnScreen({ navigation, route }: Props) {
  const [data, setData] = useState<{ employee: EmployeeReferral[]; business: BusinessReferral[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<Tab>(route.params?.sent || 'employee');

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      setData(await listMyReferrals());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your referrals.');
    } finally {
      setRefreshing(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const open = (screen: 'ReferEmployee' | 'ReferBusiness') => {
    navigation.setParams({ sent: undefined });
    navigation.navigate(screen);
  };
  const list = data ? data[tab] : null;

  return (
    <ScreenContainer edges={['bottom']} onRefresh={() => load(true)} refreshing={refreshing}>
      {route.params?.sent && (
        <Banner
          variant="success"
          message={route.params.sent === 'employee' ? 'Referral sent. The office will contact them.' : 'Referral sent. The team will contact the business.'}
        />
      )}
      <Text style={styles.intro}>Know someone looking for work, or a business that needs our services? Refer them here.</Text>

      <RichActionTile
        title="Employee referral"
        description="Refer someone you know for a job with us"
        icon={<UsersIcon size={20} color={colors.textOnPrimary} />}
        ghostIcon={<UsersIcon size={56} color={colors.primary} />}
        accentColor={colors.primary}
        style={styles.tile}
        onPress={() => open('ReferEmployee')}
      />
      <RichActionTile
        title="Business referral"
        description="Refer a business that may need our services"
        icon={<BuildingIcon size={20} color={colors.textOnPrimary} />}
        ghostIcon={<BuildingIcon size={56} color={colors.success} />}
        accentColor={colors.success}
        style={styles.tile}
        onPress={() => open('ReferBusiness')}
      />

      <Text style={styles.section}>MY REFERRALS</Text>
      <View style={styles.tabs} accessibilityRole="tablist">
        {(['employee', 'business'] as Tab[]).map((t) => {
          const on = tab === t;
          const n = data ? data[t].length : null;
          return (
            <Pressable
              key={t}
              style={[styles.tab, on && styles.tabOn]}
              onPress={() => setTab(t)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
            >
              <Text style={[styles.tabText, on && styles.tabTextOn]}>
                {t === 'employee' ? 'People' : 'Businesses'}
                {n !== null ? ` (${n})` : ''}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {!!error && <Banner message={error} variant="error" />}
      {list === null ? (
        !error && (
          <>
            <Skeleton height={84} radius={20} style={styles.gap} />
            <Skeleton height={84} radius={20} style={styles.gap} />
          </>
        )
      ) : list.length === 0 ? (
        <EmptyState
          icon={tab === 'employee' ? <UsersIcon size={28} color={colors.textMuted} /> : <BuildingIcon size={28} color={colors.textMuted} />}
          title="Nothing referred yet"
          subtitle={tab === 'employee' ? 'People you refer appear here.' : 'Businesses you refer appear here.'}
        />
      ) : tab === 'employee' ? (
        (list as EmployeeReferral[]).map((r) => {
          const s = EMPLOYEE_STATUS[r.status];
          return (
            <View key={r.id} style={styles.card}>
              <ReferralPhoto path={r.photo_path} name={r.full_name} />
              <View style={styles.cardBody}>
                <View style={styles.cardHead}>
                  <Text style={styles.cardTitle} numberOfLines={1}>{r.full_name}</Text>
                  <StatusPill label={s.label} tone={s.tone} />
                </View>
                <Text style={styles.muted} numberOfLines={1}>
                  {jobLabel(r)} · {r.phone}
                </Text>
                <Text style={styles.muted}>{day(r.created_at)}</Text>
                {!!r.status_note && <Text style={styles.note}>Office: {r.status_note}</Text>}
              </View>
            </View>
          );
        })
      ) : (
        (list as BusinessReferral[]).map((r) => {
          const s = BUSINESS_STATUS[r.status];
          return (
            <View key={r.id} style={styles.card}>
              <View style={styles.bizIcon}>
                <BuildingIcon size={22} color={colors.success} />
              </View>
              <View style={styles.cardBody}>
                <View style={styles.cardHead}>
                  <Text style={styles.cardTitle} numberOfLines={1}>{r.business_name}</Text>
                  <StatusPill label={s.label} tone={s.tone} />
                </View>
                <Text style={styles.muted} numberOfLines={1}>
                  {[r.business_type_name, r.contact_person, r.phone].filter(Boolean).join(' · ')}
                </Text>
                <Text style={styles.muted}>{day(r.created_at)}</Text>
                {!!r.status_note && <Text style={styles.note}>Office: {r.status_note}</Text>}
              </View>
            </View>
          );
        })
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  intro: { ...typography.body, color: colors.textSecondary, marginBottom: spacing.md },
  tile: { marginBottom: spacing.sm },
  section: { ...typography.captionMedium, color: colors.textMuted, marginTop: spacing.lg, marginBottom: spacing.sm, letterSpacing: 0.6 },
  tabs: { flexDirection: 'row', backgroundColor: colors.surfaceAlt, borderRadius: radii.pill, padding: 4, marginBottom: spacing.md },
  tab: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radii.pill },
  tabOn: { backgroundColor: colors.surface, ...shadows.card },
  tabText: { ...typography.captionMedium, color: colors.textMuted },
  tabTextOn: { color: colors.textPrimary },
  gap: { marginBottom: spacing.sm },
  card: {
    flexDirection: 'row',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    padding: spacing.md,
    marginBottom: spacing.sm,
    ...shadows.card,
  },
  cardBody: { flex: 1, gap: 2 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cardTitle: { ...typography.subtitle, flex: 1, color: colors.textPrimary },
  muted: { ...typography.caption, color: colors.textMuted },
  note: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  bizIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.successBg },
});
