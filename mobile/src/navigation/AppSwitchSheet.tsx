import React from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useAuth } from '../auth/AuthContext';
import { MyAvatar } from '../components/ProfilePhoto';
import { displayRole, useRawRole } from '../auth/role';
import { BellIcon, BriefcaseIcon, ChevronRightIcon, DocumentIcon, HomeIcon, PersonIcon, PhoneIcon } from '../components/icons';
import { softTint, useCrmStyles, type CrmTheme } from '../crm/theme';
import { ClipboardListIcon, StarIcon } from '../crm/ui/crmIcons';
import { initials } from '../tasks/format';
import { spacing, typography } from '../theme';
import type { AppKind } from './AppSwitchContext';

const factory = (t: CrmTheme) => ({
  backdrop: { flex: 1, backgroundColor: t.overlay },
  // Hangs under the avatar in the top-right corner of each app's Home.
  card: {
    position: 'absolute' as const,
    right: spacing.md,
    left: spacing.xxxl,
    backgroundColor: t.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: t.border,
    ...t.raisedShadow,
  },
  clip: { borderRadius: 22, overflow: 'hidden' as const },
  pointer: {
    position: 'absolute' as const,
    top: -7,
    right: 26,
    width: 14,
    height: 14,
    backgroundColor: t.surface,
    borderLeftWidth: 1,
    borderTopWidth: 1,
    borderColor: t.border,
    transform: [{ rotate: '45deg' }],
  },
  // Who is signed in: plain, on white
  head: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: t.primary, alignItems: 'center' as const, justifyContent: 'center' as const },
  avatarText: { fontSize: 15, fontWeight: '800' as const, color: '#FFFFFF' },
  text: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, lineHeight: 21, fontWeight: '800' as const, color: t.textPrimary },
  role: { fontSize: 11, fontWeight: '700' as const, letterSpacing: 0.6, color: t.textMuted, marginTop: 1 },

  body: { paddingHorizontal: spacing.sm, paddingBottom: spacing.sm },
  label: { ...typography.overline, fontSize: 10, color: t.textMuted, paddingHorizontal: spacing.xs, marginTop: 4, marginBottom: 6 },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, minHeight: 56, borderRadius: 14, paddingHorizontal: 8, paddingVertical: 6, marginBottom: 2 },
  rowOn: { backgroundColor: t.primarySoftBg },
  pressed: { opacity: 0.85 },
  tileOn: { backgroundColor: t.isDark ? 'rgba(255,255,255,0.1)' : '#FFFFFF' },
  tile: { width: 38, height: 38, borderRadius: 11, alignItems: 'center' as const, justifyContent: 'center' as const },
  appName: { fontSize: 14.5, lineHeight: 19, fontWeight: '700' as const, color: t.textPrimary },
  about: { fontSize: 12, lineHeight: 16, color: t.textMuted, marginTop: 1 },
  aboutOn: { color: t.primary, fontWeight: '700' as const },
  star: { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const },
  hint: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 5, paddingHorizontal: spacing.xs, marginTop: 6 },
  hintText: { fontSize: 11, color: t.textMuted },
  line: { height: 1, backgroundColor: t.border, marginVertical: spacing.sm },
  // What waits in that app, not seen yet.
  count: { minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, backgroundColor: '#DC2626', alignItems: 'center' as const, justifyContent: 'center' as const },
  countText: { fontSize: 11, fontWeight: '800' as const, color: '#FFFFFF' },
  profile: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12, minHeight: 46, borderRadius: 14, paddingHorizontal: 8 },
  profileIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: t.surfaceAlt, alignItems: 'center' as const, justifyContent: 'center' as const },
  profileText: { ...typography.bodyMedium, fontWeight: '600' as const, color: t.textPrimary, flex: 1 },
});

const APPS: { kind: AppKind; name: string; about: string }[] = [
  { kind: 'leads', name: 'Commercial Leads', about: 'Leads, visits and quotations' },
  { kind: 'tasks', name: 'Task Management', about: 'Your tasks and your team' },
  { kind: 'residential', name: 'Residential Leads', about: 'Home-service leads and calls' },
  { kind: 'tenders', name: 'Tenders', about: 'Tenders, documents and results' },
  { kind: 'sales', name: 'Sales', about: 'Sales leads and follow-ups' },
  { kind: 'reminders', name: 'Payment Reminders', about: 'Payments that are due' },
  { kind: 'feedback', name: 'Customer Feedback', about: 'Feedback tickets' },
];

/** Each app's icon colour, on a light wash of it. */
const APP_TINT: Record<AppKind, { fg: string; bg: string }> = {
  leads: { fg: '#059669', bg: '#E7F8F1' },
  residential: { fg: '#7C3AED', bg: '#F1EBFF' },
  tasks: { fg: '#2563EB', bg: '#EAF1FF' },
  sales: { fg: '#DC2626', bg: '#FDECEC' },
  reminders: { fg: '#D97706', bg: '#FEF3C7' },
  feedback: { fg: '#0891B2', bg: '#E3F6FA' },
  tenders: { fg: '#D97706', bg: '#FEF3C7' },
};

