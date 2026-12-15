import React, { useCallback, useEffect, useState } from 'react';
import {
  Image,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  launchCamera,
  launchImageLibrary,
  type ImagePickerResponse,
} from 'react-native-image-picker';
import {
  errorCodes,
  isErrorWithCode,
  pick,
} from '@react-native-documents/picker';
import {
  BellIcon,
  CalendarIcon,
  CameraIcon,
  CheckCircleIcon,
  ChevronRightIcon,
  SendIcon,
  ClockIcon,
  CloseIcon,
  DocumentIcon,
  GalleryIcon,
  PersonIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  UploadIcon,
} from '../../components/icons';
import { getToken } from '../../auth/tokenStorage';
import { API_BASE_URL } from '../../config/env';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmEmptyState, CrmSkeleton } from '../../crm/ui/CrmScreen';
import { PrimaryButton } from '../../crm/ui/PrimaryButton';
import { radii, spacing, typography } from '../../theme';
import * as api from '../api';
import {
  addDays,
  dueInfo,
  fmtDateShort,
  fmtDateTime,
  fmtTime,
  fmtTimestamp,
  formatBytes,
  isFinished,
  timeAgo,
  parseDate,
  todayStr,
} from '../format';
import type { TaskStackParamList } from '../navigation';
import { errorMessage, useTasks } from '../TasksContext';
import { PRIORITY_META, STATE_META, taskState } from '../theme';
import { GradientFill, LeadWash } from '../../leads/ui';
import { softTint } from '../../crm/theme';
import type {
  TaskAttachment,
  TaskComment,
  TaskHistoryEntry,
  WorkTask,
} from '../types';
import {
  Avatar,
  Card,
  inputStyle,
  ScreenHeader,
} from '../ui/parts';
import { ActionSheet, DateSheet, Sheet, TimeSheet, type SheetAction } from '../ui/sheets';
import { SeriesSheet } from '../ui/SeriesSheet';
import {
  DotsIcon,
  EditIcon,
  FlagIcon,
  ChevronDownIcon,
  HistoryIcon,
  MessageIcon,
  PaperclipIcon,
  RepeatIcon,
  SkipIcon,
  SwapIcon,
  TrashIcon,
} from '../ui/taskIcons';

type Tab = 'details' | 'updates' | 'files' | 'history';
type Dialog =
  | null
  | 'menu'
  | 'update'
  | 'delete'
  | 'skip'
  | 'pause'
  | 'series'
  | 'upload'
  | 'remDate'
  | 'remTime';

const HISTORY_LABEL: Record<string, string> = {
  CREATE: 'Created',
  START: 'Started',
  UPDATE: 'Updated',
  COMPLETE: 'Completed',
  CANCEL: 'Cancelled',
  REASSIGN: 'Reassigned',
  RESCHEDULE: 'Rescheduled',
  SKIP: 'Skipped',
  PAUSE: 'Paused',
  RESUME: 'Resumed',
  REOPEN: 'Reopened',
};

