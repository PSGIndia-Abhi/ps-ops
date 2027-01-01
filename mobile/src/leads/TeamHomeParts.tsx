import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, Text, View } from 'react-native';
import { GlossyBadge } from '../components/GlossyBadge';
import { ChevronRightIcon, PinIcon, TargetIcon } from '../components/icons';
import { formatINR } from '../crm/format';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { } from '../crm/ui/CrmScreen';
import { StarIcon } from '../crm/ui/crmIcons';
import { initials } from '../tasks/format';
import { TONE_GRADIENT } from '../tasks/theme';
import { GradientBlock } from '../tasks/ui/parts';
import { radii, spacing, typography } from '../theme';
import type { SalesTarget } from './api';
import { compactINR } from './AchievementCard';
import { targetPercent } from './TargetCard';
import { monthLabel, ProgressRing } from './TeamReportParts';
import { personTone } from './ui';
import { showRole } from '../utils/roleDisplay';
import { BlockSkeleton } from './skeletons';

/**
 * The sales manager's Home, built from the Team performance page (ReportScreens.tsx): one compact
 * card with the team's month (ring, amount, figures) and a row of the people with their own
 * progress. Lead app only.
 */

const MEDALS: [string, string][] = [
  ['#FCD34D', '#F59E0B'],
  ['#E2E8F0', '#94A3B8'],
  ['#FDBA74', '#C2410C'],
];

const factory = (t: CrmTheme) => ({
  pressed: { opacity: 0.88 },
  flex1: { flex: 1 },

  // team card
  card: {
    backgroundColor: t.surface,
    borderRadius: 22,
    padding: spacing.md,
    ...t.raisedShadow,
  },
  top: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
  month: { ...typography.overline, fontSize: 10, color: t.textMuted },
  open: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 1 },
  openText: { ...typography.caption, fontWeight: '700' as const, color: t.primary },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md, marginTop: spacing.sm },
  pct: { fontSize: 15, fontWeight: '800' as const, color: t.textPrimary },
  amount: { ...typography.title, fontSize: 22, lineHeight: 28, fontWeight: '800' as const, color: t.textPrimary },
  amountSub: { ...typography.caption, color: t.textSecondary },
  bar: { height: 5, borderRadius: 3, backgroundColor: t.surfaceAlt, marginTop: 6, overflow: 'hidden' as const },
  barFill: { height: 5, borderRadius: 3 },
  foot: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: t.border,
  },
  stat: { flexDirection: 'row' as const, alignItems: 'baseline' as const, gap: 4, marginRight: spacing.md },
  statValue: { ...typography.bodyMedium, fontWeight: '800' as const, color: t.textPrimary },
  statLabel: { ...typography.caption, color: t.textMuted },
  visits: {
    marginLeft: 'auto' as const,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: radii.pill,
    backgroundColor: t.primarySoftBg,
  },
  visitsText: { ...typography.caption, fontWeight: '700' as const, color: t.primary },

  // people
  people: { gap: spacing.sm, paddingRight: spacing.md, paddingVertical: 4 },
  person: {
    width: 156,
    backgroundColor: t.surface,
    borderRadius: 20,
    overflow: 'hidden' as const,
    ...t.cardShadow,
  },
  wash: { height: 46 },
  personBody: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, marginTop: -26 },
  avatarRing: {
    alignSelf: 'flex-start' as const,
    padding: 3,
    borderRadius: 18,
    backgroundColor: t.surface,
  },
  avatarText: { fontSize: 14, fontWeight: '800' as const, color: '#FFFFFF' },
  medal: {
    position: 'absolute' as const,
    top: 8,
    right: 8,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 2,
    paddingHorizontal: 7,
    height: 20,
    borderRadius: 10,
    overflow: 'hidden' as const,
  },
  medalText: { fontSize: 10, fontWeight: '800' as const, color: '#FFFFFF' },
  personName: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary, marginTop: spacing.xs },
  personRole: { ...typography.caption, fontSize: 11, color: t.textMuted },
  personRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginTop: spacing.sm },
  ringText: { fontSize: 10, fontWeight: '800' as const, color: t.textPrimary },
  personAmount: { ...typography.bodyMedium, fontWeight: '800' as const, color: t.textPrimary },
  personSub: { ...typography.caption, fontSize: 11, color: t.textMuted },
  chip: {
    alignSelf: 'flex-start' as const,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
    marginTop: spacing.sm,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  chipText: { ...typography.caption, fontSize: 11, fontWeight: '700' as const },
});

