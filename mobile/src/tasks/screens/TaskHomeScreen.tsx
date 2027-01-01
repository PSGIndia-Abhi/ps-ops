import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SwitchCountBadge } from '../../navigation/SwitchCountBadge';
import { Animated, Easing, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useAppSwitch } from '../../navigation/AppSwitchContext';
import { useRawRole } from '../../auth/role';
import { StarIcon } from '../../crm/ui/crmIcons';
import { useTicketsTab } from '../../feedback/ticketsTabContext';
import { MyAvatar } from '../../components/ProfilePhoto';
import { FEEDBACK_ROLE, listFeedback } from '../feedbackApi';
import { TaskBrandMark } from '../ui/TaskBrandMark';
import { BellIcon, CalendarIcon, ChartIcon, ChevronRightIcon, ClockIcon, InboxIcon, PersonIcon, PlayIcon, PlusIcon, TrophyIcon, UsersIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner, CrmSkeleton } from '../../crm/ui/CrmScreen';
import { radii, spacing, typography } from '../../theme';
import { addDays, initials, isActive, isOverdue, LIST_MODES, toDateStr, todayStr, type ListMode } from '../format';
import type { TaskStackParamList } from '../navigation';
import { useTasks } from '../TasksContext';
import { TONE_GRADIENT } from '../theme';
import type { WorkTask } from '../types';
import { GradientBlock } from '../ui/parts';
import { CheckIcon, ClipboardIcon, FlagIcon, RepeatIcon, SwapIcon } from '../ui/taskIcons';
import { showRole } from '../../utils/roleDisplay';