const factory = (t: CrmTheme) => ({
  skelPage: { padding: spacing.md, gap: spacing.md },
  skelLines: { gap: spacing.sm, paddingVertical: spacing.xs },
  screen: { flex: 1, backgroundColor: t.background },
  // Header card: deep blue, the state and priority as chips, then due date and assignee.
  hero: { borderRadius: 24, padding: spacing.md + 2, overflow: 'hidden' as const, ...t.raisedShadow },
  heroBubble: { position: 'absolute' as const, width: 180, height: 180, borderRadius: 90, right: -60, top: -70, backgroundColor: 'rgba(255,255,255,0.07)' },
  heroBubbleLow: { position: 'absolute' as const, width: 120, height: 120, borderRadius: 60, left: -40, bottom: -60, backgroundColor: 'rgba(255,255,255,0.05)' },
  heroChips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6 },
  heroChip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radii.pill, backgroundColor: 'rgba(255,255,255,0.14)' },
  heroDot: { width: 7, height: 7, borderRadius: 4 },
  heroChipText: { fontSize: 11.5, fontWeight: '800' as const, color: '#FFFFFF', letterSpacing: 0.2 },
  heroTitle: { fontSize: 20, lineHeight: 26, fontWeight: '800' as const, color: '#FFFFFF', marginTop: spacing.sm + 2 },
  heroTitleLong: { fontSize: 17, lineHeight: 23 },
  heroMore: { alignSelf: 'flex-start' as const, marginTop: 4 },
  heroMoreText: { fontSize: 12.5, fontWeight: '800' as const, color: '#93C5FD' },
  heroType: { fontSize: 13, fontWeight: '600' as const, color: '#C7D6F5', marginTop: 3 },
  heroDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.14)', marginVertical: spacing.md },
  heroMeta: { flexDirection: 'row' as const, gap: spacing.md },
  heroMetaSplit: { width: 1, backgroundColor: 'rgba(255,255,255,0.14)' },
  heroMetaLabel: { fontSize: 10.5, fontWeight: '800' as const, color: '#9DB4E0', letterSpacing: 0.8 },
  heroMetaValue: { fontSize: 14, fontWeight: '700' as const, color: '#FFFFFF', marginTop: 4, flexShrink: 1 },
  heroDue: { fontSize: 12, fontWeight: '700' as const, marginTop: 3 },
  heroPerson: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginTop: 4 },
  heroPersonName: { marginTop: 0 },
  // Details: small caps section labels over white cards; each row is an icon tile, a label and its value.
  secLabel: { fontSize: 11.5, fontWeight: '800' as const, color: t.textMuted, letterSpacing: 0.9, marginTop: spacing.md, marginBottom: spacing.xs, marginLeft: 4 },
  secCard: { backgroundColor: t.surface, borderRadius: 20, borderWidth: 1, borderColor: t.border, paddingHorizontal: spacing.md, overflow: 'hidden' as const, ...t.cardShadow },
  dRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm + 2, paddingVertical: 12, marginTop: -1, borderTopWidth: 1, borderTopColor: t.border },
  dIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center' as const, justifyContent: 'center' as const },
  dLabel: { fontSize: 12, fontWeight: '600' as const, color: t.textMuted, marginBottom: 3 },
  dValue: { ...typography.bodyMedium, color: t.textPrimary },
  noteCard: { paddingVertical: spacing.md },
  noteDone: { borderColor: t.isDark ? t.border : '#BFE8D4' },
  flex: { flex: 1 },
  center: {
    flex: 1,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    padding: spacing.lg,
  },
  content: {
    padding: spacing.lg,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxl,
    gap: spacing.xs,
  },
  // A pill switcher: the open tab is a solid blue pill.
  tabs: {
    flexDirection: 'row' as const,
    padding: 4,
    borderRadius: radii.pill,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.border,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
    ...t.cardShadow,
  },
  tab: { flex: 1, alignItems: 'center' as const, paddingVertical: 9, borderRadius: radii.pill },
  tabOn: { backgroundColor: t.primary },
  tabText: { fontSize: 13, fontWeight: '700' as const, color: t.textSecondary },
  tabTextOn: { color: '#FFFFFF' },
  // Shrinks and wraps next to the avatar instead of running past the card edge.
  personName: { ...typography.bodyMedium, color: t.textPrimary, flexShrink: 1 },
  link: { ...typography.bodyMedium, color: t.primary },
  // Reminder: the time on one line, its buttons under it - fits any phone width
  remBox: { gap: 8 },
  remWhen: { ...typography.bodyMedium, color: t.textPrimary },
  remOff: { ...typography.bodyMedium, color: t.textMuted },
  remActions: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6 },
  remPill: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 3, minHeight: 28, paddingHorizontal: 8, borderRadius: 14, backgroundColor: t.primarySoftBg },
  remPillDanger: { backgroundColor: t.dangerBg },
  remPillText: { ...typography.captionMedium, color: t.primary },
  remPillTextDanger: { color: t.dangerText },
  // A repeating task's dates (Occurrences card): Done / Missed / Skipped, newest first.
  occCard: { paddingTop: spacing.md, paddingBottom: spacing.xs },
  rateRow: { flexDirection: 'row' as const, alignItems: 'baseline' as const, justifyContent: 'space-between' as const },
  rateLabel: { fontSize: 13.5, fontWeight: '700' as const, color: t.textSecondary },
  rateValue: { fontSize: 22, lineHeight: 28, fontWeight: '900' as const, color: t.textPrimary },
  ratePct: { fontSize: 13, fontWeight: '800' as const, color: t.textMuted },
  countRow: { flexDirection: 'row' as const, marginTop: spacing.md, paddingVertical: 10, borderRadius: 14, backgroundColor: t.surfaceAlt },
  countCol: { flex: 1, alignItems: 'center' as const },
  countSplit: { borderLeftWidth: 1, borderLeftColor: t.border },
  countNum: { fontSize: 17, lineHeight: 22, fontWeight: '900' as const, color: t.textPrimary },
  countLabelRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 5, marginTop: 2 },
  stripBox: { marginTop: spacing.md },
  stripHead: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, marginBottom: 6 },
  stripHint: { fontSize: 11, fontWeight: '600' as const, color: t.textMuted },
  legend: { gap: 3, paddingBottom: 4 },
  legendItem: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendNum: { fontSize: 13, fontWeight: '900' as const, color: t.textPrimary, minWidth: 18, textAlign: 'right' as const },
  legendText: { fontSize: 12, fontWeight: '600' as const, color: t.textMuted },
  rateTrack: { height: 6, borderRadius: 3, backgroundColor: t.surfaceAlt, overflow: 'hidden' as const, marginTop: 6 },
  rateFill: { height: 6, borderRadius: 3 },
  stripLabel: { fontSize: 12, fontWeight: '700' as const, color: t.textSecondary },
  strip: { flexDirection: 'row' as const, gap: 3 },
  stripCell: { flex: 1, height: 14, borderRadius: 4 },
  occList: { marginTop: spacing.md },
  occRow2: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm + 2, paddingVertical: 10, marginTop: -1, borderTopWidth: 1, borderTopColor: t.border },
  dayTile: { width: 48, height: 52, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.surfaceAlt, borderWidth: 1, borderColor: t.border },
  dayNum: { fontSize: 18, lineHeight: 21, fontWeight: '900' as const, color: t.textPrimary },
  dayMon: { fontSize: 10, fontWeight: '800' as const, letterSpacing: 0.6, color: t.textMuted },
  occWeekday: { fontSize: 14.5, fontWeight: '700' as const, color: t.textPrimary },
  occYear: { fontSize: 12.5, fontWeight: '500' as const, color: t.textMuted },
  occChipRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginTop: 5 },
  occChip: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 5 },
  occChipDot: { width: 6, height: 6, borderRadius: 3 },
  occChipText: { fontSize: 12.5, fontWeight: '700' as const },
  occSubText: { flexShrink: 1, fontSize: 12, color: t.textMuted },
  // Files: cards with a thumbnail, and a dashed attach zone
  fileCard: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginTop: spacing.sm, padding: 10, borderRadius: 16, backgroundColor: t.surfaceAlt },
  fileExt: { fontSize: 8.5, fontWeight: '900' as const, color: t.primary, marginTop: 1, letterSpacing: 0.4 },
  drop: { alignItems: 'center' as const, marginTop: spacing.md, paddingVertical: spacing.lg, paddingHorizontal: spacing.md, borderRadius: 18, borderWidth: 1.5, borderStyle: 'dashed' as const, borderColor: t.isDark ? t.border : '#BFD3F5', backgroundColor: t.isDark ? 'transparent' : '#F7FAFF', gap: 4 },
  dropSmall: { flexDirection: 'row' as const, justifyContent: 'center' as const, paddingVertical: 12, gap: spacing.sm },
  dropIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.primarySoftBg, marginBottom: 6 },
  dropIconSmall: { width: 32, height: 32, borderRadius: 16, marginBottom: 0 },
  dropTitle: { fontSize: 15, fontWeight: '800' as const, color: t.textPrimary },
  dropTitleSmall: { fontSize: 13.5, fontWeight: '800' as const, color: t.primary },
  dropSub: { fontSize: 12.5, color: t.textMuted, textAlign: 'center' as const },
  // History: the Activity timeline
  tl: { marginTop: spacing.md },
  tlRow: { flexDirection: 'row' as const, gap: spacing.sm + 2 },
  tlRail: { width: 34, alignItems: 'center' as const },
  tlDot: { width: 34, height: 34, borderRadius: 17, alignItems: 'center' as const, justifyContent: 'center' as const },
  tlLine: { width: 2, flex: 1, backgroundColor: t.border, marginVertical: 4, borderRadius: 1 },
  tlBody: { flex: 1, paddingBottom: spacing.md },
  tlHead: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: spacing.sm, minHeight: 34 },
  tlTitle: { fontSize: 14.5, fontWeight: '800' as const },
  tlTime: { fontSize: 11.5, fontWeight: '600' as const, color: t.textMuted },
  tlBy: { fontSize: 12.5, color: t.textSecondary, marginTop: -6 },
  tlNote: { marginTop: 6, backgroundColor: t.surfaceAlt, borderRadius: 12, borderTopLeftRadius: 4, paddingHorizontal: 10, paddingVertical: 7 },
  tlNoteText: { fontSize: 13, color: t.textSecondary },
  tlStamp: { fontSize: 11.5, color: t.textMuted, marginTop: 5 },
  lateBtn: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, height: 30, paddingHorizontal: 10, borderRadius: radii.pill, borderWidth: 1, borderColor: t.isDark ? t.border : '#C7D7F5' },
  lateBtnText: { fontSize: 12, fontWeight: '800' as const, color: t.primary },
  occMore: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 4, paddingVertical: 12, marginTop: -1, borderTopWidth: 1, borderTopColor: t.border },
  occMoreText: { fontSize: 13, fontWeight: '800' as const, color: t.primary },
  flip: { transform: [{ rotate: '180deg' }] },
  // Comments: a header with the count, chat bubbles, and a message-box style button at the bottom.
  cCard: { paddingVertical: spacing.md },
  cHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm },
  cTitle: { flex: 1, fontSize: 15, fontWeight: '800' as const, color: t.textPrimary },
  cCount: { minWidth: 26, height: 24, paddingHorizontal: 8, borderRadius: 12, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.primarySoftBg },
  cCountText: { fontSize: 12, fontWeight: '800' as const, color: t.primary },
  cEmpty: { alignItems: 'center' as const, paddingVertical: spacing.lg, gap: 4 },
  cEmptyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.primarySoftBg, marginBottom: 6 },
  cEmptyTitle: { fontSize: 15, fontWeight: '800' as const, color: t.textPrimary },
  cEmptySub: { fontSize: 13, color: t.textMuted, textAlign: 'center' as const, paddingHorizontal: spacing.md },
  cItem: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: spacing.md },
  cBubble: { flex: 1, backgroundColor: t.surfaceAlt, borderRadius: 16, borderTopLeftRadius: 4, paddingHorizontal: 12, paddingVertical: 10 },
  composer: { flexDirection: 'row' as const, alignItems: 'center' as const, marginTop: spacing.md, height: 48, paddingLeft: 16, paddingRight: 5, borderRadius: radii.pill, borderWidth: 1, borderColor: t.border, backgroundColor: t.surfaceAlt },
  composerText: { flex: 1, fontSize: 14, color: t.textMuted },
  composerSend: { width: 38, height: 38, borderRadius: 19, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.primary },
  // Header tools and the small round buttons at the end of a details row
  headActions: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 },
  headIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border },
  headIconOff: { opacity: 0.4 },
  headIconPressed: { opacity: 0.6 },
  rowBtns: { flexDirection: 'row' as const, gap: 8 },
  rowBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center' as const, justifyContent: 'center' as const },
  rowBtnBlue: { backgroundColor: t.primarySoftBg },
  rowBtnRed: { backgroundColor: t.dangerBg },
  rowBtnViolet: { backgroundColor: softTint(t, '#7C3AED', '#F1EBFE') },
  occTitle: { ...typography.bodyMedium, color: t.textPrimary },
  occSum: { ...typography.caption, color: t.textMuted },
  occLine: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm + 2, paddingVertical: 10, marginTop: -1, borderTopWidth: 1, borderTopColor: t.border },
  occIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center' as const, justifyContent: 'center' as const },
  occDate: { ...typography.bodyMedium, color: t.textPrimary },
  occSub: { ...typography.caption, color: t.textMuted },
  person: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.xs,
  },
  descBox: {
    backgroundColor: t.surfaceAlt,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.sm,
  },
  descTitle: {
    ...typography.bodyMedium,
    color: t.textPrimary,
    marginBottom: spacing.xxs,
  },
  descText: { ...typography.body, color: t.textSecondary },
  sectionCard: { marginBottom: spacing.md },
  cardHead: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  cardTitle: { ...typography.bodyMedium, color: t.textPrimary },
  progress: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    backgroundColor: t.successBg,
    borderRadius: radii.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  progressTitle: { ...typography.bodyMedium, color: t.successText },
  progressSub: { ...typography.caption, color: t.successText },
  update: {
    flexDirection: 'row' as const,
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  updateHead: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
  },
  updateName: { ...typography.bodyMedium, color: t.textPrimary },
  updateTime: { ...typography.caption, color: t.textMuted },
  updateText: { ...typography.body, color: t.textSecondary, marginTop: 2 },
  divider: { height: 1, backgroundColor: t.border, marginVertical: spacing.xs },
  muted: {
    ...typography.body,
    color: t.textMuted,
    textAlign: 'center' as const,
    paddingVertical: spacing.md,
  },
  fileRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  fileMain: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
  },
  thumb: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: t.primarySoftBg,
  },
  fileIcon: {
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  fileName: { ...typography.bodyMedium, color: t.textPrimary },
  fileMeta: { ...typography.caption, color: t.textMuted },
  hRow: { flexDirection: 'row' as const, gap: spacing.sm },
  hRail: { width: 14, alignItems: 'center' as const },
  hDot: { width: 12, height: 12, borderRadius: 6, marginTop: 4 },
  hLine: { width: 2, flex: 1, backgroundColor: t.border, marginTop: 4 },
  hBody: { flex: 1, paddingBottom: spacing.md },
  hTitle: { ...typography.bodyMedium, color: t.textPrimary },
  hNote: { ...typography.body, color: t.textSecondary, marginTop: 2 },
  hTime: { ...typography.caption, color: t.textMuted, marginTop: 2 },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  footerRow: { flexDirection: 'row' as const, gap: spacing.sm },
  actions: {
    flexDirection: 'row' as const,
    justifyContent: 'space-around' as const,
    paddingVertical: spacing.sm,
  },
  action: {
    alignItems: 'center' as const,
    gap: 5,
    minWidth: 68,
    paddingVertical: 2,
  },
  actionDisc: { width: 44, height: 44, borderRadius: 22, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.primarySoftBg },
  actionText: { fontSize: 12, fontWeight: '600' as const, color: t.textSecondary },
  input: { ...inputStyle(t), marginBottom: spacing.sm },
  multi: {
    minHeight: 90,
    paddingTop: spacing.sm,
    textAlignVertical: 'top' as const,
  },
  sheetText: {
    ...typography.body,
    color: t.textSecondary,
    marginBottom: spacing.md,
  },
  sheetButtons: { flexDirection: 'row' as const, gap: spacing.sm },
  seriesHead: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  occRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    paddingVertical: spacing.xs,
  },
  reqBanner: {
    backgroundColor: t.infoBg,
    borderRadius: radii.lg,
    padding: spacing.md,
    marginTop: spacing.md,
    gap: spacing.xs,
  },
  reqTitle: { ...typography.bodyMedium, color: t.info },
  reqSub: { ...typography.body, color: t.info, marginTop: 2 },
  previewWrap: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    justifyContent: 'center' as const,
  },
  previewImg: { width: '100%' as const, height: '80%' as const },
  previewClose: {
    position: 'absolute' as const,
    right: spacing.lg,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: t.surface,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
});

