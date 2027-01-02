import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../../auth/AuthContext';
import { useRawRole } from '../../auth/role';
import { BellIcon, CalendarIcon, ChevronRightIcon, LockIcon, LogoutIcon, SparkleIcon } from '../../components/icons';
import { isLeaveDeskRole } from '../../api/leaves';
import { useLeaveInboxCount } from '../../screens/leave/useLeaveInboxCount';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import type { TaskStackParamList } from '../navigation';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmScreen } from '../../crm/ui/CrmScreen';
import { PrimaryButton } from '../../crm/ui/PrimaryButton';
import { StatusBadge } from '../../crm/ui/StatusBadge';
import { radii, spacing, typography } from '../../theme';
import { useHelpRow } from '../../helpdesk/useHelpRow';
import { useStaffFormRows } from '../../staffForms/useStaffFormRows';
import { useStaffLeaveRow } from '../../screens/staffLeave/useStaffLeaveRow';
import { CountBadge } from '../../helpdesk/ui';
import { FEEDBACK_ROLE } from '../feedbackApi';
import { isActive } from '../format';
import { useTasks } from '../TasksContext';
import { ScreenHeader } from '../ui/parts';
import { ProfilePhotoEditor } from '../../components/ProfilePhoto';
import { Sheet } from '../ui/sheets';
import { showRole } from '../../utils/roleDisplay';

const factory = (t: CrmTheme) => ({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: t.background },
  profile: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.md,
    backgroundColor: t.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: t.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...t.cardShadow,
  },
  name: { ...typography.subtitle, color: t.textPrimary },
  email: { ...typography.caption, color: t.textMuted, marginBottom: 4 },
  group: {
    backgroundColor: t.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: t.border,
    overflow: 'hidden' as const,
    marginBottom: spacing.lg,
  },
  groupHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.xs, padding: spacing.md, paddingBottom: spacing.xs },
  groupTitle: { ...typography.bodyMedium, color: t.textPrimary },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, minHeight: 56, paddingHorizontal: spacing.md, gap: spacing.sm },
  rowDivider: { borderTopWidth: 1, borderTopColor: t.border },
  rowIcon: { width: 36, height: 36, borderRadius: radii.md, backgroundColor: t.primarySoftBg, alignItems: 'center' as const, justifyContent: 'center' as const },
  rowIconDanger: { backgroundColor: t.dangerBg },
  rowLabel: { flex: 1, ...typography.bodyMedium, color: t.textPrimary },
  rowIconWarn: { backgroundColor: t.warningBg },
  rowIconStar: { backgroundColor: '#fff7e6' },
  rowFeedback: { borderBottomWidth: 1, borderBottomColor: t.border },
  rowHint: { ...typography.caption, color: t.textMuted },
  rowLabelDanger: { color: t.dangerText },
  sheetText: { ...typography.body, color: t.textSecondary, marginBottom: spacing.md },
  sheetButtons: { flexDirection: 'row' as const, gap: spacing.sm },
});

