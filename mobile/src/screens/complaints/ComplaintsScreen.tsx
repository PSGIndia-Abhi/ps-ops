import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useUserRole } from '../../auth/role';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { AlertCircleIcon } from '../../components/icons';
import { ApiError } from '../../api';
import { listComplaints, type Complaint, type ComplaintFilter, type ComplaintStatus } from '../../api/complaints';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import { leaveStyles } from '../leave/leaveParts';
import { istDateTime } from '../supervisor/supervisorShared';
import { sitePlace } from './complaintFormat';
import { ComplaintStatusPill } from './ComplaintStatusPill';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'Complaints'>;

const TABS: { key: ComplaintFilter; label: string; count: (c: Record<ComplaintStatus, number>) => number }[] = [
  { key: 'ACTIVE', label: 'Active', count: (c) => c.OPEN + c.IN_PROGRESS },
  { key: 'RESOLVED', label: 'Resolved', count: (c) => c.RESOLVED },
  { key: 'CLOSED', label: 'Closed', count: (c) => c.CLOSED },
  { key: 'ALL', label: 'All', count: (c) => c.OPEN + c.IN_PROGRESS + c.RESOLVED + c.CLOSED },
];
/** Wait for the typing to stop before searching. */
const SEARCH_DELAY_MS = 400;

/** Complaints from site visits: the supervisor's own, or the branch's for the operations team. */
export function ComplaintsScreen({ navigation }: Props) {
  const mine = useUserRole() === 'supervisor';
  const [tab, setTab] = useState<ComplaintFilter>('ACTIVE');
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [counts, setCounts] = useState<Record<ComplaintStatus, number> | null>(null);
  const [complaints, setComplaints] = useState<Complaint[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0); // only the newest answer is shown

  useEffect(() => {
    navigation.setOptions({ title: mine ? 'My complaints' : 'Complaints' });
  }, [navigation, mine]);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const load = useCallback(
    async (isRefresh = false) => {
      const call = ++latest.current;
      if (isRefresh) setRefreshing(true);
      setError(null);
      try {
        const data = await listComplaints(tab, query);
        if (call !== latest.current) return;
        setCounts(data.counts);
        setComplaints(data.complaints);
      } catch (err) {
        if (call === latest.current) setError(err instanceof ApiError ? err.message : 'Could not load the complaints.');
      } finally {
        if (isRefresh) setRefreshing(false);
      }
    },
    [tab, query],
  );
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  function pick(key: ComplaintFilter) {
    if (key === tab) return;
    setComplaints(null);
    setTab(key);
  }

  return (
    <View style={leaveStyles.flex}>
      <View>
        <TextInput
          style={styles.search}
          value={text}
          onChangeText={setText}
          placeholder="Search number, site, technician or job"
          placeholderTextColor={colors.textMuted}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel="Search complaints"
        />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs} keyboardShouldPersistTaps="handled">
          {TABS.map(({ key, label, count }) => (
            <Pressable
              key={key}
              style={[styles.tab, tab === key && styles.tabOn]}
              onPress={() => pick(key)}
              accessibilityRole="button"
              accessibilityState={{ selected: tab === key }}
            >
              <Text style={[styles.tabText, tab === key && styles.tabTextOn]}>{counts ? `${label} (${count(counts)})` : label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      <ScreenContainer onRefresh={() => load(true)} refreshing={refreshing} keyboardShouldPersistTaps="handled">
        {!!error && <Banner message={error} variant="error" />}
        {!complaints ? (
          !error && (
            <>
              <Skeleton height={130} radius={20} style={leaveStyles.gap} />
              <Skeleton height={130} radius={20} style={leaveStyles.gap} />
            </>
          )
        ) : complaints.length === 0 ? (
          <EmptyState
            icon={<AlertCircleIcon size={28} color={colors.textMuted} />}
            title={query ? 'Nothing found' : tab === 'ACTIVE' ? 'No active complaints' : 'No complaints here'}
            subtitle={
              query
                ? 'Try another word, or look in All.'
                : mine
                  ? 'Complaints you write on a site visit appear here.'
                  : 'Complaints supervisors write on a site visit appear here.'
            }
          />
        ) : (
          complaints.map((c) => (
            <Pressable
              key={c.id}
              style={({ pressed }) => [leaveStyles.card, pressed && leaveStyles.pressed]}
              onPress={() => navigation.navigate('Complaint', { complaintId: c.id })}
              accessibilityRole="button"
            >
              <View style={leaveStyles.cardHead}>
                <Text style={[leaveStyles.muted, styles.number]}>{c.complaint_number}</Text>
                <ComplaintStatusPill status={c.status} />
              </View>
              <Text style={styles.site} numberOfLines={1}>
                {sitePlace(c.site)}
              </Text>
              <Text style={leaveStyles.text} numberOfLines={3}>
                {c.description}
              </Text>
              <Text style={leaveStyles.muted}>Technician: {c.technician.name}</Text>
              <Text style={leaveStyles.muted}>
                {mine ? istDateTime(c.created_at) : `Raised by ${c.raised_by.name} · ${istDateTime(c.created_at)}`}
              </Text>
              {!!c.action_taken && (
                <Text style={styles.action} numberOfLines={2}>
                  Action: {c.action_taken}
                </Text>
              )}
            </Pressable>
          ))
        )}
      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  search: {
    ...typography.body,
    color: colors.textPrimary,
    minHeight: 48,
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
  },
  tabs: { gap: spacing.xs, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.xxs },
  tab: {
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.surface,
    ...shadows.card,
  },
  tabOn: { backgroundColor: colors.primary },
  tabText: { ...typography.captionMedium, color: colors.textSecondary },
  tabTextOn: { color: colors.textOnPrimary },
  number: { flex: 1 },
  site: { ...typography.subtitle, color: colors.textPrimary },
  action: { ...typography.caption, color: colors.successText },
});