/** Placeholder rows while a tab's list (updates, comments, files, history) is still loading. */
function SectionSkeleton() {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.skelLines}>
      {[0, 1, 2].map((i) => (
        <CrmSkeleton key={i} height={44} radius={radii.md} />
      ))}
    </View>
  );
}

// A repeating task's history notes: "Done for 2026-10-15 - next due …", "Missed 2026-10-15 - …",
// "Skipped …", and "Done late for 2026-10-15" (a missed day marked done afterwards).
const OCCURRENCE = /^(Done late for|Done for|Missed|Skipped) (\d{4}-\d{2}-\d{2})(?: - next due \d{4}-\d{2}-\d{2})?(?::\s*([\s\S]*))?/;
const OCCURRENCE_KIND = {
  'Done for': { label: 'Done', color: (t: CrmTheme) => t.successText, bg: (t: CrmTheme) => t.successBg },
  'Done late for': { label: 'Done late', color: (t: CrmTheme) => t.warningText, bg: (t: CrmTheme) => t.warningBg },
  Missed: { label: 'Missed', color: (t: CrmTheme) => t.dangerText, bg: (t: CrmTheme) => t.dangerBg },
  Skipped: { label: 'Skipped', color: (t: CrmTheme) => t.textMuted, bg: (t: CrmTheme) => t.surfaceAlt },
} as const;

