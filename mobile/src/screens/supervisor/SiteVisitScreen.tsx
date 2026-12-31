import React, { useCallback, useEffect, useState } from 'react';
import { PermissionsAndroid, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { launchCamera, type Asset } from 'react-native-image-picker';
import { ScreenContainer } from '../../components/ScreenContainer';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { Skeleton } from '../../components/Skeleton';
import { CameraIcon } from '../../components/icons';
import { ApiError, teamsApi } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { SiteVisit } from '../../api/supervisor';
import * as tracking from '../../leads/fieldTracking';
import { getQuickLocation, LocationError } from '../../utils/location';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import type { TeamMember } from '../../types/team';
import { PhotoStrip, distanceLabel, durationLabel, istTime, useAuthHeader } from './supervisorShared';

type Props = NativeStackScreenProps<AuthenticatedStackParamList, 'SiteVisit'>;

const MAX_PHOTOS = 10;
const PICKER_OPTIONS = { mediaType: 'photo' as const, quality: 0.7 as const, maxWidth: 1600, maxHeight: 1600, saveToPhotos: false };

async function cameraAllowed(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
    title: 'Camera permission',
    message: 'BestServe needs the camera to take photos of the site visit.',
    buttonPositive: 'Allow',
    buttonNegative: 'Deny',
  });
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

interface Form {
  quality_check: string;
  customer_concern: string;
  note: string;
  team_other: string;
  team_present: string[];
}

const formOf = (v: SiteVisit): Form => ({
  quality_check: v.quality_check || '',
  customer_concern: v.customer_concern || '',
  note: v.note || '',
  team_other: v.team_other || '',
  team_present: v.team_present || [],
});

