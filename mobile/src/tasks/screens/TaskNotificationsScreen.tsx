import React, { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { BellIcon, CalendarIcon, ChevronLeftIcon, PauseIcon, PlayIcon } from '../../components/icons';
import { LeadWash } from '../../leads/ui';
import { softTint, useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmEmptyState, CrmSkeleton } from '../../crm/ui/CrmScreen';
import { radii, spacing, typography } from '../../theme';
import { timeAgo } from '../format';
import type { TaskStackParamList } from '../navigation';
import { type TaskNotification } from '../notifications';
import { useTasks } from '../TasksContext';
import type { WorkTask } from '../types';
import { BanIcon, CheckIcon, ClipboardIcon } from '../ui/taskIcons';

type Filter = 'all' | 'unread' | 'due';

/** Most notification cards shown at once. */
const MAX_SHOWN = 10;

// Shared with Payment Reminders' notifications screen (reminders/screens/ReminderNotificationsScreen.tsx).
export const factory = (t: CrmTheme) => ({
  screen: { flex: 1, backgroundColor: t.background },
  safe: { flex: 1 },
  flex1: { flex: 1 },
  bar: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  back: {
    width: 42,
    height: 42,
    borderRadius: radii.pill,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  title: { flex: 1, ...typography.title, fontSize: 24, lineHeight: 30, fontWeight: '800' as const, color: t.textPrimary },
  markAll: { backgroundColor: t.primarySoftBg, borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  markAllText: { ...typography.captionMedium, fontWeight: '700' as const, color: t.primary },
  disabled: { opacity: 0.4 },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl },
  skelList: { gap: spacing.sm, marginTop: spacing.sm },
  // The red "Needs attention" card - used by Payment Reminders' notifications (shares this factory)
  attn: { borderRadius: 22, padding: spacing.md, overflow: 'hidden' as const, marginTop: spacing.xs },
  attnTop: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
  attnIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center' as const, justifyContent: 'center' as const },
  attnTitle: { ...typography.subtitle, color: '#FFFFFF' },
  attnSub: { ...typography.caption, color: 'rgba(255,255,255,0.9)' },
  attnRow: { flexDirection: 'row' as const, gap: spacing.xs, marginTop: spacing.sm },
  attnPill: { flex: 1, backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 14, paddingVertical: spacing.xs, paddingHorizontal: spacing.sm },
  attnValue: { ...typography.title, color: '#FFFFFF' },
  attnLabel: { fontSize: 11.5, color: 'rgba(255,255,255,0.92)' },
  // Soft icon tile in a list card
  softIcon: { width: 44, height: 44, borderRadius: 13, alignItems: 'center' as const, justifyContent: 'center' as const },
  chips: { flexDirection: 'row' as const, gap: spacing.xs, marginTop: spacing.md, marginBottom: spacing.xxs },
  chip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, borderRadius: radii.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, backgroundColor: t.surfaceAlt },
  chipOn: { backgroundColor: t.primary },
  chipText: { ...typography.captionMedium, fontSize: 14, color: t.textSecondary },
  chipTextOn: { color: t.textOnPrimary },
  chipCount: { backgroundColor: t.surface, borderRadius: radii.pill, paddingHorizontal: 6 },
  chipCountText: { fontSize: 11, fontWeight: '700' as const, color: t.primary },
  section: { ...typography.overline, color: t.textMuted, marginTop: spacing.md, marginBottom: spacing.xs },
  card: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    gap: spacing.sm,
    backgroundColor: t.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: t.surface,
    padding: spacing.sm,
    marginBottom: spacing.xs,
    ...t.cardShadow,
  },
  cardUnread: { backgroundColor: t.primarySoftBg, borderColor: t.primarySoft },
  cardTitle: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary, paddingRight: spacing.md },
  cardTask: { ...typography.body, color: t.textSecondary, marginTop: 1 },
  cardMeta: { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: 6, marginTop: 5 },
  cardMetaText: { ...typography.caption, color: t.textMuted },
  dueChip: { borderRadius: radii.pill, paddingHorizontal: spacing.xs, paddingVertical: 2 },
  dueChipText: { fontSize: 11.5, fontWeight: '700' as const },
  dot: { position: 'absolute' as const, top: spacing.md, right: spacing.md, width: 9, height: 9, borderRadius: 5, backgroundColor: t.primary },
  pressed: { opacity: 0.8 },
  empty: { marginTop: spacing.lg },
});

/** A solid light tint of `hex` on white ('#RRGGBB'), `amount` 0..1. */
function blendHex(hex: string, amount: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#FFFFFF';
  const c = [0, 2, 4].map((i) => Math.round(255 + (parseInt(m[1].slice(i, i + 2), 16) - 255) * amount));
  return `rgb(${c.join(',')})`;
}

/** Red gradient behind the "Needs attention" card (also used by Payment Reminders' notifications). */
export function AttentionBackground() {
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
            <LinearGradient id="attnBg" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#F87171" />
              <Stop offset="0.55" stopColor="#DC2626" />
              <Stop offset="1" stopColor="#B91C1C" />
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={size.w} height={size.h} fill="url(#attnBg)" />
          <Circle cx={size.w * 0.9} cy={-size.h * 0.05} r={size.h * 0.6} fill="#FFFFFF" fillOpacity={0.12} />
        </Svg>
      )}
    </View>
  );
}

