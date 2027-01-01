import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Vibration, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import { FingerprintIcon } from '../components/icons';
import { CheckIcon } from '../crm/ui/crmIcons';
import { GradientFill } from './ui';

/**
 * The "thumb scan" control on the sales Shift card: a round pad with a thumbprint. Press and hold
 * it for a moment: a ring fills around it, a scan line sweeps across and the print fills with
 * colour; when the ring closes the phone buzzes and `onComplete` runs. Letting go early rolls it
 * back, so a stray tap never starts or ends a shift. Screen readers get a plain "activate" action.
 */

const HOLD_MS = 900;
const SIZE = 124; // the whole control, tick ring included
const C = SIZE / 2;
const TICKS = 60;
const RING_R = C - 10; // the hold-progress ring, just inside the ticks
const RING_STROKE = 4;
const SOLID_RING_R = 50; // 'solid' look: the soft halo right around the coloured pad
const SOLID_RING_STROKE = 8;
const SOLID_PAD = 92;
const PAD = 88; // the glass pad
const CORE = 70; // the white disc with the print
const PRINT = 40;

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** 60 stopwatch ticks: on duty they light up second by second; off duty they rest, dim. */
function TickRing({ litSeconds, running }: { litSeconds: number; running: boolean }) {
  return (
    <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
      {Array.from({ length: TICKS }, (_, i) => {
        const angle = ((-90 + (i * 360) / TICKS) * Math.PI) / 180;
        const major = i % 5 === 0;
        const outer = C - 2;
        const inner = outer - (major ? 6 : 3.5);
        const lit = running && i <= litSeconds;
        return (
          <Line
            key={i}
            x1={C + Math.cos(angle) * outer}
            y1={C + Math.sin(angle) * outer}
            x2={C + Math.cos(angle) * inner}
            y2={C + Math.sin(angle) * inner}
            stroke="#FFFFFF"
            strokeOpacity={lit ? 1 : major ? 0.45 : 0.22}
            strokeWidth={major ? 2 : 1.2}
            strokeLinecap="round"
          />
        );
      })}
    </Svg>
  );
}

