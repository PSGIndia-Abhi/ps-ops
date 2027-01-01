import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { ChevronRightIcon, PinIcon } from '../../components/icons';
import { ApiError } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { SiteVisit } from '../../api/supervisor';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { isPending } from '../../utils/supervisorVisits';
import { durationLabel, istDate, istTime } from './supervisorShared';

type Nav = NativeStackNavigationProp<AuthenticatedStackParamList>;

const STATUS = { OPEN: 'Pending', CLOSED: 'Closed', AUTO_CLOSED: 'Auto closed' } as const;

function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The supervisor's own site visits of the last 60 days, newest first, grouped by date. */
export function MySiteVisitsScreen() {
  const navigation = useNavigation<Nav>();
  const [visits, setVisits] = useState<SiteVisit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const from = new Date();
      from.setDate(from.getDate() - 60);
      setVisits(await supervisorApi.listSiteVisits({ from: ymd(from) }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your site visits.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const running = visits?.find((v) => v.status === 'OPEN');
  let lastDate = '';
  return (
    <View style={styles.flex}>
      <ScreenContainer onRefresh={() => load(true)} refreshing={refreshing}>
        {!!error && <Banner message={error} variant="error" />}
        {/* Site visits start here. Without a shift, that screen asks to start one first. */}
        {(visits !== null || !!error) && (
          <Button
            label={running ? 'Continue site visit' : 'Start site visit'}
            onPress={() => (running ? navigation.navigate('SiteVisit', { visitId: running.id }) : navigation.navigate('SiteVisitStart'))}
          />
        )}
        {visits === null && !error ? (
          <Skeleton height={80} radius={16} />
        ) : visits && visits.length === 0 ? (
          <EmptyState icon={<PinIcon size={28} color={colors.textMuted} />} title="No site visits yet" subtitle="Your site visits of the last 60 days appear here." />
        ) : (
          (visits || []).map((v) => {
            const date = istDate(v.punch_in_at);
            const header = date !== lastDate ? date : null;
            lastDate = date;
            return (
              <View key={v.id}>
                {!!header && <Text style={styles.dateHeader}>{header}</Text>}
                <Pressable
                  style={styles.row}
                  onPress={() => (v.status === 'OPEN' ? navigation.navigate('SiteVisit', { visitId: v.id }) : navigation.navigate('SiteVisitDetail', { visitId: v.id }))}
                  accessibilityRole="button"
                >
                  <View style={styles.rowBody}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {v.site_name || v.company_name}
                    </Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                      {istTime(v.punch_in_at)} – {v.punch_out_at ? istTime(v.punch_out_at) : 'now'} · {durationLabel(v.punch_in_at, v.punch_out_at)}
                    </Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                      {[v.technician.name, v.service.name].filter(Boolean).join(' · ')}
                    </Text>
                    <Text style={styles.rowMeta} numberOfLines={1}>
                      {[
                        isPending(v) ? 'Pending' : STATUS[v.status],
                        v.purpose === 'AUDIT' ? 'Audit' : v.purpose === 'VISIT' ? 'Visit' : '',
                        v.complaint_count ? `${v.complaint_count} complaint${v.complaint_count === 1 ? '' : 's'}` : '',
                        v.away_from_site ? 'Away from site' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                  <ChevronRightIcon size={18} color={colors.textMuted} />
                </Pressable>
              </View>
            );
          })
        )}
      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  dateHeader: { ...typography.captionMedium, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.4, marginTop: spacing.sm, marginBottom: spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.sm,
    ...shadows.card,
  },
  rowBody: { flex: 1 },
  rowTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  rowMeta: { ...typography.caption, color: colors.textMuted, marginTop: 1 },
});
