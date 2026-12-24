import React, { useCallback, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { ExternalLinkIcon, HomeIcon } from '../../components/icons';
import { Skeleton } from '../../components/Skeleton';
import { ApiError, shiftsApi } from '../../api';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { HomeLocation } from '../../types/shift';
import { getCurrentLocation, LocationError, LocationServicesDisabledError, type DeviceLocation } from '../../utils/location';
import { reverseGeocode } from '../../utils/reverseGeocode';

/** Android sometimes starts the address with a Google plus code ("WHJM+8GF, ...") - drop it. */
function cleanAddress(address: string | null): string | null {
  if (!address) return null;
  return address.replace(/^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3},?\s*/i, '').trim() || address;
}

function coordsText(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

function openInMaps(lat: number, lng: number) {
  Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`).catch(() => {});
}

function problemMessage(err: unknown): string {
  if (err instanceof LocationServicesDisabledError) return "Turn on your phone's location (GPS) to set your home location.";
  if (err instanceof LocationError) return 'Allow location access to set your home location.';
  if (err instanceof ApiError) return err.message;
  return 'Something went wrong. Please try again.';
}

/**
 * Profile -> Home location (technicians). The saved home is the start point of every shift
 * (Shift screen -> Start shift). "Set home location" takes the phone's current GPS point - the
 * technician does it while at home - shows its address, and saves it on confirm. It can be changed
 * at any time; the change applies from the next shift. Admin can also set it from the web.
 */
export function HomeLocationCard() {
  // undefined = loading, null = not set
  const [home, setHome] = useState<HomeLocation | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  // The point found and waiting for "Save as home".
  const [pending, setPending] = useState<{ location: DeviceLocation; address: string | null } | null>(null);

  const load = useCallback(async () => {
    try {
      setHome(await shiftsApi.getHomeLocation());
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Could not load your home location.');
      setHome((h) => (h === undefined ? null : h));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  async function findHere() {
    setLocating(true);
    setError(null);
    setSaved(false);
    try {
      const location = await getCurrentLocation();
      const address = cleanAddress(await reverseGeocode(location.latitude, location.longitude));
      setPending({ location, address });
    } catch (err) {
      setError(problemMessage(err));
    } finally {
      setLocating(false);
    }
  }

  async function save() {
    if (!pending) return;
    setSaving(true);
    setError(null);
    try {
      const result = await shiftsApi.saveHomeLocation(
        pending.location.latitude,
        pending.location.longitude,
        pending.address,
      );
      setHome(result);
      setPending(null);
      setSaved(true);
    } catch (err) {
      setPending(null);
      setError(problemMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (home === undefined) return <Skeleton height={150} radius={16} style={styles.gap} />;

  const pendingAccuracy = pending?.location.accuracy;

  return (
    <View style={styles.gap}>
      {!!loadError && <Banner message={loadError} variant="network" />}
      {!!error && <Banner message={error} variant="error" />}
      {saved && <Banner message="Home location saved. Your next shift starts from here." variant="success" />}

      <View style={styles.card}>
        <View style={styles.row}>
          <View style={[styles.icon, !home && styles.iconMissing]}>
            <HomeIcon size={20} color={home ? colors.primary : colors.warningText} />
          </View>
          <View style={styles.text}>
            {home ? (
              <>
                <Text style={styles.title} numberOfLines={3}>
                  {home.address || 'Home location saved'}
                </Text>
                <Text style={styles.sub}>{coordsText(home.latitude, home.longitude)}</Text>
              </>
            ) : (
              <>
                <Text style={styles.title}>Not set yet</Text>
                <Text style={styles.sub}>
                  Your shift starts from your home. Set it while you are at home.
                </Text>
              </>
            )}
          </View>
          {!!home && (
            <Pressable
              onPress={() => openInMaps(home.latitude, home.longitude)}
              accessibilityRole="button"
              accessibilityLabel="Open home location in Maps"
              hitSlop={8}
              style={({ pressed }) => [styles.mapBtn, pressed && styles.pressed]}
            >
              <ExternalLinkIcon size={14} color="#FFFFFF" />
              <Text style={styles.mapText}>Map</Text>
            </Pressable>
          )}
        </View>

        <Button
          label={locating ? 'Finding your location...' : home ? 'Change home location' : 'Set home location'}
          variant={home ? 'secondary' : 'primary'}
          loading={locating}
          onPress={findHere}
          style={styles.button}
          testID="home-location-set"
        />
      </View>

      <ConfirmSheet
        visible={!!pending}
        title={home ? 'Change your home location?' : 'Save your home location?'}
        description={
          pending
            ? `${pending.address || coordsText(pending.location.latitude, pending.location.longitude)}` +
              (pendingAccuracy != null ? `\n(accurate to about ${Math.round(pendingAccuracy)} m)` : '') +
              '\n\nYour shifts will start from this place, from your next shift. Save it only while you are at home.'
            : ''
        }
        confirmLabel="Save as home"
        loading={saving}
        onConfirm={save}
        onCancel={() => setPending(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { marginBottom: spacing.xl },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    ...shadows.card,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  icon: {
    width: 38,
    height: 38,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoftBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconMissing: { backgroundColor: colors.warningBg },
  text: { flex: 1 },
  title: { ...typography.bodyMedium, color: colors.textPrimary },
  sub: { ...typography.caption, color: colors.textMuted, marginTop: 1 },
  mapBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
  },
  mapText: { ...typography.captionMedium, color: '#FFFFFF' },
  pressed: { opacity: 0.85 },
  button: { marginTop: spacing.md },
});
