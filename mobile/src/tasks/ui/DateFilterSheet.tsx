import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { CalendarIcon, ChevronRightIcon, ClockIcon, SunIcon } from '../../components/icons';
import { softTint, useCrmStyles, type CrmTheme } from '../../crm/theme';
import { radii, spacing } from '../../theme';
import { fmtDateShort } from '../format';
import { Sheet } from './sheets';
import { RepeatIcon, SunsetIcon } from './taskIcons';

/** A due-date range ('YYYY-MM-DD', both ends included). */
export type DateRange = { key: string; from: string; to: string; label: string };
export type DatePreset = { key: string; label: string; make: () => DateRange };

type IconComp = React.ComponentType<{ size?: number; color?: string }>;
/** Each quick pick's icon and colour. */
const LOOK: Record<string, { Icon: IconComp; color: string }> = {
  today: { Icon: SunIcon, color: '#D97706' },
  tomorrow: { Icon: SunsetIcon as IconComp, color: '#EA580C' },
  week: { Icon: CalendarIcon, color: '#2563EB' },
  next7: { Icon: ClockIcon, color: '#0891B2' },
  month: { Icon: CalendarIcon, color: '#7C3AED' },
  last30: { Icon: RepeatIcon as IconComp, color: '#475569' },
  lastweek: { Icon: RepeatIcon as IconComp, color: '#0D9488' },
  lastmonth: { Icon: RepeatIcon as IconComp, color: '#DB2777' },
};

const factory = (t: CrmTheme) => ({
  head: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, marginBottom: spacing.md },
  headIcon: { width: 42, height: 42, borderRadius: 13, backgroundColor: t.primarySoftBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  headText: { flex: 1 },
  title: { fontSize: 18, lineHeight: 23, fontWeight: '800' as const, color: t.textPrimary },
  sub: { fontSize: 12.5, color: t.textMuted, marginTop: 1 },
  clear: { paddingHorizontal: 12, height: 32, borderRadius: radii.pill, borderWidth: 1, borderColor: t.border, alignItems: 'center' as const, justifyContent: 'center' as const },
  clearText: { fontSize: 12.5, fontWeight: '700' as const, color: t.textSecondary },
  grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, justifyContent: 'space-between' as const, rowGap: 10 },
  tile: { width: '48.5%' as const, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, padding: 12, borderRadius: 16, borderWidth: 1.5, borderColor: t.border, backgroundColor: t.surface },
  tileOn: { borderColor: t.primary, backgroundColor: t.primary },
  tileIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center' as const, justifyContent: 'center' as const },
  tileIconOn: { backgroundColor: 'rgba(255,255,255,0.2)' },
  tileText: { flex: 1, minWidth: 0 },
  tileLabel: { fontSize: 14, fontWeight: '700' as const, color: t.textPrimary },
  tileDate: { fontSize: 11.5, color: t.textMuted, marginTop: 1 },
  onText: { color: '#FFFFFF' },
  onSub: { color: 'rgba(255,255,255,0.85)' },
  or: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, marginVertical: 14 },
  orLine: { flex: 1, height: 1, backgroundColor: t.border },
  orText: { fontSize: 11, fontWeight: '700' as const, letterSpacing: 0.8, color: t.textMuted },
  pick: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, padding: 12, borderRadius: 16, borderWidth: 1.5, borderColor: t.border, backgroundColor: t.surface },
  pressed: { opacity: 0.85 },
});

/**
 * "Due date" filter: six quick picks in a grid (each with its own icon and its dates), and a row to
 * pick one specific day. The picked range is highlighted; Clear goes back to any date.
 */
export function DateFilterSheet({
  visible,
  onClose,
  presets,
  value,
  onChange,
  onPickDay,
  title = 'Due date',
  subtitle = 'Show tasks due in a period',
  activePrefix = 'Showing tasks due',
}: {
  visible: boolean;
  onClose: () => void;
  presets: DatePreset[];
  value: DateRange | null;
  onChange: (r: DateRange | null) => void;
  /** Opens the calendar to pick one day. */
  onPickDay: () => void;
  title?: string;
  subtitle?: string;
  /** Before the picked range's label, e.g. "Showing tasks due" + "this week". */
  activePrefix?: string;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const span = (r: DateRange) => (r.from === r.to ? fmtDateShort(r.from) : `${fmtDateShort(r.from).replace(/,?\s*\d{4}$/, '')} - ${fmtDateShort(r.to).replace(/,?\s*\d{4}$/, '')}`);
  const dayOn = value?.key === 'day';
  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={styles.head}>
        <View style={styles.headIcon}>
          <CalendarIcon size={20} color={theme.primary} />
        </View>
        <View style={styles.headText}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.sub}>{value ? `${activePrefix} ${value.label}` : subtitle}</Text>
        </View>
        {!!value && (
          <Pressable
            onPress={() => {
              onChange(null);
              onClose();
            }}
            accessibilityRole="button"
            hitSlop={6}
            style={({ pressed }) => [styles.clear, pressed && styles.pressed]}
          >
            <Text style={styles.clearText}>Clear</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.grid}>
        {presets.map((p) => {
          const r = p.make();
          const on = value?.key === p.key;
          const look = LOOK[p.key] ?? LOOK.week;
          return (
            <Pressable
              key={p.key}
              onPress={() => {
                onChange(on ? null : r);
                onClose();
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${p.label}, ${span(r)}`}
              style={({ pressed }) => [styles.tile, on && styles.tileOn, pressed && styles.pressed]}
            >
              <View style={[styles.tileIcon, on ? styles.tileIconOn : { backgroundColor: softTint(theme, look.color, `${look.color}17`) }]}>
                <look.Icon size={18} color={on ? '#FFFFFF' : look.color} />
              </View>
              <View style={styles.tileText}>
                <Text style={[styles.tileLabel, on && styles.onText]} numberOfLines={1}>
                  {p.label}
                </Text>
                <Text style={[styles.tileDate, on && styles.onSub]} numberOfLines={1}>
                  {span(r)}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.or}>
        <View style={styles.orLine} />
        <Text style={styles.orText}>OR</Text>
        <View style={styles.orLine} />
      </View>

      <Pressable onPress={onPickDay} accessibilityRole="button" style={({ pressed }) => [styles.pick, dayOn && styles.tileOn, pressed && styles.pressed]}>
        <View style={[styles.tileIcon, dayOn ? styles.tileIconOn : { backgroundColor: softTint(theme, '#7C3AED', '#7C3AED17') }]}>
          <CalendarIcon size={18} color={dayOn ? '#FFFFFF' : '#7C3AED'} />
        </View>
        <View style={styles.tileText}>
          <Text style={[styles.tileLabel, dayOn && styles.onText]}>Pick a specific day</Text>
          <Text style={[styles.tileDate, dayOn && styles.onSub]}>{dayOn && value ? fmtDateShort(value.from) : 'Choose any date on the calendar'}</Text>
        </View>
        <ChevronRightIcon size={16} color={dayOn ? '#FFFFFF' : theme.textMuted} />
      </Pressable>
    </Sheet>
  );
}