/** The open site visit: time on site, distance; quality check, concern, team present, note, photos; Punch out. */
export function SiteVisitScreen({ route, navigation }: Props) {
  const { visitId, justStarted } = route.params;
  const insets = useSafeAreaInsets();
  const auth = useAuthHeader();
  const [visit, setVisit] = useState<SiteVisit | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState<Form | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice] = useState<string | null>(justStarted ? 'Punched in. Your location is saved every 15 minutes.' : null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const [punchingOut, setPunchingOut] = useState(false);
  const [askBattery, setAskBattery] = useState(false);
  const [, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const v = await supervisorApi.getSiteVisit(visitId);
      setVisit(v);
      const f = formOf(v);
      setForm(f);
      setSaved(f);
      if (v.status === 'OPEN') {
        tracking.ensureTracking(supervisorApi.trackingIdFor(v.id), supervisorApi.SITE_VISIT_TRACK_INTERVAL_MS);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the site visit.');
    }
  }, [visitId]);

  useEffect(() => {
    load();
    teamsApi.listMyTeam().then(setTeam).catch(() => setTeam([]));
    tracking.backgroundAllowed().then((ok) => !ok && setAskBattery(true));
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [load]);

  const open = visit?.status === 'OPEN';
  const dirty = !!form && !!saved && JSON.stringify(form) !== JSON.stringify(saved);

  async function save(): Promise<boolean> {
    if (!visit || !form) return false;
    setSaving(true);
    setError(null);
    try {
      const v = await supervisorApi.saveSiteVisit(visit.id, {
        quality_check: form.quality_check,
        customer_concern: form.customer_concern,
        note: form.note,
        team_other: form.team_other,
        team_present: form.team_present,
      });
      setVisit((cur) => (cur ? { ...cur, ...v } : v));
      setSaved(form);
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save. Please try again.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function addPhoto() {
    if (!visit) return;
    setError(null);
    if (!(await cameraAllowed())) {
      setError('Camera permission was denied. Enable it in Settings to add photos.');
      return;
    }
    const res = await launchCamera(PICKER_OPTIONS);
    if (res.didCancel) return;
    if (res.errorMessage) {
      setError('Could not open the camera.');
      return;
    }
    const picked = (res.assets || [])
      .filter((a: Asset) => !!a.uri)
      .map((a: Asset, i: number) => ({ uri: a.uri as string, name: a.fileName || `site-visit-${Date.now()}-${i}.jpg`, type: a.type || 'image/jpeg' }));
    if (!picked.length) return;
    setUploading(true);
    try {
      const photos = await supervisorApi.addSiteVisitPhotos(visit.id, picked);
      setVisit((cur) => (cur ? { ...cur, photos, photo_count: photos.length } : cur));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not upload the photo. Please try again.');
    } finally {
      setUploading(false);
    }
  }

  async function punchOut() {
    if (!visit) return;
    setPunchingOut(true);
    setError(null);
    try {
      if (dirty && !(await save())) {
        setConfirmOut(false);
        return;
      }
      const loc = await getQuickLocation();
      await supervisorApi.punchOut(visit.id, { latitude: loc.latitude, longitude: loc.longitude, accuracy_m: loc.accuracy });
      await tracking.stopTracking().catch(() => {});
      setConfirmOut(false);
      navigation.replace('SiteVisitDetail', { visitId: visit.id, justClosed: true });
    } catch (err) {
      setConfirmOut(false);
      if (err instanceof LocationError) setError(`${err.message} Your location is needed to punch out.`);
      else setError(err instanceof ApiError ? err.message : 'Could not punch out. Please try again.');
      if (err instanceof ApiError && err.status === 409) load();
    } finally {
      setPunchingOut(false);
    }
  }

  const set = (key: keyof Form) => (text: string) => setForm((f) => (f ? { ...f, [key]: text } : f));
  const toggleTech = (id: string) =>
    setForm((f) =>
      f ? { ...f, team_present: f.team_present.includes(id) ? f.team_present.filter((x) => x !== id) : [...f.team_present, id] } : f,
    );

  if (!visit || !form) {
    return (
      <View style={styles.flex}>
        <ScreenContainer>
          {error ? <Banner message={error} variant="error" /> : <Skeleton height={300} radius={16} />}
        </ScreenContainer>
      </View>
    );
  }

  const photos = visit.photos || [];

  return (
    <View style={styles.flex}>
      <ScreenContainer keyboardShouldPersistTaps="handled">
        {!!notice && <Banner message={notice} variant="success" />}
        {!!error && <Banner message={error} variant="error" />}
        {!open && <Banner message="This site visit is closed." variant="validation" />}
        {open && askBattery && (
          <Pressable onPress={() => tracking.openBatterySettings().then(() => setAskBattery(false))}>
            <Banner message="Allow BestServe to run without battery limits so your location keeps saving with the screen off. Tap to allow." variant="validation" />
          </Pressable>
        )}

        <View style={styles.section}>
          <Text style={styles.title}>{visit.site_name || visit.company_name}</Text>
          <Text style={styles.subtitle}>
            {visit.company_name}
            {visit.city ? ` · ${visit.city}` : ''}
            {visit.job_code ? ` · ${visit.job_code}` : ''}
          </Text>
          <View style={styles.statsRow}>
            <View style={styles.stat}>
              <Text style={styles.statValue}>{durationLabel(visit.punch_in_at, visit.punch_out_at)}</Text>
              <Text style={styles.statLabel}>On site since {istTime(visit.punch_in_at)}</Text>
            </View>
            <View style={styles.stat}>
              <Text style={[styles.statValue, visit.away_from_site && styles.away]}>
                {visit.away_from_site ? 'Away from site' : visit.site_has_location ? 'At site' : '–'}
              </Text>
              <Text style={styles.statLabel}>{distanceLabel(visit.distance_m)}</Text>
            </View>
          </View>
        </View>

        <Text style={styles.sectionTitle}>Visit notes</Text>
        <View style={styles.section}>
          <Field label="Quality check" value={form.quality_check} onChange={set('quality_check')} editable={open} placeholder="What you checked and found" />
          <Field label="Customer concern" value={form.customer_concern} onChange={set('customer_concern')} editable={open} placeholder="Anything the customer raised" />
          <Text style={styles.fieldLabel}>Team present</Text>
          {team.length === 0 ? (
            <Text style={styles.muted}>No technicians mapped to you.</Text>
          ) : (
            <View style={styles.chips}>
              {team.map((t) => {
                const id = String(t.id);
                const on = form.team_present.includes(id);
                return (
                  <Pressable key={id} onPress={() => open && toggleTech(id)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{t.name}</Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          <Field label="Others present" value={form.team_other} onChange={set('team_other')} editable={open} placeholder="Names of anyone else" single />
          <Field label="Note" value={form.note} onChange={set('note')} editable={open} placeholder="Anything else" />
          {open && <Button label={dirty ? 'Save notes' : 'Saved'} variant="secondary" onPress={save} disabled={!dirty} loading={saving} style={styles.saveBtn} />}
        </View>

        <Text style={styles.sectionTitle}>
          Photos ({photos.length}/{MAX_PHOTOS})
        </Text>
        <View style={styles.section}>
          {photos.length > 0 && <PhotoStrip photos={photos} auth={auth} />}
          {open && photos.length < MAX_PHOTOS && (
            <Pressable style={styles.cameraBtn} onPress={addPhoto} disabled={uploading} accessibilityRole="button">
              <CameraIcon size={20} color={colors.primary} />
              <Text style={styles.cameraText}>{uploading ? 'Uploading...' : 'Take photo'}</Text>
            </Pressable>
          )}
          {!open && photos.length === 0 && <Text style={styles.muted}>No photos</Text>}
        </View>
      </ScreenContainer>

      {open && (
        <View style={[styles.actionBar, { paddingBottom: spacing.md + insets.bottom }]}>
          <Button label="Punch out" onPress={() => setConfirmOut(true)} disabled={punchingOut || uploading} style={styles.action} />
        </View>
      )}
      <ConfirmSheet
        visible={confirmOut}
        title="Punch out of this visit?"
        description={dirty ? 'Your unsaved notes are saved first. Your time and location are saved and tracking stops.' : 'Your time and location are saved and tracking stops.'}
        confirmLabel="Punch out"
        loading={punchingOut}
        onConfirm={punchOut}
        onCancel={() => setConfirmOut(false)}
      />
    </View>
  );
}

function Field({
  label,
  value,
  onChange,
  editable,
  placeholder,
  single,
}: {
  label: string;
  value: string;
  onChange: (t: string) => void;
  editable: boolean;
  placeholder: string;
  single?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        style={[styles.input, !single && styles.inputMulti, !editable && styles.inputOff]}
        value={value}
        onChangeText={onChange}
        editable={editable}
        multiline={!single}
        maxLength={single ? 255 : 2000}
        placeholder={editable ? placeholder : ''}
        placeholderTextColor={colors.textMuted}
      />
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
  subtitle: { ...typography.body, color: colors.textMuted, marginTop: 2 },
  statsRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  stat: { flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: radii.md, padding: spacing.sm },
  statValue: { ...typography.bodyMedium, color: colors.textPrimary },
  away: { color: colors.warningText },
  statLabel: { ...typography.caption, color: colors.textMuted, marginTop: 2 },
  field: { marginBottom: spacing.md },
  fieldLabel: { ...typography.captionMedium, color: colors.textSecondary, marginBottom: spacing.xxs },
  input: {
    ...typography.body,
    color: colors.textPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.sm,
    minHeight: 48,
  },
  inputMulti: { minHeight: 80, textAlignVertical: 'top', paddingTop: spacing.sm },
  inputOff: { backgroundColor: colors.surfaceAlt },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginBottom: spacing.md },
  chip: { borderWidth: 1, borderColor: colors.border, borderRadius: radii.pill, paddingHorizontal: spacing.sm, minHeight: 40, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.primarySoftBg, borderColor: colors.primary },
  chipText: { ...typography.caption, color: colors.textSecondary },
  chipTextOn: { color: colors.primary },
  muted: { ...typography.caption, color: colors.textMuted, marginBottom: spacing.sm },
  saveBtn: { marginTop: spacing.xs },
  cameraBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: 48,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    borderRadius: radii.md,
    marginTop: spacing.sm,
  },
  cameraText: { ...typography.bodyMedium, color: colors.primary },
  actionBar: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  action: { flex: 1 },
});
