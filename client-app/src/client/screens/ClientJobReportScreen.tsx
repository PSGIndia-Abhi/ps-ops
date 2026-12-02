import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useNavigation, useRoute, type NavigationProp, type RouteProp } from '@react-navigation/native';
import { brandRefreshControl } from '../../components/BrandRefresh';
import { ChevronRightIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner, CrmSkeleton } from '../../crm/ui/CrmScreen';
import { getClientDashboard, listJobs, type ClientDashboard, type JobListResponse } from '../api';
import { useClientPortal } from '../ClientPortalContext';
import { formatDate, periodRange, relativeDay, serviceLabel } from '../format';
import type { ClientStackParamList } from '../navigation';
import { JobsArt } from '../ui/IllustratedIcons';
import { BLUE, BriefGlyph, CheckGlyph, GradientBubble, ListGlyph, MissGlyph, ProgressRing, TILE } from '../ui/JobsDashboard';
import { ClientPage } from '../ui/page';

/**
 * Job report for the outlet in view (or all outlets): key numbers, jobs by status, visit
 * completion with Done / Upcoming / Missed, and the next booked visits.
 * Opened from "View full report" on the Jobs page, with that page's dates.
 */

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? '#E6E7EA' : '#1B1C1F';
  const sub = t.isDark ? '#A3A7AE' : '#5E6470';
  const card = t.isDark ? t.surface : '#FFFFFF';
  const line = t.isDark ? 'rgba(255,255,255,0.08)' : '#ECEFF4';
  const blue = t.isDark ? '#A8C7FA' : BLUE;
  return {
    pressed: { opacity: 0.75 },
    body: { paddingHorizontal: 16, paddingBottom: 40 },
    card: {
      marginTop: 12,
      padding: 18,
      borderRadius: 22,
      backgroundColor: card,
      borderWidth: 1,
      borderColor: line,
    },
    cardHead: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
    cardTitle: { fontSize: 16, fontWeight: '700' as const, color: ink },
    cardPeriod: { fontSize: 12.5, fontWeight: '500' as const, color: sub },

    // 2x2 key numbers
    keyGrid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, marginTop: 12, borderRadius: 22, backgroundColor: card, borderWidth: 1, borderColor: line, overflow: 'hidden' as const },
    keyCell: { width: '50%' as const, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, paddingVertical: 16, paddingHorizontal: 16 },
    keyRight: { borderLeftWidth: 1, borderLeftColor: line },
    keyBottom: { borderTopWidth: 1, borderTopColor: line },
    tile: { width: 40, height: 40, borderRadius: 13, alignItems: 'center' as const, justifyContent: 'center' as const, overflow: 'hidden' as const },
    keyValue: { fontSize: 22, lineHeight: 26, fontWeight: '800' as const, color: ink },
    keyLabel: { fontSize: 12.5, color: sub, marginTop: 1 },

    // jobs bar
    bar: { flexDirection: 'row' as const, height: 10, borderRadius: 5, overflow: 'hidden' as const, backgroundColor: t.isDark ? 'rgba(255,255,255,0.08)' : '#EEF1F6', marginTop: 16 },
    legend: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, columnGap: 18, rowGap: 8, marginTop: 14 },
    legendItem: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 7 },
    legendDot: { width: 9, height: 9, borderRadius: 5 },
    legendLabel: { fontSize: 13.5, color: sub },
    legendValue: { fontSize: 13.5, fontWeight: '700' as const, color: ink },

    // visits
    visitRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 20, marginTop: 14 },
    ringCenter: { position: 'absolute' as const, top: 0, left: 0, width: 108, height: 108, alignItems: 'center' as const, justifyContent: 'center' as const },
    ringPct: { fontSize: 22, fontWeight: '800' as const, color: ink },
    ringSub: { fontSize: 11.5, fontWeight: '600' as const, color: sub },
    vList: { flex: 1, gap: 12 },
    vItem: { flexDirection: 'row' as const, alignItems: 'center' as const },
    vDot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
    vLabel: { flex: 1, fontSize: 14.5, color: sub },
    vValue: { fontSize: 16, fontWeight: '800' as const, color: ink },
    vNote: { fontSize: 12.5, color: sub, marginTop: 14 },

    // next visits
    next: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 14, paddingVertical: 12 },
    nextRule: { height: 1, backgroundColor: line, marginLeft: 62 },
    dateBadge: { width: 48, height: 50, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? 'rgba(168,199,250,0.12)' : '#EEF3FE' },
    dateDay: { fontSize: 18, lineHeight: 21, fontWeight: '800' as const, color: blue },
    dateMonth: { fontSize: 10.5, fontWeight: '700' as const, color: blue, textTransform: 'uppercase' as const },
    nextTitle: { fontSize: 15, fontWeight: '600' as const, color: ink },
    nextSub: { fontSize: 13, color: sub, marginTop: 2 },
    nextWhen: { fontSize: 13, fontWeight: '600' as const, color: blue },
    emptyLine: { fontSize: 14, color: sub, paddingTop: 10 },

    // nothing at all in the period
    empty: { marginTop: 12, paddingVertical: 34, paddingHorizontal: 24, borderRadius: 22, backgroundColor: card, borderWidth: 1, borderColor: line, alignItems: 'center' as const },
    emptyTitle: { fontSize: 17, fontWeight: '700' as const, color: ink, marginTop: 14 },
    emptySub: { fontSize: 14, color: sub, textAlign: 'center' as const, marginTop: 6, lineHeight: 20 },
    emptyBtn: { marginTop: 18, height: 46, paddingHorizontal: 24, borderRadius: 23, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: blue },
    emptyBtnText: { fontSize: 15, fontWeight: '700' as const, color: t.isDark ? '#0B1B3A' : '#FFFFFF' },
    error: { marginTop: 12 },
  };
};

