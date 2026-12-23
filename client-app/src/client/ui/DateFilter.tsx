import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { CloseIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { toDateStr } from '../../tasks/format';
import { DateSheet } from '../../tasks/ui/sheets';
import { formatDate } from '../format';
import { Popup } from './Popup';

/**
 * Date filter: a round calendar button (solid blue while a range is on), a removable chip with
 * the range, and a popup with three tabs: a whole month, a whole year, or a custom From / To.
 * Every choice is sent on as a plain from / to date range.
 */

export type DatePreset = 'any' | 'month' | 'year' | 'custom';
export interface DateRange {
  preset: DatePreset;
  from: string;
  to: string;
}
export const ANY_TIME: DateRange = { preset: 'any', from: '', to: '' };

/** First year offered in the Month and Year tabs. */
const FIRST_YEAR = 2022;
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type Tab = 'month' | 'year' | 'custom';
const TABS: { key: Tab; label: string }[] = [
  { key: 'month', label: 'Month' },
  { key: 'year', label: 'Year' },
  { key: 'custom', label: 'Custom' },
];

const monthRange = (y: number, m: number): DateRange => ({ preset: 'month', from: toDateStr(new Date(y, m, 1)), to: toDateStr(new Date(y, m + 1, 0)) });
const yearRange = (y: number): DateRange => ({ preset: 'year', from: `${y}-01-01`, to: `${y}-12-31` });

const shortDate = (s: string) => formatDate(s, { day: 'numeric', month: 'short' });

export function rangeLabel(r: DateRange): string {
  if (r.preset === 'any' || !r.from || !r.to) return '';
  if (r.preset === 'month') return `${MONTHS_LONG[Number(r.from.slice(5, 7)) - 1]} ${r.from.slice(0, 4)}`;
  if (r.preset === 'year') return r.from.slice(0, 4);
  return `${shortDate(r.from)} – ${shortDate(r.to)}`;
}

const BLUE = '#0B57D0';

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? '#E6E7EA' : '#1B1C1F';
  const sub = t.isDark ? '#A3A7AE' : '#5E6470';
  const faint = t.isDark ? '#6E737C' : '#9AA1AD';
  const blue = t.isDark ? '#A8C7FA' : BLUE;
  const soft = t.isDark ? t.surfaceAlt : '#F2F5FB';
  const softOn = t.isDark ? 'rgba(168,199,250,0.16)' : '#E3ECFD';
  return {
    pressed: { opacity: 0.7 },
    btn: { width: 50, height: 50, borderRadius: 25, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? t.surface : '#FFFFFF', borderWidth: 1.5, borderColor: t.isDark ? 'rgba(168,199,250,0.35)' : '#A9C4F5' },
    btnOn: { backgroundColor: blue, borderColor: blue },
    chip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, alignSelf: 'flex-start' as const, paddingLeft: 12, paddingRight: 8, height: 32, borderRadius: 16, backgroundColor: softOn },
    chipText: { fontSize: 13, fontWeight: '600' as const, color: blue },
    // tabs
    tabs: { flexDirection: 'row' as const, padding: 4, borderRadius: 22, backgroundColor: soft, marginBottom: 16 },
    tab: { flex: 1, height: 36, borderRadius: 18, alignItems: 'center' as const, justifyContent: 'center' as const },
    tabOn: { backgroundColor: t.isDark ? t.surface : '#FFFFFF', elevation: 1, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
    tabText: { fontSize: 14, fontWeight: '600' as const, color: sub },
    tabTextOn: { color: blue, fontWeight: '700' as const },
    // month tab
    yearBar: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, marginBottom: 12 },
    yearArrow: { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: soft },
    yearText: { fontSize: 17, fontWeight: '700' as const, color: ink },
    allCell: { height: 44, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: soft, borderWidth: 1.5, borderColor: 'transparent', marginBottom: 8 },
    grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, justifyContent: 'space-between' as const, rowGap: 8 },
    cell: { width: '23.5%' as const, height: 44, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: soft, borderWidth: 1.5, borderColor: 'transparent' },
    cellOn: { backgroundColor: softOn, borderColor: blue },
    cellText: { fontSize: 14, fontWeight: '600' as const, color: ink },
    cellTextOn: { color: blue, fontWeight: '700' as const },
    cellOff: { opacity: 0.35 },
    // year tab
    years: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 },
    yearCell: { width: '31.5%' as const, height: 44, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: soft, borderWidth: 1.5, borderColor: 'transparent' },
    // custom tab
    range: { flexDirection: 'row' as const, gap: 10 },
    rangeBox: { flex: 1, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, backgroundColor: soft },
    rangeLabel: { fontSize: 12, fontWeight: '600' as const, color: sub },
    rangeValue: { fontSize: 15, fontWeight: '700' as const, color: ink, marginTop: 2 },
    rangePlaceholder: { color: faint, fontWeight: '500' as const },
    // buttons
    actions: { flexDirection: 'row' as const, gap: 10, marginTop: 20 },
    ghostBtn: { flex: 1, height: 48, borderRadius: 24, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: soft },
    ghostText: { fontSize: 15, fontWeight: '600' as const, color: ink },
    primaryBtn: { flex: 1, height: 48, borderRadius: 24, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: blue },
    primaryText: { fontSize: 15, fontWeight: '700' as const, color: t.isDark ? '#0B1B3A' : '#FFFFFF' },
    off: { opacity: 0.4 },
  };
};