/** Profile (opened from the avatar on Home) - photo, reminders, password and sign out. */
export function TaskProfileScreen() {
  const navigation = useNavigation<NavigationProp<AuthenticatedStackParamList>>();
  const staffForms = useStaffFormRows();
  const leave = useStaffLeaveRow();
  const help = useHelpRow('Profile · Task Management');
  const taskNavigation = useNavigation<NavigationProp<TaskStackParamList>>();
  const { styles, theme } = useCrmStyles(factory);
  const { user, logout } = useAuth();
  const { viewer, tasks, refresh } = useTasks();
  // Employee feedback is the Managing Director's alone.
  const rawRole = useRawRole();
  const isMD = rawRole === FEEDBACK_ROLE;
  const leaveDesk = isLeaveDeskRole(rawRole);
  const leaveWaiting = useLeaveInboxCount(leaveDesk);
  // Read the tasks again each time Profile opens, so "My reminders" counts a reminder just set.
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );
  const [confirmOut, setConfirmOut] = useState(false);

  // Task reminders still to ring for me (Profile -> My reminders).
  const upcomingReminders = useMemo(
    () =>
      tasks.filter(
        (x) => x.assigned_to === viewer.id && isActive(x) && !!x.reminder_id && !!x.reminder_at && new Date(x.reminder_at.replace(' ', 'T')).getTime() > Date.now(),
      ).length,
    [tasks, viewer.id],
  );

  return (
    <View style={styles.screen}>
      <SafeAreaView edges={['top']}>
        <ScreenHeader title="Profile" onBack={() => navigation.goBack()} />
      </SafeAreaView>
      <CrmScreen edges={[]}>

      <View style={styles.profile}>
        <ProfilePhotoEditor size={60} />
        <View style={styles.flex}>
          <Text style={styles.name} numberOfLines={1}>
            {viewer.name}
          </Text>
          {!!user?.email && (
            <Text style={styles.email} numberOfLines={1}>
              {user.email}
            </Text>
          )}
          {!!viewer.role && <StatusBadge label={showRole(viewer.role)} tone="info" dot={false} />}
        </View>
      </View>

      <View style={styles.group}>
        {isMD && (
          <Pressable onPress={() => taskNavigation.navigate('EmployeeFeedback')} style={({ pressed }) => [styles.row, styles.rowFeedback, pressed && { opacity: 0.7 }]} accessibilityRole="button">
            <View style={[styles.rowIcon, styles.rowIconStar]}>
              <SparkleIcon size={18} color="#b45309" />
            </View>
            <Text style={styles.rowLabel}>Employee feedback</Text>
            <Text style={styles.rowHint}>Only you</Text>
            <ChevronRightIcon size={16} color={theme.textMuted} />
          </Pressable>
        )}
        <Pressable onPress={() => taskNavigation.navigate('TaskReminders')} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]} accessibilityRole="button">
          <View style={[styles.rowIcon, styles.rowIconWarn]}>
            <BellIcon size={18} color={theme.warningText} />
          </View>
          <Text style={styles.rowLabel}>My reminders</Text>
          <Text style={styles.rowHint}>{upcomingReminders > 0 ? `${upcomingReminders} upcoming` : 'None'}</Text>
          <ChevronRightIcon size={16} color={theme.textMuted} />
        </Pressable>
        {/* Service Coordinator / Operations Manager: technician leave to approve, forward or reject. */}
        {leaveDesk && (
          <Pressable onPress={() => navigation.navigate('LeaveRequests')} style={({ pressed }) => [styles.row, styles.rowDivider, pressed && { opacity: 0.7 }]} accessibilityRole="button">
            <View style={styles.rowIcon}>
              <CalendarIcon size={18} color={theme.primary} />
            </View>
            <Text style={styles.rowLabel}>Technician leave requests</Text>
            <CountBadge count={leaveWaiting} />
            <ChevronRightIcon size={16} color={theme.textMuted} />
          </Pressable>
        )}
        <Pressable onPress={() => navigation.navigate('ChangePassword')} style={({ pressed }) => [styles.row, styles.rowDivider, pressed && { opacity: 0.7 }]} accessibilityRole="button">
          <View style={styles.rowIcon}>
            <LockIcon size={18} color={theme.primary} />
          </View>
          <Text style={styles.rowLabel}>Change password</Text>
          <ChevronRightIcon size={16} color={theme.textMuted} />
        </Pressable>
        {/* Own leave, and the team's to answer. */}
        {!!leave && (
          <Pressable onPress={leave.open} style={({ pressed }) => [styles.row, styles.rowDivider, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`${leave.label}, ${leave.hint}`}>
            <View style={styles.rowIcon}>
              <leave.Icon size={18} color={theme.primary} />
            </View>
            <Text style={styles.rowLabel}>{leave.label}</Text>
            <CountBadge count={leave.badge} />
            <ChevronRightIcon size={16} color={theme.textMuted} />
          </Pressable>
        )}
        {/* Every staff login: refer someone for work, bring a new customer (app-only forms for now). */}
        {staffForms.map((row) => (
          <Pressable key={row.key} onPress={row.open} style={({ pressed }) => [styles.row, styles.rowDivider, pressed && { opacity: 0.7 }]} accessibilityRole="button">
            <View style={styles.rowIcon}>
              <row.Icon size={18} color={theme.primary} />
            </View>
            <Text style={styles.rowLabel}>{row.label}</Text>
            <ChevronRightIcon size={16} color={theme.textMuted} />
          </Pressable>
        ))}
        <Pressable onPress={help.open} style={({ pressed }) => [styles.row, styles.rowDivider, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={help.badge ? `${help.label}, ${help.hint}` : help.label}>
          <View style={styles.rowIcon}>
            <help.Icon size={18} color={theme.primary} />
          </View>
          <Text style={styles.rowLabel}>{help.label}</Text>
          {!help.badge && <Text style={styles.rowHint}>{help.hint}</Text>}
          <CountBadge count={help.badge} />
          <ChevronRightIcon size={16} color={theme.textMuted} />
        </Pressable>
        <Pressable onPress={() => setConfirmOut(true)} style={({ pressed }) => [styles.row, styles.rowDivider, pressed && { opacity: 0.7 }]} accessibilityRole="button">
          <View style={[styles.rowIcon, styles.rowIconDanger]}>
            <LogoutIcon size={18} color={theme.dangerText} />
          </View>
          <Text style={[styles.rowLabel, styles.rowLabelDanger]}>Sign out</Text>
        </Pressable>
      </View>

      <Sheet visible={confirmOut} onClose={() => setConfirmOut(false)} title="Sign out?">
        <Text style={styles.sheetText}>You’ll need to sign in again to see your tasks.</Text>
        <View style={styles.sheetButtons}>
          <PrimaryButton label="Stay" variant="secondary" style={styles.flex} onPress={() => setConfirmOut(false)} />
          <PrimaryButton label="Sign out" variant="brand" style={styles.flex} onPress={() => logout()} />
        </View>
      </Sheet>
      </CrmScreen>
    </View>
  );
}