export function TaskDetailScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<TaskStackParamList>>();
  const { taskId } =
    useRoute<RouteProp<TaskStackParamList, 'TaskDetail'>>().params;
  const { styles, theme } = useCrmStyles(factory);
  const {
    viewer,
    assignable,
    tasks,
    patch,
    removeTask,
    showToast,
    notifyLocal,
    refresh: refreshList,
  } = useTasks();

  const [task, setTask] = useState<WorkTask | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  // The reminder's date and time while it is being picked (date sheet, then time sheet).
  const [remDate, setRemDate] = useState(todayStr());
  const [remTime, setRemTime] = useState('09:00');
  const [tab, setTab] = useState<Tab>('details');
  const [comments, setComments] = useState<TaskComment[] | null>(null);
  const [files, setFiles] = useState<TaskAttachment[] | null>(null);
  const [history, setHistory] = useState<TaskHistoryEntry[] | null>(null);
  const [note, setNote] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<TaskAttachment | null>(null);
  // Occurrences: the latest few dates, all of them on request.
  const [occAll, setOccAll] = useState(false);
  const [histAll, setHistAll] = useState(false);
  const [authHeader, setAuthHeader] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.getTask(taskId);
      setTask(data);
      patch(data);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, [taskId, patch]);
  const loadComments = useCallback(
    () =>
      api
        .listComments(taskId)
        .then(setComments)
        .catch(() => setComments([])),
    [taskId],
  );
  const loadFiles = useCallback(
    () =>
      api
        .listAttachments(taskId)
        .then(setFiles)
        .catch(() => setFiles([])),
    [taskId],
  );
  const loadHistory = useCallback(
    () =>
      api
        .listHistory(taskId)
        .then(setHistory)
        .catch(() => setHistory([])),
    [taskId],
  );

  useEffect(() => {
    load();
    loadComments();
    loadFiles();
    loadHistory();
    getToken().then(tok => tok && setAuthHeader(`Bearer ${tok}`));
  }, [load, loadComments, loadFiles, loadHistory]);

  // Coming back from Reassign / Reschedule / Complete: those screens patch the
  // shared list, so pick up the newer copy (and its new history) from there.
  // Sending a reschedule request only touches the request row, not the task's
  // own updated_at, so that alone wouldn't catch it - compare the pending
  // request too.
  const listCopy = tasks.find(x => x.id === taskId);
  useEffect(() => {
    if (
      listCopy &&
      task &&
      (listCopy.updated_at !== task.updated_at ||
        listCopy.pending_reschedule_request?.id !== task.pending_reschedule_request?.id)
    ) {
      setTask({ ...task, ...listCopy });
      loadHistory();
      loadFiles();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listCopy]);

  async function onRefresh() {
    setRefreshing(true);
    await Promise.all([load(), loadComments(), loadFiles(), loadHistory()]);
    setRefreshing(false);
  }

  /** Runs one action; the server's answer (or refusal) is what the user sees. */
  async function run(
    fn: () => Promise<WorkTask | void>,
    success: string | null,
  ) {
    setBusy(true);
    try {
      const updated = await fn();
      if (updated) {
        setTask(updated);
        patch(updated);
      }
      setDialog(null);
      setReason('');
      if (success) showToast(success);
      loadHistory();
      return true;
    } catch (err) {
      showToast(errorMessage(err), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Approve/reject/withdraw return the request row, not the task - reload it for the new due date (or cleared banner). */
  async function decide(fn: () => Promise<unknown>, success: string) {
    setBusy(true);
    try {
      await fn();
      await load();
      loadHistory();
      showToast(success);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  if (!task) {
    return (
      <SafeAreaView style={styles.screen} edges={['top']}>
        <ScreenHeader title="Task Details" onBack={() => navigation.goBack()} />
        {loadError ? (
          <View style={styles.center}>
            <CrmEmptyState
              title="Task not found"
              subtitle={`${loadError}\nIt may have been removed, or you may not have access.`}
              action={
                <PrimaryButton
                  label="Go back"
                  onPress={() => navigation.goBack()}
                />
              }
            />
          </View>
        ) : (
          // Shaped like the page: summary card, tabs, then two section cards.
          <View style={styles.skelPage}>
            <CrmSkeleton height={168} radius={radii.lg} />
            <CrmSkeleton height={44} radius={radii.pill} />
            <CrmSkeleton height={110} radius={radii.lg} />
            <CrmSkeleton height={110} radius={radii.lg} />
          </View>
        )}
      </SafeAreaView>
    );
  }

  // Same client-side hints as the web TaskDetail - the server has the final say.
  const finished = isFinished(task.status);
  const canWork = task.assigned_to === viewer.id && !finished;
  const isPlainAssignee =
    task.assigned_to === viewer.id &&
    task.created_by !== viewer.id &&
    !viewer.isAdmin;
  const canEditTerms = !isPlainAssignee && !finished;
  const canReassign =
    !finished && assignable.some(p => p.id !== task.assigned_to);
  // A plain assignee can't reschedule directly - they ask, and the creator
  // or their manager decides. Mirrors frontend/src/pages/taskpro/TaskDetail.jsx.
  const canRequestReschedule = canWork && !canEditTerms;
  const pendingReq = task.pending_reschedule_request;
  const isRequester = !!pendingReq && pendingReq.requested_by === viewer.id;
  const managesTask =
    task.created_by === viewer.id ||
    viewer.isAdmin ||
    viewer.team.some(m => m.id === task.assigned_to);
  const canDecideRequest = !!pendingReq && !isRequester && managesTask;
  // The reminder rings once, at the date and time chosen, for the assignee only (phone and web).
  const canSetReminder = !finished && (task.assigned_to === viewer.id || managesTask);
  const reminderDate = task.reminder_at ? task.reminder_at.slice(0, 10) : null;
  const reminderTime = task.reminder_at ? task.reminder_at.slice(11, 16) : null;
  const reminderOn = !!task.reminder_id && !finished && !!reminderDate;
  // Short, so it stays on one line: "Today, 4:25 PM" / "Tomorrow, 9:00 AM" / "Oct 18, 4:25 PM".
  const reminderDay = !reminderDate
    ? ''
    : reminderDate === todayStr()
      ? 'Today'
      : reminderDate === addDays(todayStr(), 1)
        ? 'Tomorrow'
        : reminderDate.slice(0, 4) === todayStr().slice(0, 4)
          ? fmtDateShort(reminderDate).replace(/, \d{4}$/, '')
          : fmtDateShort(reminderDate);
  const pickReminder = () => {
    setRemDate(reminderDate || (task.due_date && task.due_date >= todayStr() ? task.due_date : todayStr()));
    setRemTime(reminderTime || (task.due_time ? task.due_time.slice(0, 5) : '09:00'));
    setDialog('remDate');
  };
  const saveReminder = (time: string) => {
    if (new Date(`${remDate}T${time}:00`).getTime() <= Date.now()) {
      showToast('Pick a reminder time in the future.', 'validation');
      return;
    }
    run(() => api.setTaskReminder(task.id, remDate, time), `Reminder set for ${fmtDateShort(remDate)}, ${fmtTime(time)}`);
  };
  const missed = task.missed_dates ?? [];
  const canMarkLate = task.assigned_to === viewer.id && !finished;
  // A repeating task is ONE task that moves to its next date; each date's outcome is in its history.
  const occurrences = (history ?? [])
    .map(h => ({ h, m: OCCURRENCE.exec(h.note || '') }))
    .filter((x): x is { h: TaskHistoryEntry; m: RegExpExecArray } => !!x.m)
    .map(({ h, m }) => ({
      id: h.id,
      kind: m[1] as keyof typeof OCCURRENCE_KIND,
      date: m[2],
      note: m[3] || '',
      by: m[1] === 'Missed' ? '' : h.changed_by_name || '',
    }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    // A missed date later marked done late (or skipped) keeps only that later entry.
    .filter((o, _i, all) => o.kind !== 'Missed' || !all.some(x => x.date === o.date && x.kind !== 'Missed'));
  const state = taskState(task);
  const explainFinished = (what: string) =>
    showToast(
      `This task is ${
        task.status === 'COMPLETED' ? 'completed' : 'cancelled'
      }, so it can't be ${what}.`,
      'validation',
    );

  const menu: SheetAction[] = [
    ...(task.series_id
      ? [
          {
            key: 'series',
            label: 'Recurring schedule',
            icon: <RepeatIcon size={18} color={theme.primary} />,
            onPress: () => setDialog('series'),
          },
        ]
      : []),
    {
      key: 'dup',
      label: 'Duplicate',
      icon: <PaperclipIcon size={18} color={theme.primary} />,
      // Opens Create Task pre-filled from this task, so it can be changed before saving.
      onPress: () => navigation.navigate('NewTask', { duplicateOf: task.id }),
    },
    {
      key: 'files',
      label: 'Attach a file',
      icon: <PaperclipIcon size={18} color={theme.primary} />,
      onPress: () => setDialog('upload'),
    },
    ...(task.series_id && canEditTerms
      ? [
          {
            key: 'skip',
            label: 'Skip this occurrence',
            icon: <SkipIcon size={18} color={theme.dangerText} />,
            danger: true,
            onPress: () => setDialog('skip'),
          },
        ]
      : []),
    // Delete is permanent and only the task's creator may do it (the backend
    // enforces this too), so it's only offered to them.
    ...(task.created_by === viewer.id
      ? [
          {
            key: 'delete',
            label: 'Delete task',
            icon: <TrashIcon size={18} color={theme.dangerText} />,
            danger: true,
            onPress: () => setDialog('delete'),
          },
        ]
      : []),
  ];

  const fileSource = (f: TaskAttachment) => ({
    uri: `${API_BASE_URL}${api.attachmentViewPath(task.id, f.id)}`,
    headers: authHeader ? { Authorization: authHeader } : undefined,
  });
  const isImage = (f: TaskAttachment) =>
    (f.file_type || '').startsWith('image/');

  async function saveUpdate() {
    const text = note.trim();
    if (!text)
      return showToast('Write the update before saving.', 'validation');
    // The assignee of a started task records progress (with an optional next
    // action); anyone else who can see the task leaves a comment.
    const asProgress = canWork && task!.status === 'IN_PROGRESS';
    const ok = asProgress
      ? await run(
          () => api.addProgress(task!.id, text, nextAction.trim() || undefined),
          'Comment added',
        )
      : await run(async () => {
          await api.addComment(task!.id, text);
        }, 'Comment added');
    if (ok) {
      setNote('');
      setNextAction('');
      loadComments();
    }
  }

  async function upload(
    file: { uri: string; name: string; type: string } | null,
  ) {
    if (!file) return;
    setBusy(true);
    try {
      await api.uploadAttachment(task!.id, file);
      showToast('File attached');
      loadFiles();
      setTab('files');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  }
  const fromPicker = (res: ImagePickerResponse) => {
    const a = res.assets?.[0];
    return a?.uri
      ? {
          uri: a.uri,
          name: a.fileName || `photo-${Date.now()}.jpg`,
          type: a.type || 'image/jpeg',
        }
      : null;
  };
  async function pickCamera() {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.CAMERA,
      );
      if (granted !== PermissionsAndroid.RESULTS.GRANTED)
        return showToast('Camera permission was denied.', 'permission');
    }
    upload(
      fromPicker(
        await launchCamera({
          mediaType: 'photo',
          quality: 0.7,
          maxWidth: 1920,
          maxHeight: 1920,
        }),
      ),
    );
  }
  async function pickGallery() {
    upload(
      fromPicker(
        await launchImageLibrary({
          mediaType: 'photo',
          quality: 0.7,
          maxWidth: 1920,
          maxHeight: 1920,
          selectionLimit: 1,
        }),
      ),
    );
  }
  async function pickDocument() {
    try {
      const [r] = await pick();
      upload({
        uri: r.uri,
        name: r.name || `file-${Date.now()}`,
        type: r.type || 'application/octet-stream',
      });
    } catch (err) {
      if (!(isErrorWithCode(err) && err.code === errorCodes.OPERATION_CANCELED))
        showToast('Could not open the file picker.', 'error');
    }
  }
  async function removeFile(f: TaskAttachment) {
    try {
      await api.deleteAttachment(task!.id, f.id);
      setFiles(list => (list || []).filter(x => x.id !== f.id));
      showToast('File removed');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  const newestFirst = [...(comments || [])].reverse();

  return (
    <View style={styles.screen}>
    <LeadWash />
    <SafeAreaView style={styles.flex} edges={['top']}>
      <ScreenHeader
        title="Task Details"
        onBack={() => navigation.goBack()}
        right={
          // The task's tools, up top as icons. On a completed/cancelled task they stay visible but
          // greyed out - the server refuses them, so a tap just explains why.
          <View style={styles.headActions}>
            {(canEditTerms || (finished && !isPlainAssignee)) && (
              <HeadIcon
                label="Edit"
                icon={<EditIcon size={18} color={theme.primary} />}
                disabled={finished}
                onPress={() => (finished ? explainFinished('edited') : navigation.navigate('NewTask', { editId: task.id }))}
              />
            )}
            {(canReassign || (finished && !isPlainAssignee)) && (
              <HeadIcon
                label="Reassign"
                icon={<SwapIcon size={18} color={theme.primary} />}
                disabled={finished}
                onPress={() => (finished ? explainFinished('reassigned') : navigation.navigate('Reassign', { taskId: task.id }))}
              />
            )}
            {(canEditTerms || (finished && !isPlainAssignee)) && (
              <HeadIcon
                label="Reschedule"
                icon={<CalendarIcon size={18} color={theme.primary} />}
                disabled={finished}
                onPress={() => (finished ? explainFinished('rescheduled') : navigation.navigate('Reschedule', { taskId: task.id }))}
              />
            )}
            {canRequestReschedule && (
              <HeadIcon
                label={pendingReq ? 'Reschedule requested' : 'Request reschedule'}
                icon={<CalendarIcon size={18} color={theme.primary} />}
                disabled={!!pendingReq}
                onPress={() => navigation.navigate('Reschedule', { taskId: task.id, request: true })}
              />
            )}
            <HeadIcon label="More" icon={<DotsIcon size={18} color={theme.primary} />} onPress={() => setDialog('menu')} />
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.primary}
            colors={[theme.primary]}
          />
        }
        keyboardShouldPersistTaps="handled"
      >
        <DetailHero task={task} meId={viewer.id} />

        {!!pendingReq && !finished && (
          <View style={styles.reqBanner}>
            {isRequester ? (
              <>
                <Text style={styles.reqTitle}>
                  You asked to move this to {fmtDateShort(pendingReq.to_due_date)}
                  {pendingReq.to_due_time ? ` at ${fmtTime(pendingReq.to_due_time)}` : ''}.
                </Text>
                <Text style={styles.reqSub}>
                  Waiting for {task.created_by_name || 'your manager'} to decide.
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.reqTitle}>
                  {pendingReq.requested_by_name || 'They'} asked to move the due date
                  {pendingReq.from_due_date ? ` from ${fmtDateShort(pendingReq.from_due_date)}` : ''} to{' '}
                  {fmtDateShort(pendingReq.to_due_date)}
                  {pendingReq.to_due_time ? ` at ${fmtTime(pendingReq.to_due_time)}` : ''}.
                </Text>
                {!!pendingReq.reason && <Text style={styles.reqSub}>{pendingReq.reason}</Text>}
              </>
            )}
            {canDecideRequest && (
              <View style={styles.sheetButtons}>
                <PrimaryButton
                  label="Reject"
                  variant="secondary"
                  style={styles.flex}
                  loading={busy}
                  onPress={() => decide(() => api.rejectRescheduleRequest(pendingReq.id), 'Request rejected')}
                />
                <PrimaryButton
                  label="Approve"
                  style={styles.flex}
                  loading={busy}
                  disabled={pendingReq.to_due_date < todayStr()}
                  onPress={() => decide(() => api.approveRescheduleRequest(pendingReq.id), 'Request approved')}
                />
              </View>
            )}
            {isRequester && (
              <PrimaryButton
                label="Withdraw"
                variant="secondary"
                loading={busy}
                onPress={() => decide(() => api.withdrawRescheduleRequest(pendingReq.id), 'Request withdrawn')}
              />
            )}
          </View>
        )}

        <View style={styles.tabs}>
          {(
            [
              ['details', 'Details'],
              ['updates', 'Comments'],
              ['files', `Files${files?.length ? ` ${files.length}` : ''}`],
              ['history', 'History'],
            ] as const
          ).map(([key, label]) => {
            const on = tab === key;
            return (
              <Pressable
                key={key}
                onPress={() => setTab(key)}
                style={[styles.tab, on && styles.tabOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.tabText, on && styles.tabTextOn]}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {tab === 'details' && (
          <>
            <Text style={styles.secLabel}>SCHEDULE</Text>
            <View style={styles.secCard}>
              <DRow icon={<CalendarIcon size={17} color="#2563EB" />} tint="#2563EB" wash="#E8F0FE" label="Due date & time">
                <Text style={styles.dValue}>{fmtDateTime(task.due_date, task.due_time)}</Text>
              </DRow>
              <DRow
                icon={<BellIcon size={17} color="#D97706" />}
                tint="#D97706"
                wash="#FEF3E2"
                label="Reminder"
                right={
                  canSetReminder ? (
                    <View style={styles.rowBtns}>
                      <Pressable
                        onPress={pickReminder}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityLabel={reminderOn ? 'Change reminder' : 'Set reminder'}
                        hitSlop={4}
                        style={({ pressed }) => [styles.rowBtn, styles.rowBtnBlue, pressed && styles.headIconPressed]}
                      >
                        {reminderOn ? <EditIcon size={16} color={theme.primary} /> : <PlusIcon size={16} color={theme.primary} />}
                      </Pressable>
                      {!!task.reminder_id && (
                        <Pressable
                          onPress={() => run(() => api.removeTaskReminder(task.id), 'Reminder removed')}
                          disabled={busy}
                          accessibilityRole="button"
                          accessibilityLabel="Remove reminder"
                          hitSlop={4}
                          style={({ pressed }) => [styles.rowBtn, styles.rowBtnRed, pressed && styles.headIconPressed]}
                        >
                          <TrashIcon size={16} color={theme.dangerText} />
                        </Pressable>
                      )}
                    </View>
                  ) : null
                }
              >
                <Text style={reminderOn ? styles.dValue : styles.remOff} numberOfLines={1}>
                  {reminderOn ? `${reminderDay}, ${fmtTime(reminderTime || '')}` : 'Off'}
                </Text>
              </DRow>
              <DRow
                icon={<RepeatIcon size={17} color="#7C3AED" />}
                tint="#7C3AED"
                wash="#F1EBFE"
                label="Repeats"
                right={
                  task.series_id ? (
                    <Pressable
                      onPress={() => setDialog('series')}
                      accessibilityRole="button"
                      accessibilityLabel="See the repeat schedule"
                      hitSlop={4}
                      style={({ pressed }) => [styles.rowBtn, styles.rowBtnViolet, pressed && styles.headIconPressed]}
                    >
                      <ChevronRightIcon size={16} color="#7C3AED" />
                    </Pressable>
                  ) : null
                }
              >
                <Text style={styles.dValue}>{task.series_id ? 'Recurring' : 'One time'}</Text>
              </DRow>
              {!!task.started_at && (
                <DRow icon={<ClockIcon size={17} color="#0891B2" />} tint="#0891B2" wash="#E3F5F9" label="Time worked">
                  <Text style={styles.dValue}>{fmtWorked(timeWorkedMs(task))}</Text>
                </DRow>
              )}
              {!!task.completed_at && (
                <DRow icon={<CheckCircleIcon size={17} color="#059669" />} tint="#059669" wash="#E3F6EE" label="Completed">
                  <Text style={styles.dValue}>{fmtTimestamp(task.completed_at)}</Text>
                </DRow>
              )}
            </View>

            <Text style={styles.secLabel}>PEOPLE</Text>
            <View style={styles.secCard}>
              <DRow icon={<PersonIcon size={17} color="#2563EB" />} tint="#2563EB" wash="#E8F0FE" label="Assigned to">
                <View style={styles.person}>
                  <Avatar name={task.assigned_to_name} id={task.assigned_to} size={24} />
                  <Text style={styles.personName} numberOfLines={1}>
                    {task.assigned_to_name}
                    {task.assigned_to === viewer.id ? ' (you)' : ''}
                  </Text>
                </View>
              </DRow>
              <DRow icon={<PersonIcon size={17} color="#4F46E5" />} tint="#4F46E5" wash="#ECEBFD" label="Created by">
                <View style={styles.person}>
                  <Avatar name={task.created_by_name} id={task.created_by} size={24} />
                  <Text style={styles.personName} numberOfLines={1}>
                    {task.created_by_name ?? ''}
                    {task.created_by === viewer.id ? ' (you)' : ''}
                  </Text>
                </View>
              </DRow>
              <DRow icon={<ClockIcon size={17} color="#64748B" />} tint="#64748B" wash="#EEF1F5" label="Created on">
                <Text style={styles.dValue}>{fmtTimestamp(task.created_at)}</Text>
              </DRow>
            </View>

            {!!task.description && (
              <>
                <Text style={styles.secLabel}>DESCRIPTION</Text>
                <View style={[styles.secCard, styles.noteCard]}>
                  <Text style={styles.descText}>{task.description}</Text>
                </View>
              </>
            )}
            {!!task.completion_note && (
              <>
                <Text style={styles.secLabel}>COMPLETION NOTE</Text>
                <View style={[styles.secCard, styles.noteCard, styles.noteDone]}>
                  <Text style={styles.descText}>{task.completion_note}</Text>
                </View>
              </>
            )}
          </>
        )}

        {tab === 'details' && !!task.series_id && (() => {
          const done = occurrences.filter(o => o.kind === 'Done for' || o.kind === 'Done late for').length;
          const missedN = occurrences.filter(o => o.kind === 'Missed').length;
          const skipped = occurrences.filter(o => o.kind === 'Skipped').length;
          const rate = done + missedN > 0 ? Math.round((done * 100) / (done + missedN)) : 0;
          const rateColor = rate >= 80 ? '#059669' : rate >= 50 ? '#D97706' : '#DC2626';
          // The last 14 dates, oldest on the left; while the task is open its current date is the
          // last block, in the same blue as the Current row below.
          const recent = occurrences.slice(0, finished ? 14 : 13).reverse();
          const shown = occAll ? occurrences : occurrences.slice(0, 5);
          return (
            <>
              <Text style={styles.secLabel}>OCCURRENCES</Text>
              <View style={[styles.secCard, styles.occCard]}>
                {/* Completion rate: label and figure on one line, a slim bar, then the three counts */}
                <View style={styles.rateRow}>
                  <Text style={styles.rateLabel}>Completion rate</Text>
                  <Text style={styles.rateValue}>
                    {rate}
                    <Text style={styles.ratePct}>%</Text>
                  </Text>
                </View>
                <View style={styles.rateTrack}>
                  <View style={[styles.rateFill, { width: `${rate}%`, backgroundColor: rateColor }]} />
                </View>
                <View style={styles.countRow}>
                  {(
                    [
                      ['Done', done, theme.success],
                      ['Missed', missedN, theme.danger],
                      ['Skipped', skipped, theme.textMuted],
                    ] as const
                  ).map(([label, n, color], idx) => (
                    <View key={label} style={[styles.countCol, idx > 0 && styles.countSplit]}>
                      <Text style={styles.countNum}>{n}</Text>
                      <View style={styles.countLabelRow}>
                        <View style={[styles.legendDot, { backgroundColor: color }]} />
                        <Text style={styles.legendText}>{label}</Text>
                      </View>
                    </View>
                  ))}
                </View>

                {recent.length > 0 && (
                  <View style={styles.stripBox}>
                    <View style={styles.stripHead}>
                      <Text style={styles.stripLabel}>Last {recent.length + (finished ? 0 : 1)} dates</Text>
                      <Text style={styles.stripHint}>Newest →</Text>
                    </View>
                    <View style={styles.strip}>
                      {recent.map(o => (
                        <View
                          key={o.id}
                          style={[
                            styles.stripCell,
                            {
                              backgroundColor:
                                o.kind === 'Done for'
                                  ? theme.success
                                  : o.kind === 'Done late for'
                                  ? '#FBBF24'
                                  : o.kind === 'Missed'
                                  ? softTint(theme, '#EF4444', '#F6CFCF', 0.3)
                                  : theme.border,
                            },
                          ]}
                        />
                      ))}
                      {!finished && <View style={[styles.stripCell, { backgroundColor: theme.primary }]} />}
                    </View>
                  </View>
                )}

                <View style={styles.occList}>
                  {!finished && (
                    <OccRow
                      highlight
                      date={String(task.due_date).slice(0, 10)}
                      color={theme.primary}
                      wash={theme.primarySoftBg}
                      label={`Current · ${STATE_META[state].label}`}
                    />
                  )}
                  {shown.map(o => {
                    const k = OCCURRENCE_KIND[o.kind];
                    const lateable = o.kind === 'Missed' && missed.includes(o.date) && canMarkLate;
                    return (
                      <OccRow
                        key={o.id}
                        date={o.date}
                        color={k.color(theme)}
                        wash={k.bg(theme)}
                        label={k.label}
                        sub={[o.by ? `by ${o.by}` : '', o.note].filter(Boolean).join(' · ')}
                        action={
                          lateable ? (
                            <Pressable
                              onPress={() => run(() => api.markDoneLate(task.id, o.date), `${fmtDateShort(o.date)} marked done`)}
                              disabled={busy}
                              accessibilityRole="button"
                              accessibilityLabel={`Mark ${fmtDateShort(o.date)} done late`}
                              style={({ pressed }) => [styles.lateBtn, pressed && styles.headIconPressed]}
                            >
                              <CheckCircleIcon size={13} color={theme.primary} />
                              <Text style={styles.lateBtnText}>Mark done</Text>
                            </Pressable>
                          ) : null
                        }
                      />
                    );
                  })}
                </View>
                {occurrences.length > 5 && (
                  <Pressable onPress={() => setOccAll(v => !v)} accessibilityRole="button" style={({ pressed }) => [styles.occMore, pressed && styles.headIconPressed]}>
                    <Text style={styles.occMoreText}>{occAll ? 'Show less' : `Show all ${occurrences.length} dates`}</Text>
                    <View style={occAll && styles.flip}>
                      <ChevronDownIcon size={15} color={theme.primary} />
                    </View>
                  </Pressable>
                )}
                {history === null && <SectionSkeleton />}
              </View>
            </>
          );
        })()}

        {tab === 'updates' && (
          <>
            {task.status === 'PAUSED' && (
              <View style={[styles.progress, { backgroundColor: theme.warningBg }]}>
                <PauseIcon size={20} color={theme.warningText} />
                <View style={styles.flex}>
                  <Text style={[styles.progressTitle, { color: theme.warningText }]}>Task paused</Text>
                  {!!task.paused_at && (
                    <Text style={[styles.progressSub, { color: theme.warningText }]}>
                      On hold since {fmtTimestamp(task.paused_at)}
                    </Text>
                  )}
                </View>
              </View>
            )}
            {task.status === 'IN_PROGRESS' && (
              <View style={styles.progress}>
                <PlayIcon size={20} color={theme.success} />
                <View style={styles.flex}>
                  <Text style={styles.progressTitle}>Task in Progress</Text>
                  {!!task.started_at && (
                    <Text style={styles.progressSub}>
                      Started at {fmtTimestamp(task.started_at)}
                    </Text>
                  )}
                </View>
              </View>
            )}
            {!!task.next_action && (
              <Card style={styles.sectionCard}>
                <View style={styles.cardHead}>
                  <ClockIcon size={16} color={theme.primary} />
                  <Text style={styles.cardTitle}>Next Action</Text>
                </View>
                <Text style={styles.descText}>
                  {task.next_action}
                  {task.next_action_date
                    ? ` · ${fmtDateShort(task.next_action_date)}`
                    : ''}
                </Text>
              </Card>
            )}
            <View style={[styles.secCard, styles.cCard]}>
              <View style={styles.cHead}>
                <View style={[styles.dIcon, { backgroundColor: softTint(theme, '#2563EB', '#E8F0FE') }]}>
                  <MessageIcon size={17} color="#2563EB" />
                </View>
                <Text style={styles.cTitle}>Comments</Text>
                {!!comments?.length && (
                  <View style={styles.cCount}>
                    <Text style={styles.cCountText}>{comments.length}</Text>
                  </View>
                )}
              </View>
              {comments === null && <SectionSkeleton />}
              {comments?.length === 0 && (
                <View style={styles.cEmpty}>
                  <View style={styles.cEmptyIcon}>
                    <MessageIcon size={24} color={theme.primary} />
                  </View>
                  <Text style={styles.cEmptyTitle}>No comments yet</Text>
                  <Text style={styles.cEmptySub}>Share an update or ask a question about this task.</Text>
                </View>
              )}
              {newestFirst.map(c => (
                <View key={c.id} style={styles.cItem}>
                  <Avatar name={c.user_name} id={c.user_id} size={32} />
                  <View style={styles.cBubble}>
                    <View style={styles.updateHead}>
                      <Text style={styles.updateName} numberOfLines={1}>
                        {c.user_name}
                      </Text>
                      <Text style={styles.updateTime}>{timeAgo(c.created_at)}</Text>
                    </View>
                    <Text style={styles.updateText}>{c.comment}</Text>
                  </View>
                </View>
              ))}
              {/* Looks like a message box; opens the comment sheet. */}
              <Pressable
                onPress={() => setDialog('update')}
                accessibilityRole="button"
                accessibilityLabel="Add comment"
                style={({ pressed }) => [styles.composer, pressed && styles.headIconPressed]}
              >
                <Text style={styles.composerText}>Write a comment…</Text>
                <View style={styles.composerSend}>
                  <SendIcon size={15} color="#FFFFFF" />
                </View>
              </Pressable>
            </View>
          </>
        )}

        {tab === 'files' && (
          <View style={[styles.secCard, styles.cCard]}>
            <View style={styles.cHead}>
              <View style={[styles.dIcon, { backgroundColor: softTint(theme, '#0891B2', '#E3F5F9') }]}>
                <PaperclipIcon size={17} color="#0891B2" />
              </View>
              <Text style={styles.cTitle}>Files</Text>
              {!!files?.length && (
                <View style={styles.cCount}>
                  <Text style={styles.cCountText}>{files.length}</Text>
                </View>
              )}
            </View>
            {files === null && <SectionSkeleton />}
            {files?.map(f => {
              const ext = (f.file_name.split('.').pop() || '').toUpperCase().slice(0, 4);
              return (
                <View key={f.id} style={styles.fileCard}>
                  <Pressable
                    onPress={() => (isImage(f) ? setPreview(f) : showToast('Only images can be previewed in the app.', 'validation'))}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${f.file_name}`}
                    style={styles.fileMain}
                  >
                    {isImage(f) && authHeader ? (
                      <Image source={fileSource(f)} style={styles.thumb} />
                    ) : (
                      <View style={[styles.thumb, styles.fileIcon]}>
                        <DocumentIcon size={20} color={theme.primary} />
                        {!!ext && <Text style={styles.fileExt}>{ext}</Text>}
                      </View>
                    )}
                    <View style={styles.flex}>
                      <Text style={styles.fileName} numberOfLines={1}>
                        {f.file_name}
                      </Text>
                      <Text style={styles.fileMeta} numberOfLines={1}>
                        {[formatBytes(f.file_size), f.uploaded_by_name, timeAgo(f.created_at)].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable
                    onPress={() => removeFile(f)}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${f.file_name}`}
                    style={({ pressed }) => [styles.rowBtn, styles.rowBtnRed, pressed && styles.headIconPressed]}
                  >
                    <TrashIcon size={15} color={theme.dangerText} />
                  </Pressable>
                </View>
              );
            })}
            {/* A dashed drop zone: the empty state, and "add another" below a list */}
            <Pressable
              onPress={() => setDialog('upload')}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Attach a file"
              style={({ pressed }) => [styles.drop, !!files?.length && styles.dropSmall, pressed && styles.headIconPressed]}
            >
              <View style={[styles.dropIcon, !!files?.length && styles.dropIconSmall]}>
                <UploadIcon size={files?.length ? 16 : 22} color={theme.primary} />
              </View>
              {files?.length ? (
                <Text style={styles.dropTitleSmall}>Attach another file</Text>
              ) : (
                <>
                  <Text style={styles.dropTitle}>Attach a file</Text>
                  <Text style={styles.dropSub}>Take a photo, pick from the gallery or add a document</Text>
                </>
              )}
            </Pressable>
          </View>
        )}

        {tab === 'history' && (
          <View style={[styles.secCard, styles.cCard]}>
            <View style={styles.cHead}>
              <View style={[styles.dIcon, { backgroundColor: softTint(theme, '#4F46E5', '#ECEBFD') }]}>
                <HistoryIcon size={17} color="#4F46E5" />
              </View>
              <Text style={styles.cTitle}>Activity</Text>
              {!!history?.length && (
                <View style={styles.cCount}>
                  <Text style={styles.cCountText}>{history.length}</Text>
                </View>
              )}
            </View>
            {history === null && <SectionSkeleton />}
            {/* Newest first: a coloured icon per kind of change on a rail, the note in a soft bubble */}
            {(() => {
              const list = [...(history ?? [])].reverse();
              const shown = histAll ? list : list.slice(0, 8);
              return (
                <View style={styles.tl}>
                  {shown.map((h, idx) => {
                    // A date the task rolled past unfinished is logged as a reschedule whose note starts "Missed".
                    const isMiss = h.action === 'RESCHEDULE' && /^Missed /.test(h.note || '');
                    const look = isMiss ? HISTORY_LOOK.MISSED : HISTORY_LOOK[h.action] ?? HISTORY_LOOK.UPDATE;
                    const Icon = look.icon;
                    const shownNote = (h.note || '').replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (d) => fmtDateShort(d));
                    return (
                      <View key={h.id} style={styles.tlRow}>
                        <View style={styles.tlRail}>
                          <View style={[styles.tlDot, { backgroundColor: softTint(theme, look.color, look.wash) }]}>
                            <Icon size={15} color={look.color} />
                          </View>
                          {idx < shown.length - 1 && <View style={styles.tlLine} />}
                        </View>
                        <View style={styles.tlBody}>
                          <View style={styles.tlHead}>
                            <Text style={[styles.tlTitle, { color: look.color }]}>{isMiss ? 'Missed' : HISTORY_LABEL[h.action] || h.action}</Text>
                            <Text style={styles.tlTime}>{timeAgo(h.changed_at)}</Text>
                          </View>
                          {!!h.changed_by_name && <Text style={styles.tlBy}>by {h.changed_by_name}</Text>}
                          {!!shownNote && (
                            <View style={styles.tlNote}>
                              <Text style={styles.tlNoteText}>{shownNote}</Text>
                            </View>
                          )}
                          <Text style={styles.tlStamp}>{fmtTimestamp(h.changed_at)}</Text>
                        </View>
                      </View>
                    );
                  })}
                  {list.length > 8 && (
                    <Pressable onPress={() => setHistAll(v => !v)} accessibilityRole="button" style={({ pressed }) => [styles.occMore, pressed && styles.headIconPressed]}>
                      <Text style={styles.occMoreText}>{histAll ? 'Show less' : `Show all ${list.length} changes`}</Text>
                      <View style={histAll && styles.flip}>
                        <ChevronDownIcon size={15} color={theme.primary} />
                      </View>
                    </Pressable>
                  )}
                </View>
              );
            })()}
          </View>
        )}
      </ScrollView>

      {/* The one main step (Start / Pause + Completed / Resume); the other tools are in the header. */}
      {canWork && (task.status === 'OPEN' || task.status === 'IN_PROGRESS' || task.status === 'PAUSED') ? (
      <SafeAreaView edges={['bottom']} style={styles.footer}>
        {canWork && task.status === 'OPEN' && (
          <PrimaryButton
            label="Start Task"
            icon={<PlayIcon size={18} color={theme.textOnPrimary} />}
            loading={busy}
            onPress={() => run(() => api.startTask(task.id), 'Task started')}
          />
        )}
        {canWork && task.status === 'IN_PROGRESS' && (
          // Pause (asks for a reason) next to one-tap Completed.
          <View style={styles.footerRow}>
            <PrimaryButton
              label="Pause"
              variant="secondary"
              icon={<PauseIcon size={18} color={theme.primary} />}
              style={styles.flex}
              onPress={() => {
                setReason('');
                setDialog('pause');
              }}
            />
            <PrimaryButton
              label="Completed"
              icon={<CheckCircleIcon size={18} color={theme.textOnPrimary} />}
              style={styles.flex}
              loading={busy}
              onPress={() =>
                run(async () => {
                  const done = await api.completeTask(task.id);
                  notifyLocal(done, 'completed');
                  return done;
                }, task.series_id ? 'Done for this date - moved to its next date' : null)
              }
            />
          </View>
        )}
        {canWork && task.status === 'PAUSED' && (
          // A paused task must be resumed before it can be completed (backend rule).
          <PrimaryButton
            label="Resume"
            icon={<PlayIcon size={18} color={theme.textOnPrimary} />}
            loading={busy}
            onPress={() => run(() => api.resumeTask(task.id), 'Task resumed')}
          />
        )}
      </SafeAreaView>
      ) : (
        <SafeAreaView edges={['bottom']} />
      )}

      <ActionSheet
        visible={dialog === 'menu'}
        onClose={() => setDialog(null)}
        title="More options"
        actions={menu}
      />

      <Sheet
        visible={dialog === 'update'}
        onClose={() => setDialog(null)}
        title="Add Comment"
      >
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="Write a comment"
          placeholderTextColor={theme.textMuted}
          style={[styles.input, styles.multi]}
          multiline
          maxLength={5000}
        />
        {canWork && task.status === 'IN_PROGRESS' && (
          <TextInput
            value={nextAction}
            onChangeText={setNextAction}
            placeholder="Next action (optional)"
            placeholderTextColor={theme.textMuted}
            style={styles.input}
            maxLength={255}
          />
        )}
        <PrimaryButton label="Save" loading={busy} onPress={saveUpdate} />
      </Sheet>

      <Sheet
        visible={dialog === 'delete'}
        onClose={() => setDialog(null)}
        title="Delete this task?"
      >
        <Text style={styles.sheetText}>
          “{task.title}” will be permanently deleted with all its comments,
          files and history. This can’t be undone.
        </Text>
        <View style={styles.sheetButtons}>
          <PrimaryButton
            label="Keep it"
            variant="secondary"
            style={styles.flex}
            onPress={() => setDialog(null)}
          />
          <PrimaryButton
            label="Delete"
            variant="brand"
            style={styles.flex}
            loading={busy}
            onPress={async () => {
              const ok = await run(async () => {
                await api.deleteTask(task.id);
              }, 'Task deleted');
              if (ok) {
                removeTask(task.id);
                navigation.goBack();
              }
            }}
          />
        </View>
      </Sheet>

      <Sheet
        visible={dialog === 'pause'}
        onClose={() => setDialog(null)}
        title="Pause this task?"
      >
        <Text style={styles.sheetText}>
          The timer stops until you resume. The due date doesn’t change.
        </Text>
        <TextInput
          value={reason}
          onChangeText={setReason}
          placeholder="Why are you pausing? (required)"
          placeholderTextColor={theme.textMuted}
          style={[styles.input, styles.multi]}
          multiline
          maxLength={500}
        />
        <PrimaryButton
          label="Pause task"
          icon={<PauseIcon size={18} color={theme.textOnPrimary} />}
          loading={busy}
          disabled={!reason.trim()}
          onPress={() => run(() => api.pauseTask(task.id, reason.trim()), 'Task paused')}
        />
      </Sheet>

      <Sheet
        visible={dialog === 'skip'}
        onClose={() => setDialog(null)}
        title="Skip this occurrence?"
      >
        <Text style={styles.sheetText}>
          {fmtDateShort(String(task.due_date).slice(0, 10))} is skipped and the
          task moves to its next date. The schedule stays as it is.
        </Text>
        <TextInput
          value={reason}
          onChangeText={setReason}
          placeholder="Reason (optional)"
          placeholderTextColor={theme.textMuted}
          style={styles.input}
        />
        <PrimaryButton
          label="Skip occurrence"
          variant="brand"
          loading={busy}
          onPress={() =>
            run(
              () => api.skipTask(task.id, reason.trim() || undefined),
              'Occurrence skipped',
            )
          }
        />
      </Sheet>

      <ActionSheet
        visible={dialog === 'upload'}
        onClose={() => setDialog(null)}
        title="Attach a file"
        actions={[
          {
            key: 'cam',
            label: 'Take a photo',
            icon: <CameraIcon size={18} color={theme.primary} />,
            onPress: pickCamera,
          },
          {
            key: 'gal',
            label: 'Choose from gallery',
            icon: <GalleryIcon size={18} color={theme.primary} />,
            onPress: pickGallery,
          },
          {
            key: 'doc',
            label: 'Pick a document',
            icon: <DocumentIcon size={18} color={theme.primary} />,
            onPress: pickDocument,
          },
        ]}
      />

      <DateSheet
        visible={dialog === 'remDate'}
        onClose={() => setDialog(null)}
        value={remDate}
        onPick={(d) => {
          setRemDate(d);
          setTimeout(() => setDialog('remTime'), 250);
        }}
        minDate={todayStr()}
        title="Reminder date"
      />
      <TimeSheet
        visible={dialog === 'remTime'}
        onClose={() => setDialog(null)}
        value={remTime}
        onPick={(t) => saveReminder(t || '09:00')}
        allowNone={false}
      />
      {!!task.series_id && (
        <SeriesSheet
          visible={dialog === 'series'}
          onClose={() => setDialog(null)}
          seriesId={task.series_id}
          allowManage={canEditTerms || task.created_by === viewer.id}
          onChanged={refreshList}
        />
      )}

      <Modal
        visible={!!preview}
        transparent
        animationType="fade"
        onRequestClose={() => setPreview(null)}
        statusBarTranslucent
      >
        <SafeAreaView style={styles.previewWrap}>
          {preview && (
            <Image
              source={fileSource(preview)}
              style={styles.previewImg}
              resizeMode="contain"
            />
          )}
          <Pressable
            style={[styles.previewClose, { top: spacing.xxl }]}
            onPress={() => setPreview(null)}
            accessibilityLabel="Close preview"
          >
            <CloseIcon size={20} color={theme.textPrimary} />
          </Pressable>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
    </View>
  );
}

/** Colours on the dark header card: each state and due line in a shade that reads on deep blue. */
const HERO_STATE: Record<string, string> = {
  overdue: '#F87171',
  progress: '#C4B5FD',
  paused: '#FCD34D',
  today: '#FCD34D',
  upcoming: '#93C5FD',
  open: '#93C5FD',
  done: '#6EE7B7',
  cancelled: '#CBD5E1',
};
const HERO_DUE = { late: '#FCA5A5', soon: '#FCD34D', ok: '#A7F3D0', muted: '#C7D6F5' } as const;

/** The top of Task Details: state, priority and repeat as chips, the title, then due date and assignee. */
function DetailHero({ task, meId }: { task: WorkTask; meId: number }) {
  const { styles } = useCrmStyles(factory);
  const state = taskState(task);
  // dueInfo counts whole days; a task due earlier today whose time has passed is already overdue.
  const info = dueInfo(task);
  const due = state === 'overdue' && info.tone !== 'late' ? { text: 'Overdue today', tone: 'late' as const } : info;
  // A long title: a size smaller, three lines, and More / Less to read the rest.
  const long = task.title.length > 70;
  const [fullTitle, setFullTitle] = useState(false);
  return (
    <View style={styles.hero}>
      <GradientFill from="#1E40AF" to="#172554" />
      <View style={styles.heroBubble} pointerEvents="none" />
      <View style={styles.heroBubbleLow} pointerEvents="none" />
      <View style={styles.heroChips}>
        <View style={styles.heroChip}>
          <View style={[styles.heroDot, { backgroundColor: HERO_STATE[state] }]} />
          <Text style={styles.heroChipText}>{STATE_META[state].label}</Text>
        </View>
        <View style={styles.heroChip}>
          <FlagIcon size={11} color={task.priority === 'HIGH' ? '#FCA5A5' : '#C7D6F5'} />
          <Text style={styles.heroChipText}>{PRIORITY_META[task.priority].label} priority</Text>
        </View>
        {!!task.series_id && (
          <View style={styles.heroChip}>
            <RepeatIcon size={11} color="#C7D6F5" />
            <Text style={styles.heroChipText}>Recurring</Text>
          </View>
        )}
      </View>
      <Text style={[styles.heroTitle, long && styles.heroTitleLong]} numberOfLines={fullTitle ? undefined : 3}>
        {task.title}
      </Text>
      {long && (
        <Pressable onPress={() => setFullTitle((v) => !v)} hitSlop={8} accessibilityRole="button" style={styles.heroMore}>
          <Text style={styles.heroMoreText}>{fullTitle ? 'Less' : 'More'}</Text>
        </Pressable>
      )}
      {!!task.task_type && <Text style={styles.heroType}>{task.task_type}</Text>}
      <View style={styles.heroDivider} />
      <View style={styles.heroMeta}>
        <View style={styles.flex}>
          <Text style={styles.heroMetaLabel}>DUE</Text>
          <Text style={styles.heroMetaValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
            {fmtDateTime(task.due_date, task.due_time)}
          </Text>
          <Text style={[styles.heroDue, { color: HERO_DUE[due.tone] }]} numberOfLines={1}>
            {due.text}
          </Text>
        </View>
        <View style={styles.heroMetaSplit} />
        <View style={styles.flex}>
          <Text style={styles.heroMetaLabel}>ASSIGNED TO</Text>
          <View style={styles.heroPerson}>
            <Avatar name={task.assigned_to_name} id={task.assigned_to} size={24} />
            <Text style={[styles.heroMetaValue, styles.heroPersonName]} numberOfLines={1}>
              {task.assigned_to === meId ? 'You' : task.assigned_to_name}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

/** One details line: a tinted icon tile, a small grey label, and the value under it. */
function DRow({ icon, tint, wash, label, children, right }: { icon: React.ReactNode; tint: string; wash: string; label: string; children: React.ReactNode; right?: React.ReactNode }) {
  const { styles, theme } = useCrmStyles(factory);
  return (
    <View style={styles.dRow}>
      <View style={[styles.dIcon, { backgroundColor: softTint(theme, tint, wash) }]}>{icon}</View>
      <View style={styles.flex}>
        <Text style={styles.dLabel}>{label}</Text>
        {children}
      </View>
      {right}
    </View>
  );
}

const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** One date of a repeating task: a calendar tile, the weekday, its status chip and an optional action. */
function OccRow({ date, color, wash, label, sub, action, highlight }: { date: string; color: string; wash: string; label: string; sub?: string; action?: React.ReactNode; highlight?: boolean }) {
  const { styles } = useCrmStyles(factory);
  const d = parseDate(date);
  return (
    <View style={styles.occRow2}>
      {/* Plain calendar tile; only the current date is tinted. */}
      <View style={[styles.dayTile, highlight && { backgroundColor: wash, borderColor: wash }]}>
        <Text style={[styles.dayNum, highlight && { color }]}>{d.getDate()}</Text>
        <Text style={[styles.dayMon, highlight && { color }]}>{MONTH_SHORT[d.getMonth()]}</Text>
      </View>
      <View style={styles.flex}>
        <Text style={styles.occWeekday}>
          {WEEKDAY_LONG[d.getDay()]}
          <Text style={styles.occYear}> · {d.getFullYear()}</Text>
        </Text>
        <View style={styles.occChipRow}>
          <View style={styles.occChip}>
            <View style={[styles.occChipDot, { backgroundColor: color }]} />
            <Text style={[styles.occChipText, { color }]}>{label}</Text>
          </View>
          {!!sub && (
            <Text style={styles.occSubText} numberOfLines={1}>
              {sub}
            </Text>
          )}
        </View>
      </View>
      {action}
    </View>
  );
}

type IconC = React.ComponentType<{ size?: number; color?: string }>;
/** How each kind of change looks in the Activity timeline. */
const HISTORY_LOOK: Record<string, { icon: IconC; color: string; wash: string }> = {
  CREATE: { icon: PlusIcon, color: '#2563EB', wash: '#E8F0FE' },
  START: { icon: PlayIcon, color: '#7C3AED', wash: '#F1EBFE' },
  RESUME: { icon: PlayIcon, color: '#7C3AED', wash: '#F1EBFE' },
  UPDATE: { icon: EditIcon, color: '#0891B2', wash: '#E3F5F9' },
  COMPLETE: { icon: CheckCircleIcon, color: '#059669', wash: '#E3F6EE' },
  PAUSE: { icon: PauseIcon, color: '#D97706', wash: '#FEF3E2' },
  RESCHEDULE: { icon: CalendarIcon, color: '#EA580C', wash: '#FFEDE0' },
  REASSIGN: { icon: SwapIcon, color: '#4F46E5', wash: '#ECEBFD' },
  SKIP: { icon: SkipIcon, color: '#64748B', wash: '#EEF1F5' },
  CANCEL: { icon: CloseIcon, color: '#64748B', wash: '#EEF1F5' },
  REOPEN: { icon: RepeatIcon, color: '#2563EB', wash: '#E8F0FE' },
  MISSED: { icon: CloseIcon, color: '#DC2626', wash: '#FDE8E8' },
};

/** A round tool button in the header (Edit, Reassign, Reschedule, More). */
function HeadIcon({ icon, label, onPress, disabled }: { icon: React.ReactNode; label: string; onPress: () => void; disabled?: boolean }) {
  const { styles } = useCrmStyles(factory);
  return (
    <Pressable
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [styles.headIcon, disabled && styles.headIconOff, pressed && styles.headIconPressed]}
    >
      {icon}
    </Pressable>
  );
}

/** Time actually worked: start -> now (or -> the pause / completion), minus earlier pauses. */
function timeWorkedMs(t: WorkTask): number {
  if (!t.started_at) return 0;
  const end =
    t.status === 'PAUSED' && t.paused_at
      ? new Date(t.paused_at).getTime()
      : t.completed_at
        ? new Date(t.completed_at).getTime()
        : Date.now();
  return Math.max(0, end - new Date(t.started_at).getTime() - (Number(t.paused_seconds) || 0) * 1000);
}

function fmtWorked(ms: number): string {
  const mins = Math.floor(ms / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${m}m` : `${m}m`;
}
