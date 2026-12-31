import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { BriefcaseIcon, PinIcon } from '../../components/icons';
import { ApiError } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { SiteOption, TeamJobOption } from '../../api/supervisor';
import * as tracking from '../../leads/fieldTracking';
import { getCurrentLocation, LocationError } from '../../utils/location';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'SiteVisitStart'>;
type Target = { kind: 'job'; job: TeamJobOption } | { kind: 'site'; site: SiteOption };

/** Pick one of today's team jobs or search a site, then Punch in (time + GPS; tracking every 15 minutes). */
export function SiteVisitStartScreen({ navigation }: Props) {
  const [tab, setTab] = useState<'jobs' | 'site'>('jobs');
  const [jobs, setJobs] = useState<TeamJobOption[] | null>(null);
  const [q, setQ] = useState('');
  const [sites, setSites] = useState<SiteOption[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [target, setTarget] = useState<Target | null>(null);
  const [phase, setPhase] = useState<'locating' | 'saving' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const searchSeq = useRef(0);

  useEffect(() => {
    supervisorApi
      .teamJobsToday()
      .then(setJobs)
      .catch((err) => {
        setJobs([]);
        setError(err instanceof ApiError ? err.message : "Could not load today's jobs.");
      });
    // An open visit already? Go straight to it.
    supervisorApi
      .currentSiteVisit()
      .then((v) => v && navigation.replace('SiteVisit', { visitId: v.id }))
      .catch(() => {});
  }, [navigation]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setSites(null);
      return;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const t = setTimeout(() => {
      supervisorApi
        .searchSites(term)
        .then((list) => seq === searchSeq.current && setSites(list))
        .catch(() => seq === searchSeq.current && setSites([]))
        .finally(() => seq === searchSeq.current && setSearching(false));
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  async function punchIn() {
    if (!target) return;
    setError(null);
    setPhase('locating');
    try {
      const loc = await getCurrentLocation();
      setPhase('saving');
      const { visit, tracking_id } = await supervisorApi.punchIn(
        target.kind === 'job' ? { job_id: target.job.job_id } : { site_id: target.site.id },
        { latitude: loc.latitude, longitude: loc.longitude, accuracy_m: loc.accuracy },
      );
      setTarget(null);
      // GPS every 15 minutes, also with the app closed (native foreground service).
      tracking.startTracking(tracking_id, supervisorApi.SITE_VISIT_TRACK_INTERVAL_MS).catch(() => {});
      navigation.replace('SiteVisit', { visitId: visit.id, justStarted: true });
    } catch (err) {
      setTarget(null);
      if (err instanceof LocationError) setError(err.message);
      else setError(err instanceof ApiError ? err.message : 'Could not punch in. Please try again.');
      // A visit already open (409): go to it.
      if (err instanceof ApiError && err.status === 409) {
        supervisorApi.currentSiteVisit().then((v) => v && navigation.replace('SiteVisit', { visitId: v.id })).catch(() => {});
      }
    } finally {
      setPhase(null);
    }
  }

  const targetName =
    target?.kind === 'job'
      ? target.job.site_name || target.job.company_name || target.job.job_code
      : target?.kind === 'site'
        ? target.site.name || target.site.company_name
        : '';

  return (
    <View style={styles.flex}>
      <View style={styles.tabs}>
        {(['jobs', 'site'] as const).map((k) => (
          <Pressable key={k} onPress={() => setTab(k)} style={[styles.tab, tab === k && styles.tabOn]}>
            <Text style={[styles.tabText, tab === k && styles.tabTextOn]}>{k === 'jobs' ? "Today's team jobs" : 'Find a site'}</Text>
          </Pressable>
        ))}
      </View>
      <ScreenContainer keyboardShouldPersistTaps="handled">
        {!!error && <Banner message={error} variant="error" />}
        {tab === 'jobs' ? (
          jobs === null ? (
            <Skeleton height={80} radius={16} />
          ) : jobs.length === 0 ? (
            <EmptyState
              icon={<BriefcaseIcon size={28} color={colors.textMuted} />}
              title="No team jobs today"
              subtitle="Use Find a site to punch in at any site."
            />
          ) : (
            jobs.map((j) => (
              <Pressable key={j.job_id} style={styles.row} onPress={() => setTarget({ kind: 'job', job: j })} accessibilityRole="button">
                <BriefcaseIcon size={18} color={colors.primary} />
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {j.site_name || j.company_name}
                  </Text>
                  <Text style={styles.rowMeta} numberOfLines={1}>
                    {j.company_name}
                    {j.city ? ` · ${j.city}` : ''}
                  </Text>
                  <Text style={styles.rowMeta} numberOfLines={1}>
                    {j.service || 'Service'} · {j.job_code}
                    {j.technicians ? ` · ${j.technicians}` : ''}
                  </Text>
                </View>
              </Pressable>
            ))
          )
        ) : (
          <>
            <TextInput
              style={styles.search}
              value={q}
              onChangeText={setQ}
              placeholder="Customer, outlet or city"
              placeholderTextColor={colors.textMuted}
              autoFocus
            />
            {q.trim().length < 2 ? (
              <Text style={styles.hint}>Type at least 2 letters.</Text>
            ) : searching && !sites ? (
              <Skeleton height={64} radius={12} />
            ) : sites && sites.length === 0 ? (
              <Text style={styles.hint}>No site found.</Text>
            ) : (
              (sites || []).map((s) => (
                <Pressable key={s.id} style={styles.row} onPress={() => setTarget({ kind: 'site', site: s })} accessibilityRole="button">
                  <PinIcon size={18} color={colors.primary} />
                  <View style={styles.rowBody}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {s.name || s.company_name}
                    </Text>
                    <Text style={styles.rowMeta} numberOfLines={2}>
                      {s.company_name}
                      {s.city ? ` · ${s.city}` : ''}
                      {!s.has_location ? ' · no site location' : ''}
                    </Text>
                  </View>
                </Pressable>
              ))
            )}
          </>
        )}
      </ScreenContainer>
      <ConfirmSheet
        visible={!!target}
        title={`Punch in at ${targetName}?`}
        description={
          phase === 'locating'
            ? 'Reading your location...'
            : phase === 'saving'
              ? 'Saving...'
              : 'Your time and location are saved now, and your location every 15 minutes until you punch out.'
        }
        confirmLabel="Punch in"
        loading={!!phase}
        onConfirm={punchIn}
        onCancel={() => setTarget(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  tabs: { flexDirection: 'row', backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border, paddingHorizontal: spacing.md },
  tab: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: colors.primary },
  tabText: { ...typography.captionMedium, color: colors.textMuted },
  tabTextOn: { color: colors.primary },
  search: {
    ...typography.body,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.sm,
    minHeight: 48,
    marginBottom: spacing.md,
  },
  hint: { ...typography.caption, color: colors.textMuted },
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
    minHeight: 64,
    ...shadows.card,
  },
  rowBody: { flex: 1 },
  rowTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  rowMeta: { ...typography.caption, color: colors.textMuted, marginTop: 1 },
});
