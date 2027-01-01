import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { createSound } from 'react-native-nitro-sound';
import { getToken } from '../../auth/tokenStorage';
import { API_BASE_URL } from '../../config/env';
import { CalendarIcon, PauseIcon, PlayIcon } from '../../components/icons';
import type { LeaveStatus } from '../../api/leaves';
import { colors, palette, radii, shadows, spacing, typography } from '../../theme';
import { clock, daysLabel, leaveRange } from './leaveFormat';

const STATUS: Record<LeaveStatus, { label: string; bg: string; text: string }> = {
  PENDING: { label: 'Pending', bg: colors.warningBg, text: colors.warningText },
  APPROVED: { label: 'Approved', bg: colors.successBg, text: colors.successText },
  REJECTED: { label: 'Rejected', bg: colors.dangerBg, text: colors.dangerText },
  CANCELLED: { label: 'Cancelled', bg: colors.surfaceAlt, text: colors.textMuted },
};

export function LeaveStatusPill({ status }: { status: LeaveStatus }) {
  const s = STATUS[status];
  return (
    <View style={[styles.pill, { backgroundColor: s.bg }]}>
      <Text style={[styles.pillText, { color: s.text }]}>{s.label}</Text>
    </View>
  );
}

/** Calendar icon, "4 – 5 Jan 2027 · 2 days". */
export function LeaveDates({ from, to, days }: { from: string; to: string; days: number }) {
  return (
    <View style={styles.dates}>
      <CalendarIcon size={16} color={colors.textMuted} />
      <Text style={styles.datesText}>
        {leaveRange(from, to)} · {daysLabel(days)}
      </Text>
    </View>
  );
}

/** One line of a history card: a coloured dot, what happened, who and when, and the note. */
export function HistoryStep({ color, title, meta, note }: { color: string; title: string; meta: string; note?: string | null }) {
  return (
    <View style={styles.step}>
      <View style={[styles.stepDot, { backgroundColor: color }]} />
      <View style={styles.stepBody}>
        <Text style={styles.stepTitle}>{title}</Text>
        <Text style={leaveStyles.muted}>{meta}</Text>
        {!!note && <Text style={leaveStyles.text}>{note}</Text>}
      </View>
    </View>
  );
}

/** The quieter buttons beside the main one. */
export function SoftButton({ label, color, bg, onPress }: { label: string; color: string; bg: string; onPress: () => void }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.soft, { backgroundColor: bg }, pressed && leaveStyles.pressed]}
      onPress={onPress}
      accessibilityRole="button"
    >
      <Text style={[typography.button, { color }]}>{label}</Text>
    </Pressable>
  );
}

const BARS = [8, 16, 22, 12, 20, 30, 16, 24, 12, 18, 26, 14, 20, 28, 16, 22, 10, 18, 24, 12, 20];

/** Only one recording plays at a time: starting another stops this one. */
let stopOther: (() => void) | null = null;