const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: t.background },
  flex1: { flex: 1 },
  ident: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
  logo: {
    width: 50,
    height: 50,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  badge: {
    position: 'absolute' as const,
    top: -3,
    right: -3,
    minWidth: 19,
    height: 19,
    borderRadius: 10,
    paddingHorizontal: 4,
    backgroundColor: '#EF4444',
    borderWidth: 2,
    borderColor: '#3B6FEA',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  badgeText: { fontSize: 10, fontWeight: '700' as const, color: '#FFFFFF' },
  switchBadge: {
    position: 'absolute' as const,
    right: -3,
    bottom: -3,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: t.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  pressed: { opacity: 0.75 },
  tile: {
    flex: 1,
    alignItems: 'center' as const,
    backgroundColor: t.surface,
    borderRadius: 22,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
    overflow: 'hidden' as const,
    elevation: 8,
    shadowColor: '#1E40AF',
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 10 },
  },
  tileValue: { ...typography.display, fontSize: 26, lineHeight: 32, color: t.textPrimary, marginTop: spacing.xs },
  tileLabel: { ...typography.caption, color: t.textMuted },
  tileBar: { position: 'absolute' as const, left: '22%' as const, right: '22%' as const, bottom: 0, height: 4, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  body: { paddingHorizontal: spacing.md, paddingTop: spacing.lg, paddingBottom: 110 },
  // Rows fill from the left (3 tiles of 31.5% + two 2.75% gaps), so a short last row lines up under the columns.
  quickRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, columnGap: '2.75%' as const, rowGap: spacing.sm },
  quick: {
    alignItems: 'center' as const,
    gap: spacing.xs,
    backgroundColor: t.surface,
    borderRadius: 20,
    paddingVertical: spacing.md,
    paddingHorizontal: 4,
    ...t.cardShadow,
  },
  quickLabel: { ...typography.captionMedium, color: t.textPrimary },
  quickCount: {
    position: 'absolute' as const,
    top: -6,
    right: -10,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 5,
    backgroundColor: t.surface,
    borderWidth: 1.5,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  quickCountText: { fontSize: 11, fontWeight: '700' as const },

  // ---- Home: a light header with the day's numbers in one white card (as on the Leads home)
  lband: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, borderBottomLeftRadius: 32, borderBottomRightRadius: 32, overflow: 'hidden' as const },
  lname: { fontSize: 20, lineHeight: 25, fontWeight: '800' as const, color: t.isDark ? t.textPrimary : '#0F1B3D' },
  lroleChip: { alignSelf: 'flex-start' as const, backgroundColor: t.isDark ? 'rgba(96, 165, 250, 0.18)' : '#E0E9FF', borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 2, marginTop: 4 },
  lroleText: { ...typography.overline, fontSize: 10, color: t.isDark ? '#93C5FD' : '#1D4ED8' },
  lbell: { width: 44, height: 44, borderRadius: 22, backgroundColor: t.isDark ? t.surface : '#FFFFFF', borderWidth: 1, borderColor: t.isDark ? t.border : '#E3E8F7', alignItems: 'center' as const, justifyContent: 'center' as const },
  lbadge: { borderColor: t.isDark ? t.surface : '#FFFFFF' },
  lme: { width: 44, height: 44, borderRadius: 22, backgroundColor: t.primary, alignItems: 'center' as const, justifyContent: 'center' as const },
  lmeText: { ...typography.bodyMedium, fontWeight: '800' as const, color: '#FFFFFF' },
  // My Tasks / My Team: a white bar with a blue pill that slides to the chosen side
  lscope: {
    flexDirection: 'row' as const,
    height: 50,
    padding: 5,
    marginTop: spacing.xxl,
    borderRadius: 16,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.isDark ? t.border : '#E3E8F7',
    ...t.cardShadow,
  },
  lscopePill: { position: 'absolute' as const, top: 5, bottom: 5, left: 5, borderRadius: 12, backgroundColor: t.primary, elevation: 3, shadowColor: t.primary, shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 3 } },
  lscopeSeg: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 7, borderRadius: 12 },
  lscopeText: { fontSize: 14, fontWeight: '700' as const, color: t.textMuted },
  lscopeTextOn: { color: '#FFFFFF', fontWeight: '800' as const },
  todaySkeleton: { marginTop: spacing.lg },
  // Today's overview: a deep navy card with a soft wave
  ov: {
    marginTop: spacing.lg,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 22,
    borderRadius: 24,
    backgroundColor: '#132A63',
    overflow: 'hidden' as const,
    elevation: 8,
    shadowColor: '#1E3A8A',
    shadowOpacity: 0.25,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
  },
  ovRingBox: { alignItems: 'center' as const, gap: 6 },
  ovPct: { fontSize: 22, fontWeight: '900' as const, color: '#FFFFFF' },
  ovRingLabel: { fontSize: 12, lineHeight: 15, fontWeight: '600' as const, color: '#C7D6F5', textAlign: 'center' as const },
  ovSplit: { width: 1, alignSelf: 'stretch' as const, backgroundColor: 'rgba(255,255,255,0.14)' },
  ovHead: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: 6 },
  ovTitle: { fontSize: 15.5, fontWeight: '800' as const, color: '#FFFFFF', flexShrink: 1 },
  ovDate: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.pill, backgroundColor: 'rgba(255,255,255,0.12)' },
  ovDateText: { fontSize: 10.5, fontWeight: '700' as const, color: '#CFE0FF' },
  ovStats: { flexDirection: 'row' as const, marginTop: 16 },
  ovStat: { flex: 1, minWidth: 0, paddingLeft: 7, paddingRight: 4 },
  ovStatLine: { borderLeftWidth: 1, borderLeftColor: 'rgba(255,255,255,0.14)' },
  ovStatTop: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 5 },
  ovStatIcon: { width: 22, height: 22, borderRadius: 11, alignItems: 'center' as const, justifyContent: 'center' as const },
  ovBang: { fontSize: 12, fontWeight: '900' as const, color: '#FFFFFF', lineHeight: 14 },
  ovStatValue: { flexShrink: 1, fontSize: 25, lineHeight: 30, fontWeight: '900' as const, color: '#FFFFFF' },
  ovStatLabel: { fontSize: 12, fontWeight: '600' as const, color: '#C7D6F5', marginTop: 2 },
  // The overdue strip
  alert: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    padding: 12,
    marginBottom: spacing.md,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: t.isDark ? 'rgba(239,68,68,0.35)' : '#FBCFD4',
    backgroundColor: t.isDark ? 'rgba(239,68,68,0.12)' : '#FFF0F2',
  },
  alertIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#E11D48', alignItems: 'center' as const, justifyContent: 'center' as const },
  alertBang: { fontSize: 18, fontWeight: '900' as const, color: '#FFFFFF' },
  alertTitle: { fontSize: 14.5, fontWeight: '800' as const, color: t.isDark ? '#FCA5A5' : '#9F1239' },
  alertSub: { fontSize: 12, color: t.textMuted, marginTop: 1 },
  alertBtn: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 1, height: 32, paddingLeft: 12, paddingRight: 8, borderRadius: radii.pill, backgroundColor: t.surface, borderWidth: 1, borderColor: t.isDark ? t.border : '#FBCFD4' },
  alertBtnText: { ...typography.caption, fontWeight: '800' as const, color: t.danger },
  // Quick actions
  softSkeleton: { width: '31.5%' as const },
  fabWrap: { position: 'absolute' as const, right: spacing.lg, width: 60, height: 60, alignItems: 'center' as const, justifyContent: 'center' as const },
  fabRing: { position: 'absolute' as const, width: 60, height: 60, borderRadius: 30, backgroundColor: t.primary },
  fab: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: t.primary,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    elevation: 10,
    shadowColor: t.primary,
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  soft: { width: '31.5%' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 14, paddingHorizontal: 4, borderRadius: 20, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, ...t.cardShadow },
  softIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? 'rgba(255,255,255,0.08)' : '#FFFFFF' },
  softLabel: { fontSize: 12, fontWeight: '700' as const, color: t.textPrimary, textAlign: 'center' as const },
  softCount: { position: 'absolute' as const, top: -4, right: -8, minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 10, alignItems: 'center' as const, justifyContent: 'center' as const, borderWidth: 2, borderColor: t.surface },
  softCountText: { fontSize: 10.5, fontWeight: '800' as const, color: '#FFFFFF' },
  // Encouragement banner
  cheerSkeleton: { marginTop: spacing.lg },
  cheer: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 14, marginTop: spacing.lg, padding: spacing.md, borderRadius: 22, backgroundColor: '#132A63', overflow: 'hidden' as const },
  cheerIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(251,191,36,0.16)', alignItems: 'center' as const, justifyContent: 'center' as const },
  cheerSplit: { width: 1, alignSelf: 'stretch' as const, backgroundColor: 'rgba(255,255,255,0.14)' },
  cheerTitle: { fontSize: 15, fontWeight: '800' as const, color: '#FFFFFF' },
  cheerSub: { fontSize: 12, color: '#C7D6F5', marginTop: 2 },
});

