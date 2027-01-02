import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../auth/AuthContext';
import { useRawRole } from '../../auth/role';
import { brandRefreshControl, RefreshOverlay } from '../../components/BrandRefresh';
import { ChevronLeftIcon, ChevronRightIcon, LockIcon, LogoutIcon } from '../../components/icons';
import { Bone, SkeletonGroup } from '../../components/Shimmer';
import { APP_VERSION } from '../../config/appVersion';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CountBadge } from '../../helpdesk/ui';
import { useHelpRow } from '../../helpdesk/useHelpRow';
import { useStaffFormRows } from '../../staffForms/useStaffFormRows';
import { useStaffLeaveRow } from '../../screens/staffLeave/useStaffLeaveRow';
import { useAppSwitch } from '../../navigation/AppSwitchContext';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { spacing, typography } from '../../theme';
import { SwapIcon } from '../../tasks/ui/taskIcons';
import { showRole } from '../../utils/roleDisplay';
import { getDashboard } from '../api';
import { initials } from '../format';
import { IllusClosed, IllusDraft, IllusReview, IllusSubmitted, IllusTender, IllusTrophy } from '../illustrations';
import type { TenderStackParamList } from '../navigation';
import { useTenderAccess } from '../TenderAccessContext';
import type { TenderDashboard } from '../types';
import { ConfirmPopup, NAVY, RED, SoftWash, STAGE_TINT, useStageLabel } from '../ui';

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? t.textPrimary : NAVY;
  const card = {
    backgroundColor: t.surface,
    borderRadius: 26,
    borderWidth: t.isDark ? 1 : 0,
    borderColor: t.border,
    shadowColor: NAVY,
    shadowOpacity: t.isDark ? 0 : 0.07,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 3,
  };
  return {
    screen: { flex: 1, backgroundColor: t.background },
    flex: { flex: 1 },
    content: { paddingHorizontal: spacing.md, paddingBottom: spacing.xxl },
    topBar: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, marginBottom: spacing.md },
    roundBtn: { width: 46, height: 46, borderRadius: 23, backgroundColor: t.surface, alignItems: 'center' as const, justifyContent: 'center' as const, elevation: 3, shadowColor: NAVY, shadowOpacity: 0.1, shadowRadius: 8 },
    screenTitle: { ...typography.title, fontSize: 20, color: ink },

    hero: { ...card, padding: spacing.lg, alignItems: 'center' as const, overflow: 'hidden' as const },
    heroArt: { position: 'absolute' as const, right: -14, top: -10, opacity: 0.16 },
    avatarRing: { width: 92, height: 92, borderRadius: 46, borderWidth: 3, borderColor: STAGE_TINT.WITH_PA.bg, alignItems: 'center' as const, justifyContent: 'center' as const },
    avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: NAVY, alignItems: 'center' as const, justifyContent: 'center' as const },
    avatarText: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const, color: '#FFFFFF' },
    name: { ...typography.title, fontSize: 21, color: ink, marginTop: spacing.sm, textAlign: 'center' as const },
    email: { ...typography.caption, fontSize: 13, color: t.textSecondary, marginTop: 2, textAlign: 'center' as const },
    rolePill: { marginTop: spacing.sm, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 5, backgroundColor: '#FDECEC' },
    roleText: { ...typography.overline, fontSize: 10.5, color: RED },

    section: { ...typography.overline, fontSize: 11, letterSpacing: 1.1, color: t.textMuted, marginTop: spacing.lg, marginBottom: spacing.sm, marginLeft: spacing.xs },
    stats: { flexDirection: 'row' as const, gap: spacing.sm },
    stat: { flex: 1, borderRadius: 22, paddingVertical: spacing.md, paddingHorizontal: spacing.xs, alignItems: 'center' as const, gap: 4 },
    statSkel: { flex: 1, borderRadius: 22, paddingVertical: spacing.md, alignItems: 'center' as const, gap: 8, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border },
    statWell: { width: 50, height: 50, borderRadius: 25, backgroundColor: 'rgba(255,255,255,0.8)', alignItems: 'center' as const, justifyContent: 'center' as const },
    statValue: { fontSize: 22, lineHeight: 27, fontWeight: '700' as const, color: NAVY },
    statLabel: { ...typography.caption, fontSize: 12, fontWeight: '700' as const },

    group: { ...card, overflow: 'hidden' as const },
    row: { flexDirection: 'row' as const, alignItems: 'center' as const, minHeight: 66, paddingHorizontal: spacing.md, paddingVertical: 10, gap: 14 },
    rowDivider: { position: 'absolute' as const, top: 0, left: 72, right: 0, height: 1, backgroundColor: t.border },
    rowWell: { width: 42, height: 42, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const },
    rowLabel: { ...typography.bodyMedium, fontSize: 15, fontWeight: '600' as const, color: ink },
    rowHint: { ...typography.caption, fontSize: 12.5, color: t.textMuted, marginTop: 2 },
    chevron: { width: 28, height: 28, borderRadius: 14, backgroundColor: t.surfaceAlt, alignItems: 'center' as const, justifyContent: 'center' as const },

    signOut: { ...card, flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 10, height: 56, marginTop: spacing.lg },
    signOutWell: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#FDECEC', alignItems: 'center' as const, justifyContent: 'center' as const },
    signOutText: { ...typography.bodyMedium, fontSize: 15, fontWeight: '700' as const, color: '#B42318' },
    version: { ...typography.caption, fontSize: 11.5, color: t.textMuted, textAlign: 'center' as const, marginTop: spacing.md },
    pressed: { opacity: 0.8, transform: [{ scale: 0.99 }] },
  };
};