/** The gradient as a soft see-through wash ("#60A5FA" -> "rgba(96,165,250,0.18)"). */
function wash(hex: string, alpha: number) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return `rgba(37,99,235,${alpha})`;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${alpha})`;
}

// ---------------------------------------------------------------------------- team card
export function TeamPulseCard({
  month,
  achieved,
  target,
  converted,
  visitsToday,
  people,
  onPress,
  onVisits,
}: {
  month?: string;
  achieved: number;
  target: number;
  converted: number;
  visitsToday: number;
  people: number;
  onPress: () => void;
  onVisits: () => void;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const pct = target > 0 ? Math.round((achieved / target) * 100) : null;
  const color = pct === null ? theme.border : pct >= 100 ? theme.success : pct >= 50 ? theme.primary : theme.warning;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="Team performance" style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
      <View style={styles.top}>
        <Text style={styles.month}>{monthLabel(month).toUpperCase()} · TEAM</Text>
        <View style={styles.open}>
          <Text style={styles.openText}>Performance</Text>
          <ChevronRightIcon size={13} color={theme.primary} />
        </View>
      </View>
      <View style={styles.row}>
        <ProgressRing size={64} stroke={7} pct={pct ?? 0} color={color} track={theme.surfaceAlt}>
          <Text style={styles.pct}>{pct === null ? '-' : `${pct}%`}</Text>
        </ProgressRing>
        <View style={styles.flex1}>
          <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
            {formatINR(achieved)}
          </Text>
          <Text style={styles.amountSub} numberOfLines={1}>
            {target > 0 ? `of ${formatINR(target)} team target` : 'converted · no team target set'}
          </Text>
          {target > 0 && (
            <View style={styles.bar}>
              <View style={[styles.barFill, { width: `${Math.min(100, pct ?? 0)}%`, backgroundColor: color }]} />
            </View>
          )}
        </View>
      </View>
      <View style={styles.foot}>
        <View style={styles.stat}>
          <Text style={styles.statValue}>{converted}</Text>
          <Text style={styles.statLabel}>won</Text>
        </View>
        <View style={styles.stat}>
          <Text style={styles.statValue}>{people}</Text>
          <Text style={styles.statLabel}>people</Text>
        </View>
        <Pressable onPress={onVisits} accessibilityRole="button" accessibilityLabel="Team visits today" hitSlop={6} style={({ pressed }) => [styles.visits, pressed && styles.pressed]}>
          <PinIcon size={13} color={theme.primary} />
          <Text style={styles.visitsText}>
            {visitsToday} visit{visitsToday === 1 ? '' : 's'} today
          </Text>
          <ChevronRightIcon size={13} color={theme.primary} />
        </Pressable>
      </View>
    </Pressable>
  );
}

const myFactory = (t: CrmTheme) => ({
  // A white card on the light Home header.
  card: {
    marginTop: spacing.lg,
    borderRadius: 22,
    padding: spacing.md,
    paddingBottom: 12,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.isDark ? t.border : '#E6EBF8',
    elevation: 6,
    shadowColor: '#1E3A8A',
    shadowOpacity: 0.1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  top: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
  kicker: { flex: 1 },
  month: { ...typography.overline, fontSize: 10, letterSpacing: 0.8, color: t.textMuted },
  heading: { fontSize: 16, lineHeight: 20, fontWeight: '800' as const, color: t.textPrimary },
  open: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 1,
    height: 30,
    paddingLeft: 12,
    paddingRight: 8,
    borderRadius: radii.pill,
    backgroundColor: t.primarySoftBg,
  },
  openText: { ...typography.caption, fontWeight: '800' as const, color: t.primary },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md, marginTop: 12 },
  flex1: { flex: 1 },
  amount: { fontSize: 28, lineHeight: 34, fontWeight: '900' as const, color: t.textPrimary },
  bar: { height: 5, borderRadius: 3, backgroundColor: t.surfaceAlt, marginTop: 8, overflow: 'hidden' as const },
  barFill: { height: 5, borderRadius: 3 },
  targetLine: { flexDirection: 'row' as const, alignItems: 'center' as const, marginTop: 7, gap: 6 },
  targetLabel: { fontSize: 12, fontWeight: '600' as const, color: t.textSecondary },
  targetValue: { fontSize: 12, fontWeight: '800' as const, color: t.textPrimary },
  targetDot: { width: 3, height: 3, borderRadius: 2, backgroundColor: t.textSecondary, opacity: 0.6 },
  targetLeft: { fontSize: 12, fontWeight: '700' as const },
  pct: { fontSize: 14, fontWeight: '900' as const, color: t.textPrimary },
  stats: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: 14 },
  statsNext: { marginTop: spacing.sm },
  plainRow: { flexDirection: 'row' as const, marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: t.border },
  plainStat: { flex: 1, alignItems: 'center' as const },
  plainDivider: { borderLeftWidth: 1, borderLeftColor: t.border },
  plainValue: { fontSize: 18, lineHeight: 22, fontWeight: '800' as const, color: t.textPrimary },
  plainLabel: { fontSize: 11.5, lineHeight: 15, fontWeight: '600' as const, color: t.textMuted, textTransform: 'capitalize' as const, marginTop: 1 },
  stat: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 14 },
  statIcon: { width: 30, height: 30, borderRadius: 10, alignItems: 'center' as const, justifyContent: 'center' as const },
  statValue: { fontSize: 15, lineHeight: 18, fontWeight: '800' as const, color: t.textPrimary },
  statLabel: { fontSize: 10.5, lineHeight: 13, fontWeight: '600' as const, color: t.textSecondary, textTransform: 'capitalize' as const },
  pressed: { opacity: 0.8, transform: [{ scale: 0.97 }] },
  skeleton: { marginTop: spacing.lg, height: 196, borderRadius: 22, backgroundColor: t.surface, borderWidth: 1, borderColor: t.isDark ? t.border : '#E6EBF8' },
});

// ---------------------------------------------------------------------------- tabs in the card
export interface PulseTab<K extends string> {
  value: K;
  label: string;
  icon: React.ComponentType<{ size?: number; color?: string }>;
}

const tabsFactory = (t: CrmTheme) => ({
  track: {
    flexDirection: 'row' as const,
    height: 42,
    padding: 4,
    borderRadius: 14,
    backgroundColor: t.isDark ? t.surfaceAlt : '#F1F4FB',
    marginBottom: 14,
  },
  thumb: {
    position: 'absolute' as const,
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: 11,
    backgroundColor: t.isDark ? t.surface : '#FFFFFF',
    elevation: 2,
    shadowColor: '#1E3A8A',
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  tab: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 6 },
  label: { fontSize: 13.5, fontWeight: '700' as const, color: t.textSecondary },
  labelOn: { color: t.primary, fontWeight: '800' as const },
});

/** A compact two-way switch that sits at the top of a card: a white pill slides under the chosen tab. */
export function PulseTabs<K extends string>({ tabs, value, onChange }: { tabs: PulseTab<K>[]; value: K; onChange: (v: K) => void }) {
  const { styles, theme } = useCrmStyles(tabsFactory);
  const [width, setWidth] = useState(0);
  const index = Math.max(0, tabs.findIndex((tab) => tab.value === value));
  const slide = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    Animated.timing(slide, { toValue: index, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [index, slide]);
  const tabWidth = width > 0 ? (width - 8) / tabs.length : 0;
  return (
    <View style={styles.track} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} accessibilityRole="tablist">
      {tabWidth > 0 && (
        <Animated.View
          style={[styles.thumb, { width: tabWidth, transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [0, tabWidth] }) }] }]}
        />
      )}
      {tabs.map((tab) => {
        const on = tab.value === value;
        const Icon = tab.icon;
        return (
          <Pressable
            key={tab.value}
            onPress={() => onChange(tab.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            hitSlop={4}
            style={styles.tab}
          >
            <Icon size={15} color={on ? theme.primary : theme.textMuted} />
            <Text style={[styles.label, on && styles.labelOn]}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export interface PulseStat {
  value: number;
  label: string;
  icon: React.ComponentType<{ size?: number; color?: string }>;
  /** The icon's colour; its chip is a soft wash of it. */
  tint: string;
  onPress: () => void;
}
/**
 * The sales executive's month, a white card inside the light Home header: a
 * glossy target badge, the amount converted with the target and days left, the % ring, and white
 * tiles for won / meetings / quotations (each opens that list). The card opens My performance.
 */
export function MyPulseCard({
  month,
  achieved,
  target,
  stats,
  onPress,
  heading = 'My target',
  plainStats = false,
  moreStats,
  tabs,
}: {
  /** A switch drawn at the top, inside the card (e.g. Commercial | Residential). */
  tabs?: React.ReactNode;
  month?: string;
  achieved: number;
  target: number;
  stats: PulseStat[];
  /** A second row of tiles under the first (tile style only). */
  moreStats?: PulseStat[];
  onPress: () => void;
  /** "My target" on a sales executive's home, "Team target" on the heads of sales'. */
  heading?: string;
  /** Numbers as plain text in one divided row (no coloured tiles or icons). */
  plainStats?: boolean;
}) {
  const { styles, theme } = useCrmStyles(myFactory);
  const pct = target > 0 ? Math.round((achieved / target) * 100) : null;
  const ring = pct !== null && pct >= 100 ? theme.success : theme.primary;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${heading}, performance`} style={({ pressed }) => [styles.card, pressed && { opacity: 0.94 }]}>
      {tabs}
      <View style={styles.top}>
        <GlossyBadge
          size={40}
          color="#F59E0B"
          icon={<TargetIcon size={21} color="#FFFFFF" />}
        />
        <View style={styles.kicker}>
        <Text style={styles.month}>{monthLabel(month).toUpperCase()}</Text>
          <Text style={styles.heading}>{heading}</Text>
        </View>
        <View style={styles.open}>
          <Text style={styles.openText}>Performance</Text>
          <ChevronRightIcon size={13} color={theme.primary} />
        </View>
      </View>
      <View style={styles.row}>
        <View style={styles.flex1}>
          <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
            {formatINR(achieved)}
          </Text>
          {target > 0 && (
            <View style={styles.bar}>
              <View style={[styles.barFill, { width: `${Math.min(100, pct ?? 0)}%`, backgroundColor: ring }]} />
            </View>
          )}
          {/* The target itself, and what is left to reach it */}
          {target > 0 && (
            <View style={styles.targetLine}>
              <Text style={styles.targetLabel}>
                Target <Text style={styles.targetValue}>{formatINR(target)}</Text>
              </Text>
              <View style={styles.targetDot} />
              <Text style={[styles.targetLeft, { color: achieved >= target ? theme.success : theme.primary }]} numberOfLines={1}>
                {achieved >= target ? 'Achieved' : `${formatINR(target - achieved)} to go`}
              </Text>
            </View>
          )}
        </View>
      <ProgressRing
          size={60}
          stroke={6}
          pct={pct ?? 0}
          color={ring}
          track={theme.surfaceAlt}
        >
          <Text style={styles.pct}>{pct === null ? '-' : `${pct}%`}</Text>
        </ProgressRing>
      </View>

      {plainStats ? (
      <View style={styles.plainRow}>
        {stats.map((s, i) => (
          <Pressable key={s.label} onPress={s.onPress}
              accessibilityRole="button"
              accessibilityLabel={`${s.value} ${s.label}`}
              style={({ pressed }) => [
                styles.plainStat,
                i > 0 && styles.plainDivider,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.plainValue}>{s.value}</Text>
              <Text style={styles.plainLabel} numberOfLines={1}>
                {s.label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : (
        [stats, ...(moreStats?.length ? [moreStats] : [])].map((row, r) => (
        <View key={r} style={[styles.stats, r > 0 && styles.statsNext]}>
          {row.map((s) => {
            const Icon = s.icon;
            return (
              <Pressable
                key={s.label}
                onPress={s.onPress} accessibilityRole="button" accessibilityLabel={`${s.value} ${s.label}`} style={({ pressed }) => [styles.stat,
                  { backgroundColor: wash(s.tint, 0.08) }, pressed && styles.pressed,]}
              >
                <View style={[styles.statIcon, { backgroundColor: s.tint }]}>
                  <Icon size={16} color="#FFFFFF" />
                </View>
                <View style={styles.flex1}>
            <Text style={styles.statValue}>{s.value}</Text>
            <Text style={styles.statLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{s.label}</Text>
          </View>
    </Pressable>
  );
          })}
        </View>
        ))
      )}
    </Pressable>
  );
}

/** The month card's place while it loads (a plain white block). */
/** `twoRows`: the card has a second row of tiles (the sales executive's home). */
export function MyPulseSkeleton({ twoRows = false }: { twoRows?: boolean }) {
  const { styles } = useCrmStyles(myFactory);
  return <View style={[styles.skeleton, twoRows && { height: 328 }]} />;
}

export function TeamPulseSkeleton() {
  return <BlockSkeleton height={168} radius={22} />;
}

// ---------------------------------------------------------------------------- people
export interface TeamPerson {
  id: number;
  name: string;
  role?: string;
  target: SalesTarget | null;
  visitsToday: number;
  /** 1-based place among the people who converted something this month; null otherwise. */
  rank: number | null;
}

/** One card per person, side by side: a coloured header, gradient avatar, progress ring, amount, visits today. */
export function TeamPeopleRow({ people, onOpen }: { people: TeamPerson[]; onOpen: (p: TeamPerson) => void }) {
  const { styles, theme } = useCrmStyles(factory);
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.people}>
      {people.map((p) => {
        const colors = TONE_GRADIENT[personTone(p.name)];
        const pct = p.target?.target ? targetPercent(p.target) ?? 0 : null;
        const ring = pct === null ? theme.border : pct >= 100 ? theme.success : pct >= 50 ? theme.primary : theme.warning;
        const medal = p.rank !== null && p.rank <= 3 ? MEDALS[p.rank - 1] : null;
        const out = p.visitsToday > 0;
        return (
          <Pressable key={p.id} onPress={() => onOpen(p)} accessibilityRole="button" accessibilityLabel={p.name} style={({ pressed }) => [styles.person, pressed && styles.pressed]}>
            <View style={[styles.wash, { backgroundColor: wash(colors[0], 0.22) }]} />
            {!!medal && (
              <View style={[styles.medal, { backgroundColor: medal[1] }]}>
                <StarIcon size={10} color="#FFFFFF" />
                <Text style={styles.medalText}>#{p.rank}</Text>
              </View>
            )}
            <View style={styles.personBody}>
              <View style={styles.avatarRing}>
                <GradientBlock colors={colors} size={44} radius={15} glow>
                  <Text style={styles.avatarText}>{initials(p.name)}</Text>
                </GradientBlock>
              </View>
              <Text style={styles.personName} numberOfLines={1}>
                {p.name}
              </Text>
              {!!p.role && (
                <Text style={styles.personRole} numberOfLines={1}>
                  {showRole(p.role)}
                </Text>
              )}
              <View style={styles.personRow}>
                <ProgressRing size={40} stroke={5} pct={pct ?? 0} color={ring} track={theme.surfaceAlt}>
                  <Text style={styles.ringText}>{pct === null ? '-' : `${pct}%`}</Text>
                </ProgressRing>
                <View style={styles.flex1}>
                  <Text style={styles.personAmount} numberOfLines={1}>
                    {compactINR(p.target?.achieved ?? 0)}
                  </Text>
                  <Text style={styles.personSub} numberOfLines={1}>
                    {p.target?.target ? `of ${compactINR(p.target.target)}` : 'no target set'}
                  </Text>
                </View>
              </View>
              <View style={[styles.chip, { backgroundColor: out ? theme.successBg : theme.surfaceAlt }]}>
                <PinIcon size={11} color={out ? theme.successText : theme.textMuted} />
                <Text style={[styles.chipText, { color: out ? theme.successText : theme.textMuted }]}>
                  {p.visitsToday} visit{p.visitsToday === 1 ? '' : 's'} today
                </Text>
              </View>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
