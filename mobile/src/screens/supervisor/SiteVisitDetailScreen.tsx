import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Skeleton } from '../../components/Skeleton';
import { ExternalLinkIcon } from '../../components/icons';
import { ApiError } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { SiteVisit } from '../../api/supervisor';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { InfoLine, PhotoStrip, distanceLabel, durationLabel, istDate, istTime, useAuthHeader } from './supervisorShared';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'SiteVisitDetail'>;

const STATUS = { OPEN: 'Open', CLOSED: 'Closed', AUTO_CLOSED: 'Auto closed at 23:59' } as const;
const POINT = { PUNCH_IN: 'Punch in', TRACK: 'Location', PUNCH_OUT: 'Punch out' } as const;

const openMap = (lat: number, lng: number) => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`).catch(() => {});

/** A past site visit: times, distance, notes, team, photos and the route points (each opens Google Maps). */
export function SiteVisitDetailScreen({ route }: Props) {
  const { visitId, justClosed } = route.params;
  const auth = useAuthHeader();
  const [visit, setVisit] = useState<SiteVisit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      setVisit(await supervisorApi.getSiteVisit(visitId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the site visit.');
    } finally {
      setRefreshing(false);
    }
  }, [visitId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <View style={styles.flex}>
      <ScreenContainer onRefresh={() => load(true)} refreshing={refreshing}>
        {!!justClosed && <Banner message="Punched out. The site visit is saved." variant="success" />}
        {!!error && <Banner message={error} variant="error" />}
        {!visit ? (
          !error && <Skeleton height={300} radius={16} />
        ) : (
          <>
            <View style={styles.section}>
              <Text style={styles.title}>{visit.site_name || visit.company_name}</Text>
              <Text style={styles.subtitle}>
                {visit.company_name}
                {visit.city ? ` · ${visit.city}` : ''}
              </Text>
              <InfoLine label="Date" value={istDate(visit.punch_in_at)} />
              <InfoLine label="Time" value={`${istTime(visit.punch_in_at)} – ${visit.punch_out_at ? istTime(visit.punch_out_at) : 'now'} (${durationLabel(visit.punch_in_at, visit.punch_out_at)})`} />
              <InfoLine label="Status" value={STATUS[visit.status]} />
              <InfoLine label="Distance" value={`${distanceLabel(visit.distance_m)}${visit.away_from_site ? ' - Away from site' : ''}`} />
              {!!visit.job_code && <InfoLine label="Job" value={`${visit.job_code}${visit.service ? ` · ${visit.service}` : ''}`} />}
            </View>

            <Text style={styles.sectionTitle}>Notes</Text>
            <View style={styles.section}>
              <InfoLine label="Quality check" value={visit.quality_check} />
              <InfoLine label="Customer concern" value={visit.customer_concern} />
              <InfoLine
                label="Team present"
                value={[...(visit.team_present_names || []).map((t) => t.name), ...(visit.team_other ? [visit.team_other] : [])].join(', ')}
              />
              <InfoLine label="Note" value={visit.note} />
            </View>

            <Text style={styles.sectionTitle}>Photos ({visit.photos?.length || 0})</Text>
            <View style={styles.section}>
              {visit.photos?.length ? <PhotoStrip photos={visit.photos} auth={auth} /> : <Text style={styles.muted}>No photos</Text>}
            </View>

            <Text style={styles.sectionTitle}>Route ({visit.points?.length || 0} points)</Text>
            <View style={styles.section}>
              {(visit.points || []).map((p, i) => (
                <Pressable key={i} style={styles.point} onPress={() => openMap(p.latitude, p.longitude)} accessibilityRole="link">
                  <Text style={styles.pointTime}>{istTime(p.captured_at)}</Text>
                  <Text style={styles.pointType}>
                    {POINT[p.type]}
                    {p.accuracy_m ? ` · ±${Math.round(p.accuracy_m)} m` : ''}
                  </Text>
                  <ExternalLinkIcon size={14} color={colors.primary} />
                </Pressable>
              ))}
              {!visit.points?.length && <Text style={styles.muted}>No GPS points</Text>}
            </View>
          </>
        )}
      </ScreenContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  section: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.lg,
    ...shadows.card,
  },
  sectionTitle: { ...typography.captionMedium, color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: spacing.sm },
  title: { ...typography.subtitle, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textMuted, marginTop: 2, marginBottom: spacing.sm },
  muted: { ...typography.caption, color: colors.textMuted },
  point: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 40, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider },
  pointTime: { ...typography.bodyMedium, color: colors.textPrimary, width: 76 },
  pointType: { ...typography.caption, color: colors.textSecondary, flex: 1 },
});