/** The default-app star: filled amber when it is the default, an outline otherwise. */
function DefaultStar({ on, size = 18 }: { on: boolean; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d="M12 3.5l2.6 5.3 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8L3.5 9.6l5.9-.8L12 3.5z"
        fill={on ? '#F59E0B' : 'none'}
        stroke={on ? '#F59E0B' : '#A0A9B8'}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function AppIcon({ kind, color }: { kind: AppKind; color: string }) {
  if (kind === 'sales') return <BriefcaseIcon size={20} color={color} />;
  if (kind === 'reminders') return <BellIcon size={20} color={color} />;
  if (kind === 'leads') return <PhoneIcon size={20} color={color} />;
  if (kind === 'residential') return <HomeIcon size={20} color={color} />;
  if (kind === 'feedback') return <StarIcon size={20} color={color} />;
  if (kind === 'tenders') return <DocumentIcon size={20} color={color} />;
  return <ClipboardListIcon size={20} color={color} />;
}

interface AppSwitchSheetProps {
  visible: boolean;
  current: AppKind;
  /** The apps this user has, in the order shown. */
  apps: AppKind[];
  /** What waits in each app, not seen yet (a red number on its row). */
  badges?: Partial<Record<AppKind, number>>;
  onPick: (app: AppKind) => void;
  /** The app this user opens in when they sign in (null: the first of `apps`). */
  defaultApp: AppKind | null;
  onSetDefault: (app: AppKind) => void;
  /** Absent when the opener has no profile screen to offer. */
  onProfile?: () => void;
  onClose: () => void;
}

/**
 * The "Switch app" menu: a card that drops down from the avatar with who is signed in, the user's
 * apps (the one showing now marked, the default with a filled star - tap an empty star to change it)
 * and a link to the profile.
 */
export function AppSwitchSheet({ visible, current, apps, badges = {}, onPick, defaultApp, onSetDefault, onProfile, onClose }: AppSwitchSheetProps) {
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const rawRole = useRawRole();
  const name = user?.name ?? '';
  const role = displayRole(rawRole);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.card, { top: insets.top + 84 }]} accessibilityViewIsModal>
        <View style={styles.pointer} />
        <View style={styles.clip}>
          <View style={styles.head}>
            <View style={styles.avatar}>
              <MyAvatar size={44} fallback={<Text style={styles.avatarText}>{initials(name)}</Text>} />
            </View>
            <View style={styles.text}>
              <Text style={styles.name} numberOfLines={1}>
                {name}
              </Text>
              {!!role && <Text style={styles.role}>{role.toUpperCase()}</Text>}
            </View>
          </View>

          <View style={styles.body}>
            <Text style={styles.label}>SWITCH APP</Text>

            {APPS.filter((app) => apps.includes(app.kind)).map((app) => {
              const on = app.kind === current;
              const isDefault = app.kind === (defaultApp && apps.includes(defaultApp) ? defaultApp : apps[0]);
              const tint = APP_TINT[app.kind] ?? APP_TINT.tasks;
              return (
                <Pressable
                  key={app.kind}
                  onPress={() => (on ? onClose() : onPick(app.kind))}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${on ? `${app.name}, current app` : `Switch to ${app.name}`}${isDefault ? ', opens when you sign in' : ''}`}
                  testID={`switch-app-${app.kind}`}
                  style={({ pressed }) => [styles.row, on && styles.rowOn, pressed && styles.pressed]}
                >
                  <View style={[styles.tile, { backgroundColor: softTint(theme, tint.fg, tint.bg) }, on && styles.tileOn]}>
                    <AppIcon kind={app.kind} color={tint.fg} />
                  </View>
                  <View style={styles.text}>
                    <Text style={styles.appName} numberOfLines={1}>
                      {app.name}
                    </Text>
                    {on && <Text style={[styles.about, styles.aboutOn]}>You are here</Text>}
                  </View>
                  {!on && !!badges[app.kind] && (
                    <View style={styles.count} accessibilityLabel={`${badges[app.kind]} new`}>
                      <Text style={styles.countText}>{badges[app.kind]! > 99 ? '99+' : badges[app.kind]}</Text>
                    </View>
                  )}
                  {/* One star: filled = opens when you sign in; tap an empty one to make that app the default */}
                  <Pressable
                    onPress={() => !isDefault && onSetDefault(app.kind)}
                    disabled={isDefault}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isDefault }}
                    accessibilityLabel={isDefault ? `${app.name} opens when you sign in` : `Open ${app.name} when I sign in`}
                    testID={`default-app-${app.kind}`}
                    style={({ pressed }) => [styles.star, pressed && styles.pressed]}
                  >
                    <DefaultStar on={isDefault} size={24} />
                  </Pressable>
                </Pressable>
              );
            })}
            <View style={styles.hint}>
              <DefaultStar on size={12} />
              <Text style={styles.hintText}>opens when you sign in</Text>
            </View>

            {!!onProfile && (
              <>
                <View style={styles.line} />
                <Pressable
                  onPress={() => {
                    onClose();
                    onProfile();
                  }}
                  accessibilityRole="button"
                  testID="switch-app-profile"
                  style={({ pressed }) => [styles.profile, pressed && styles.pressed]}
                >
                  <View style={styles.profileIcon}>
                    <PersonIcon size={18} color={theme.textPrimary} />
                  </View>
                  <Text style={styles.profileText}>View profile</Text>
                  <ChevronRightIcon size={16} color={theme.textMuted} />
                </Pressable>
              </>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}
