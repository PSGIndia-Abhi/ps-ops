import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../auth/AuthContext';
import { useRawRole } from '../../auth/role';
import { ChevronRightIcon, PlusIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { brandRefreshControl, RefreshOverlay } from '../../components/BrandRefresh';
import { Bone, SkeletonGroup } from '../../components/Shimmer';
import { CrmErrorBanner } from '../../crm/ui/CrmScreen';
import { useAppSwitch } from '../../navigation/AppSwitchContext';
import { SwitchCountBadge } from '../../navigation/SwitchCountBadge';
import { spacing, typography } from '../../theme';
import { TaskBrandMark } from '../../tasks/ui/TaskBrandMark';
import { SwapIcon } from '../../tasks/ui/taskIcons';
import { showRole } from '../../utils/roleDisplay';
import { getDashboard } from '../api';
import { initials, inrShort } from '../format';
import { IllusCalendar, IllusDraft, IllusReview, IllusRupee, IllusTender, IllusTrophy, StageIllus } from '../illustrations';
import type { TenderStackParamList } from '../navigation';
import { useTenderAccess } from '../TenderAccessContext';
import type { TenderDashboard, TenderStage } from '../types';
import { EmptyIllus, NAVBAR_SPACE, NAVY, RED, SectionHeader, SoftWash, STAGE_TINT, TenderCard, TenderCardSkeleton, useStageLabel } from '../ui';

/** The stages a live tender passes through, in order (the pipeline). */
const PIPELINE: TenderStage[] = ['WITH_PA', 'PREPARING', 'SUBMITTED', 'IN_REVIEW'];

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? t.textPrimary : NAVY;
  const card = {
    backgroundColor: t.surface,
    borderRadius: 28,
    borderWidth: t.isDark ? 1 : 0,
    borderColor: t.border,
    shadowColor: NAVY,
    shadowOpacity: t.isDark ? 0 : 0.08,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 10 },
    elevation: 4,
  };
  return {
    screen: { flex: 1, backgroundColor: t.background },
    flex: { flex: 1 },
    content: { paddingHorizontal: spacing.md, paddingBottom: NAVBAR_SPACE },
    top: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginBottom: spacing.lg },
    logo: { width: 50, height: 50, borderRadius: 17, backgroundColor: '#FFFFFF', alignItems: 'center' as const, justifyContent: 'center' as const, elevation: 3, shadowColor: NAVY, shadowOpacity: 0.1, shadowRadius: 8 },
    name: { ...typography.title, fontSize: 20, lineHeight: 25, color: ink },
    role: { ...typography.overline, fontSize: 10, color: RED, marginTop: 2 },
    me: { width: 48, height: 48, borderRadius: 24, backgroundColor: NAVY, alignItems: 'center' as const, justifyContent: 'center' as const },
    meText: { ...typography.bodyMedium, fontWeight: '800' as const, color: '#FFFFFF' },
    swap: { position: 'absolute' as const, right: -3, bottom: -3, width: 20, height: 20, borderRadius: 10, backgroundColor: '#FFFFFF', alignItems: 'center' as const, justifyContent: 'center' as const, borderWidth: 1, borderColor: '#E2E7F3' },
    pressed: { opacity: 0.85, transform: [{ scale: 0.985 }] },
    hero: { ...card, padding: spacing.lg },
    heroTop: { flexDirection: 'row' as const, alignItems: 'center' as const },
    overline: { ...typography.overline, fontSize: 10, color: t.textMuted },
    big: { fontSize: 44, lineHeight: 50, fontWeight: '800' as const, color: ink, marginTop: 2 },
    bigUnit: { ...typography.bodyMedium, color: t.textSecondary },
    heroSub: { ...typography.caption, color: t.textSecondary, marginTop: 4 },
    divider: { height: 1, backgroundColor: t.border, marginVertical: spacing.md },
    stats: { flexDirection: 'row' as const },
    stat: { flex: 1, alignItems: 'center' as const, gap: 3, minHeight: 48 },
    statWell: { width: 56, height: 56, borderRadius: 28, alignItems: 'center' as const, justifyContent: 'center' as const },
    statValue: { ...typography.subtitle, fontSize: 19, color: ink },
    statLabel: { ...typography.caption, fontSize: 11, color: t.textMuted },
    pastel: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, borderRadius: 24, padding: spacing.md, marginTop: spacing.md, minHeight: 84 },
    pastelTitle: { ...typography.bodyMedium, fontSize: 16, fontWeight: '800' as const },
    pastelSub: { ...typography.caption, marginTop: 2 },
    addPill: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, backgroundColor: RED, borderRadius: 999, paddingHorizontal: 14, minHeight: 40 },
    addPillText: { ...typography.captionMedium, color: '#FFFFFF', fontWeight: '800' as const },
    card: { ...card, padding: spacing.md },
    // Pipeline: a 2x2 grid of soft-coloured stage tiles.
    tiles: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: spacing.sm },
    // Compact: picture on the left, count and stage name beside it.
    tile: { width: '48.4%' as const, flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, borderRadius: 20, paddingVertical: spacing.sm, paddingHorizontal: spacing.sm, minHeight: 72 },
    tileArt: { width: 46, height: 46, borderRadius: 15, backgroundColor: 'rgba(255,255,255,0.8)', alignItems: 'center' as const, justifyContent: 'center' as const },
    tileText: { flex: 1, minWidth: 0 },
    tileCount: { fontSize: 22, lineHeight: 26, fontWeight: '800' as const, color: NAVY },
    tileLabel: { ...typography.caption, fontSize: 12.5, fontWeight: '700' as const },
    list: { gap: spacing.sm },
    duo: { flexDirection: 'row' as const, gap: spacing.sm },
    duoCard: { flex: 1, borderRadius: 24, padding: spacing.md, gap: 2 },
    duoValue: { fontSize: 24, lineHeight: 30, fontWeight: '800' as const, color: NAVY, marginTop: spacing.xs },
    duoLabel: { ...typography.caption, color: '#4B5563' },
    actRow: { flexDirection: 'row' as const, gap: spacing.sm, alignItems: 'center' as const, paddingVertical: spacing.xs, minHeight: 60 },
    actTitle: { ...typography.bodyMedium, color: ink },
    actText: { ...typography.caption, color: t.textSecondary, marginTop: 1 },
    actTime: { ...typography.caption, fontSize: 11, color: t.textMuted },
    heroSkel: { gap: 10, marginTop: 8 },
    statsSkel: { flex: 1, flexDirection: 'row' as const },
    tileSkel: { backgroundColor: t.surface, borderWidth: 1, borderColor: t.border },
    tileSkelRow: { flex: 1, flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
    tileSkelGap: { marginTop: 8 },
    sep: { height: 1, backgroundColor: t.border, marginLeft: 52 },
  };
};