interface Stat {
  label: string;
  value: number;
  art: React.ReactNode;
  tint: { bg: string; fg: string };
  onPress: () => void;
}

/**
 * The Tender app's own profile (bottom bar "Profile", and "View profile" from the avatar): who is
 * signed in, their tender numbers for their role, then Switch app (MD / PA), password, help and
 * sign out.
 */
export function TenderProfileScreen() {
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NavigationProp<TenderStackParamList>>();
  const rootNav = navigation as unknown as NavigationProp<AuthenticatedStackParamList>;
  const { user, logout } = useAuth();
  const rawRole = useRawRole();
  const { access } = useTenderAccess();
  const { canSwitch, openSwitcher } = useAppSwitch();
  const help = useHelpRow('Profile · Tenders');
  const staffForms = useStaffFormRows();
  const leave = useStaffLeaveRow();
  const label = useStageLabel();
  const [data, setData] = useState<TenderDashboard | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await getDashboard());
    } catch {
      // The numbers are a bonus here; the rest of the profile works without them.
    } finally {
      setRefreshing(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const name = user?.name ?? 'Account';
  const openList = (stage?: string) => navigation.navigate('TenderTabs', { screen: 'Tenders', params: { stage, at: Date.now() } });
  const openResults = () => navigation.navigate('TenderTabs', { screen: 'Results' });

  // Each role's own three numbers.
  let stats: Stat[] = [];
  if (data) {
    const by = data.byStage;
    if (access?.canManage) {
      stats = [
        { label: label('WITH_PA'), value: by.WITH_PA || 0, art: <IllusTender size={34} />, tint: STAGE_TINT.WITH_PA, onPress: () => openList('WITH_PA') },
        { label: 'Submitted', value: by.SUBMITTED || 0, art: <IllusSubmitted size={34} />, tint: STAGE_TINT.SUBMITTED, onPress: () => openList('SUBMITTED') },
        { label: 'Won', value: data.won, art: <IllusTrophy size={34} />, tint: STAGE_TINT.WON, onPress: openResults },
      ];
    } else if (access?.canViewAll) {
      stats = [
        { label: 'Active', value: data.active, art: <IllusReview size={34} />, tint: STAGE_TINT.WITH_PA, onPress: () => openList('ACTIVE') },
        { label: 'Won', value: data.won, art: <IllusTrophy size={34} />, tint: STAGE_TINT.WON, onPress: openResults },
        { label: 'Lost', value: data.lost, art: <IllusClosed size={34} tint={RED} />, tint: STAGE_TINT.LOST, onPress: openResults },
      ];
    } else {
      stats = [
        { label: 'Drafts', value: data.drafts, art: <IllusDraft size={34} />, tint: STAGE_TINT.DRAFT, onPress: () => openList('DRAFT') },
        { label: 'Sent to PA', value: data.active, art: <IllusSubmitted size={34} />, tint: STAGE_TINT.WITH_PA, onPress: () => openList('ACTIVE') },
        { label: 'Won', value: data.won, art: <IllusTrophy size={34} />, tint: STAGE_TINT.WON, onPress: openResults },
      ];
    }
  }

  const rows: { key: string; icon: React.ReactNode; tint: string; label: string; hint?: string; badge?: number; onPress: () => void }[] = [];
  if (canSwitch) {
    rows.push({ key: 'switch', icon: <SwapIcon size={19} color="#2F5BD3" />, tint: STAGE_TINT.WITH_PA.bg, label: 'Switch app', hint: 'Tasks, Leads and more', onPress: () => openSwitcher() });
  }
  rows.push({ key: 'password', icon: <LockIcon size={19} color="#A15C00" />, tint: STAGE_TINT.PREPARING.bg, label: 'Change password', hint: 'Update your sign-in password', onPress: () => rootNav.navigate('ChangePassword') });
  if (leave) {
    rows.push({ key: 'leave', icon: <leave.Icon size={19} color="#2F5BD3" />, tint: STAGE_TINT.WITH_PA.bg, label: leave.label, hint: leave.hint, badge: leave.badge, onPress: leave.open });
  }
  // Every staff login: refer someone for work, bring a new customer (app-only forms for now).
  for (const row of staffForms) {
    const reference = row.key === 'reference';
    rows.push({
      key: row.key,
      icon: <row.Icon size={19} color={reference ? '#16704A' : '#A15C00'} />,
      tint: reference ? STAGE_TINT.WON.bg : STAGE_TINT.PREPARING.bg,
      label: row.label,
      hint: row.hint,
      onPress: row.open,
    });
  }
  rows.push({ key: 'help', icon: <help.Icon size={19} color="#16704A" />, tint: STAGE_TINT.WON.bg, label: help.label, hint: help.hint, badge: help.badge, onPress: help.open });

  return (
    <View style={styles.screen}>
      <SoftWash height={320} />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.xs, paddingBottom: spacing.xxl + insets.bottom }]}
        showsVerticalScrollIndicator={false}
        refreshControl={brandRefreshControl(refreshing, () => {
          setRefreshing(true);
          load();
        })}
      >
        <View style={styles.topBar}>
          <Pressable onPress={() => navigation.goBack()} style={styles.roundBtn} accessibilityRole="button" accessibilityLabel="Back">
            <ChevronLeftIcon size={22} color={NAVY} />
          </Pressable>
          <Text style={styles.screenTitle}>Profile</Text>
        </View>

        <View style={styles.hero}>
          <View style={styles.heroArt} pointerEvents="none">
            <IllusTender size={120} />
          </View>
          <View style={styles.avatarRing}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initials(name)}</Text>
            </View>
          </View>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          {!!user?.email && (
            <Text style={styles.email} numberOfLines={1}>
              {user.email}
            </Text>
          )}
          {!!rawRole && (
            <View style={styles.rolePill}>
              <Text style={styles.roleText}>{showRole(rawRole).toUpperCase()}</Text>
            </View>
          )}
        </View>

        <Text style={styles.section}>{access?.canViewAll && !access?.canManage ? 'TENDERS · WHOLE COMPANY' : 'MY TENDERS'}</Text>
        <View style={styles.stats}>
          {data
            ? stats.map((s) => (
                <Pressable
                  key={s.label}
                  onPress={s.onPress}
                  style={({ pressed }) => [styles.stat, { backgroundColor: s.tint.bg }, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`${s.label}, ${s.value}`}
                >
                  <View style={styles.statWell}>{s.art}</View>
                  <Text style={styles.statValue}>{s.value}</Text>
                  <Text style={[styles.statLabel, { color: s.tint.fg }]} numberOfLines={1}>
                    {s.label}
                  </Text>
                </Pressable>
              ))
            : [0, 1, 2].map((i) => (
                <SkeletonGroup key={i} style={styles.statSkel}>
                  <Bone width={50} height={50} radius={25} />
                  <Bone width={28} height={20} radius={6} />
                  <Bone width={56} height={10} />
                </SkeletonGroup>
              ))}
        </View>

        <Text style={styles.section}>ACCOUNT</Text>
        <View style={styles.group}>
          {rows.map((r, i) => (
            <Pressable key={r.key} onPress={r.onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.surfaceAlt }]} accessibilityRole="button" accessibilityLabel={r.label}>
              {i > 0 && <View style={styles.rowDivider} />}
              <View style={[styles.rowWell, { backgroundColor: r.tint }]}>{r.icon}</View>
              <View style={styles.flex}>
                <Text style={styles.rowLabel} numberOfLines={1}>
                  {r.label}
                </Text>
                {!!r.hint && (
                  <Text style={styles.rowHint} numberOfLines={1}>
                    {r.hint}
                  </Text>
                )}
              </View>
              {!!r.badge && <CountBadge count={r.badge} />}
              <View style={styles.chevron}>
                <ChevronRightIcon size={15} color={theme.textSecondary} />
              </View>
            </Pressable>
          ))}
        </View>

        <Pressable onPress={() => setConfirmOut(true)} style={({ pressed }) => [styles.signOut, pressed && styles.pressed]} accessibilityRole="button">
          <View style={styles.signOutWell}>
            <LogoutIcon size={17} color="#B42318" />
          </View>
          <Text style={styles.signOutText}>Sign out</Text>
        </Pressable>
        <Text style={styles.version}>BestServe · v{APP_VERSION}</Text>
      </ScrollView>
      <RefreshOverlay refreshing={refreshing} top={insets.top + 18} />

      <ConfirmPopup
        visible={confirmOut}
        art={<LogoutIcon size={40} color={RED} />}
        title="Sign out?"
        text="You'll need to sign in again to see your tenders."
        confirmLabel="Sign out"
        danger
        onConfirm={() => {
          setConfirmOut(false);
          logout();
        }}
        onCancel={() => setConfirmOut(false)}
      />
    </View>
  );
}
