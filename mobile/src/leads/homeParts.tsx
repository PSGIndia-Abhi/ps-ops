import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { BrandMark } from '../components/BrandMark';
import { GlossyBadge } from '../components/GlossyBadge';
import { BellIcon, CalendarIcon, ChevronRightIcon, PinIcon, SparkleIcon, UsersIcon } from '../components/icons';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { MyAvatar } from '../components/ProfilePhoto';
import type { Tone } from '../crm/ui/StatusBadge';
import { initials } from '../tasks/format';
import { TONE_GRADIENT } from '../tasks/theme';
import { GradientBlock } from '../tasks/ui/parts';
import { ClipboardIcon, SwapIcon } from '../tasks/ui/taskIcons';
import { radii, spacing, typography } from '../theme';

/**
 * The pieces of the lead Home: a blue header band, stat tiles that float over
 * its edge, section titles and Quick Action shortcuts. Same shape as the Task
 * Management Home (tasks/screens/TaskHomeScreen.tsx), so the two read as one
 * product; the sales executive's CRM Home borrows the tiles and shortcuts.
 */

/** How far the stat tiles hang below the header band. */
export const TILE_OVERLAP = 64;

const factory = (t: CrmTheme) => ({
  flex1: { flex: 1 },
  pressed: { opacity: 0.75 },
  band: {
    paddingHorizontal: spacing.lg,
    paddingBottom: TILE_OVERLAP + spacing.lg,
    borderBottomLeftRadius: 36,
    borderBottomRightRadius: 36,
    overflow: 'hidden' as const,
  },
  bandWithContent: { paddingBottom: spacing.lg },
  bandKids: { marginTop: spacing.lg },
  // The light header: white wash, navy text, soft blue chips (in dark mode: a deep navy wash, light text).
  bandLight: {},
  hiLight: { color: t.textMuted },
  nameLight: { color: t.isDark ? t.textPrimary : '#0F1B3D' },
  roleChipLight: { backgroundColor: t.isDark ? 'rgba(96, 165, 250, 0.18)' : '#E0E9FF' },
  roleTextLight: { color: t.isDark ? '#93C5FD' : '#1D4ED8' },
  bellLight: { backgroundColor: t.isDark ? t.surface : '#FFFFFF', borderWidth: 1, borderColor: t.isDark ? t.border : '#E3E8F7' },
  badgeLight: { borderColor: t.isDark ? t.surface : '#FFFFFF' },
  meLight: { backgroundColor: '#2563EB' },
  meTextLight: { color: '#FFFFFF' },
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
  hi: { ...typography.caption, color: 'rgba(255,255,255,0.8)' },
  name: { ...typography.title, fontSize: 20, lineHeight: 25, color: '#FFFFFF' },
  roleChip: {
    alignSelf: 'flex-start' as const,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    marginTop: 4,
  },
  roleText: { ...typography.overline, fontSize: 10, color: '#FFFFFF' },
  bell: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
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
  me: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFFFFF', alignItems: 'center' as const, justifyContent: 'center' as const },
  meText: { ...typography.bodyMedium, fontWeight: '800' as const, color: t.primary },
  switchBadge: {
    position: 'absolute' as const,
    right: -3,
    bottom: -3,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: t.primarySoftBg,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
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
  tileLabel: { ...typography.caption, color: t.textMuted, paddingHorizontal: 4 },
  tileBar: { position: 'absolute' as const, left: '22%' as const, right: '22%' as const, bottom: 0, height: 4, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  // Section heading: a glossy icon, the title with a short line under it, "View all" as a pill
  sectionRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm + 2, marginBottom: spacing.md },
  sectionText: { flex: 1 },
  sectionTitle: { ...typography.subtitle, fontSize: 18, fontWeight: '800' as const, color: t.textPrimary },
  sectionSub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  sectionAction: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 2,
    minHeight: 34,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: t.primarySoftBg,
  },
  sectionActionText: { ...typography.captionMedium, fontSize: 13, color: t.primary },
  quick: {
    alignItems: 'center' as const,
    gap: spacing.xs,
    backgroundColor: t.surface,
    borderRadius: 20,
    paddingVertical: spacing.md,
    paddingHorizontal: 4,
    borderWidth: 1,
    borderColor: t.border,
    ...t.cardShadow,
  },
  quickPlain: { backgroundColor: 'transparent', borderWidth: 0, elevation: 0, shadowOpacity: 0, paddingVertical: spacing.xs },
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
});

