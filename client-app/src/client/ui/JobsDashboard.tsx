import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { ChevronRightIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmSkeleton } from '../../crm/ui/CrmScreen';
import type { ClientOutlet, OutletSummary } from '../api';
import { OutletSheet } from './OutletPicker';
import { ALL_GRADIENT, GradientBubble, outletGradient, outletInitials } from './outletArt';

export { GradientBubble };

/**
 * Jobs page pieces: floating outlet circles (company heads with several outlets) and a slim
 * summary card that opens the full Job report. Shared art (gradient bubbles, ring, glyphs) is
 * exported for the report page.
 */

export const BLUE = '#0B57D0';

/** How many outlet circles show before the "+N" circle. */
const VISIBLE = 6;

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? '#E6E7EA' : '#1B1C1F';
  const sub = t.isDark ? '#A3A7AE' : '#5E6470';
  const card = t.isDark ? t.surface : '#FFFFFF';
  const line = t.isDark ? 'rgba(255,255,255,0.08)' : '#ECEFF4';
  const blue = t.isDark ? '#A8C7FA' : BLUE;
  return {
    pressed: { opacity: 0.75 },
    circles: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 2, gap: 10 },
    circleItem: { width: 66, alignItems: 'center' as const },
    ringWrap: { width: 60, height: 60, borderRadius: 30, alignItems: 'center' as const, justifyContent: 'center' as const, borderWidth: 2.5, borderColor: 'transparent' },
    ringOn: { borderColor: blue },
    bubble: {
      width: 50,
      height: 50,
      borderRadius: 25,
      alignItems: 'center' as const,
      justifyContent: 'center' as const,
      overflow: 'hidden' as const,
      shadowColor: '#1B2A4A',
      shadowOpacity: 0.16,
      shadowRadius: 7,
      shadowOffset: { width: 0, height: 3 },
      elevation: 4,
    },
    plainBubble: { backgroundColor: card, borderWidth: 1.5, borderColor: t.isDark ? 'rgba(168,199,250,0.35)' : '#A9C4F5', elevation: 0, shadowOpacity: 0 },
    bubbleText: { position: 'absolute' as const, color: '#FFFFFF', fontSize: 16, fontWeight: '800' as const, letterSpacing: 0.3 },
    moreText: { fontSize: 15, fontWeight: '800' as const, color: blue },
    dot: { position: 'absolute' as const, top: 2, right: 2, width: 13, height: 13, borderRadius: 7, borderWidth: 2.5, borderColor: t.isDark ? t.background : '#F6F8FC' },
    circleName: { marginTop: 5, fontSize: 12, fontWeight: '500' as const, color: sub, textAlign: 'center' as const },
    circleNameOn: { color: blue, fontWeight: '700' as const },

    summary: {
      marginHorizontal: 16,
      marginTop: 12,
      borderRadius: 22,
      backgroundColor: card,
      borderWidth: 1,
      borderColor: line,
      overflow: 'hidden' as const,
    },
    sumHead: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, paddingHorizontal: 18, paddingTop: 16 },
    sumTitle: { fontSize: 16, fontWeight: '700' as const, color: ink },
    sumPeriod: { fontSize: 12.5, fontWeight: '500' as const, color: sub },
    sumRow: { flexDirection: 'row' as const, paddingTop: 14, paddingBottom: 16 },
    sumCell: { flex: 1, alignItems: 'center' as const },
    sumRule: { width: 1, marginVertical: 8, backgroundColor: line },
    sumTile: { width: 40, height: 40, borderRadius: 13, alignItems: 'center' as const, justifyContent: 'center' as const, overflow: 'hidden' as const },
    sumValue: { fontSize: 24, lineHeight: 29, fontWeight: '800' as const, color: ink, marginTop: 10 },
    sumLabel: { fontSize: 12.5, color: sub, marginTop: 1 },
    sumFoot: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingHorizontal: 18, height: 50, borderTopWidth: 1, borderTopColor: line },
    sumLink: { flex: 1, fontSize: 14.5, fontWeight: '700' as const, color: blue },
  };
};

function GridGlyph({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24">
      <Rect x="4" y="4" width="7" height="7" rx="2" fill={color} />
      <Rect x="13" y="4" width="7" height="7" rx="2" fill={color} opacity={0.75} />
      <Rect x="4" y="13" width="7" height="7" rx="2" fill={color} opacity={0.75} />
      <Rect x="13" y="13" width="7" height="7" rx="2" fill={color} />
    </Svg>
  );
}

function SearchGlyph({ color }: { color: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24">
      <Circle cx={11} cy={11} r={6.5} stroke={color} strokeWidth={2.3} fill="none" />
      <Path d="M16 16l4 4" stroke={color} strokeWidth={2.3} strokeLinecap="round" />
    </Svg>
  );
}

