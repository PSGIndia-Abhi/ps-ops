import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { EmptyState } from '../../components/EmptyState';
import { Skeleton } from '../../components/Skeleton';
import { BriefcaseIcon, ChevronRightIcon, ClockIcon, UsersIcon } from '../../components/icons';
import { ApiError } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { TechnicianService, VisitTechnician } from '../../api/supervisor';
import { getCurrentLocation, LocationError } from '../../utils/location';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { FilterChips } from './FilterChips';
import { istDate } from './supervisorShared';
import { useSupervisorShift } from './useSupervisorShift';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'SiteVisitStart'>;

const has = (q: string, ...values: (string | null)[]) => values.some((v) => !!v && v.toLowerCase().includes(q));

/** Pick a technician of the team, then a service they did, then Punch in at its site. Needs a running shift. */
const PERIODS = [30, 60, 90].map((d) => ({ key: String(d), label: `Last ${d} days` }));

export function SiteVisitStartScreen({ navigation }: Props) {
  const shiftState = useSupervisorShift();
  const { shift, openVisit } = shiftState;
  const [technicians, setTechnicians] = useState<VisitTechnician[] | null>(null);
  const [technician, setTechnician] = useState<VisitTechnician | null>(null);
  const [services, setServices] = useState<TechnicianService[] | null>(null);
  const [days, setDays] = useState(PERIODS[0].key);
  const [q, setQ] = useState('');
  const [target, setTarget] = useState<TechnicianService | null>(null);
  const [phase, setPhase] = useState<'locating' | 'saving' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTechnicians = useCallback(async () => {
    setError(null);
    try {
      setTechnicians(await supervisorApi.listVisitTechnicians());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your technicians.');
    }
  }, []);

  useEffect(() => {
    loadTechnicians();
  }, [loadTechnicians]);

  // An open visit already? Go straight to it.
  const openVisitId = openVisit?.id;
  useEffect(() => {
    if (openVisitId) navigation.replace('SiteVisit', { visitId: openVisitId });
  }, [openVisitId, navigation]);

  const technicianId = technician?.id;
  useEffect(() => {
    if (!technicianId) return undefined;
    let alive = true;
    supervisorApi
      .listTechnicianServices(technicianId, Number(days))
      .then((list) => alive && setServices(list))
      .catch((err) => {
        if (!alive) return;
        setServices([]);
        setError(err instanceof ApiError ? err.message : "Could not load the technician's services.");
      });
    return () => {
      alive = false;
    };
  }, [technicianId, days]);

  function pickDays(next: string) {
    if (next === days) return;
    setError(null);
    setServices(null);
    setDays(next);
  }

  function pickTechnician(t: VisitTechnician | null) {
    setError(null);
    setQ('');
    setServices(null);
    setTechnician(t);
  }

  async function punchIn() {
    if (!target || !technician) return;
    setError(null);
    setPhase('locating');
    try {
      const loc = await getCurrentLocation();
      setPhase('saving');
      const visit = await supervisorApi.punchIn(
        { job_visit_id: target.job_visit_id, technician_id: technician.id },
        { latitude: loc.latitude, longitude: loc.longitude, accuracy_m: loc.accuracy },
      );
      setTarget(null);
      navigation.replace('SiteVisit', { visitId: visit.id, justStarted: true });
    } catch (err) {
      setTarget(null);
      if (err instanceof LocationError) setError(err.message);
      else setError(err instanceof ApiError ? err.message : 'Could not punch in. Please try again.');
      // No shift, or a visit already open: read both again (an open visit is then shown).
      if (err instanceof ApiError && err.status === 409) shiftState.reload();
    } finally {
      setPhase(null);
    }
  }

  if (shift === undefined || shift === null) {
    return (
      <View style={styles.flex}>
        <ScreenContainer>
          {!!(shiftState.actionError || shiftState.loadError) && (
            <Banner message={shiftState.actionError || shiftState.loadError || ''} variant="error" />
          )}
          {shift === null ? (
            <>
              <EmptyState
                icon={<ClockIcon size={28} color={colors.textMuted} />}
                title="Start your shift first"
                subtitle="Site visits are made during your shift. Your location is saved every 15 minutes until you end it."
              />
              <Button label="Start shift" onPress={shiftState.start} loading={shiftState.busy} />
            </>
          ) : shiftState.loadError ? (
            <Button label="Retry" variant="secondary" onPress={shiftState.reload} />
          ) : (
            <Skeleton height={80} radius={16} />
          )}
        </ScreenContainer>
      </View>
    );
  }

  const term = q.trim().toLowerCase();
  const shownTechnicians = (technicians || []).filter((t) => !term || has(term, t.name));
  const shownServices = (services || []).filter((s) => !term || has(term, s.site_name, s.company_name, s.city, s.service, s.job_code));

  return (
    <View style={styles.flex}>
      <ScreenContainer keyboardShouldPersistTaps="handled">
        {!!error && <Banner message={error} variant="error" />}
        {technician ? (
          <View style={styles.picked}>
            <View style={styles.rowBody}>
              <Text style={styles.rowMeta}>Technician</Text>
              <Text style={styles.rowTitle}>{technician.name}</Text>
            </View>
            <Pressable onPress={() => pickTechnician(null)} hitSlop={12} accessibilityRole="button">
              <Text style={styles.change}>Change</Text>
            </Pressable>
          </View>
        ) : null}
        <Text style={styles.step}>{technician ? 'Choose the service you are checking' : 'Choose the technician'}</Text>
        <TextInput
          style={styles.search}
          value={q}
          onChangeText={setQ}
          placeholder={technician ? 'Search site, customer or service' : 'Search technician'}
          placeholderTextColor={colors.textMuted}
        />
        {!!technician && (
          <View style={styles.periods}>
            <FilterChips options={PERIODS} selected={days} onPick={pickDays} />
          </View>
        )}

        {!technician ? (
          technicians === null ? (
            error ? (
              <Button label="Retry" variant="secondary" onPress={loadTechnicians} />
            ) : (
              <Skeleton height={80} radius={16} />
            )
          ) : shownTechnicians.length === 0 ? (
            <EmptyState
              icon={<UsersIcon size={28} color={colors.textMuted} />}
              title={term ? 'No technician found' : 'No technicians assigned'}
              subtitle={term ? undefined : 'Technicians assigned to you will appear here.'}
            />
          ) : (
            shownTechnicians.map((t) => (
              <Pressable key={t.id} style={styles.row} onPress={() => pickTechnician(t)} accessibilityRole="button">
                <UsersIcon size={18} color={colors.primary} />
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {t.name}
                  </Text>
                  <Text style={styles.rowMeta}>
                    {t.services_30d} service{t.services_30d === 1 ? '' : 's'} in the last 30 days
                  </Text>
                </View>
                <ChevronRightIcon size={18} color={colors.textMuted} />
              </Pressable>
            ))
          )
        ) : services === null ? (
          <Skeleton height={80} radius={16} />
        ) : shownServices.length === 0 ? (
          <EmptyState
            icon={<BriefcaseIcon size={28} color={colors.textMuted} />}
            title={term ? 'No service found' : `No services in the last ${days} days`}
            subtitle={term ? undefined : days === '90' ? 'Choose another technician.' : 'Try more days, or choose another technician.'}
          />
        ) : (
          shownServices.map((s) => (
            <Pressable key={s.job_visit_id} style={styles.row} onPress={() => setTarget(s)} accessibilityRole="button">
              <BriefcaseIcon size={18} color={colors.primary} />
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {s.site_name || s.company_name}
                </Text>
                <Text style={styles.rowMeta} numberOfLines={1}>
                  {[s.company_name, s.city].filter(Boolean).join(' · ')}
                </Text>
                <Text style={styles.rowMeta} numberOfLines={1}>
                  {[s.service || 'Service', s.job_code, istDate(s.service_date)].filter(Boolean).join(' · ')}
                </Text>
                {(s.checked_count > 0 || !s.site_has_location) && (
                  <Text style={styles.rowMeta}>
                    {[s.checked_count > 0 ? `Checked ${s.checked_count} ${s.checked_count === 1 ? 'time' : 'times'}` : '', s.site_has_location ? '' : 'No site location'].filter(Boolean).join(' · ')}
                  </Text>
                )}
              </View>
              <ChevronRightIcon size={18} color={colors.textMuted} />
            </Pressable>
          ))
        )}
      </ScreenContainer>
      <ConfirmSheet
        visible={!!target}
        title={`Punch in at ${target?.site_name || target?.company_name || 'this site'}?`}
        description={
          phase === 'locating' ? 'Reading your location...' : phase === 'saving' ? 'Saving...' : 'Your time and location are saved now.'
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
  step: { ...typography.captionMedium, color: colors.textSecondary, marginBottom: spacing.xs },
  picked: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.primarySoftBg,
    borderRadius: radii.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  change: { ...typography.captionMedium, color: colors.primary },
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
  periods: { marginHorizontal: -spacing.md, marginTop: -spacing.xs, marginBottom: spacing.sm },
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
