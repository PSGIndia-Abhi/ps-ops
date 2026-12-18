import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { useAuth } from '../../auth/AuthContext';
import { markSectionSeen } from '../newItems';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { brandRefreshControl, RefreshBanner } from '../../components/BrandRefresh';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmErrorBanner, CrmSkeleton } from '../../crm/ui/CrmScreen';
import { listServiceCards, type ServiceCard } from '../api';
import { useClientPortal } from '../ClientPortalContext';
import { downloadPortalFile, saveLocalFile } from '../files';
import { plural } from '../format';
import { PhotosArt } from '../ui/IllustratedIcons';
import { OutletCircles } from '../ui/JobsDashboard';
import { ClientPage, PhotoViewer, PortalImage } from '../ui/page';

const BLUE = '#0B57D0';
const GAP = 8;
/** Small thumbnails on each card; tapping opens the full-size gallery. */
const THUMB = 56;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A chosen month: year + 0-based month, or null for "all months". */
type MonthPick = { year: number; month: number } | null;

const pad = (n: number) => String(n).padStart(2, '0');
/** First and last day of the month, as the YYYY-MM-DD the API filters on. */
function monthRange(p: MonthPick): { from?: string; to?: string } {
  if (!p) return {};
  const last = new Date(p.year, p.month + 1, 0).getDate();
  return { from: `${p.year}-${pad(p.month + 1)}-01`, to: `${p.year}-${pad(p.month + 1)}-${pad(last)}` };
}

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? '#E6E7EA' : '#1B1C1F';
  const sub = t.isDark ? '#A3A7AE' : '#5E6470';
  const faint = t.isDark ? '#6E737C' : '#9AA1AD';
  const blue = t.isDark ? '#A8C7FA' : BLUE;
  const soft = t.isDark ? 'rgba(168,199,250,0.14)' : '#E8F0FE';
  return {
    flex1: { flex: 1 },
    pressed: { opacity: 0.7 },
    top: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingHorizontal: 16, marginTop: 4 },
    search: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, height: 50, paddingHorizontal: 16, borderRadius: 25, backgroundColor: t.isDark ? t.surface : '#FFFFFF', borderWidth: 1.5, borderColor: t.isDark ? 'rgba(168,199,250,0.35)' : '#A9C4F5' },
    searchFocused: { borderColor: blue, shadowColor: BLUE, shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.14, shadowRadius: 8, elevation: 3 },
    searchInput: { flex: 1, fontSize: 15, color: ink, paddingVertical: 0 },
    calBtn: { width: 50, height: 50, borderRadius: 25, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? t.surface : '#FFFFFF', borderWidth: 1.5, borderColor: t.isDark ? 'rgba(168,199,250,0.35)' : '#A9C4F5' },
    calBtnOn: { backgroundColor: blue, borderColor: blue },
    chipRow: { flexDirection: 'row' as const, paddingHorizontal: 16, marginTop: 10 },
    chip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingLeft: 14, paddingRight: 10, height: 36, borderRadius: 18, backgroundColor: soft },
    chipText: { fontSize: 14, fontWeight: '700' as const, color: blue },
    topGap: { marginTop: 8 },
    summary: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 14, marginHorizontal: 16, marginTop: 16, padding: 14, borderRadius: 22, backgroundColor: t.isDark ? t.surfaceAlt : '#EEF3FF' },
    summaryArt: { width: 54, height: 54, borderRadius: 27, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? 'rgba(255,255,255,0.08)' : '#FFFFFF' },
    summaryValue: { fontSize: 20, fontWeight: '800' as const, color: ink },
    summarySub: { fontSize: 13, color: sub, marginTop: 1 },
    sectionHead: { flexDirection: 'row' as const, alignItems: 'baseline' as const, gap: 8, paddingHorizontal: 20, marginTop: 22, marginBottom: 10 },
    sectionTitle: { fontSize: 16, fontWeight: '700' as const, color: ink },
    sectionCount: { fontSize: 13.5, color: faint, fontWeight: '600' as const },
    card: { marginHorizontal: 16, marginBottom: 12, padding: 14, borderRadius: 22, backgroundColor: t.isDark ? t.surface : '#FFFFFF', borderWidth: 1, borderColor: t.isDark ? 'rgba(255,255,255,0.10)' : '#E6EBF3' },
    cardHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10 },
    cardTitle: { fontSize: 15.5, fontWeight: '700' as const, color: ink },
    cardSub: { fontSize: 12.5, color: sub, marginTop: 2 },
    scIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: soft },
    scTag: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: t.isDark ? 'rgba(129,201,149,0.16)' : '#E6F4EA' },
    scTagText: { fontSize: 12, fontWeight: '700' as const, color: t.isDark ? '#81C995' : '#188038' },
    scGrid: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: GAP, marginTop: 12 },
    scOpen: { marginLeft: 'auto' as const, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 2 },
    scOpenText: { fontSize: 13, fontWeight: '700' as const, color: blue },
    empty: { alignItems: 'center' as const, paddingTop: 40, paddingHorizontal: 28 },
    emptyArt: { width: 104, height: 104, borderRadius: 52, backgroundColor: t.isDark ? t.surfaceAlt : '#F2F5FB', alignItems: 'center' as const, justifyContent: 'center' as const },
    emptyTitle: { fontSize: 18, fontWeight: '700' as const, color: ink, marginTop: 16 },
    emptySub: { fontSize: 14.5, color: sub, textAlign: 'center' as const, marginTop: 6, lineHeight: 21 },
    more: { paddingVertical: 20, alignItems: 'center' as const },
    error: { paddingHorizontal: 16, marginTop: 10 },
    listPad: { paddingBottom: 32 },
    skelWrap: { paddingHorizontal: 16 },
    skelTop: { marginTop: 16 },
    skelCard: { marginTop: 14 },
    // Month picker
    overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center' as const, justifyContent: 'center' as const, padding: 20 },
    picker: { width: '100%' as const, maxWidth: 420, borderRadius: 28, padding: 22, backgroundColor: t.isDark ? t.surface : '#FFFFFF' },
    pickerHead: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
    pickerTitle: { fontSize: 19, fontWeight: '700' as const, color: ink },
    closeBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? t.surfaceAlt : '#F1F3F7' },
    yearRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, marginTop: 18, marginBottom: 12 },
    yearBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: soft },
    yearBtnOff: { opacity: 0.35 },
    yearText: { fontSize: 20, fontWeight: '800' as const, color: ink },
    monthGrid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 10 },
    monthCell: { width: '30.9%' as const, height: 48, borderRadius: 24, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? t.surfaceAlt : '#F1F4F9' },
    monthCellOn: { backgroundColor: blue },
    monthCellNow: { borderWidth: 1.5, borderColor: blue },
    monthCellOff: { opacity: 0.35 },
    monthText: { fontSize: 15, fontWeight: '600' as const, color: ink },
    monthTextOn: { color: t.isDark ? '#062E6F' : '#FFFFFF', fontWeight: '700' as const },
    allBtn: { marginTop: 18, height: 50, borderRadius: 25, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? t.surfaceAlt : '#F1F4F9' },
    allBtnText: { fontSize: 15.5, fontWeight: '700' as const, color: ink },
  };
};

