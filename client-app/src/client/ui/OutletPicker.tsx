import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { ChevronRightIcon, CloseIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { Sheet } from '../../tasks/ui/sheets';
import { spacing, typography } from '../../theme';
import type { ClientOutlet } from '../api';
import { ALL_GRADIENT, GradientBubble, outletGradient, outletInitials } from './outletArt';

const BLUE = '#0B57D0';

const factory = (t: CrmTheme) => {
  const blue = t.isDark ? '#A8C7FA' : BLUE;
  return {
    searchBox: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: 10,
      height: 50,
      paddingHorizontal: 16,
      borderRadius: 25,
      marginBottom: 10,
      backgroundColor: t.isDark ? t.surface : '#FFFFFF',
      borderWidth: 1.5,
      borderColor: t.isDark ? 'rgba(168,199,250,0.35)' : '#A9C4F5',
    },
    search: { flex: 1, ...typography.body, color: t.textPrimary, paddingVertical: 0 },
    noMatch: { ...typography.body, color: t.textMuted, textAlign: 'center' as const, paddingVertical: spacing.lg },
    row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 14, paddingVertical: 10, paddingHorizontal: 10, borderRadius: 18, marginVertical: 1 },
    rowOn: { backgroundColor: t.isDark ? 'rgba(168,199,250,0.14)' : '#EEF3FE' },
    bubble: { width: 44, height: 44, borderRadius: 22, alignItems: 'center' as const, justifyContent: 'center' as const, overflow: 'hidden' as const },
    bubbleText: { position: 'absolute' as const, color: '#FFFFFF', fontSize: 15, fontWeight: '800' as const, letterSpacing: 0.3 },
    rowText: { flex: 1 },
    rowTitle: { fontSize: 16, fontWeight: '600' as const, color: t.textPrimary },
    rowTitleOn: { color: blue, fontWeight: '700' as const },
    rowSub: { fontSize: 13, color: t.textMuted, marginTop: 1 },
    tick: { width: 24, height: 24, borderRadius: 12, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: blue },
    pressed: { opacity: 0.7 },
    list: { maxHeight: 440 },
    picker: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: 12,
      paddingVertical: 9,
      paddingLeft: 9,
      paddingRight: 14,
      borderRadius: 22,
      backgroundColor: t.isDark ? t.surface : '#FFFFFF',
      borderWidth: 1.5,
      borderColor: t.isDark ? 'rgba(168,199,250,0.35)' : '#A9C4F5',
    },
    change: { fontSize: 14, fontWeight: '700' as const, color: blue },
  };
};

function SearchGlyph({ color }: { color: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24">
      <Circle cx={11} cy={11} r={6.5} stroke={color} strokeWidth={2.2} fill="none" />
      <Path d="M16 16l4 4" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
    </Svg>
  );
}

function GridGlyph() {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24">
      <Rect x="4" y="4" width="7" height="7" rx="2" fill="#FFFFFF" />
      <Rect x="13" y="4" width="7" height="7" rx="2" fill="#FFFFFF" opacity={0.75} />
      <Rect x="4" y="13" width="7" height="7" rx="2" fill="#FFFFFF" opacity={0.75} />
      <Rect x="13" y="13" width="7" height="7" rx="2" fill="#FFFFFF" />
    </Svg>
  );
}

