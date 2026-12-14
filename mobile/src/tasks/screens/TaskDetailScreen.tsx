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
  AlertCircleIcon,
  BellIcon,
  CalendarIcon,
  CameraIcon,
  CheckCircleIcon,
  ClockIcon,
  CloseIcon,
  DocumentIcon,
  GalleryIcon,
  PersonIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  TagIcon,
} from '../../components/icons';
import { getToken } from '../../auth/tokenStorage';
import { API_BASE_URL } from '../../config/env';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmEmptyState, CrmSkeleton } from '../../crm/ui/CrmScreen';
import { PrimaryButton } from '../../crm/ui/PrimaryButton';
import { StatusBadge } from '../../crm/ui/StatusBadge';
import { radii, spacing, typography } from '../../theme';
import * as api from '../api';
import {
  addDays,
  fmtDateShort,
  fmtDateTime,
  fmtTime,
  fmtTimestamp,
  formatBytes,
  isFinished,
  timeAgo,
  todayStr,
} from '../format';
import type { TaskStackParamList } from '../navigation';
import { errorMessage, useTasks } from '../TasksContext';
import { STATE_META, taskState } from '../theme';
import type {
  TaskAttachment,
  TaskComment,
  TaskHistoryEntry,
  WorkTask,
} from '../types';
import {
  Avatar,
  Card,
  InfoRow,
  inputStyle,
  PriorityPill,
  ScreenHeader,
  TaskStatePill,
  TaskSummaryCard,
} from '../ui/parts';
import { ActionSheet, DateSheet, Sheet, TimeSheet, type SheetAction } from '../ui/sheets';
import { SeriesSheet } from '../ui/SeriesSheet';
import {
  DotsIcon,
  EditIcon,
  HistoryIcon,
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
  },
  tabs: {
    flexDirection: 'row' as const,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
    marginTop: spacing.md,
    marginBottom: spacing.md,
  },
  tab: { flex: 1, alignItems: 'center' as const, paddingVertical: spacing.sm },
  tabOn: {
    borderBottomWidth: 2.5,
    borderBottomColor: t.primary,
    marginBottom: -1,
  },
  tabText: { ...typography.bodyMedium, color: t.textMuted },
  tabTextOn: { color: t.primary },
  // Shrinks and wraps next to the avatar instead of running past the card edge.
  personName: { ...typography.bodyMedium, color: t.textPrimary, flexShrink: 1 },
  link: { ...typography.bodyMedium, color: t.primary },
  // Reminder: the time on one line, its buttons under it - fits any phone width
  remBox: { gap: 6, flex: 1 },
  remWhen: { ...typography.bodyMedium, color: t.textPrimary },
  remOff: { ...typography.bodyMedium, color: t.textMuted },
  remActions: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6 },
  remPill: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 3, minHeight: 28, paddingHorizontal: 8, borderRadius: 14, backgroundColor: t.primarySoftBg },
  remPillDanger: { backgroundColor: t.dangerBg },
  remPillText: { ...typography.captionMedium, color: t.primary },
  remPillTextDanger: { color: t.dangerText },
  // A repeating task's dates (Occurrences card): Done / Missed / Skipped, newest first.
  occHead: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, marginBottom: spacing.sm },
  occTitle: { ...typography.bodyMedium, color: t.textPrimary },
  occSum: { ...typography.caption, color: t.textMuted },
  occLine: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, paddingVertical: spacing.xs },
  occIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center' as const, justifyContent: 'center' as const },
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
    borderRadius: radii.sm,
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
    backgroundColor: t.surface,
    borderTopWidth: 1,
    borderTopColor: t.border,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  footerRow: { flexDirection: 'row' as const, gap: spacing.sm },
  actions: {
    flexDirection: 'row' as const,
    justifyContent: 'space-around' as const,
    paddingVertical: spacing.sm,
  },
  action: {
    alignItems: 'center' as const,
    gap: 4,
    minWidth: 64,
    paddingVertical: 4,
  },
  actionText: { ...typography.caption, color: t.textSecondary },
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
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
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
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScreenHeader title="Task Details" onBack={() => navigation.goBack()} />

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
        <TaskSummaryCard task={task} right={<TaskStatePill task={task} />} />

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
          <Card>
            <InfoRow
              icon={<AlertCircleIcon size={18} color={theme.textMuted} />}
              label="Status"
            >
              <StatusBadge
                label={STATE_META[state].label}
                tone={STATE_META[state].tone}
                dot={false}
              />
            </InfoRow>
            <InfoRow
              icon={<AlertCircleIcon size={18} color={theme.textMuted} />}
              label="Priority"
            >
              <PriorityPill priority={task.priority} />
            </InfoRow>
            {!!task.task_type && (
              <InfoRow
                icon={<TagIcon size={18} color={theme.textMuted} />}
                label="Task Type"
              >
                {task.task_type}
              </InfoRow>
            )}
            <InfoRow
              icon={<PersonIcon size={18} color={theme.textMuted} />}
              label="Assigned To"
            >
              <View style={styles.person}>
                <Avatar
                  name={task.assigned_to_name}
                  id={task.assigned_to}
                  size={26}
                />
                <Text style={styles.personName}>
                  {task.assigned_to_name}
                  {task.assigned_to === viewer.id ? ' (you)' : ''}
                </Text>
              </View>
            </InfoRow>
            <InfoRow
              icon={<CalendarIcon size={18} color={theme.textMuted} />}
              label="Due Date & Time"
            >
              {fmtDateTime(task.due_date, task.due_time)}
            </InfoRow>
            <InfoRow
              icon={<BellIcon size={18} color={theme.textMuted} />}
              label="Reminder"
            >
              <View style={styles.remBox}>
                <Text style={reminderOn ? styles.remWhen : styles.remOff} numberOfLines={1}>
                  {reminderOn ? `${reminderDay}, ${fmtTime(reminderTime || '')}` : 'Off'}
                </Text>
                {canSetReminder && (
                  <View style={styles.remActions}>
                    <Pressable onPress={pickReminder} disabled={busy} accessibilityRole="button" hitSlop={4} style={styles.remPill}>
                      {reminderOn ? <EditIcon size={12} color={theme.primary} /> : <BellIcon size={12} color={theme.primary} />}
                      <Text style={styles.remPillText}>{reminderOn ? 'Change' : 'Set reminder'}</Text>
                    </Pressable>
                    {!!task.reminder_id && (
                      <Pressable
                        onPress={() => run(() => api.removeTaskReminder(task.id), 'Reminder removed')}
                        disabled={busy}
                        accessibilityRole="button"
                        hitSlop={4}
                        style={[styles.remPill, styles.remPillDanger]}
                      >
                        <TrashIcon size={12} color={theme.dangerText} />
                        <Text style={[styles.remPillText, styles.remPillTextDanger]}>Remove</Text>
                      </Pressable>
                    )}
                  </View>
                )}
              </View>
            </InfoRow>
            <InfoRow
              icon={<PersonIcon size={18} color={theme.textMuted} />}
              label="Created By"
            >
              {`${task.created_by_name ?? ''}${
                task.created_by === viewer.id ? ' (you)' : ''
              }`}
            </InfoRow>
            <InfoRow
              icon={<ClockIcon size={18} color={theme.textMuted} />}
              label="Created On"
            >
              {fmtTimestamp(task.created_at)}
            </InfoRow>
            <InfoRow
              icon={<RepeatIcon size={18} color={theme.textMuted} />}
              label="Schedule"
            >
              {task.series_id ? (
                <Pressable onPress={() => setDialog('series')}>
                  <Text style={styles.link}>Recurring</Text>
                </Pressable>
              ) : (
                'One time'
              )}
            </InfoRow>
            {!!task.started_at && (
              <InfoRow
                icon={<ClockIcon size={18} color={theme.textMuted} />}
                label="Time Worked"
              >
                {fmtWorked(timeWorkedMs(task))}
              </InfoRow>
            )}
            {!!task.completed_at && (
              <InfoRow
                icon={<CheckCircleIcon size={18} color={theme.textMuted} />}
                label="Completed"
              >
                {fmtTimestamp(task.completed_at)}
              </InfoRow>
            )}
            {!!(task.description || task.completion_note) && (
              <View style={styles.descBox}>
                {!!task.description && (
                  <>
                    <Text style={styles.descTitle}>Description</Text>
                    <Text style={styles.descText}>{task.description}</Text>
                  </>
                )}
                {!!task.completion_note && (
                  <>
                    <Text
                      style={[
                        styles.descTitle,
                        !!task.description && { marginTop: spacing.sm },
                      ]}
                    >
                      Completion note
                    </Text>
                    <Text style={styles.descText}>{task.completion_note}</Text>
                  </>
                )}
              </View>
            )}
          </Card>
        )}

        {tab === 'details' && !!task.series_id && (
          <Card>
            <View style={styles.occHead}>
              <Text style={styles.occTitle}>Occurrences</Text>
              <Text style={styles.occSum}>
                {occurrences.filter(o => o.kind === 'Done for').length} done ·{' '}
                {occurrences.filter(o => o.kind === 'Missed').length} missed
              </Text>
            </View>
            {!finished && (
              <View style={styles.occLine}>
                <View style={[styles.occIcon, { backgroundColor: theme.primarySoftBg }]}>
                  <ClockIcon size={16} color={theme.primary} />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.occDate}>{fmtDateShort(String(task.due_date).slice(0, 10))}</Text>
                  <Text style={styles.occSub}>Current - {STATE_META[state].label}</Text>
                </View>
              </View>
            )}
            {occurrences.map(o => {
              const k = OCCURRENCE_KIND[o.kind];
              const lateable = o.kind === 'Missed' && missed.includes(o.date) && canMarkLate;
              return (
                <View key={o.id} style={styles.occLine}>
                  <View style={[styles.occIcon, { backgroundColor: k.bg(theme) }]}>
                    {o.kind === 'Done for' || o.kind === 'Done late for' ? (
                      <CheckCircleIcon size={16} color={k.color(theme)} />
                    ) : (
                      <CloseIcon size={16} color={k.color(theme)} />
                    )}
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.occDate}>{fmtDateShort(o.date)}</Text>
                    <Text style={styles.occSub}>
                      <Text style={{ color: k.color(theme) }}>{k.label}</Text>
                      {o.by ? ` by ${o.by}` : ''}
                      {o.note ? ` - ${o.note}` : ''}
                    </Text>
                  </View>
                  {lateable && (
                    <Pressable
                      onPress={() => run(() => api.markDoneLate(task.id, o.date), `${fmtDateShort(o.date)} marked done`)}
                      disabled={busy}
                      accessibilityRole="button"
                    >
                      <Text style={styles.link}>Mark done late</Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
            {history === null && <SectionSkeleton />}
          </Card>
        )}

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
            <Card style={styles.sectionCard}>
              <View style={styles.cardHead}>
                <HistoryIcon size={16} color={theme.primary} />
                <Text style={styles.cardTitle}>Comments</Text>
              </View>
              {comments === null && <SectionSkeleton />}
              {comments?.length === 0 && (
                <Text style={styles.muted}>No comments yet.</Text>
              )}
              {newestFirst.map((c, i) => (
                <View key={c.id}>
                  {i > 0 && <View style={styles.divider} />}
                  <View style={styles.update}>
                    <Avatar name={c.user_name} id={c.user_id} size={32} />
                    <View style={styles.flex}>
                      <View style={styles.updateHead}>
                        <Text style={styles.updateName}>{c.user_name}</Text>
                        <Text style={styles.updateTime}>
                          {timeAgo(c.created_at)}
                        </Text>
                      </View>
                      <Text style={styles.updateText}>{c.comment}</Text>
                    </View>
                  </View>
                </View>
              ))}
            </Card>
            <PrimaryButton
              label="Add Comment"
              icon={<PlusIcon size={18} color={theme.textOnPrimary} />}
              onPress={() => setDialog('update')}
            />
          </>
        )}

        {tab === 'files' && (
          <Card>
            {files === null && <SectionSkeleton />}
            {files?.length === 0 && (
              <Text style={styles.muted}>No files attached.</Text>
            )}
            {files?.map(f => (
              <View key={f.id} style={styles.fileRow}>
                <Pressable
                  onPress={() =>
                    isImage(f)
                      ? setPreview(f)
                      : showToast(
                          'Only images can be previewed in the app.',
                          'validation',
                        )
                  }
                  style={styles.fileMain}
                >
                  {isImage(f) && authHeader ? (
                    <Image source={fileSource(f)} style={styles.thumb} />
                  ) : (
                    <View style={[styles.thumb, styles.fileIcon]}>
                      <DocumentIcon size={22} color={theme.primary} />
                    </View>
                  )}
                  <View style={styles.flex}>
                    <Text style={styles.fileName} numberOfLines={1}>
                      {f.file_name}
                    </Text>
                    <Text style={styles.fileMeta}>
                      {[
                        formatBytes(f.file_size),
                        f.uploaded_by_name,
                        timeAgo(f.created_at),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  onPress={() => removeFile(f)}
                  hitSlop={10}
                  accessibilityLabel={`Remove ${f.file_name}`}
                >
                  <TrashIcon size={18} color={theme.textMuted} />
                </Pressable>
              </View>
            ))}
            <PrimaryButton
              label="Attach a file"
              variant="secondary"
              onPress={() => setDialog('upload')}
              loading={busy}
              style={{ marginTop: spacing.sm }}
            />
          </Card>
        )}

        {tab === 'history' && (
          <Card>
            {history === null && <SectionSkeleton />}
            {history?.map((h, i) => (
              <View key={h.id} style={styles.hRow}>
                <View style={styles.hRail}>
                  <View
                    style={[
                      styles.hDot,
                      {
                        backgroundColor:
                          h.to_status === 'COMPLETED'
                            ? theme.success
                            : h.to_status === 'CANCELLED'
                            ? theme.textMuted
                            : theme.primary,
                      },
                    ]}
                  />
                  {i < history.length - 1 && <View style={styles.hLine} />}
                </View>
                <View style={styles.hBody}>
                  <Text style={styles.hTitle}>
                    {HISTORY_LABEL[h.action] || h.action}
                    {h.changed_by_name ? ` by ${h.changed_by_name}` : ''}
                  </Text>
                  {!!h.note && <Text style={styles.hNote}>{h.note}</Text>}
                  <Text style={styles.hTime}>{fmtTimestamp(h.changed_at)}</Text>
                </View>
              </View>
            ))}
          </Card>
        )}
      </ScrollView>

      {/* Always shown (finished tasks keep just "More"); the header no longer has a ⋯ button. */}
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
        <View style={styles.actions}>
          {/* On a completed/cancelled task these stay visible but greyed
              out - the server refuses them, so a tap just explains why. */}
          {(canEditTerms || (finished && !isPlainAssignee)) && (
            <ActionButton
              icon={<EditIcon size={20} color={theme.primary} />}
              label="Edit"
              disabled={finished}
              onPress={() =>
                finished
                  ? explainFinished('edited')
                  : navigation.navigate('NewTask', { editId: task.id })
              }
            />
          )}
          {(canReassign || (finished && !isPlainAssignee)) && (
            <ActionButton
              icon={<SwapIcon size={20} color={theme.primary} />}
              label="Reassign"
              disabled={finished}
              onPress={() =>
                finished
                  ? explainFinished('reassigned')
                  : navigation.navigate('Reassign', { taskId: task.id })
              }
            />
          )}
          {(canEditTerms || (finished && !isPlainAssignee)) && (
            <ActionButton
              icon={<CalendarIcon size={20} color={theme.primary} />}
              label="Reschedule"
              disabled={finished}
              onPress={() =>
                finished
                  ? explainFinished('rescheduled')
                  : navigation.navigate('Reschedule', { taskId: task.id })
              }
            />
          )}
          {canRequestReschedule && (
            <ActionButton
              icon={<CalendarIcon size={20} color={theme.primary} />}
              label={pendingReq ? 'Reschedule requested' : 'Request reschedule'}
              disabled={!!pendingReq}
              onPress={() =>
                navigation.navigate('Reschedule', { taskId: task.id, request: true })
              }
            />
          )}
          <ActionButton
            icon={<DotsIcon size={20} color={theme.primary} />}
            label="More"
            onPress={() => setDialog('menu')}
          />
        </View>
      </SafeAreaView>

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
  );
}

function ActionButton({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  /** Greyed out; still tappable so it can explain why it's unavailable. */
  disabled?: boolean;
}) {
  const { styles } = useCrmStyles(factory);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        disabled && { opacity: 0.35 },
        pressed && { opacity: 0.6 },
      ]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
    >
      {icon}
      <Text style={styles.actionText}>{label}</Text>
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
