import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { notificationsApi } from '../../api';
import { BrandMark } from '../../components/BrandMark';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { BellIcon } from '../../components/icons';
import { ThumbScanPad } from '../../leads/ThumbScan';
import { GradientFill } from '../../leads/ui';
import { colors, palette, radii, spacing, typography } from '../../theme';
import { getGreeting } from '../../utils/date';
import { istTime } from './supervisorShared';
import type { useSupervisorShift } from './useSupervisorShift';

const HALO = 108; // the fingerprint button with its light ring

export const HERO_COLORS = { off: ['#3B82F6', '#1E3A8A'], on: ['#10B981', '#065F46'] } as const;
/** The dashboard card below is pulled up over the hero by this much. */
export const HERO_OVERLAP = 56;

/**
 * The coloured top of the supervisor's Home: the BestServe logo with who is signed in (tap for
 * Profile), the bell, and the shift's state - blue
 * off duty, green on duty. Start / End is the ShiftDock at the bottom.
 */
export function ShiftHero({
  state,
  userName,
  onProfilePress,
  onNotificationsPress,
}: {
  state: ReturnType<typeof useSupervisorShift>;
  userName: string;
  onProfilePress: () => void;
  onNotificationsPress: () => void;
}) {
  const { shift } = state;
  const insets = useSafeAreaInsets();
  const [unread, setUnread] = useState(0);
  useFocusEffect(
    useCallback(() => {
      notificationsApi.getUnreadNotificationCount().then(setUnread).catch(() => {});
    }, []),
  );
  const [from, to] = shift ? HERO_COLORS.on : HERO_COLORS.off;

  return (
    <View style={[styles.hero, { paddingTop: insets.top + spacing.sm }]}>
      <GradientFill from={from} to={to} />
      <View style={[styles.bubble, styles.bubbleBig]} pointerEvents="none" />

      <View style={styles.head}>
        <Pressable
          onPress={onProfilePress}
          style={({ pressed }) => [styles.person, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Profile"
        >
          <View style={styles.avatar}>
            <BrandMark size={30} />
          </View>
          <View style={styles.personText}>
            <Text style={styles.greeting}>{getGreeting()}</Text>
            <Text style={styles.name} numberOfLines={1}>
              {userName}
            </Text>
            <View style={styles.state}>
              <View style={[styles.stateDot, !shift && styles.stateDotOff]} />
              <Text style={styles.stateText} numberOfLines={1}>
                {shift ? `On duty since ${istTime(shift.started_at)}` : shift === null ? 'Off duty' : ' '}
              </Text>
            </View>
          </View>
        </Pressable>
        <Pressable
          onPress={onNotificationsPress}
          style={({ pressed }) => [styles.bell, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        >
          <BellIcon size={21} color={WHITE} />
          {unread > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
            </View>
          )}
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Start / End shift, in its own space at the bottom of Home above the tabs, like a phone's fingerprint
 * lock: the page scrolls above it, never behind it. The sales thumb pad: press and hold to start or end;
 * ending asks first, and waits until the open site visit is punched out.
 */
export function ShiftDock({
  state,
  onOpenVisit,
}: {
  state: ReturnType<typeof useSupervisorShift>;
  onOpenVisit: (visitId: string) => void;
}) {
  const { shift, openVisit, busy, loadError, actionError, reload, start, end } = state;
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [holding, setHolding] = useState(false);
  const isFocused = useIsFocused();

  return (
    <View style={styles.dock}>
      {shift === undefined ? (
        <View style={styles.dockWait}>
          {loadError ? (
            <>
              <Text style={styles.dockLabel}>Could not load your shift</Text>
              <Pressable onPress={reload} accessibilityRole="button" style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </>
          ) : (
            <View style={[styles.halo, styles.haloWait]}>
              <ActivityIndicator size="large" color={palette.primary600} />
            </View>
          )}
        </View>
      ) : (
        <>
          <View style={[styles.halo, shift && styles.haloOn]}>
            <ThumbScanPad
              look="solid"
              mode={shift ? 'end' : 'start'}
              busy={busy}
              animate={isFocused}
              litSeconds={0}
              onHoldChange={setHolding}
              onComplete={shift ? () => setConfirmEnd(true) : start}
            />
          </View>
          <Text style={styles.dockLabel}>
            {busy
              ? shift
                ? 'Ending your shift…'
                : 'Starting your shift…'
              : holding
                ? 'Keep holding…'
                : shift
                  ? 'Hold to end shift'
                  : 'Hold to start shift'}
          </Text>
          {!!actionError && !busy && (
            <Text style={styles.dockError} accessibilityLiveRegion="polite">
              {actionError}
            </Text>
          )}
        </>
      )}
      <ConfirmSheet
        visible={confirmEnd}
        title={openVisit ? 'Finish your visit first' : 'End your shift?'}
        description={
          openVisit
            ? `Your visit at ${openVisit.site_name || 'the site'} is pending. Choose Audit or Visit and punch out, then end your shift.`
            : 'Your time and location are saved and location tracking stops.'
        }
        confirmLabel={openVisit ? 'Open visit' : 'End shift'}
        loading={busy}
        onConfirm={() => {
          if (openVisit) {
            setConfirmEnd(false);
            onOpenVisit(openVisit.id);
          } else end().then(setConfirmEnd); // stays open to say so when a visit is still open
        }}
        onCancel={() => setConfirmEnd(false)}
      />
    </View>
  );
}

const WHITE = palette.white;

const styles = StyleSheet.create({
  hero: { paddingHorizontal: spacing.lg, paddingBottom: HERO_OVERLAP + spacing.sm, overflow: 'hidden' },
  bubble: { position: 'absolute', borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.07)' },
  bubbleBig: { width: 240, height: 240, top: -80, right: -90 },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  person: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48 },
  personText: { flex: 1 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: WHITE, alignItems: 'center', justifyContent: 'center' },
  greeting: { ...typography.caption, color: 'rgba(255,255,255,0.88)' },
  name: { ...typography.subtitle, fontSize: 19, lineHeight: 24, color: WHITE },
  bell: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 2,
    right: 0,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: palette.danger600,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 10, fontWeight: '700', color: WHITE },
  state: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  stateDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: WHITE },
  stateDotOff: { opacity: 0.6 },
  stateText: { ...typography.caption, flex: 1, color: WHITE },
  dock: {
    alignItems: 'center',
    backgroundColor: colors.background,
    paddingTop: spacing.xxs,
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  // Carries the shadow; the pad (a little bigger, for its ripples) is centred on it.
  halo: {
    width: HALO,
    height: HALO,
    borderRadius: HALO / 2,
    margin: 8,
    backgroundColor: '#DBEAFE',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
    shadowColor: '#0F172A',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  haloOn: { backgroundColor: '#D1FAE5' },
  haloWait: { backgroundColor: WHITE },
  dockWait: { height: 146, alignItems: 'center', justifyContent: 'center' },
  dockLabel: {
    ...typography.bodyMedium,
    color: palette.ink900,
    textAlign: 'center',
    backgroundColor: WHITE,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    marginVertical: -4,
    overflow: 'hidden',
    elevation: 3,
  },
  dockError: {
    ...typography.caption,
    color: palette.danger700,
    textAlign: 'center',
    marginTop: spacing.xs,
    backgroundColor: WHITE,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    overflow: 'hidden',
    elevation: 3,
  },
  retry: {
    marginTop: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.pill,
    backgroundColor: palette.primary600,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryText: { ...typography.bodyMedium, color: WHITE },
  pressed: { opacity: 0.8 },
});