export function ThumbScanPad({
  mode,
  busy,
  animate,
  litSeconds,
  onComplete,
  onHoldChange,
  look = 'onColor',
}: {
  /** 'start' while off duty, 'end' while on duty. */
  mode: 'start' | 'end';
  busy: boolean;
  /** Run the idle ripples (only while the screen is in view). */
  animate: boolean;
  litSeconds: number;
  onComplete: () => void;
  onHoldChange?: (holding: boolean) => void;
  /** 'onColor': white pad and ticks for a coloured card (sales). 'solid': a coloured pad for a white background (supervisor). */
  look?: 'onColor' | 'solid';
}) {
  const progress = useRef(new Animated.Value(0)).current;
  const scan = useRef(new Animated.Value(0)).current;
  const ripple = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  const [holding, setHolding] = useState(false);
  const [done, setDone] = useState(false);
  const busyRef = useRef(busy);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  const setHold = (on: boolean) => {
    setHolding(on);
    onHoldChange?.(on);
  };

  const reset = () => {
    progress.stopAnimation();
    progress.setValue(0);
    setDone(false);
  };

  // Back to a fresh pad once the start / end has finished (or failed), and when the mode flips.
  useEffect(() => {
    if (!busy) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, mode]);

  // Ripples spreading from the pad: an invitation off duty, a heartbeat on duty - and quicker while
  // the shift is starting / ending, so the pad never looks frozen.
  useEffect(() => {
    if ((!animate && !busy) || holding) {
      ripple.stopAnimation();
      ripple.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(ripple, { toValue: 1, duration: busy ? 1100 : mode === 'end' ? 2200 : 1800, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [animate, holding, busy, mode, ripple]);

  // While it is saving: a bright arc runs round the ring and the tick in the middle breathes.
  useEffect(() => {
    if (!busy) {
      spin.stopAnimation();
      spin.setValue(0);
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }
    const spinLoop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true }));
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 500, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 500, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    spinLoop.start();
    pulseLoop.start();
    return () => {
      spinLoop.stop();
      pulseLoop.stop();
    };
  }, [busy, spin, pulse]);

  // The scan line sweeps up and down while the finger is on the pad.
  useEffect(() => {
    if (!holding) {
      scan.stopAnimation();
      scan.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scan, { toValue: 1, duration: 450, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(scan, { toValue: 0, duration: 450, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [holding, scan]);

  const onPressIn = () => {
    if (busy || done) return;
    setHold(true);
    Vibration.vibrate(10);
    progress.stopAnimation((from) => {
      Animated.timing(progress, {
        toValue: 1,
        duration: Math.max(80, HOLD_MS * (1 - from)),
        easing: Easing.linear,
        useNativeDriver: false,
      }).start(({ finished }) => {
        if (!finished) return;
        setHold(false);
        setDone(true);
        Vibration.vibrate(40);
        onComplete();
        // Ending only opens the confirmation: give the pad back if nothing went busy.
        setTimeout(() => {
          if (!busyRef.current) reset();
        }, 700);
      });
    });
  };

  const onPressOut = () => {
    if (!holding) return;
    setHold(false);
    progress.stopAnimation(() => {
      Animated.timing(progress, { toValue: 0, duration: 220, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
    });
  };

  const ending = mode === 'end';
  const solid = look === 'solid';
  const base = solid ? '#FFFFFF' : ending ? '#047857' : '#1D4ED8';
  const fill = ending ? '#DC2626' : '#10B981';
  const printFill = solid ? (ending ? '#FCA5A5' : '#6EE7B7') : fill;
  const ringColor = solid ? fill : ending ? '#FECACA' : '#FFFFFF';
  const trackColor = solid ? (ending ? '#D1FAE5' : '#DBEAFE') : 'rgba(255,255,255,0.14)';
  const ringR = solid ? SOLID_RING_R : RING_R;
  const ringStroke = solid ? SOLID_RING_STROKE : RING_STROKE;
  const ringLen = 2 * Math.PI * ringR;

  const dashOffset = progress.interpolate({ inputRange: [0, 1], outputRange: [ringLen, 0] });
  const fillHeight = progress.interpolate({ inputRange: [0, 1], outputRange: [0, PRINT] });
  const scanY = scan.interpolate({ inputRange: [0, 1], outputRange: [-PRINT / 2 - 4, PRINT / 2 + 4] });
  const coreScale = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.94] });
  const rippleScale = ripple.interpolate({ inputRange: [0, 1], outputRange: [1, 1.36] });
  const rippleOpacity = ripple.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.4, 0] });
  const spinRotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const pulseScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.1] });

  return (
    <Pressable
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={ending ? 'End shift' : 'Start shift'}
      accessibilityHint="Press and hold"
      accessibilityState={{ busy }}
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={(e) => e.nativeEvent.actionName === 'activate' && !busy && onComplete()}
      style={styles.wrap}
    >
      {!solid && <TickRing litSeconds={litSeconds} running={ending} />}

      <Svg width={SIZE} height={SIZE} style={StyleSheet.absoluteFill}>
        <Circle cx={C} cy={C} r={ringR} stroke={trackColor} strokeWidth={ringStroke} fill="none" />
        <AnimatedCircle
          cx={C}
          cy={C}
          r={ringR}
          stroke={ringColor}
          strokeWidth={ringStroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${ringLen} ${ringLen}`}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${C} ${C})`}
        />
      </Svg>

      {/* Saving: an arc in the fill colour chasing round the ring */}
      {busy && (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { transform: [{ rotate: spinRotate }] }]}>
          <Svg width={SIZE} height={SIZE}>
            <Circle
              cx={C}
              cy={C}
              r={ringR}
              stroke={fill}
              strokeWidth={ringStroke}
              fill="none"
              strokeLinecap="round"
              strokeDasharray={`${ringLen * 0.22} ${ringLen}`}
            />
          </Svg>
        </Animated.View>
      )}

      <Animated.View pointerEvents="none" style={[styles.ripple, solid && [styles.rippleSolid, { borderColor: trackColor }], { opacity: rippleOpacity, transform: [{ scale: rippleScale }] }]} />

      <View style={[styles.pad, solid && styles.padSolid]}>
        <Animated.View style={[styles.core, solid && [styles.coreSolid, { backgroundColor: ending ? '#065F46' : '#1E3A8A' }], { transform: [{ scale: coreScale }] }]}>
          {solid && <GradientFill from={ending ? '#10B981' : '#3B82F6'} to={ending ? '#065F46' : '#1E3A8A'} />}
          {done ? (
            <Animated.View style={[styles.doneDot, { backgroundColor: fill, transform: [{ scale: pulseScale }] }]}>
              <CheckIcon size={26} color="#FFFFFF" />
            </Animated.View>
          ) : (
            <View style={styles.print}>
              <FingerprintIcon size={PRINT} color={base} strokeWidth={1.6} />
              {/* The same print in the fill colour, revealed from the bottom as the hold goes on. */}
              <Animated.View style={[styles.printFill, { height: fillHeight }]}>
                <View style={styles.printFillInner}>
                  <FingerprintIcon size={PRINT} color={printFill} strokeWidth={1.8} />
                </View>
              </Animated.View>
              {holding && (
                <Animated.View style={[styles.scanLine, { backgroundColor: printFill, shadowColor: printFill, transform: [{ translateY: scanY }] }]} />
              )}
            </View>
          )}
        </Animated.View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  ripple: {
    position: 'absolute',
    width: PAD,
    height: PAD,
    borderRadius: PAD / 2,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  pad: {
    width: PAD,
    height: PAD,
    borderRadius: PAD / 2,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  core: {
    width: CORE,
    height: CORE,
    borderRadius: CORE / 2,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    elevation: 6,
    shadowColor: '#0F172A',
    shadowOpacity: 0.22,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  rippleSolid: { width: SOLID_PAD, height: SOLID_PAD, borderRadius: SOLID_PAD / 2 },
  padSolid: { width: SOLID_PAD, height: SOLID_PAD, borderRadius: SOLID_PAD / 2, borderWidth: 0, backgroundColor: 'transparent' },
  coreSolid: { width: SOLID_PAD, height: SOLID_PAD, borderRadius: SOLID_PAD / 2, elevation: 0, shadowOpacity: 0 },
  print: { width: PRINT, height: PRINT, alignItems: 'center', justifyContent: 'center' },
  printFill: { position: 'absolute', left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  printFillInner: { position: 'absolute', left: 0, bottom: 0, width: PRINT, height: PRINT },
  scanLine: {
    position: 'absolute',
    left: -8,
    right: -8,
    height: 2,
    borderRadius: 1,
    shadowOpacity: 0.9,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  doneDot: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
});