/** The header's blue gradient with its soft decorative circles. */
function BandBackground({ light = false }: { light?: boolean }) {
  const { theme } = useCrmStyles(factory);
  // The light header in dark mode: a deep navy wash instead of white.
  const stops = light ? (theme.isDark ? ['#16213A', '#111A2E', '#0E1628'] : ['#FFFFFF', '#F3F6FF', '#E4EAFF']) : ['#5C8DF7', '#2563EB', '#1E3FBF'];
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const id = useRef(`leadBand${Math.round(Math.random() * 1e9)}`).current;
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((p) => (p && p.w === width && p.h === height ? p : { w: width, h: height }));
  };
  return (
    <View style={StyleSheet.absoluteFill} onLayout={onLayout} pointerEvents="none">
      {!!size && (
        <Svg width={size.w} height={size.h}>
          <Defs>
            <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={stops[0]} />
              <Stop offset="0.45" stopColor={stops[1]} />
              <Stop offset="1" stopColor={stops[2]} />
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={size.w} height={size.h} fill={`url(#${id})`} />
          <Circle cx={size.w * 0.92} cy={size.h * 0.05} r={size.w * 0.3} fill={light ? '#6366F1' : '#FFFFFF'} fillOpacity={light ? 0.07 : 0.1} />
          <Circle cx={-size.w * 0.05} cy={size.h * 0.72} r={size.w * 0.2} fill={light ? '#3B82F6' : '#FFFFFF'} fillOpacity={light ? 0.06 : 0.07} />
          {light && <Circle cx={size.w * 0.62} cy={size.h * 1.02} r={size.w * 0.16} fill="#A855F7" fillOpacity={0.05} />}
        </Svg>
      )}
    </View>
  );
}

/**
 * The Home header: logo, "Welcome back" + name + role, a bell with a count and
 * the user's initials. `topInset` is the status-bar height, so the band runs
 * under it.
 */