type Counts = Partial<JobListResponse['counts']>;

export function ClientJobReportScreen() {
  const navigation = useNavigation<NavigationProp<ClientStackParamList>>();
  const { params } = useRoute<RouteProp<ClientStackParamList, 'ClientJobReport'>>();
  const { styles, theme } = useCrmStyles(factory);
  const { outlets, outletId, outletName } = useClientPortal();

  const anyTime = !params.from || !params.to;
  const visitRange = useMemo(() => (anyTime ? periodRange('month') : { from: params.from, to: params.to }), [anyTime, params.from, params.to]);
  const jobsPeriod = anyTime ? 'All time' : params.label;
  const visitsPeriod = anyTime ? 'This month' : params.label;

  const [counts, setCounts] = useState<Counts | null>(null);
  const [dash, setDash] = useState<ClientDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    const siteId = outletId || undefined;
    Promise.all([
      listJobs({ page: 1, siteId, from: anyTime ? undefined : params.from, to: anyTime ? undefined : params.to }),
      getClientDashboard({ from: visitRange.from, to: visitRange.to, siteId }),
    ])
      .then(([jobs, d]) => {
        if (!alive) return;
        setCounts(jobs.counts);
        setDash(d);
        setError(null);
      })
      .catch((err: Error) => alive && setError(err.message || 'Could not load the report'))
      .finally(() => alive && setRefreshing(false));
    return () => {
      alive = false;
    };
  }, [outletId, anyTime, params.from, params.to, visitRange.from, visitRange.to, reloadKey]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setReloadKey((n) => n + 1);
  }, []);

  const dark = theme.isDark;
  const green = dark ? '#81C995' : '#1E8E3E';
  const amber = dark ? '#FDD663' : '#E37400';
  const red = dark ? '#F28B82' : '#D93025';
  const blue = dark ? '#A8C7FA' : BLUE;

  const all = counts?.all ?? 0;
  const active = counts?.active ?? 0;
  const inProgress = counts?.in_progress ?? 0;
  const completed = counts?.completed ?? 0;
  const notStarted = Math.max(0, active - inProgress);
  const share = (n: number) => (all ? `${(n / all) * 100}%` : '0%');

  const k = dash?.kpis;
  const vTotal = k?.visits_total ?? 0;
  const vDone = k?.visits_done ?? 0;
  const vMissed = k?.visits_missed ?? 0;
  const vUp = k?.upcoming_visits ?? 0;
  const pctDone = vTotal ? Math.round((vDone / vTotal) * 100) : 0;
  const next = dash?.upcoming_visits ?? [];

  const loading = !counts || !dash;
  const nothing = !loading && all === 0 && vTotal === 0 && next.length === 0;
  const subtitle = [outletId ? outletName(outletId) : outlets.length > 1 ? 'All outlets' : outlets[0]?.name, anyTime ? null : params.label].filter(Boolean).join(' · ');

  const keys = [
    { key: 'total', label: 'Total jobs', value: String(all), colors: TILE.blue, Icon: ListGlyph },
    { key: 'active', label: 'Active jobs', value: String(active), colors: TILE.amber, Icon: BriefGlyph },
    { key: 'done', label: 'Visits done', value: vTotal ? `${pctDone}%` : '–', colors: TILE.green, Icon: CheckGlyph },
    { key: 'miss', label: 'Missed visits', value: String(vMissed), colors: TILE.red, Icon: MissGlyph },
  ];

  return (
    <ClientPage back title="Job report" subtitle={subtitle || undefined}>
      <ScrollView contentContainerStyle={styles.body} refreshControl={brandRefreshControl(refreshing, onRefresh)}>
        {!!error && (
          <View style={styles.error}>
            <CrmErrorBanner message={error} onRetry={() => setReloadKey((n) => n + 1)} />
          </View>
        )}

        {/* Key numbers */}
        <View style={styles.keyGrid}>
          {keys.map((c, i) => (
            <View key={c.key} style={[styles.keyCell, i % 2 === 1 && styles.keyRight, i > 1 && styles.keyBottom]}>
              <View style={styles.tile}>
                <GradientBubble id={`key-${c.key}`} colors={c.colors} size={40} radius={13} />
                <c.Icon c="#FFFFFF" s={19} />
              </View>
              <View style={{ flex: 1 }}>
                {loading ? <CrmSkeleton width={36} height={22} /> : <Text style={[styles.keyValue, c.key === 'miss' && vMissed > 0 && { color: red }]}>{c.value}</Text>}
                <Text style={styles.keyLabel} numberOfLines={1}>
                  {c.label}
                </Text>
              </View>
            </View>
          ))}
        </View>

        {nothing ? (
          <View style={styles.empty}>
            <JobsArt size={72} />
            <Text style={styles.emptyTitle}>No activity in this period</Text>
            <Text style={styles.emptySub}>Jobs and visits will show here once a service is booked.</Text>
            <Pressable onPress={() => navigation.navigate('ClientRequestService', outletId ? { siteId: outletId } : undefined)} style={({ pressed }) => [styles.emptyBtn, pressed && styles.pressed]} accessibilityRole="button">
              <Text style={styles.emptyBtnText}>Book a service</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Jobs */}
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <Text style={styles.cardTitle}>Jobs</Text>
                <Text style={styles.cardPeriod}>{jobsPeriod}</Text>
              </View>
              {loading ? (
                <CrmSkeleton height={10} style={{ marginTop: 18 }} />
              ) : (
                <>
                  <View style={styles.bar}>
                    <View style={{ width: share(inProgress), backgroundColor: amber }} />
                    <View style={{ width: share(notStarted), backgroundColor: blue }} />
                    <View style={{ width: share(completed), backgroundColor: green }} />
                  </View>
                  <View style={styles.legend}>
                    {[
                      { label: 'In progress', value: inProgress, color: amber },
                      { label: 'Not started', value: notStarted, color: blue },
                      { label: 'Completed', value: completed, color: green },
                    ].map((r) => (
                      <View key={r.label} style={styles.legendItem}>
                        <View style={[styles.legendDot, { backgroundColor: r.color }]} />
                        <Text style={styles.legendLabel}>{r.label}</Text>
                        <Text style={styles.legendValue}>{r.value}</Text>
                      </View>
                    ))}
                  </View>
                </>
              )}
            </View>

            {/* Visits */}
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <Text style={styles.cardTitle}>Visits</Text>
                <Text style={styles.cardPeriod}>{visitsPeriod}</Text>
              </View>
              <View style={styles.visitRow}>
                {loading ? (
                  <CrmSkeleton width={108} height={108} radius={54} />
                ) : (
                  <View>
                    <ProgressRing pct={pctDone} color={green} track={dark ? 'rgba(255,255,255,0.1)' : '#E8F0EA'} size={108} stroke={10} />
                    <View style={styles.ringCenter}>
                      {vTotal ? (
                        <>
                          <Text style={styles.ringPct}>{pctDone}%</Text>
                          <Text style={styles.ringSub}>done</Text>
                        </>
                      ) : (
                        <Text style={styles.ringSub}>No visits</Text>
                      )}
                    </View>
                  </View>
                )}
                <View style={styles.vList}>
                  {[
                    { label: 'Done', value: vDone, color: green },
                    { label: 'Upcoming', value: vUp, color: blue },
                    { label: 'Missed', value: vMissed, color: red },
                  ].map((r) => (
                    <View key={r.label} style={styles.vItem}>
                      <View style={[styles.vDot, { backgroundColor: r.color }]} />
                      <Text style={styles.vLabel}>{r.label}</Text>
                      {loading ? <CrmSkeleton width={20} height={16} /> : <Text style={[styles.vValue, r.label === 'Missed' && r.value > 0 && { color: red }]}>{r.value}</Text>}
                    </View>
                  ))}
                </View>
              </View>
              {!loading && <Text style={styles.vNote}>{vTotal ? `${vDone} of ${vTotal} visits done${next[0] ? ` · next ${relativeDay(next[0].scheduled_date).toLowerCase()}` : ''}` : next[0] ? `Next visit ${relativeDay(next[0].scheduled_date).toLowerCase()}` : 'No visits booked in this period.'}</Text>}
            </View>

            {/* Next visits */}
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Next visits</Text>
              {loading ? (
                <CrmSkeleton height={50} style={{ marginTop: 12 }} />
              ) : next.length === 0 ? (
                <Text style={styles.emptyLine}>No visits booked yet.</Text>
              ) : (
                <View style={{ marginTop: 4 }}>
                  {next.slice(0, 5).map((v, i) => (
                    <View key={v.id}>
                      {i > 0 && <View style={styles.nextRule} />}
                      <Pressable onPress={() => navigation.navigate('ClientJobDetail', { jobId: v.job_id })} style={({ pressed }) => [styles.next, pressed && styles.pressed]} accessibilityRole="button">
                        <View style={styles.dateBadge}>
                          <Text style={styles.dateDay}>{formatDate(v.scheduled_date, { day: '2-digit' })}</Text>
                          <Text style={styles.dateMonth}>{formatDate(v.scheduled_date, { month: 'short' })}</Text>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.nextTitle} numberOfLines={1}>
                            {serviceLabel(v.service_type)}
                            {v.visit_number ? ` · Visit ${v.visit_number}` : ''}
                          </Text>
                          <Text style={styles.nextSub} numberOfLines={1}>
                            {[v.job_code ? `#${v.job_code}` : null, !outletId && outlets.length > 1 ? v.site_name : null].filter(Boolean).join(' · ') || '—'}
                          </Text>
                        </View>
                        <Text style={styles.nextWhen}>{relativeDay(v.scheduled_date)}</Text>
                        <ChevronRightIcon size={16} color={theme.textMuted} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </>
        )}
      </ScrollView>
    </ClientPage>
  );
}
