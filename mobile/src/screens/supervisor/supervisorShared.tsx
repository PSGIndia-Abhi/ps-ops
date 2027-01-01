import React, { useEffect, useState } from 'react';
import { Dimensions, FlatList, Image, Modal, Pressable, StyleSheet, Text, View, type StyleProp, type ImageStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getToken } from '../../auth/tokenStorage';
import { API_BASE_URL } from '../../config/env';
import { CloseIcon, EyeIcon } from '../../components/icons';
import type { SiteVisitComplaint } from '../../api/supervisor';
import { colors, palette, radii, spacing, typography } from '../../theme';

/**
 * Shared bits of the supervisor screens (service card review, approvals, site visits).
 * The server sends IST wall-clock times as "YYYY-MM-DD HH:MM:SS" (or ISO with +05:30); they are
 * shown as written, never shifted through the phone's time zone.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parts(value: string | null | undefined) {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(value) || /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  return { y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]), h: m[4] ? Number(m[4]) : null, mi: m[5] ? Number(m[5]) : null };
}

/** "31 Dec 2026" */
export function istDate(value: string | null | undefined): string {
  const p = parts(value);
  return p ? `${p.d} ${MONTHS[p.mo - 1]} ${p.y}` : '–';
}

/** "2:05 PM" */
export function istTime(value: string | null | undefined): string {
  const p = parts(value);
  if (!p || p.h === null || p.mi === null) return '–';
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${h12}:${String(p.mi).padStart(2, '0')} ${p.h < 12 ? 'AM' : 'PM'}`;
}

/** "31 Dec, 2:05 PM" */
export function istDateTime(value: string | null | undefined): string {
  const p = parts(value);
  if (!p) return '–';
  return `${p.d} ${MONTHS[p.mo - 1]}, ${istTime(value)}`;
}

/** Milliseconds since the epoch of an IST wall-clock time. */
export function istMs(value: string | null | undefined): number | null {
  const p = parts(value);
  if (!p) return null;
  return Date.UTC(p.y, p.mo - 1, p.d, p.h ?? 0, p.mi ?? 0) - 330 * 60_000;
}

/** "1 h 25 min" between two IST times (or until now). */
export function durationLabel(from: string | null | undefined, to?: string | null): string {
  const a = istMs(from);
  const b = to ? istMs(to) : Date.now();
  if (a === null || b === null) return '–';
  const mins = Math.max(0, Math.floor((b - a) / 60_000));
  const h = Math.floor(mins / 60);
  return h ? `${h} h ${mins % 60} min` : `${mins} min`;
}

export function distanceLabel(m: number | null | undefined): string {
  if (m === null || m === undefined) return 'No site location';
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km from the site` : `${m} m from the site`;
}

/** "Bearer <token>" for photos streamed from the API. */
export function useAuthHeader(): string | null {
  const [header, setHeader] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getToken().then((t) => alive && t && setHeader(`Bearer ${t}`));
    return () => {
      alive = false;
    };
  }, []);
  return header;
}

export function ApiPhoto({ path, auth, style }: { path: string; auth: string | null; style?: StyleProp<ImageStyle> }) {
  if (!auth) return <View style={[styles.placeholder, style as object]} />;
  return <Image source={{ uri: `${API_BASE_URL}${path}`, headers: { Authorization: auth } }} style={style} resizeMode="cover" />;
}

/** A row of photo thumbnails; tapping one opens the full-screen viewer (swipe between them). */
export function PhotoStrip({ photos, auth, size = 84 }: { photos: { id: string; path: string }[]; auth: string | null; size?: number }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <View style={styles.strip}>
        {photos.map((p, i) => (
          <Pressable key={p.id} onPress={() => setOpen(i)} accessibilityRole="button" accessibilityLabel={`View photo ${i + 1}`}>
            <ApiPhoto path={p.path} auth={auth} style={[styles.thumb, { width: size, height: size }]} />
            <View style={styles.view}>
              <EyeIcon size={16} color={colors.primary} />
              <Text style={styles.viewText}>View</Text>
            </View>
          </Pressable>
        ))}
      </View>
      <PhotoViewer photos={photos} auth={auth} index={open} onClose={() => setOpen(null)} />
    </>
  );
}

export function PhotoViewer({ photos, auth, index, onClose }: { photos: { id: string; path: string }[]; auth: string | null; index: number | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { width, height } = Dimensions.get('window');
  return (
    <Modal visible={index !== null} transparent={false} animationType="fade" onRequestClose={onClose}>
      <View style={styles.viewer}>
        {index !== null && (
          <FlatList
            data={photos}
            horizontal
            pagingEnabled
            initialScrollIndex={index}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            keyExtractor={(p) => p.id}
            renderItem={({ item }) => (
              <View style={{ width, height }}>
                {auth && (
                  <Image source={{ uri: `${API_BASE_URL}${item.path}`, headers: { Authorization: auth } }} style={styles.full} resizeMode="contain" />
                )}
              </View>
            )}
          />
        )}
        <Pressable style={[styles.close, { top: insets.top + spacing.sm }]} onPress={onClose} hitSlop={12} accessibilityLabel="Close">
          <CloseIcon size={22} color={palette.white} />
        </Pressable>
      </View>
    </Modal>
  );
}

/** A label + value line in a detail card. */
export function InfoLine({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <View style={styles.infoLine}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value || '–'}</Text>
    </View>
  );
}

const COMPLAINT_STATUS: Record<string, string> = { OPEN: 'Open', IN_PROGRESS: 'In progress', RESOLVED: 'Resolved', CLOSED: 'Closed' };

/** The complaints raised on a site visit, with what the operations team did. */
export function ComplaintList({ complaints }: { complaints: SiteVisitComplaint[] }) {
  return (
    <>
      {complaints.map((c) => (
        <View key={c.id} style={styles.complaint}>
          <Text style={styles.infoLabelWide}>
            {c.complaint_number} · {COMPLAINT_STATUS[c.status] || c.status} · {istDateTime(c.created_at)}
          </Text>
          <Text style={styles.complaintText}>{c.description}</Text>
          {!!c.action_taken && <Text style={styles.infoLabelWide}>Action: {c.action_taken}</Text>}
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  view: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 32 },
  viewText: { ...typography.captionMedium, color: colors.primary },
  placeholder: { backgroundColor: colors.surfaceAlt },
  strip: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  thumb: { borderRadius: radii.md, backgroundColor: colors.surfaceAlt },
  viewer: { flex: 1, backgroundColor: palette.black },
  full: { width: '100%', height: '100%' },
  close: { position: 'absolute', right: spacing.md, backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: radii.pill, padding: spacing.xs },
  infoLine: { flexDirection: 'row', paddingVertical: spacing.xxs, gap: spacing.sm },
  infoLabel: { ...typography.caption, color: colors.textMuted, width: 110 },
  infoLabelWide: { ...typography.caption, color: colors.textMuted },
  complaint: { paddingVertical: spacing.xs, gap: 2 },
  complaintText: { ...typography.body, color: colors.textPrimary },
  infoValue: { ...typography.body, color: colors.textPrimary, flex: 1 },
});