/** A white circle with a blue border (Search, "+N"). */
function Plain({ label, onPress, children, a11y }: { label: string; onPress: () => void; children: React.ReactNode; a11y: string }) {
  const { styles } = useCrmStyles(factory);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.circleItem, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={a11y}>
      <View style={styles.ringWrap}>
        <View style={[styles.bubble, styles.plainBubble]}>{children}</View>
      </View>
      <Text style={styles.circleName}>{label}</Text>
    </Pressable>
  );
}

/**
 * Floating outlet circles: Search, All, the chosen outlet, then the others up to VISIBLE, then
 * "+N" for the rest. Search and "+N" open the outlet sheet (search, grouped by city).
 * Renders nothing for a single outlet.
 */
export function OutletCircles({ outlets, value, onChange, summaries = [], style }: { outlets: ClientOutlet[]; value: string; onChange: (id: string) => void; summaries?: OutletSummary[]; style?: object }) {
  const { styles, theme } = useCrmStyles(factory);
  const [sheet, setSheet] = useState(false);
  const blue = theme.isDark ? '#A8C7FA' : BLUE;

  if (outlets.length < 2) return null;

  const chosen = outlets.find((o) => o.id === value);
  const ordered = chosen ? [chosen, ...outlets.filter((o) => o.id !== value)] : outlets;
  const shown = ordered.slice(0, VISIBLE);
  const more = outlets.length - shown.length;

  const flag = (id: string) => {
    const s = summaries.find((o) => o.id === id);
    if (!s) return null;
    const risk = String(s.audit_risk || '').toUpperCase();
    if (risk === 'HIGH' || risk === 'CRITICAL') return '#D93025';
    if (s.open_complaints > 0) return '#F29900';
    return null;
  };

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.circles} style={style}>
        <Plain label="Search" onPress={() => setSheet(true)} a11y="Search outlets">
          <SearchGlyph color={blue} />
        </Plain>

        <Pressable onPress={() => onChange('')} style={({ pressed }) => [styles.circleItem, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ selected: !value }} accessibilityLabel="All outlets">
          <View style={[styles.ringWrap, !value && styles.ringOn]}>
            <View style={styles.bubble}>
              <GradientBubble id="all" colors={ALL_GRADIENT} />
              <GridGlyph color="#FFFFFF" />
            </View>
          </View>
          <Text style={[styles.circleName, !value && styles.circleNameOn]}>All</Text>
        </Pressable>

        {shown.map((o) => {
          const on = value === o.id;
          const dot = flag(o.id);
          const name = o.name || o.id;
          return (
            <Pressable key={o.id} onPress={() => onChange(o.id)} style={({ pressed }) => [styles.circleItem, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={name}>
              <View style={[styles.ringWrap, on && styles.ringOn]}>
                <View style={styles.bubble}>
                  <GradientBubble id={o.id} colors={outletGradient(outlets, o.id)} />
                  <Text style={styles.bubbleText}>{outletInitials(name)}</Text>
                </View>
                {!!dot && <View style={[styles.dot, { backgroundColor: dot }]} />}
              </View>
              <Text style={[styles.circleName, on && styles.circleNameOn]} numberOfLines={1}>
                {name}
              </Text>
            </Pressable>
          );
        })}

        {more > 0 && (
          <Plain label="More" onPress={() => setSheet(true)} a11y={`${more} more outlets`}>
            <Text style={styles.moreText}>+{more}</Text>
          </Plain>
        )}
      </ScrollView>
      <OutletSheet visible={sheet} onClose={() => setSheet(false)} outlets={outlets} value={value} onChange={onChange} />
    </>
  );
}

// ---- small glyphs (shared with the report page) ----