/** The light header's wash (a deep navy one in dark mode), with faint circles. */
function LightBand() {
  const { theme } = useCrmStyles(factory);
  const stops = theme.isDark ? ['#16213A', '#111A2E', '#0E1628'] : ['#FFFFFF', '#F3F6FF', '#E4EAFF'];
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((p) => (p && p.w === width && p.h === height ? p : { w: width, h: height }));
  };
  return (
    <View style={StyleSheet.absoluteFill} onLayout={onLayout} pointerEvents="none">
      {!!size && (
        <Svg width={size.w} height={size.h}>
          <Defs>
            <LinearGradient id="taskLightBand" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={stops[0]} />
              <Stop offset="0.45" stopColor={stops[1]} />
              <Stop offset="1" stopColor={stops[2]} />
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={size.w} height={size.h} fill="url(#taskLightBand)" />
          <Circle cx={size.w * 0.92} cy={size.h * 0.05} r={size.w * 0.3} fill="#6366F1" fillOpacity={0.07} />
          <Circle cx={-size.w * 0.05} cy={size.h * 0.72} r={size.w * 0.2} fill="#3B82F6" fillOpacity={0.06} />
        </Svg>
      )}
    </View>
  );
}

/** The day a timestamp falls on, on this phone ('YYYY-MM-DD'), or ''. */
function dayOf(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : toDateStr(d);
}

/** Days in a row, ending today (or yesterday, if nothing is done yet today), with at least one task done. */
function streakOf(doneDays: Set<string>): number {
  let day = todayStr();
  if (!doneDays.has(day)) day = addDays(day, -1);
  let n = 0;
  while (doneDays.has(day)) {
    n += 1;
    day = addDays(day, -1);
  }
  return n;
}



/** A soft light wave along the bottom of a navy card. */
function OverviewWave() {
  const [w, setW] = useState(0);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {w > 0 && (
        <Svg width={w} height="100%" style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id="ovGlow" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#1E3A8A" />
              <Stop offset="1" stopColor="#0F1E4A" />
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={w} height="100%" fill="url(#ovGlow)" />
          <Circle cx={w * 0.95} cy={-10} r={70} fill="#3B82F6" fillOpacity={0.12} />
          <Path d={`M0 120 C ${w * 0.3} 95, ${w * 0.55} 140, ${w} 100 L ${w} 200 L 0 200 Z`} fill="#3B82F6" fillOpacity={0.14} />
        </Svg>
      )}
    </View>
  );
}