/**
 * Tender Home. MD and PA see the whole company: the live pipeline, what closes soon, the win record
 * and what just happened. The tender person sees the tenders they entered and a quick way to add one.
 */
export function TenderHomeScreen() {
  const { styles } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NavigationProp<TenderStackParamList>>();
  const { user } = useAuth();
  const rawRole = useRawRole();
  const { canSwitch, openSwitcher } = useAppSwitch();
  const { access } = useTenderAccess();
  const label = useStageLabel();
  const [data, setData] = useState<TenderDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await getDashboard());
    } catch (err) {
      setError((err as Error).message || 'Could not load tenders.');
    } finally {
      setRefreshing(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const openProfile = () => (navigation as unknown as NavigationProp<{ Profile: undefined }>).navigate('Profile');
  const openList = (stage?: string) => navigation.navigate('TenderTabs', { screen: 'Tenders', params: { stage, at: Date.now() } });
  const openResults = () => navigation.navigate('TenderTabs', { screen: 'Results' });
  const openTender = (id: string) => navigation.navigate('TenderDetail', { tenderId: id });
  const viewAll = !!access?.canViewAll;
  const name = user?.name ?? '';
  const live = data ? data.active + (viewAll ? 0 : data.drafts) : 0;

  const stat = (art: React.ReactNode, tint: string, value: number, label: string, onPress: () => void) => (
    <Pressable key={label} onPress={onPress} style={({ pressed }) => [styles.stat, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${label}, ${value}`}>
      <View style={[styles.statWell, { backgroundColor: tint }]}>{art}</View>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );

  return (
    <View style={styles.screen}>
      <SoftWash height={340} />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.md }]}
        showsVerticalScrollIndicator={false}
        refreshControl={brandRefreshControl(refreshing, () => {
          setRefreshing(true);
          load();
        })}
      >
        <View style={styles.top}>
          <View style={styles.logo}>
            <TaskBrandMark size={40} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.name} numberOfLines={1}>
              {name}
            </Text>
            {!!rawRole && <Text style={styles.role}>{showRole(rawRole).toUpperCase()}</Text>}
          </View>
          <Pressable
            onPress={canSwitch ? () => openSwitcher(openProfile) : openProfile}
            style={({ pressed }) => [styles.me, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={canSwitch ? 'Switch app' : 'Profile'}
          >
            <Text style={styles.meText}>{initials(name)}</Text>
            <SwitchCountBadge />
            {canSwitch && (
              <View style={styles.swap}>
                <SwapIcon size={11} color={NAVY} />
              </View>
            )}
          </Pressable>
        </View>

        <CrmErrorBanner message={error} onRetry={load} />

        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={styles.flex}>
              <Text style={styles.overline}>{viewAll ? 'TENDERS · WHOLE COMPANY' : 'MY TENDERS'}</Text>
              {data ? (
                <>
                  <Text style={styles.big}>
                    {live} <Text style={styles.bigUnit}>live</Text>
                  </Text>
                  <Text style={styles.heroSub}>
                    {data.won} won · {data.lost} lost{data.winRate !== null ? ` · ${data.winRate}% win rate` : ''}
                  </Text>
                </>
              ) : (
                <SkeletonGroup style={styles.heroSkel}>
                  <Bone width={96} height={40} radius={10} />
                  <Bone width={160} height={12} />
                </SkeletonGroup>
              )}
            </View>
            <IllusTender size={104} />
          </View>
          <View style={styles.divider} />
          <View style={styles.stats}>
            {data ? (
              <>
                {stat(<IllusTender size={42} />, STAGE_TINT.WITH_PA.bg, data.active, 'Active', () => openList('ACTIVE'))}
                {stat(<IllusCalendar size={42} />, STAGE_TINT.LOST.bg, data.dueThisWeek, 'Due 7 days', () => openList('ACTIVE'))}
                {stat(<IllusReview size={42} />, STAGE_TINT.SUBMITTED.bg, data.inReview, 'In review', () => openList('IN_REVIEW'))}
                {stat(<IllusTrophy size={42} />, STAGE_TINT.WON.bg, data.won, 'Won', openResults)}
              </>
            ) : (
              <SkeletonGroup style={styles.statsSkel}>
                {[0, 1, 2, 3].map((i) => (
                  <View key={i} style={styles.stat}>
                    <Bone width={56} height={56} radius={28} />
                    <Bone width={26} height={16} radius={6} />
                    <Bone width={46} height={10} />
                  </View>
                ))}
              </SkeletonGroup>
            )}
          </View>
        </View>

        {!!data && data.missed > 0 && (
          <Pressable onPress={() => openList('ACTIVE')} style={({ pressed }) => [styles.pastel, { backgroundColor: STAGE_TINT.LOST.bg }, pressed && styles.pressed]} accessibilityRole="button">
            <IllusCalendar size={56} />
            <View style={styles.flex}>
              <Text style={[styles.pastelTitle, { color: STAGE_TINT.LOST.fg }]}>
                {data.missed} deadline{data.missed === 1 ? '' : 's'} passed
              </Text>
              <Text style={[styles.pastelSub, { color: STAGE_TINT.LOST.fg }]}>Not submitted in time - update their stage</Text>
            </View>
            <ChevronRightIcon size={18} color={STAGE_TINT.LOST.fg} />
          </Pressable>
        )}

        {!!access?.canCreate && (
          <Pressable onPress={() => navigation.navigate('TenderForm')} style={({ pressed }) => [styles.pastel, { backgroundColor: '#EAF1FF' }, pressed && styles.pressed]} accessibilityRole="button">
            <IllusDraft size={60} />
            <View style={styles.flex}>
              <Text style={[styles.pastelTitle, { color: NAVY }]}>New tender</Text>
            </View>
            <View style={styles.addPill}>
              <PlusIcon size={16} color="#FFFFFF" />
              <Text style={styles.addPillText}>Add</Text>
            </View>
          </Pressable>
        )}

        {viewAll && (
          <>
            <SectionHeader title="Pipeline" action="See all" onAction={() => openList('ACTIVE')} />
            <View style={styles.tiles}>
              {PIPELINE.map((k) => {
                if (!data)
                  return (
                    <SkeletonGroup key={k} style={[styles.tile, styles.tileSkel]}>
                      <View style={styles.tileSkelRow}>
                        <Bone width={46} height={46} radius={15} />
                        <View style={styles.tileText}>
                          <Bone width={28} height={20} radius={6} />
                          <Bone width="70%" height={10} style={styles.tileSkelGap} />
                        </View>
                      </View>
                    </SkeletonGroup>
                  );
                const n = data.byStage[k] || 0;
                const tint = STAGE_TINT[k];
                return (
                  <Pressable
                    key={k}
                    onPress={() => openList(k)}
                    style={({ pressed }) => [styles.tile, { backgroundColor: tint.bg }, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel={`${label(k)}, ${n}`}
                  >
                    <View style={styles.tileArt}>
                      <StageIllus stage={k} size={36} />
                    </View>
                    <View style={styles.tileText}>
                      <Text style={styles.tileCount}>{n}</Text>
                      <Text style={[styles.tileLabel, { color: tint.fg }]} numberOfLines={1}>
                        {label(k)}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}

        <SectionHeader title="Closing soon" subtitle="Not submitted yet" action="All" onAction={() => openList()} />
        <View style={styles.list}>
          {!data ? (
            <>
              <TenderCardSkeleton />
              <TenderCardSkeleton />
            </>
          ) : data.upcoming.length ? (
            data.upcoming.map((t) => <TenderCard key={t.id} tender={t} onPress={() => openTender(t.id)} />)
          ) : (
            <View style={styles.card}>
              <EmptyIllus title="All caught up" subtitle="Nothing is waiting to be submitted." />
            </View>
          )}
        </View>

        {viewAll && !!data && (
          <>
            <SectionHeader title="Results" action="View" onAction={openResults} />
            <View style={styles.duo}>
              <Pressable onPress={openResults} style={({ pressed }) => [styles.duoCard, { backgroundColor: STAGE_TINT.WON.bg }, pressed && styles.pressed]} accessibilityRole="button">
                <IllusRupee size={52} />
                <Text style={styles.duoValue}>{data.wonValue ? inrShort(data.wonValue) : '₹0'}</Text>
                <Text style={styles.duoLabel}>Value of tenders won</Text>
              </Pressable>
              <Pressable onPress={openResults} style={({ pressed }) => [styles.duoCard, { backgroundColor: '#FFF4E0' }, pressed && styles.pressed]} accessibilityRole="button">
                <IllusTrophy size={52} />
                <Text style={styles.duoValue}>{data.winRate !== null ? `${data.winRate}%` : '—'}</Text>
                <Text style={styles.duoLabel}>
                  Win rate · {data.won} of {data.won + data.lost}
                </Text>
              </Pressable>
            </View>
          </>
        )}

      </ScrollView>
      <RefreshOverlay refreshing={refreshing} top={insets.top + 18} />
    </View>
  );
}