export function HomeBand({
  name,
  role,
  alerts,
  topInset,
  onBell,
  onProfile,
  onLogo,
  greeting = 'Welcome back',
  light = false,
  children,
}: {
  name: string;
  role: string;
  /** The small line above the name; null hides it. */
  greeting?: string | null;
  /** A white header with dark text (the sales executive's Home) instead of the blue one. */
  light?: boolean;
  /** Content inside the band under the name (the sales executive's month card); the band then
   *  ends below it instead of leaving room for overlapping tiles. */
  children?: React.ReactNode;
  alerts: number;
  topInset: number;
  onBell: () => void;
  onProfile: () => void;
  /** When set (people with more than one app), the logo opens "Switch app". */
  onLogo?: () => void;
}) {
  const { styles, theme } = useCrmStyles(factory);
  return (
    <View style={[styles.band, { paddingTop: topInset + spacing.md }, !!children && styles.bandWithContent, light && styles.bandLight]}>
      <BandBackground light={light} />
      <View style={styles.ident}>
        {/* The logo is only a picture; the avatar opens Switch app / Profile. */}
        <View style={styles.logo}>
          <BrandMark size={38} />
        </View>
        <View style={styles.flex1}>
          {greeting !== null && <Text style={[styles.hi, light && styles.hiLight]}>{greeting}</Text>}
          <Text style={[styles.name, light && styles.nameLight]} numberOfLines={1}>
            {name || 'there'}
          </Text>
          <View style={[styles.roleChip, light && styles.roleChipLight]}>
            <Text style={[styles.roleText, light && styles.roleTextLight]}>{role.toUpperCase()}</Text>
          </View>
        </View>
        <Pressable
          onPress={onBell}
          style={({ pressed }) => [styles.bell, light && styles.bellLight, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={alerts ? `Notifications, ${alerts} unread` : 'Notifications'}
        >
          <BellIcon size={20} color={light ? theme.primary : '#FFFFFF'} />
          {alerts > 0 && (
            <View style={[styles.badge, light && styles.badgeLight]}>
              <Text style={styles.badgeText}>{alerts > 9 ? '9+' : alerts}</Text>
            </View>
          )}
        </Pressable>
        <Pressable
          onPress={onProfile}
          style={({ pressed }) => [styles.me, light && styles.meLight, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={onLogo ? 'Switch app' : 'Profile'}
        >
          {/* The profile photo when there is one (set in Profile, in either app), else the initials */}
          <MyAvatar size={44} fallback={<Text style={[styles.meText, light && styles.meTextLight]}>{initials(name)}</Text>} />
          {/* People with more than one app: the ⇄ says the avatar switches apps. */}
          {!!onLogo && (
            <View style={styles.switchBadge}>
              <SwapIcon size={12} color={theme.primary} />
            </View>
          )}
        </Pressable>
      </View>
      {!!children && <View style={styles.bandKids}>{children}</View>}
    </View>
  );
}

/** A number that counts up from 0 when it first appears (and when it changes). */
function CountUp({ value, style }: { value: number; style: object }) {
  const anim = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = anim.addListener(({ value: v }) => setShown(Math.round(v)));
    Animated.timing(anim, { toValue: value, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    return () => anim.removeListener(id);
  }, [anim, value]);
  return <Text style={style}>{shown}</Text>;
}

/** Springs its child down a touch while pressed. */
function Springy({ onPress, label, style, children }: { onPress: () => void; label: string; style: object; children: React.ReactNode }) {
  const { styles } = useCrmStyles(factory);
  const scale = useRef(new Animated.Value(1)).current;
  const pressTo = (v: number) => Animated.spring(scale, { toValue: v, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  return (
    <Animated.View style={[styles.flex1, { transform: [{ scale }] }]}>
      <Pressable onPress={onPress} onPressIn={() => pressTo(0.95)} onPressOut={() => pressTo(1)} style={style} accessibilityRole="button" accessibilityLabel={label}>
        {children}
      </Pressable>
    </Animated.View>
  );
}

/** A white stat tile: round gradient icon, big number, label, and a coloured bar along the bottom. */
export function HomeTile({ icon, value, label, tone, onPress }: { icon: React.ReactNode; value: number; label: string; tone: Tone; onPress: () => void }) {
  const { styles } = useCrmStyles(factory);
  const colors = TONE_GRADIENT[tone];
  return (
    <Springy onPress={onPress} label={`${label}, ${value}`} style={styles.tile}>
      <GradientBlock colors={colors} size={40} radius={20} glow>
        {icon}
      </GradientBlock>
      <CountUp value={value} style={styles.tileValue} />
      <Text style={styles.tileLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
        {label}
      </Text>
      <View style={[styles.tileBar, { backgroundColor: colors[1] }]} />
    </Springy>
  );
}

/** One Quick Actions shortcut: gradient icon square (with a count when there is one) and a label, on a white card. */
/** `plain`: no card behind it - just the icon and its label (the sales executive's Home). */
export type QuickActionProps = { icon: React.ReactNode; label: string; tone: Tone; count?: number; plain?: boolean; onPress: () => void };
export function QuickAction({ icon, label, tone, count, plain = false, onPress }: QuickActionProps) {
  const { styles } = useCrmStyles(factory);
  const colors = TONE_GRADIENT[tone];
  return (
    <Springy onPress={onPress} label={count === undefined ? label : `${label}, ${count}`} style={plain ? [styles.quick, styles.quickPlain] : styles.quick}>
      <View>
        <GradientBlock colors={colors} size={44} radius={14} glow>
          {icon}
        </GradientBlock>
        {count !== undefined && (
          <View style={[styles.quickCount, { borderColor: colors[1] }]}>
            <Text style={[styles.quickCountText, { color: colors[1] }]}>{count > 99 ? '99+' : count}</Text>
          </View>
        )}
      </View>
      <Text style={styles.quickLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
        {label}
      </Text>
    </Springy>
  );
}

/** The section's glossy icon and its colour. */
const SECTION_ICONS = {
  visits: { color: '#2563eb', Icon: PinIcon },
  leads: { color: '#7c3aed', Icon: UsersIcon },
  actions: { color: '#ea580c', Icon: SparkleIcon },
  meetings: { color: '#16a34a', Icon: CalendarIcon },
  tasks: { color: '#2563eb', Icon: ClipboardIcon },
} as const;

/**
 * A home section's heading: a glossy icon, the title with a short grey line under it, and an
 * optional "View all" pill on the right.
 */
export function SectionTitle({
  title,
  subtitle,
  icon,
  onViewAll,
}: {
  title: string;
  subtitle?: string;
  icon?: keyof typeof SECTION_ICONS;
  onViewAll?: () => void;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const meta = icon ? SECTION_ICONS[icon] : null;
  return (
    <View style={styles.sectionRow}>
      {!!meta && <GlossyBadge color={meta.color} size={36} icon={<meta.Icon size={17} color="#fff" />} />}
      <View style={styles.sectionText}>
        <Text style={styles.sectionTitle} numberOfLines={1}>
          {title}
        </Text>
        {!!subtitle && (
          <Text style={styles.sectionSub} numberOfLines={1}>
            {subtitle}
          </Text>
        )}
      </View>
      {!!onViewAll && (
        <Pressable style={({ pressed }) => [styles.sectionAction, pressed && { opacity: 0.8 }]} onPress={onViewAll} hitSlop={6} accessibilityRole="button">
          <Text style={styles.sectionActionText}>View all</Text>
          <ChevronRightIcon size={15} color={theme.primary} />
        </Pressable>
      )}
    </View>
  );
}