/** My Tasks / My Team, with an icon each and a blue pill that slides under the chosen one. */
export function ScopeSwitch({ value, onChange, style }: { value: 'my' | 'team'; onChange: (v: 'my' | 'team') => void; style?: object }) {
  const { styles, theme } = useCrmStyles(factory);
  const [w, setW] = useState(0);
  const x = useRef(new Animated.Value(value === 'team' ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(x, { toValue: value === 'team' ? 1 : 0, friction: 9, tension: 90, useNativeDriver: true }).start();
  }, [x, value]);
  const half = Math.max(0, (w - 10) / 2);
  return (
    <View style={[styles.lscope, style]} onLayout={(e) => setW(e.nativeEvent.layout.width)} accessibilityRole="tablist">
      {w > 0 && <Animated.View style={[styles.lscopePill, { width: half, transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, half] }) }] }]} />}
      {(['my', 'team'] as const).map((k) => {
        const on = value === k;
        const color = on ? '#FFFFFF' : theme.textMuted;
        return (
          <Pressable key={k} onPress={() => onChange(k)} style={styles.lscopeSeg} accessibilityRole="tab" accessibilityState={{ selected: on }}>
            {k === 'my' ? <PersonIcon size={17} color={color} /> : <UsersIcon size={17} color={color} />}
            <Text style={[styles.lscopeText, on && styles.lscopeTextOn]}>{k === 'my' ? 'My Tasks' : 'My Team'}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The floating "+": spins and pops in when Home opens, a soft ring keeps rippling out from it, and
 * it squeezes when pressed (the "+" turns a quarter as it does).
 */
function NewTaskFab({ bottom, onPress }: { bottom: number; onPress: () => void }) {
  const { styles } = useCrmStyles(factory);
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
  const pressTo = (v: number) => Animated.spring(press, { toValue: v, friction: 6, tension: 160, useNativeDriver: true }).start();
  const scale = Animated.multiply(enter, press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.9] }));
  const spin = enter.interpolate({ inputRange: [0, 1], outputRange: ['-135deg', '0deg'] });
  const turn = press.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] });
  return (
    <View style={[styles.fabWrap, { bottom }]} pointerEvents="box-none">
      <Animated.View
        pointerEvents="none"
        style={[
          styles.fabRing,
          { opacity: ring.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.35, 0] }), transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] }) }] },
        ]}
      />
      <Animated.View style={{ transform: [{ scale }, { rotate: spin }] }}>
        <Pressable
          onPress={onPress}
          onPressIn={() => pressTo(1)}
          onPressOut={() => pressTo(0)}
          accessibilityRole="button"
          accessibilityLabel="New task"
          testID="new-task-fab"
          style={styles.fab}
        >
          <Animated.View style={{ transform: [{ rotate: turn }] }}>
            <PlusIcon size={28} color="#FFFFFF" />
          </Animated.View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** A progress ring that sweeps up to its value when it appears (and when the value changes). */
function AnimatedRing({ size, stroke, pct, color, track, children }: { size: number; stroke: number; pct: number; color: string; track: string; children?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, { toValue: Math.max(0, Math.min(100, pct)), duration: 1100, delay: 200, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [anim, pct]);
  const offset = anim.interpolate({ inputRange: [0, 100], outputRange: [c, 0] });
  return (
    <View style={ringBox(size)}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
        {pct > 0 && (
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        )}
      </Svg>
      {children}
    </View>
  );
}
const ringBox = (size: number) => ({ width: size, height: size, alignItems: 'center' as const, justifyContent: 'center' as const });

/** Slides up and fades in once, when it first appears. */
function Rise({ style, children }: { style: object; children: React.ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(v, { toValue: 1, friction: 8, tension: 60, useNativeDriver: true }).start();
  }, [v]);
  return <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }] }]}>{children}</Animated.View>;
}