/** Each kind of notification: its icon and colour (a soft tile with the icon in that colour). */
const KIND_LOOK: Record<TaskNotification['kind'], { color: string; Icon: typeof ClipboardIcon }> = {
  created: { color: '#2563EB', Icon: ClipboardIcon }, // a new task for you
  completed: { color: '#059669', Icon: CheckIcon },
  started: { color: '#7C3AED', Icon: PlayIcon as typeof ClipboardIcon },
  paused: { color: '#D97706', Icon: PauseIcon as typeof ClipboardIcon },
  resumed: { color: '#7C3AED', Icon: PlayIcon as typeof ClipboardIcon },
  reschedule_requested: { color: '#0891B2', Icon: CalendarIcon as typeof ClipboardIcon },
  reschedule_approved: { color: '#059669', Icon: CalendarIcon as typeof ClipboardIcon },
  reschedule_rejected: { color: '#DC2626', Icon: BanIcon },
};

/** "From Prashanth" / "By Rohan" / "Pavan" for the grey meta line. */
function whoLine(n: TaskNotification): string | null {
  if (!n.by) return null;
  return n.kind === 'created' ? `From ${n.by}` : n.kind === 'completed' ? `By ${n.by}` : n.by;
}

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();

/**
 * Notifications (opened from the bell on Home): All / Unread chips and the
 * stored task notifications grouped into Today / Earlier, each with an icon
 * for its kind.
 */
export function TaskNotificationsScreen() {
  const navigation = useNavigation<NavigationProp<TaskStackParamList>>();
  const { styles, theme } = useCrmStyles(factory);
  const { notifications, unreadCount, openNotification, markAllNotificationsRead, refresh, refreshing, ready } = useTasks();
  const [filter, setFilter] = useState<Filter>('all');

  // At most MAX_SHOWN cards, in display order: today's notifications, tasks
  // due now, then earlier notifications.
  const shownNotifs = filter === 'unread' ? notifications.filter((n) => !n.read) : notifications;
  const allToday = shownNotifs.filter((n) => isToday(n.at));
  // Only the notifications themselves (no due-task cards mixed in).
  const allDue: WorkTask[] = [];
  const allEarlier = shownNotifs.filter((n) => !isToday(n.at));
  const todayNotifs = allToday.slice(0, MAX_SHOWN);
  const shownDue = allDue.slice(0, MAX_SHOWN - todayNotifs.length);
  const earlierNotifs = allEarlier.slice(0, MAX_SHOWN - todayNotifs.length - shownDue.length);
  const nothing = todayNotifs.length + earlierNotifs.length + shownDue.length === 0;

  const renderNotif = (n: TaskNotification) => {
    const look = KIND_LOOK[n.kind] ?? KIND_LOOK.created;
    const who = whoLine(n);
    return (
      <Pressable
        key={n.key}
        onPress={() => openNotification(n)}
        style={({ pressed }) => [styles.card, !n.read && styles.cardUnread, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={`${n.title}: ${n.taskTitle}${n.read ? '' : ', unread'}`}
      >
        {!n.read && <View style={styles.dot} />}
        <View style={[styles.softIcon, { backgroundColor: softTint(theme, look.color, blendHex(look.color, 0.12), 0.16) }]}>
          <look.Icon size={19} color={look.color} />
        </View>
        <View style={styles.flex1}>
          <Text style={styles.cardTitle}>{n.title}</Text>
          <Text style={styles.cardTask} numberOfLines={1}>
            {n.taskTitle}
          </Text>
          <View style={styles.cardMeta}>
            <Text style={styles.cardMetaText}>{[who, timeAgo(n.at)].filter(Boolean).join('  ·  ')}</Text>
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    // A soft blue-to-rose wash behind the page (as on Tasks and the Leads screens).
    <View style={styles.screen}>
    <LeadWash />
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.bar}>
        <Pressable style={styles.back} onPress={() => navigation.goBack()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
          <ChevronLeftIcon size={20} color={theme.textPrimary} />
        </Pressable>
        <Text style={styles.title}>Notifications</Text>
        <Pressable
          style={[styles.markAll, unreadCount === 0 && styles.disabled]}
          onPress={markAllNotificationsRead}
          disabled={unreadCount === 0}
          accessibilityRole="button"
        >
          <Text style={styles.markAllText}>Mark all read</Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.primary} colors={[theme.primary]} />}
      >
        <View style={styles.chips}>
          {(
            [
              ['all', 'All'],
              ['unread', 'Unread'],
            ] as const
          ).map(([k, label]) => {
            const on = filter === k;
            return (
              <Pressable key={k} onPress={() => setFilter(k)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
                {k === 'unread' && unreadCount > 0 && (
                  <View style={styles.chipCount}>
                    <Text style={styles.chipCountText}>{unreadCount}</Text>
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>

        {!ready ? (
          <View style={styles.skelList}>
            {[0, 1, 2, 3, 4].map((i) => (
              <CrmSkeleton key={i} height={72} radius={radii.lg} />
            ))}
          </View>
        ) : nothing ? (
          <View style={styles.empty}>
            <CrmEmptyState
              title={filter === 'unread' ? 'All caught up' : 'Nothing here'}
              subtitle={filter === 'unread' ? 'You have no unread notifications.' : 'New tasks and updates on your tasks will show up here.'}
              icon={<BellIcon size={28} color={theme.textMuted} />}
            />
          </View>
        ) : (
          <>
            {(todayNotifs.length > 0 || shownDue.length > 0) && <Text style={styles.section}>TODAY</Text>}
            {todayNotifs.map(renderNotif)}
            {earlierNotifs.length > 0 && <Text style={styles.section}>EARLIER</Text>}
            {earlierNotifs.map(renderNotif)}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
    </View>
  );
}