function SearchGlass({ color }: { color: string }) {
  return (
    <Svg width={19} height={19} viewBox="0 0 24 24">
      <Circle cx="11" cy="11" r="6.5" fill="none" stroke={color} strokeWidth={2} />
      <Path d="M16 16l4.5 4.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

function CalendarGlyph({ color }: { color: string }) {
  return (
    <Svg width={21} height={21} viewBox="0 0 24 24">
      <Rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="none" stroke={color} strokeWidth={2} />
      <Path d="M3.5 10h17M8 3v4M16 3v4" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

/**
 * Service cards: the monthly card each outlet signed for the BestServe technician, shown once
 * BestServe approved it. All months by default; the calendar button narrows it to one month.
 * (Visit before / after photos stay on each job's page.)
 */
export function ClientPhotosScreen() {
  const { styles, theme } = useCrmStyles(factory);
  const { outlets, outletId, setOutletId } = useClientPortal();
  const { user, session } = useAuth();
  const seenScope = String(user?.id ?? session?.userId ?? '');

  // Opening the page clears its "new" badge on Home.
  useEffect(() => {
    markSectionSeen(seenScope, 'photos');
  }, [seenScope]);
  const blue = theme.isDark ? '#A8C7FA' : BLUE;

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [focused, setFocused] = useState(false);
  const [month, setMonth] = useState<MonthPick>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cards, setCards] = useState<ServiceCard[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  // The card whose photos are open full screen, and which photo is showing.
  const [viewer, setViewer] = useState<{ card: ServiceCard; index: number } | null>(null);
  const openPhoto = viewer ? viewer.card.photos[viewer.index] : null;

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const range = monthRange(month);
  const filterKey = `${search}|${outletId}|${range.from}|${reloadKey}`;
  const lastKey = useRef(filterKey);
  if (lastKey.current !== filterKey) {
    lastKey.current = filterKey;
    if (page !== 1) setPage(1);
  }

  useEffect(() => {
    let alive = true;
    setLoading(true);
    listServiceCards({ page, siteId: outletId || undefined, search, from: range.from, to: range.to })
      .then((body) => {
        if (!alive) return;
        setCards((prev) => (page === 1 ? body.cards : [...prev, ...body.cards]));
        setTotal(body.total);
        setError(null);
      })
      .catch((err: Error) => alive && setError(err.message || 'Could not load the service cards'))
      .finally(() => {
        if (!alive) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, page]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setReloadKey((n) => n + 1);
  }, []);

  /** Saves the open photo to Downloads / BestServe. */
  const downloadOpen = async () => {
    if (!viewer || !openPhoto) return false;
    try {
      const name = openPhoto.file_name || `service-card-${viewer.card.month}-${viewer.index + 1}.jpg`;
      const local = await downloadPortalFile(openPhoto.path, name);
      await saveLocalFile(local, openPhoto.file_type || 'image/jpeg');
      return true;
    } catch {
      return false;
    }
  };

  const firstLoad = loading && page === 1 && cards.length === 0;
  const canLoadMore = !loading && cards.length < total;
  const nothing = !firstLoad && !error && cards.length === 0;
  const filtered = !!search || !!month;
  const shownPhotos = cards.reduce((n, c) => n + c.photos.length, 0);
  const monthLabel = month ? `${MONTH_NAMES[month.month]} ${month.year}` : null;

  const header = (
    <View>
      <OutletCircles outlets={outlets} value={outletId} onChange={setOutletId} />
      <View style={[styles.top, outlets.length > 1 && styles.topGap]}>
        <View style={[styles.search, focused && styles.searchFocused]}>
          <SearchGlass color={focused ? blue : theme.textMuted} />
          <TextInput
            value={searchInput}
            onChangeText={setSearchInput}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="Search outlet or city"
            placeholderTextColor={theme.textMuted}
            style={styles.searchInput}
            returnKeyType="search"
          />
          {!!searchInput && (
            <Pressable onPress={() => setSearchInput('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
              <CloseIcon size={16} color={theme.textMuted} />
            </Pressable>
          )}
        </View>
        <Pressable
          onPress={() => setPickerOpen(true)}
          style={({ pressed }) => [styles.calBtn, !!month && styles.calBtnOn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Filter by month"
        >
          <CalendarGlyph color={month ? (theme.isDark ? '#062E6F' : '#FFFFFF') : blue} />
        </Pressable>
      </View>
      {monthLabel && (
        <View style={styles.chipRow}>
          <Pressable onPress={() => setMonth(null)} style={({ pressed }) => [styles.chip, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Show all months">
            <Text style={styles.chipText}>{monthLabel}</Text>
            <CloseIcon size={15} color={blue} />
          </Pressable>
        </View>
      )}
      {!!error && (
        <View style={styles.error}>
          <CrmErrorBanner message={error} onRetry={() => setReloadKey((n) => n + 1)} />
        </View>
      )}

      {!firstLoad && !nothing && (
        <View style={styles.summary}>
          <View style={styles.summaryArt}>
            <PhotosArt size={38} />
          </View>
          <View style={styles.flex1}>
            <Text style={styles.summaryValue}>{plural(total, 'service card')}</Text>
            <Text style={styles.summarySub}>
              {monthLabel ? `${monthLabel} · ` : 'All months · '}{plural(shownPhotos, 'photo')}
            </Text>
          </View>
        </View>
      )}
      {cards.length > 0 && (
        <View style={styles.sectionHead}>
          <Text style={styles.sectionTitle}>Signed monthly cards</Text>
          <Text style={styles.sectionCount}>{total}</Text>
        </View>
      )}
    </View>
  );

  const renderCard = ({ item: c }: { item: ServiceCard }) => (
    <Pressable
      onPress={() => c.photos.length > 0 && setViewer({ card: c, index: 0 })}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Open ${c.label} service card photos`}
    >
      <View style={styles.cardHead}>
        <View style={styles.scIcon}>
          <PhotosArt size={26} />
        </View>
        <View style={styles.flex1}>
          <Text style={styles.cardTitle} numberOfLines={1}>{c.label}</Text>
          <Text style={styles.cardSub} numberOfLines={1}>
            {[c.site_name, c.city].filter(Boolean).join(', ') || 'Outlet'} · {plural(c.photos.length, 'photo')}
          </Text>
        </View>
        <View style={styles.scTag}>
          <Text style={styles.scTagText}>Signed</Text>
        </View>
      </View>
      <View style={styles.scGrid}>
        {c.photos.map((p, i) => (
          <PortalImage
            key={p.id}
            path={p.path}
            size={THUMB}
            radius={12}
            onPress={() => setViewer({ card: c, index: i })}
          />
        ))}
        {c.photos.length > 0 && (
          <View style={styles.scOpen}>
            <Text style={styles.scOpenText}>View</Text>
            <ChevronRightIcon size={16} color={blue} />
          </View>
        )}
      </View>
    </Pressable>
  );

  return (
    <ClientPage title="Service cards" back>
      <FlatList
        data={firstLoad ? [] : cards}
        keyExtractor={(c) => c.id}
        renderItem={renderCard}
        ListHeaderComponent={
          <>
            <RefreshBanner refreshing={refreshing} />
            {header}
          </>
        }
        contentContainerStyle={styles.listPad}
        keyboardShouldPersistTaps="handled"
        onEndReachedThreshold={0.4}
        onEndReached={() => canLoadMore && setPage((p) => p + 1)}
        refreshControl={brandRefreshControl(refreshing, onRefresh)}
        ListEmptyComponent={
          firstLoad ? (
            <View style={styles.skelWrap}>
              <CrmSkeleton height={82} radius={22} style={styles.skelTop} />
              <CrmSkeleton height={180} radius={22} style={styles.skelCard} />
              <CrmSkeleton height={180} radius={22} style={styles.skelCard} />
            </View>
          ) : nothing ? (
            <View style={styles.empty}>
              <View style={styles.emptyArt}>
                <PhotosArt size={64} />
              </View>
              <Text style={styles.emptyTitle}>{filtered ? 'No service cards found' : 'No service cards yet'}</Text>
              <Text style={styles.emptySub}>
                {month
                  ? `No signed card for ${monthLabel}. Try another month.`
                  : search
                    ? 'Try another search.'
                    : 'The monthly service card your outlet signs will appear here once it is approved.'}
              </Text>
            </View>
          ) : undefined
        }
        ListFooterComponent={loading && page > 1 ? <View style={styles.more}><ActivityIndicator color={blue} /></View> : undefined}
      />
      <MonthPicker
        visible={pickerOpen}
        value={month}
        onPick={(p) => {
          setMonth(p);
          setPickerOpen(false);
        }}
        onClose={() => setPickerOpen(false)}
        styles={styles}
        blue={blue}
        textColor={theme.textPrimary}
      />
      <PhotoViewer
        path={openPhoto?.path ?? null}
        onClose={() => setViewer(null)}
        onDownload={downloadOpen}
        counter={viewer && viewer.card.photos.length > 1 ? `${viewer.index + 1} / ${viewer.card.photos.length}` : undefined}
        onPrev={viewer && viewer.index > 0 ? () => setViewer({ ...viewer, index: viewer.index - 1 }) : undefined}
        onNext={viewer && viewer.index < viewer.card.photos.length - 1 ? () => setViewer({ ...viewer, index: viewer.index + 1 }) : undefined}
      />
    </ClientPage>
  );
}

/** Choose a year with the arrows, then a month; "All months" clears it. Future months can't be picked. */
function MonthPicker({
  visible, value, onPick, onClose, styles, blue, textColor,
}: {
  visible: boolean;
  value: MonthPick;
  onPick: (p: MonthPick) => void;
  onClose: () => void;
  styles: ReturnType<typeof factory>;
  blue: string;
  textColor: string;
}) {
  const now = new Date();
  const thisYear = now.getFullYear();
  const [year, setYear] = useState(value?.year ?? thisYear);

  useEffect(() => {
    if (visible) setYear(value?.year ?? thisYear);
  }, [visible, value, thisYear]);

  const atLatest = year >= thisYear;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable style={styles.picker} onPress={(e) => e.stopPropagation()}>
          <View style={styles.pickerHead}>
            <Text style={styles.pickerTitle}>Choose month</Text>
            <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={6} accessibilityRole="button" accessibilityLabel="Close">
              <CloseIcon size={18} color={textColor} />
            </Pressable>
          </View>

          <View style={styles.yearRow}>
            <Pressable onPress={() => setYear((y) => y - 1)} style={({ pressed }) => [styles.yearBtn, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Previous year">
              <ChevronLeftIcon size={20} color={blue} />
            </Pressable>
            <Text style={styles.yearText}>{year}</Text>
            <Pressable
              onPress={() => !atLatest && setYear((y) => y + 1)}
              disabled={atLatest}
              style={({ pressed }) => [styles.yearBtn, atLatest && styles.yearBtnOff, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Next year"
            >
              <ChevronRightIcon size={20} color={blue} />
            </Pressable>
          </View>

          <View style={styles.monthGrid}>
            {MONTHS.map((m, i) => {
              const on = value?.year === year && value.month === i;
              const isNow = year === thisYear && i === now.getMonth();
              const future = year > thisYear || (year === thisYear && i > now.getMonth());
              return (
                <Pressable
                  key={m}
                  disabled={future}
                  onPress={() => onPick({ year, month: i })}
                  style={({ pressed }) => [
                    styles.monthCell,
                    isNow && !on && styles.monthCellNow,
                    on && styles.monthCellOn,
                    future && styles.monthCellOff,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on, disabled: future }}
                  accessibilityLabel={`${MONTH_NAMES[i]} ${year}`}
                >
                  <Text style={[styles.monthText, on && styles.monthTextOn]}>{m}</Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable onPress={() => onPick(null)} style={({ pressed }) => [styles.allBtn, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.allBtnText}>All months</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