export const BriefGlyph = ({ c, s = 15 }: { c: string; s?: number }) => (
  <Svg width={s} height={s} viewBox="0 0 24 24">
    <Rect x="3.5" y="7" width="17" height="12.5" rx="3" fill="none" stroke={c} strokeWidth={2.2} />
    <Path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12.5h17" stroke={c} strokeWidth={2.2} fill="none" />
  </Svg>
);
export const CalendarGlyph = ({ c, s = 15 }: { c: string; s?: number }) => (
  <Svg width={s} height={s} viewBox="0 0 24 24">
    <Rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="none" stroke={c} strokeWidth={2.2} />
    <Path d="M3.5 10h17M8 3v4M16 3v4" stroke={c} strokeWidth={2.2} strokeLinecap="round" />
  </Svg>
);
export const CheckGlyph = ({ c, s = 15 }: { c: string; s?: number }) => (
  <Svg width={s} height={s} viewBox="0 0 24 24">
    <Path d="M5 12.5l4.5 4.5L19 7.5" stroke={c} strokeWidth={2.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
);
export const MissGlyph = ({ c, s = 15 }: { c: string; s?: number }) => (
  <Svg width={s} height={s} viewBox="0 0 24 24">
    <Circle cx={12} cy={12} r={8.5} stroke={c} strokeWidth={2.2} fill="none" />
    <Path d="M12 7.5V12.5M12 16h.01" stroke={c} strokeWidth={2.6} strokeLinecap="round" />
  </Svg>
);

export const ChartGlyph = ({ c, s = 18 }: { c: string; s?: number }) => (
  <Svg width={s} height={s} viewBox="0 0 24 24">
    <Path d="M5 20V11M12 20V5M19 20v-6" stroke={c} strokeWidth={2.6} strokeLinecap="round" />
  </Svg>
);
export const ListGlyph = ({ c, s = 18 }: { c: string; s?: number }) => (
  <Svg width={s} height={s} viewBox="0 0 24 24">
    <Path d="M9 6.5h11M9 12h11M9 17.5h11" stroke={c} strokeWidth={2.4} strokeLinecap="round" />
    <Circle cx={4.5} cy={6.5} r={1.4} fill={c} />
    <Circle cx={4.5} cy={12} r={1.4} fill={c} />
    <Circle cx={4.5} cy={17.5} r={1.4} fill={c} />
  </Svg>
);

/** Gradient pairs for the small icon tiles. */
export const TILE: Record<'blue' | 'green' | 'amber' | 'red' | 'violet', [string, string]> = {
  blue: ['#5B8DEF', '#2F5BD3'],
  green: ['#34C3A0', '#12936F'],
  amber: ['#F7B24B', '#E2711D'],
  red: ['#F2789A', '#D93025'],
  violet: ['#B07CF2', '#7B46D8'],
};

export function ProgressRing({ pct, color, track, size = 112, stroke = 11 }: { pct: number; color: string; track: string; size?: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const mid = size / 2;
  return (
    <Svg width={size} height={size}>
      <Circle cx={mid} cy={mid} r={r} stroke={track} strokeWidth={stroke} fill="none" />
      {pct > 0 && <Circle cx={mid} cy={mid} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={`${(c * Math.min(pct, 100)) / 100} ${c}`} transform={`rotate(-90 ${mid} ${mid})`} />}
    </Svg>
  );
}

/** Slim summary: Active jobs · Upcoming visits · Missed visits, and "View full report". */
export function JobsSummary({
  active,
  upcoming,
  missed,
  loading,
  periodLabel,
  onActive,
  onReport,
}: {
  active: number | undefined;
  upcoming: number | undefined;
  missed: number | undefined;
  loading: boolean;
  periodLabel: string;
  onActive: () => void;
  onReport: () => void;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const dark = theme.isDark;
  const blue = dark ? '#A8C7FA' : BLUE;
  const red = dark ? '#F28B82' : '#D93025';

  const cells = [
    { key: 'active', label: 'Active jobs', value: active, colors: TILE.amber, Icon: BriefGlyph, onPress: onActive },
    { key: 'up', label: 'Upcoming', value: upcoming, colors: TILE.blue, Icon: CalendarGlyph, onPress: onReport },
    { key: 'miss', label: 'Missed', value: missed, colors: TILE.red, Icon: MissGlyph, onPress: onReport },
  ];

  return (
    <View style={styles.summary}>
      <View style={styles.sumHead}>
        <Text style={styles.sumTitle}>Overview</Text>
        <Text style={styles.sumPeriod}>{periodLabel}</Text>
      </View>
      <View style={styles.sumRow}>
        {cells.map((c, i) => (
          <React.Fragment key={c.key}>
            {i > 0 && <View style={styles.sumRule} />}
            <Pressable onPress={c.onPress} style={({ pressed }) => [styles.sumCell, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${c.label} ${c.value ?? ''}`}>
              <View style={styles.sumTile}>
                <GradientBubble id={`sum-${c.key}`} colors={c.colors} size={40} radius={13} />
                <c.Icon c="#FFFFFF" s={19} />
              </View>
              {loading && c.value === undefined ? (
                <CrmSkeleton width={30} height={24} style={{ marginTop: 12 }} />
              ) : (
                <Text style={[styles.sumValue, c.key === 'miss' && (c.value ?? 0) > 0 && { color: red }]}>{c.value ?? 0}</Text>
              )}
              <Text style={styles.sumLabel}>{c.label}</Text>
            </Pressable>
          </React.Fragment>
        ))}
      </View>
      <Pressable onPress={onReport} style={({ pressed }) => [styles.sumFoot, pressed && styles.pressed]} accessibilityRole="button">
        <ChartGlyph c={blue} />
        <Text style={styles.sumLink}>View full report</Text>
        <ChevronRightIcon size={17} color={blue} />
      </Pressable>
    </View>
  );
}
