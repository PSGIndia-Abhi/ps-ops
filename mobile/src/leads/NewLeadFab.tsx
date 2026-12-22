import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, PanResponder, StyleSheet, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PlusIcon } from '../components/icons';
import { kvGet, kvSet } from '../crm/secureKv';
import { useCrmTheme } from '../crm/theme';
import { spacing } from '../theme';

const SIZE = 60;
/** Closest the button may come to a screen edge. */
const EDGE = 8;
/** A finger that moves less than this is a tap, not a drag. */
const TAP_SLOP = 6;
const KEY = 'newLeadFabSpot';

type Spot = { x: number; y: number };
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * The sales executive's red "+" (New lead) on Home. It spins in, a soft ring ripples out from it, and
 * it can be dragged anywhere on the screen - where it is left is kept on this phone for that user.
 * A tap (no drag) opens the New Lead form.
 */
export function NewLeadFab({ bottom, userId, onPress }: { bottom: number; userId: string; onPress: () => void }) {
  const theme = useCrmTheme();
  const red = theme.crestRed;
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  // Moved from its home spot (bottom right) by x / y; kept inside the screen.
  const bounds = useMemo(() => {
    const homeLeft = width - spacing.lg - SIZE;
    const homeTop = height - bottom - SIZE;
    return {
      minX: EDGE - homeLeft,
      maxX: spacing.lg - EDGE,
      minY: insets.top + EDGE - homeTop,
      maxY: bottom - insets.bottom - EDGE,
    };
  }, [width, height, bottom, insets.top, insets.bottom]);

  const pan = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const spot = useRef<Spot>({ x: 0, y: 0 });
  const start = useRef<Spot>({ x: 0, y: 0 });
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const onPressRef = useRef(onPress);
  onPressRef.current = onPress;

  // Where they left it last time.
  useEffect(() => {
    let alive = true;
    kvGet<Spot>(userId, KEY)
      .then((saved) => {
        if (!alive || !saved || typeof saved.x !== 'number' || typeof saved.y !== 'number') return;
        spot.current = saved;
        pan.setValue(saved);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, pan]);

  // Screen size changed (rotation, keyboard): keep it on the screen.
  useEffect(() => {
    const b = bounds;
    const s = { x: clamp(spot.current.x, b.minX, b.maxX), y: clamp(spot.current.y, b.minY, b.maxY) };
    spot.current = s;
    pan.setValue(s);
  }, [bounds, pan]);

  const enter = useRef(new Animated.Value(0)).current;
  const ring = useRef(new Animated.Value(0)).current;
  const press = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(enter, { toValue: 1, delay: 450, friction: 5, tension: 70, useNativeDriver: true }).start();
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(ring, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.delay(900),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [enter, ring]);
  const pressTo = (v: number) => Animated.spring(press, { toValue: v, friction: 6, tension: 160, useNativeDriver: false }).start();

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        start.current = spot.current;
        pressTo(1);
      },
      onPanResponderMove: (_e, g) => {
        const b = boundsRef.current;
        const s = { x: clamp(start.current.x + g.dx, b.minX, b.maxX), y: clamp(start.current.y + g.dy, b.minY, b.maxY) };
        spot.current = s;
        pan.setValue(s);
      },
      onPanResponderRelease: (_e, g) => {
        pressTo(0);
        if (Math.abs(g.dx) < TAP_SLOP && Math.abs(g.dy) < TAP_SLOP) {
          spot.current = start.current;
          pan.setValue(start.current);
          onPressRef.current();
          return;
        }
        kvSet(userId, KEY, spot.current).catch(() => {});
      },
      onPanResponderTerminate: () => pressTo(0),
    }),
  ).current;

  const scale = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.9] });
  const spin = enter.interpolate({ inputRange: [0, 1], outputRange: ['-135deg', '0deg'] });
  const turn = press.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] });

  return (
    <Animated.View style={[styles.wrap, { bottom, transform: pan.getTranslateTransform() }]} pointerEvents="box-none">
      <Animated.View
        pointerEvents="none"
        style={[
          styles.ring,
          { backgroundColor: red },
          { opacity: ring.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.35, 0] }), transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] }) }] },
        ]}
      />
      <Animated.View style={{ transform: [{ scale: enter }, { rotate: spin }] }}>
        <Animated.View
          {...responder.panHandlers}
          accessible
          accessibilityRole="button"
          accessibilityLabel="New lead"
          accessibilityHint="Drag to move it"
          onAccessibilityTap={onPress}
          testID="new-lead-fab"
          style={[styles.fab, { backgroundColor: red, shadowColor: red, transform: [{ scale }] }]}
        >
          <Animated.View style={{ transform: [{ rotate: turn }] }}>
            <PlusIcon size={28} color="#FFFFFF" />
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', right: spacing.lg, width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: SIZE, height: SIZE, borderRadius: SIZE / 2 },
  fab: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 10,
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
});