function CalendarGlyph({ color }: { color: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24">
      <Rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="none" stroke={color} strokeWidth={1.9} />
      <Path d="M3.5 10h17M8 3v4M16 3v4" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Circle cx="8.5" cy="14.5" r="1.1" fill={color} />
      <Circle cx="12" cy="14.5" r="1.1" fill={color} />
    </Svg>
  );
}

function Chevron({ dir, color }: { dir: 'left' | 'right'; color: string }) {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Path d={dir === 'left' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/**
 * The "Filter by date" popup. Opens on the tab of the applied filter (Month when none), with
 * the applied choice still selected. Apply sends the chosen range; Clear removes the filter.
 * With `allOption`, the Month tab also offers "All months" (no date filter), selected while
 * no filter is on. Leave it off where no filter means something else (Jobs: this month).
 */
export function DateFilterPopup({
  visible,
  value,
  onClose,
  onChange,
  allOption = false,
}: {
  visible: boolean;
  value: DateRange;
  onClose: () => void;
  onChange: (r: DateRange) => void;
  allOption?: boolean;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const ink = theme.isDark ? '#E6E7EA' : '#1B1C1F';
  const now = new Date();
  const thisYear = now.getFullYear();
  const thisMonth = now.getMonth();

  const [tab, setTab] = useState<Tab>('month');
  const [draft, setDraft] = useState<DateRange>(value);
  const [viewYear, setViewYear] = useState(thisYear);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [wasVisible, setWasVisible] = useState(false);

  // Reset the popup to the applied filter each time it opens.
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setDraft(value);
      setTab(value.preset === 'any' ? 'month' : value.preset);
      setViewYear(value.preset === 'month' || value.preset === 'year' ? Number(value.from.slice(0, 4)) : thisYear);
    }
  }

  const allPicked = allOption && draft.preset === 'any';
  const ready = (allPicked && tab === 'month') || (draft.preset === tab && !!draft.from && !!draft.to);
  const years: number[] = [];
  for (let y = thisYear; y >= FIRST_YEAR; y--) years.push(y);

  const pickedMonth = draft.preset === 'month' ? draft.from.slice(0, 7) : '';
  const pickedYear = draft.preset === 'year' ? draft.from.slice(0, 4) : '';
  const customDraft = draft.preset === 'custom' ? draft : { preset: 'custom' as const, from: '', to: '' };

  return (
    <>
      <Popup visible={visible && !picking} onClose={onClose} title="Filter by date">
        <View style={styles.tabs} accessibilityRole="tablist">
          {TABS.map((t) => {
            const on = tab === t.key;
            return (
              <Pressable key={t.key} onPress={() => setTab(t.key)} style={[styles.tab, on && styles.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                <Text style={[styles.tabText, on && styles.tabTextOn]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {tab === 'month' && (
          <>
            <View style={styles.yearBar}>
              <Pressable
                onPress={() => setViewYear((y) => y - 1)}
                disabled={viewYear <= FIRST_YEAR}
                style={({ pressed }) => [styles.yearArrow, viewYear <= FIRST_YEAR && styles.off, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="Previous year"
              >
                <Chevron dir="left" color={ink} />
              </Pressable>
              <Text style={styles.yearText}>{viewYear}</Text>
              <Pressable
                onPress={() => setViewYear((y) => y + 1)}
                disabled={viewYear >= thisYear}
                style={({ pressed }) => [styles.yearArrow, viewYear >= thisYear && styles.off, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="Next year"
              >
                <Chevron dir="right" color={ink} />
              </Pressable>
            </View>
            {allOption && (
              <Pressable
                onPress={() => setDraft(ANY_TIME)}
                style={({ pressed }) => [styles.allCell, allPicked && styles.cellOn, pressed && styles.pressed]}
                accessibilityRole="radio"
                accessibilityState={{ selected: allPicked }}
              >
                <Text style={[styles.cellText, allPicked && styles.cellTextOn]}>All months</Text>
              </Pressable>
            )}
            <View style={styles.grid}>
              {MONTHS.map((m, i) => {
                const key = `${viewYear}-${String(i + 1).padStart(2, '0')}`;
                const on = pickedMonth === key;
                const future = viewYear > thisYear || (viewYear === thisYear && i > thisMonth);
                return (
                  <Pressable
                    key={m}
                    onPress={() => setDraft(monthRange(viewYear, i))}
                    disabled={future}
                    style={({ pressed }) => [styles.cell, on && styles.cellOn, future && styles.cellOff, pressed && styles.pressed]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on, disabled: future }}
                    accessibilityLabel={`${MONTHS_LONG[i]} ${viewYear}`}
                  >
                    <Text style={[styles.cellText, on && styles.cellTextOn]}>{m}</Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}

        {tab === 'year' && (
          <View style={styles.years}>
            {years.map((y) => {
              const on = pickedYear === String(y);
              return (
                <Pressable key={y} onPress={() => setDraft(yearRange(y))} style={({ pressed }) => [styles.yearCell, on && styles.cellOn, pressed && styles.pressed]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
                  <Text style={[styles.cellText, on && styles.cellTextOn]}>{y}</Text>
                </Pressable>
              );
            })}
          </View>
        )}

        {tab === 'custom' && (
          <View style={styles.range}>
            {(['from', 'to'] as const).map((which) => (
              <Pressable key={which} onPress={() => setPicking(which)} style={({ pressed }) => [styles.rangeBox, pressed && styles.pressed]} accessibilityRole="button">
                <Text style={styles.rangeLabel}>{which === 'from' ? 'From' : 'To'}</Text>
                <Text style={[styles.rangeValue, !customDraft[which] && styles.rangePlaceholder]}>
                  {customDraft[which] ? formatDate(customDraft[which], { day: 'numeric', month: 'short', year: 'numeric' }) : 'Pick date'}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        <View style={styles.actions}>
          <Pressable
            onPress={() => {
              onChange(ANY_TIME);
              onClose();
            }}
            style={({ pressed }) => [styles.ghostBtn, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <Text style={styles.ghostText}>Clear</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              onChange(draft);
              onClose();
            }}
            disabled={!ready}
            style={({ pressed }) => [styles.primaryBtn, !ready && styles.off, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <Text style={styles.primaryText}>Apply</Text>
          </Pressable>
        </View>
      </Popup>
      <DateSheet
        visible={!!picking}
        onClose={() => setPicking(null)}
        title={picking === 'to' ? 'To date' : 'From date'}
        value={(picking && customDraft[picking]) || null}
        minDate={picking === 'to' && customDraft.from ? customDraft.from : undefined}
        onPick={(d) => {
          const next = { ...customDraft, [picking as 'from' | 'to']: d };
          if (next.from && next.to && next.from > next.to) next.to = next.from;
          setDraft(next);
          setPicking(null);
        }}
      />
    </>
  );
}

/** The round calendar button; opens the date popup. */
export function DateFilterButton({ value, onChange }: { value: DateRange; onChange: (r: DateRange) => void }) {
  const { styles, theme } = useCrmStyles(factory);
  const [open, setOpen] = useState(false);
  const on = value.preset !== 'any';
  const blue = theme.isDark ? '#A8C7FA' : BLUE;

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.btn, on && styles.btnOn, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="Filter by date"
      >
        <CalendarGlyph color={on ? (theme.isDark ? '#0B1B3A' : '#FFFFFF') : blue} />
      </Pressable>
      <DateFilterPopup visible={open} value={value} onClose={() => setOpen(false)} onChange={onChange} />
    </>
  );
}

/** The applied range as a removable chip (renders nothing for "Any time"). */
export function DateFilterChip({ value, onClear, style }: { value: DateRange; onClear: () => void; style?: object }) {
  const { styles, theme } = useCrmStyles(factory);
  const label = rangeLabel(value);
  if (!label) return null;
  return (
    <Pressable onPress={onClear} style={({ pressed }) => [styles.chip, style, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Remove date filter ${label}`}>
      <Text style={styles.chipText}>{label}</Text>
      <CloseIcon size={14} color={theme.isDark ? '#A8C7FA' : BLUE} />
    </Pressable>
  );
}