function TickGlyph({ color }: { color: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 24 24">
      <Path d="M5 12.5l4.5 4.5L19 7.5" stroke={color} strokeWidth={3.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

type Row = { kind: 'all'; key: string } | { kind: 'outlet'; key: string; outlet: ClientOutlet };

/** Popup listing "All outlets" and each outlet (A-Z), with a search box (name, area, city, address). */
export function OutletSheet({
  visible,
  onClose,
  outlets,
  value,
  onChange,
  allowAll = true,
}: {
  visible: boolean;
  onClose: () => void;
  outlets: ClientOutlet[];
  value: string;
  onChange: (id: string) => void;
  /** Offer "All outlets" (filters); off when one outlet must be picked (a complaint, a request). */
  allowAll?: boolean;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const [query, setQuery] = useState('');
  const blue = theme.isDark ? '#A8C7FA' : BLUE;
  // Matching outlets A-Z; "All outlets" first when offered (and not searching).
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = outlets
      .filter((o) => !q || [o.name, o.address, o.city, o.state, o.id].some((v) => v && String(v).toLowerCase().includes(q)))
      .sort((x, y) => String(x.name || '').localeCompare(String(y.name || '')));
    const out: Row[] = allowAll && !q ? [{ kind: 'all', key: 'all' }] : [];
    list.forEach((o) => out.push({ kind: 'outlet', key: o.id, outlet: o }));
    return { out, matches: list.length };
  }, [outlets, query, allowAll]);
  const pick = (id: string) => {
    onChange(id);
    onClose();
    setQuery('');
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={allowAll ? 'Choose outlet' : 'Which outlet?'}>
      <View style={styles.searchBox}>
        <SearchGlyph color={blue} />
        <TextInput value={query} onChangeText={setQuery} placeholder="Search outlet or city" placeholderTextColor={theme.textMuted} style={styles.search} accessibilityLabel="Search outlets" />
        {!!query && (
          <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search">
            <CloseIcon size={16} color={theme.textMuted} />
          </Pressable>
        )}
      </View>
      <FlatList
        style={styles.list}
        data={rows.out}
        keyExtractor={(r) => r.key}
        keyboardShouldPersistTaps="handled"
        // The popup body is itself a ScrollView: without this Android won't scroll a long outlet list.
        nestedScrollEnabled
        ListFooterComponent={rows.matches === 0 && !!query ? <Text style={styles.noMatch}>No outlet matches "{query}"</Text> : undefined}
        renderItem={({ item }) => {
          const all = item.kind === 'all';
          const o = item.kind === 'outlet' ? item.outlet : null;
          const id = o ? o.id : '';
          const name = all ? 'All outlets' : o?.name || o?.id || '';
          const sub = all ? `${outlets.length} outlets` : o?.city || o?.state || '';
          const on = id === value;
          return (
            <Pressable onPress={() => pick(id)} style={({ pressed }) => [styles.row, on && styles.rowOn, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ selected: on }}>
              <View style={styles.bubble}>
                <GradientBubble id={`sheet-${id || 'all'}`} colors={all ? ALL_GRADIENT : outletGradient(outlets, id)} size={44} />
                {all ? <GridGlyph /> : <Text style={styles.bubbleText}>{outletInitials(name)}</Text>}
              </View>
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, on && styles.rowTitleOn]} numberOfLines={1}>
                  {name}
                </Text>
                {!!sub && (
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {sub}
                  </Text>
                )}
              </View>
              {on && (
                <View style={styles.tick}>
                  <TickGlyph color={theme.isDark ? '#0B1B3A' : '#FFFFFF'} />
                </View>
              )}
            </Pressable>
          );
        }}
      />
    </Sheet>
  );
}

/**
 * Outlet filter pill + its sheet. "" = all outlets. Hidden when the login has
 * one outlet (an outlet user) - there is nothing to choose.
 */
export function OutletPicker({ outlets, value, onChange, style }: { outlets: ClientOutlet[]; value: string; onChange: (id: string) => void; style?: object }) {
  const { styles, theme } = useCrmStyles(factory);
  const [open, setOpen] = useState(false);
  if (outlets.length <= 1) return null;
  const selected = outlets.find((o) => o.id === value);
  const name = selected ? selected.name || selected.id : 'All outlets';
  const sub = selected ? selected.city || selected.state || '' : `${outlets.length} outlets`;
  const blue = theme.isDark ? '#A8C7FA' : BLUE;
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={({ pressed }) => [styles.picker, style, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Outlet: ${name}. Change`}>
        <View style={styles.bubble}>
          <GradientBubble id={`pick-${selected?.id || 'all'}`} colors={selected ? outletGradient(outlets, selected.id) : ALL_GRADIENT} size={44} />
          {selected ? <Text style={styles.bubbleText}>{outletInitials(name)}</Text> : <GridGlyph />}
        </View>
        <View style={styles.rowText}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {name}
          </Text>
          {!!sub && (
            <Text style={styles.rowSub} numberOfLines={1}>
              {sub}
            </Text>
          )}
        </View>
        <Text style={styles.change}>Change</Text>
        <ChevronRightIcon size={16} color={blue} />
      </Pressable>
      <OutletSheet visible={open} onClose={() => setOpen(false)} outlets={outlets} value={value} onChange={onChange} />
    </>
  );
}