/** Pops in after `delay`; with `pulse`, keeps gently beating (an overdue count asks for attention). */
function PopIn({ delay, pulse = false, children }: { delay: number; pulse?: boolean; children: React.ReactNode }) {
  const v = useRef(new Animated.Value(0)).current;
  const beat = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.spring(v, { toValue: 1, delay, friction: 5, tension: 120, useNativeDriver: true }).start();
  }, [v, delay]);
  useEffect(() => {
    if (!pulse) {
      beat.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(beat, { toValue: 1.18, duration: 520, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(beat, { toValue: 1, duration: 520, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.delay(600),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [beat, pulse]);
  return <Animated.View style={{ transform: [{ scale: Animated.multiply(v, beat) }] }}>{children}</Animated.View>;
}

/**
 * `hex` mixed into `base` (both '#RRGGBB') by `amount` - a solid light tint. Solid, not see-through:
 * Android draws a card's shadow through a see-through background and muddies it.
 */
function blend(hex: string, base: string, amount: number): string {
  const p = (h: string) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(h);
    return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [255, 255, 255];
  };
  const [a, b] = [p(hex), p(base)];
  return `rgb(${a.map((v, i) => Math.round(b[i] + (v - b[i]) * amount)).join(',')})`;
}

/** One quick action: a soft round icon in its colour, the label, and a small count. */
function SoftAction({ icon: Icon, label, color, count, onPress }: { icon: React.ComponentType<{ size?: number; color?: string }>; label: string; color: string; count: number; onPress: () => void }) {
  const { styles, theme } = useCrmStyles(factory);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${count}`}
      // A light wash of the tile's own colour, with the icon on a white disc.
      style={({ pressed }) => [styles.soft, { backgroundColor: blend(color, theme.surface, 0.07), borderColor: blend(color, theme.surface, 0.2) }, pressed && styles.pressed]}
    >
      <View style={styles.softIcon}>
        <Icon size={20} color={color} />
        {count > 0 && (
          <View style={[styles.softCount, { backgroundColor: color }]}>
            <Text style={styles.softCountText}>{count > 99 ? '99+' : count}</Text>
          </View>
        )}
      </View>
      <Text style={styles.softLabel} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

/** The header's blue gradient with its soft decorative circles. */
export function BandBackground() {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((p) => (p && p.w === width && p.h === height ? p : { w: width, h: height }));
  };
  return (
    <View style={StyleSheet.absoluteFill} onLayout={onLayout} pointerEvents="none">
      {!!size && (
        <Svg width={size.w} height={size.h}>
          <Defs>
            <LinearGradient id="taskBand" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#5C8DF7" />
              <Stop offset="0.45" stopColor="#2563EB" />
              <Stop offset="1" stopColor="#1E3FBF" />
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={size.w} height={size.h} fill="url(#taskBand)" />
          <Circle cx={size.w * 0.92} cy={size.h * 0.05} r={size.w * 0.3} fill="#FFFFFF" fillOpacity={0.1} />
          <Circle cx={-size.w * 0.05} cy={size.h * 0.72} r={size.w * 0.2} fill="#FFFFFF" fillOpacity={0.07} />
          <Circle cx={size.w * 0.5} cy={size.h * 0.2} r={26} fill="none" stroke="#FFFFFF" strokeOpacity={0.16} strokeWidth={2} />
        </Svg>
      )}
    </View>
  );
}

/** A number that counts up from 0 when it first appears (and when it changes). */
function CountUp({ value, style, suffix = '', fit = false }: { value: number; style: object; suffix?: string; fit?: boolean }) {
  const anim = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = anim.addListener(({ value: v }) => setShown(Math.round(v)));
    Animated.timing(anim, { toValue: value, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    return () => anim.removeListener(id);
  }, [anim, value]);
  return (
    // fit: a long number shrinks to its space instead of running into its neighbour.
    <Text style={style} numberOfLines={fit ? 1 : undefined} adjustsFontSizeToFit={fit} minimumFontScale={0.5}>
      {shown}
      {suffix}
    </Text>
  );
}

/** One Quick Actions shortcut: gradient icon square with a live count, label on a white card. */
export function QuickAction({
  icon,
  label,
  tone,
  count,
  onPress,
}: {
  icon: React.ReactNode;
  label: string;
  tone: 'info' | 'accent' | 'success' | 'danger' | 'warning';
  /** Left out: no number on the icon. */
  count?: number;
  onPress: () => void;
}) {
  const { styles } = useCrmStyles(factory);
  const scale = useRef(new Animated.Value(1)).current;
  const pressTo = (v: number) => Animated.spring(scale, { toValue: v, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  return (
    <Animated.View style={[styles.flex1, { transform: [{ scale }] }]}>
      <Pressable
        onPress={onPress}
        onPressIn={() => pressTo(0.94)}
        onPressOut={() => pressTo(1)}
        style={styles.quick}
        accessibilityRole="button"
        accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      >
        <View>
          <GradientBlock colors={TONE_GRADIENT[tone]} size={44} radius={14} glow>
            {icon}
          </GradientBlock>
          {count !== undefined && (
            <View style={[styles.quickCount, { borderColor: TONE_GRADIENT[tone][1] }]}>
              <Text style={[styles.quickCountText, { color: TONE_GRADIENT[tone][1] }]}>{count > 99 ? '99+' : count}</Text>
            </View>
          )}
        </View>
        <Text style={styles.quickLabel} numberOfLines={1} adjustsFontSizeToFit>
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

export function Tile({ icon, value, label, tone, onPress }: { icon: React.ReactNode; value: number; label: string; tone: 'info' | 'danger' | 'success'; onPress: () => void }) {
  const { styles } = useCrmStyles(factory);
  const colors = TONE_GRADIENT[tone];
  const scale = useRef(new Animated.Value(1)).current;
  const pressTo = (v: number) => Animated.spring(scale, { toValue: v, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  return (
    <Animated.View style={[styles.flex1, { transform: [{ scale }] }]}>
      <Pressable
        onPress={onPress}
        onPressIn={() => pressTo(0.95)}
        onPressOut={() => pressTo(1)}
        style={styles.tile}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value}`}
      >
        <GradientBlock colors={colors} size={40} radius={20} glow>
          {icon}
        </GradientBlock>
        <CountUp value={value} style={styles.tileValue} />
        <Text style={styles.tileLabel} numberOfLines={1} adjustsFontSizeToFit>
          {label}
        </Text>
        <View style={[styles.tileBar, { backgroundColor: colors[1] }]} />
      </Pressable>
    </Animated.View>
  );
}

/**
 * Task Management Home: a blue gradient header band (BestServe logo, name,
 * role, bell with unread badge, avatar), three stat tiles floating over the
 * band's edge, and the three newest tasks. Same palette as CRM / Technician,
 * its own shape.
 */
export function TaskHomeScreen() {
  const navigation = useNavigation<NavigationProp<TaskStackParamList>>();
  const insets = useSafeAreaInsets();
  const { styles, theme } = useCrmStyles(factory);
  const { viewer, tasks, ready, refreshing, refresh, error, unreadCount } = useTasks();
  // People with another app (Sales, Customer Feedback...): the avatar opens "Switch app" (with a
  // link on to the profile). Everyone else: the profile, as before. The logo opens nothing.
  const { canSwitch, openSwitcher } = useAppSwitch();
  const openProfile = () => navigation.navigate('Profile');
  const openSwitchSheet = () => openSwitcher(openProfile);
  // Only offered to people who manage someone; everyone else only ever sees their own work.
  const hasTeam = viewer.team.length > 0;
  const [scope, setScope] = useState<'my' | 'team'>('my');
  // Managing Director: the first Quick Action is Employee feedback (with how many they've written).
  const isMD = useRawRole() === FEEDBACK_ROLE;
  // People who also work Customer Feedback tickets get a Tickets tile.
  const tickets = useTicketsTab();
  const [feedbackCount, setFeedbackCount] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (!isMD) return;
      let live = true;
      listFeedback()
        .then((list) => live && setFeedbackCount(list.length))
        .catch(() => {});
      return () => {
        live = false;
      };
    }, [isMD]),
  );
  const inScope = useCallback(
    (t: WorkTask) => !hasTeam || (scope === 'my' ? t.assigned_to === viewer.id : t.assigned_to !== viewer.id),
    [hasTeam, scope, viewer.id],
  );

  const stats = useMemo(
    () => ({
      today: tasks.filter((x) => inScope(x) && x.due_date === todayStr() && x.status !== 'CANCELLED').length,
      overdue: tasks.filter((x) => inScope(x) && isOverdue(x)).length,
      upcoming: tasks.filter((x) => inScope(x) && x.status === 'OPEN' && !!x.due_date && !isOverdue(x)).length,
    }),
    [tasks, inScope],
  );

  // Today's ring: tasks due today plus anything finished today; the streak: days in a row with work done.
  const day = useMemo(() => {
    const today = todayStr();
    const mine = tasks.filter((x) => inScope(x) && x.status !== 'CANCELLED');
    const plan = mine.filter((x) => x.due_date === today || (x.status === 'COMPLETED' && dayOf(x.completed_at) === today));
    const doneDays = new Set(mine.filter((x) => x.status === 'COMPLETED').map((x) => dayOf(x.completed_at)).filter(Boolean));
    return { planned: plan.length, done: plan.filter((x) => x.status === 'COMPLETED').length, streak: streakOf(doneDays) };
  }, [tasks, inScope]);

  // This month's overview - the same tasks each number opens on Tasks (with the month as its date range):
  // Completed = finished this month; Pending = open, not started, due later this month; Overdue = all late work.
  const month = useMemo(() => {
    const t = todayStr();
    const d = new Date();
    const from = `${t.slice(0, 8)}01`;
    const to = toDateStr(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    const inMonth = (s: string | null | undefined) => !!s && s >= from && s <= to;
    const completed = tasks.filter((x) => inScope(x) && x.status === 'COMPLETED' && inMonth(dayOf(x.completed_at))).length;
    const pending = tasks.filter((x) => inScope(x) && x.status === 'OPEN' && !!x.due_date && !isOverdue(x) && inMonth(x.due_date)).length;
    const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return {
      completed,
      pending,
      chip: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
      range: { key: 'month', from, to, label: `in ${names[d.getMonth()]}` },
    };
  }, [tasks, inScope]);
  const monthTotal = month.completed + month.pending + stats.overdue;
  const pct = monthTotal ? Math.round((month.completed / monthTotal) * 100) : 0;



  const openList = (mode: ListMode, teamScoped?: boolean, focused?: boolean, range?: { key: string; from: string; to: string; label: string }) =>
    navigation.navigate('TaskTabs', { screen: 'Tasks', params: { mode, teamScoped, focused, range: range ?? null, at: Date.now() } });

  const quick = useMemo(() => {
    const count = (m: ListMode) => tasks.filter((x) => inScope(x) && LIST_MODES[m].match(x, viewer.id)).length;
    // "Assigned by Me" is its own concept (tasks I created for others) - not part of the My/Team toggle.
    const delegated = tasks.filter((x) => LIST_MODES.delegated.match(x, viewer.id)).length;
    const active = tasks.filter((x) => inScope(x) && isActive(x)).length;
    return { active, progress: count('progress'), high: count('high'), delegated, recurring: count('recurring'), completed: count('completed') };
  }, [tasks, viewer.id, inScope]);

  return (
    <View style={styles.screen}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing && ready} onRefresh={refresh} tintColor={theme.primary} colors={[theme.primary]} progressViewOffset={insets.top} />
        }
      >
        {/* A light header (as on the Leads home): who is signed in, My Tasks / My Team, and the day's numbers */}
        <View style={[styles.lband, { paddingTop: insets.top + spacing.md }]}>
          <LightBand />
          <View style={styles.ident}>
            {/* The logo is only a picture; the avatar on the right opens Switch app / Profile. */}
            <View style={styles.logo} testID="header-logo">
              <TaskBrandMark size={40} />
            </View>
            <View style={styles.flex1}>
              <Text style={styles.lname} numberOfLines={1}>
                {viewer.name}
              </Text>
              {!!viewer.role && (
                <View style={styles.lroleChip}>
                  <Text style={styles.lroleText}>{showRole(viewer.role).toUpperCase()}</Text>
                </View>
              )}
            </View>
            <Pressable
              onPress={() => navigation.navigate('Notifications')}
              style={({ pressed }) => [styles.lbell, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={unreadCount ? `Notifications, ${unreadCount} new` : 'Notifications'}
            >
              <BellIcon size={20} color={theme.primary} />
              {unreadCount > 0 && (
                <View style={[styles.badge, styles.lbadge]}>
                  <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
                </View>
              )}
            </Pressable>
            <Pressable
              onPress={canSwitch ? openSwitchSheet : openProfile}
              style={({ pressed }) => [styles.lme, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={canSwitch ? 'Switch app' : 'Profile'}
              testID="header-avatar"
            >
              <MyAvatar size={44} fallback={<Text style={styles.lmeText}>{initials(viewer.name)}</Text>} />
              <SwitchCountBadge />
              {canSwitch && (
                <View style={styles.switchBadge}>
                  <SwapIcon size={11} color={theme.primary} />
                </View>
              )}
            </Pressable>
          </View>
          {hasTeam && (
            <ScopeSwitch value={scope} onChange={setScope} />
          )}

          {/* Today's overview: the day's progress ring, and Completed / Pending / Overdue */}
          {!ready ? (
            <CrmSkeleton height={150} radius={22} style={styles.todaySkeleton} />
          ) : (
            <Rise style={styles.ov}>
              <OverviewWave />
              <View style={styles.ovRingBox}>
                <AnimatedRing size={92} stroke={10} pct={pct} color={pct === 100 ? '#34D399' : '#60A5FA'} track="rgba(255,255,255,0.14)">
                  <CountUp value={pct} suffix="%" style={styles.ovPct} />
                </AnimatedRing>
                <Text style={styles.ovRingLabel}>{'Monthly\nprogress'}</Text>
              </View>
              <View style={styles.ovSplit} />
              <View style={styles.flex1}>
                <View style={styles.ovHead}>
                  <Text style={styles.ovTitle} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                    {scope === 'team' ? 'Team this month' : 'Monthly overview'}
                  </Text>
                  <View style={styles.ovDate}>
                    <CalendarIcon size={12} color="#CFE0FF" />
                    <Text style={styles.ovDateText}>{month.chip}</Text>
                  </View>
                </View>
                <View style={styles.ovStats}>
                  {(
                    [
                      { key: 'completed', value: month.completed, label: 'Completed', color: '#22C55E', icon: <CheckIcon size={12} color="#FFFFFF" />, mode: 'completed', inMonth: true },
                      { key: 'pending', value: month.pending, label: 'Pending', color: '#F59E0B', icon: <ClockIcon size={12} color="#FFFFFF" />, mode: 'upcoming', inMonth: true },
                      { key: 'overdue', value: stats.overdue, label: 'Overdue', color: '#EF4444', icon: <Text style={styles.ovBang}>!</Text>, mode: 'overdue', inMonth: false },
                    ] as const
                  ).map((st, i) => (
                    <Pressable
                      key={st.key}
                      onPress={() => openList(st.mode, scope === 'team', false, st.inMonth ? month.range : undefined)}
                      accessibilityRole="button"
                      accessibilityLabel={`${st.label}, ${st.value}`}
                      style={({ pressed }) => [styles.ovStat, i > 0 && styles.ovStatLine, pressed && styles.pressed]}
                    >
                      <View style={styles.ovStatTop}>
                        <PopIn delay={250 + i * 140} pulse={st.key === 'overdue' && st.value > 0}>
                          <View style={[styles.ovStatIcon, { backgroundColor: st.color }]}>{st.icon}</View>
                        </PopIn>
                        <CountUp value={st.value} style={styles.ovStatValue} fit />
                      </View>
                      <Text style={styles.ovStatLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                        {st.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            </Rise>
          )}
        </View>

        <View style={styles.body}>
          <CrmErrorBanner message={ready && tasks.length === 0 ? error : null} onRetry={refresh} />

          {/* Something is late: one clear strip to go and fix it */}
          {ready && stats.overdue > 0 && (
            <Pressable onPress={() => openList('overdue', scope === 'team')} accessibilityRole="button" style={({ pressed }) => [styles.alert, pressed && styles.pressed]}>
              <View style={styles.alertIcon}>
                <Text style={styles.alertBang}>!</Text>
              </View>
              <View style={styles.flex1}>
                <Text style={styles.alertTitle}>
                  {stats.overdue} task{stats.overdue === 1 ? ' is' : 's are'} overdue
                </Text>
                <Text style={styles.alertSub}>Please complete them at the earliest.</Text>
              </View>
              <View style={styles.alertBtn}>
                <Text style={styles.alertBtnText}>View all</Text>
                <ChevronRightIcon size={13} color={theme.danger} />
              </View>
            </Pressable>
          )}

          {/* The workspace: every part of Task Management as a tile (there is no bottom bar) */}
          <View>
            {!ready ? (
              <View style={styles.quickRow}>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <CrmSkeleton key={i} height={112} radius={20} style={styles.softSkeleton} />
                ))}
              </View>
            ) : (
              <View style={styles.quickRow}>
                <SoftAction icon={ClipboardIcon} label={scope === 'team' ? 'Team Tasks' : 'All Tasks'} color="#2563EB" count={quick.active} onPress={() => openList(scope === 'team' ? 'team' : 'my')} />
                {isMD ? (
                  <SoftAction icon={StarIcon} label="Feedback" color="#D97706" count={feedbackCount} onPress={() => navigation.navigate('EmployeeFeedback')} />
                ) : (
                  <SoftAction icon={PlayIcon} label="In Progress" color="#7C3AED" count={quick.progress} onPress={() => openList('progress', scope === 'team')} />
                )}
                <SoftAction icon={FlagIcon} label="High Priority" color="#DC2626" count={quick.high} onPress={() => openList('high', scope === 'team')} />
                {viewer.team.length > 0 ? (
                  <SoftAction icon={SwapIcon} label="Assigned by Me" color="#4F46E5" count={quick.delegated} onPress={() => openList('delegated')} />
                ) : (
                  <SoftAction icon={RepeatIcon} label="Recurring" color="#4F46E5" count={quick.recurring} onPress={() => openList('recurring', scope === 'team')} />
                )}
                {isMD && <SoftAction icon={PlayIcon} label="In Progress" color="#7C3AED" count={quick.progress} onPress={() => openList('progress', scope === 'team')} />}
                <SoftAction icon={CheckIcon} label="Completed" color="#059669" count={quick.completed} onPress={() => openList('completed', scope === 'team')} />
                <SoftAction icon={CalendarIcon} label="Calendar" color="#D97706" count={stats.today} onPress={() => navigation.navigate('TaskTabs', { screen: 'Schedule' })} />
                <SoftAction icon={ChartIcon} label="Insights" color="#059669" count={0} onPress={() => navigation.navigate('InsightsPage')} />
                <SoftAction icon={BellIcon} label="Notifications" color="#0891B2" count={unreadCount} onPress={() => navigation.navigate('Notifications')} />
                {tickets.show && <SoftAction icon={InboxIcon} label="Tickets" color="#DB2777" count={tickets.count} onPress={() => navigation.navigate('FeedbackTickets')} />}
              </View>
            )}
          </View>

          {/* A word of encouragement, from the streak */}
          {!ready ? (
            <CrmSkeleton height={84} radius={22} style={styles.cheerSkeleton} />
          ) : (
            <View style={styles.cheer}>
              <OverviewWave />
              <View style={styles.cheerIcon}>
                <TrophyIcon size={30} color="#FBBF24" />
              </View>
              <View style={styles.cheerSplit} />
              <View style={styles.flex1}>
                <Text style={styles.cheerTitle}>
                  {day.streak > 1 ? `${day.streak}-day streak - keep it going!` : day.planned > 0 && day.done === day.planned ? 'Day cleared - great work!' : 'Keep up the great work!'}
                </Text>
                <Text style={styles.cheerSub}>
                  {day.streak > 0 ? 'Finish a task every day to grow your streak.' : 'Finish one task today to start a streak.'}
                </Text>
              </View>
            </View>
          )}
        </View>
      </ScrollView>

      {/* New task: one floating button, always in reach */}
      <NewTaskFab bottom={insets.bottom + spacing.lg} onPress={() => navigation.navigate('NewTask')} />
    </View>
  );
}