/** Plays a voice message: a file on the phone (`uri`) or one streamed from the API (`path`). */
export function VoicePlayer({ uri, path, seconds }: { uri?: string; path?: string; seconds: number | null }) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'paused'>('idle');
  const [progress, setProgress] = useState({ position: 0, duration: 0 });
  const [failed, setFailed] = useState(false);
  const player = useRef<ReturnType<typeof createSound> | null>(null);
  const stop = useRef(() => {
    const p = player.current;
    if (!p) return;
    p.removePlayBackListener();
    p.removePlaybackEndListener();
    p.stopPlayer().catch(() => {});
    setState('idle');
    setProgress({ position: 0, duration: 0 });
  }).current;

  useEffect(
    () => () => {
      if (stopOther === stop) stopOther = null;
      stop();
    },
    [stop],
  );

  async function toggle() {
    if (state === 'loading') return;
    setFailed(false);
    try {
      if (state === 'playing') {
        await player.current?.pausePlayer();
        setState('paused');
        return;
      }
      if (stopOther && stopOther !== stop) stopOther();
      stopOther = stop;
      if (state === 'paused') {
        await player.current?.resumePlayer();
        setState('playing');
        return;
      }
      setState('loading');
      if (!player.current) player.current = createSound();
      const p = player.current;
      p.addPlayBackListener((e) => setProgress({ position: e.currentPosition, duration: e.duration }));
      p.addPlaybackEndListener(stop);
      const token = path ? await getToken() : null;
      await p.startPlayer(path ? `${API_BASE_URL}${path}` : uri, token ? { Authorization: `Bearer ${token}` } : undefined);
      // Another recording was started while this one was loading.
      if (stopOther !== stop) {
        stop();
        return;
      }
      setState('playing');
    } catch {
      stop();
      setFailed(true);
    }
  }

  const total = seconds ?? progress.duration / 1000;
  const played = progress.duration > 0 ? progress.position / progress.duration : 0;
  const running = state === 'playing' || state === 'paused';
  return (
    <View>
      <Pressable
        style={({ pressed }) => [styles.player, pressed && styles.pressed]}
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={state === 'playing' ? 'Pause voice message' : 'Play voice message'}
        accessibilityState={{ busy: state === 'loading' }}
      >
        <View style={[styles.playButton, state === 'loading' && styles.pressed]}>
          {state === 'playing' ? <PauseIcon size={18} color={palette.white} /> : <PlayIcon size={16} color={palette.white} />}
        </View>
        <View style={styles.bars}>
          {BARS.map((height, i) => (
            <View key={i} style={[styles.bar, { height }, running && i / BARS.length < played && styles.barPlayed]} />
          ))}
        </View>
        <Text style={styles.playerTime}>{running ? clock(progress.position / 1000) : total ? clock(total) : ''}</Text>
      </Pressable>
      {failed && <Text style={styles.failed}>Could not play the voice message. Please try again.</Text>}
    </View>
  );
}

/** Look shared by the leave and complaint screens: white cards, and the bar with the main button at the bottom. */
export const leaveStyles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: spacing.xxs,
    ...shadows.card,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  cardTitle: { ...typography.subtitle, flex: 1, color: colors.textPrimary },
  text: { ...typography.body, color: colors.textSecondary },
  muted: { ...typography.caption, color: colors.textMuted },
  bar: { backgroundColor: colors.surface, paddingHorizontal: spacing.lg, paddingTop: spacing.md, ...shadows.floating },
  /** "Approved by ..." and the reason of a rejected one. */
  approved: { ...typography.captionMedium, alignSelf: 'flex-start', overflow: 'hidden', borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 4, marginTop: spacing.xxs, backgroundColor: palette.accentBg, color: palette.accent700 },
  rejected: { ...typography.caption, overflow: 'hidden', borderRadius: radii.md, padding: spacing.sm, marginTop: spacing.xs, backgroundColor: colors.dangerBg, color: colors.dangerText },
  bold: { fontWeight: '700' },
  pressed: { opacity: 0.8 },
  gap: { marginBottom: spacing.sm },
  section: {
    ...typography.captionMedium,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
});

const styles = StyleSheet.create({
  step: { flexDirection: 'row', gap: spacing.sm },
  stepDot: { width: 11, height: 11, borderRadius: 6, marginTop: 6 },
  stepBody: { flex: 1 },
  stepTitle: { ...typography.bodyMedium, color: colors.textPrimary },
  soft: { minHeight: 52, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
  pill: { borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 5 },
  pillText: { ...typography.captionMedium },
  dates: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  datesText: { ...typography.caption, flex: 1, color: colors.textMuted },
  player: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 60,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.sm,
    marginTop: spacing.xs,
    backgroundColor: colors.primarySoftBg,
  },
  playButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  bars: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4, overflow: 'hidden' },
  bar: { width: 3, borderRadius: 2, backgroundColor: '#93B4F8' },
  barPlayed: { backgroundColor: colors.primary },
  playerTime: { ...typography.captionMedium, color: colors.textPrimary },
  failed: { ...typography.caption, color: colors.dangerText, marginTop: spacing.xxs },
  pressed: { opacity: 0.7 },
});
