import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ScreenContainer } from '../../components/ScreenContainer';
import { RichActionTile } from '../../components/RichActionTile';
import { Banner } from '../../components/Banner';
import {
  AvatarIcon,
  CalendarIcon,
  DocumentIcon,
  EmailIcon,
  LockIcon,
  LogoutIcon,
  PersonIcon,
  PhoneIcon,
  SettingsIcon,
  UsersIcon,
} from '../../components/icons';
import { useStaffFormRows } from '../../staffForms/useStaffFormRows';
import { useAuth } from '../../auth/AuthContext';
import { canSwitchToTenders, isTenderExecutiveRole, useUserRole, normalizeRole, roleLabel } from '../../auth/role';
import { showRole } from '../../utils/roleDisplay';
import { colors, radii, shadows, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';
import { useHelpRow } from '../../helpdesk/useHelpRow';
import { useTicketsTab } from '../../feedback/ticketsTabContext';
import { ClipboardListIcon } from '../../crm/ui/crmIcons';

type Nav = NativeStackNavigationProp<AuthenticatedStackParamList>;

/**
 * Reached from AppHeader's avatar - a real identity/contact screen, not a
 * dashboard. Org-management (Companies/Groups) and Work shortcuts (My
 * Performance/Completed Jobs) now live in the "More" menu instead (see
 * MoreScreen) - this screen is deliberately just: who am I, how do I get
 * contacted, and my account. Also the fallback for a signed-in user whose
 * role has no dedicated dashboard (client, telecaller).
 *
 * "Change password"/"Sign out" reuse `RichActionTile` (the same gradient-
 * tile-with-ghost-icon treatment as the Technician dashboard's Quick
 * Access) rather than the plain `ListRow` these used before - promoted to
 * a shared component once a second screen wanted the identical look.
 *
 * No "Edit" on Contact yet - `PATCH /api/auth/me` already exists in
 * `api/auth.ts` (updateProfile) but nothing calls it anywhere in the app.
 * Wiring up a real edit sheet is a genuine small follow-up, not shown here
 * to avoid a link that does nothing.
 */
export function ProfileScreen() {
  const { user, logout } = useAuth();
  const role = useUserRole();
  const navigation = useNavigation<Nav>();
  // Customer Feedback tickets (supervisor and others who work tickets): a tile here, not a tab.
  const tickets = useTicketsTab();
  const name = user?.name ?? 'BestServe user';
  const help = useHelpRow('More menu');
  const staffForms = useStaffFormRows();

  return (
    <ScreenContainer edges={['top', 'bottom']}>
      <View style={styles.header}>
        <View style={styles.avatar}>
          <AvatarIcon size={34} color={colors.textOnPrimary} />
        </View>
        <Text style={styles.name}>{name}</Text>
        <View style={styles.rolePill}>
          <Text style={styles.roleText}>{formatRoleLabel(user?.role)}</Text>
        </View>
      </View>

      {/* Not for the Tender Executive, MD or PA: they have their apps (Tenders, Task Management...). */}
      {!role && !isTenderExecutiveRole(user?.role) && !canSwitchToTenders(user?.role) && (
        <Banner
          variant="permission"
          message="Your role doesn't have a dedicated dashboard in the app yet. You can still view your profile and sign out below."
        />
      )}

      <View style={styles.sectionHeaderRow}>
        <PersonIcon size={14} color={colors.textMuted} />
        <Text style={styles.sectionTitle} textBreakStrategy="simple" numberOfLines={1}>CONTACT</Text>
      </View>
      <View style={styles.contactCard}>
        <ContactRow
          icon={<EmailIcon size={17} color={colors.primary} />}
          accentColor={colors.primary}
          value={user?.email ?? '—'}
          label="Email address"
        />
        <View style={styles.contactDivider} />
        <ContactRow
          icon={<PhoneIcon size={17} color={colors.success} />}
          accentColor={colors.success}
          value={user?.phone ?? '—'}
          label="Phone number"
        />
      </View>

      {tickets.show && (
        <>
          <View style={styles.sectionHeaderRow}>
            <ClipboardListIcon size={14} color={colors.textMuted} />
            <Text style={styles.sectionTitle} textBreakStrategy="simple" numberOfLines={1}>CUSTOMER FEEDBACK</Text>
          </View>
          <RichActionTile
            title="Tickets"
            description={tickets.count ? `${tickets.count} waiting for you` : 'Customer feedback tickets for you'}
            icon={<ClipboardListIcon size={20} color={colors.textOnPrimary} />}
            ghostIcon={<ClipboardListIcon size={56} color={colors.danger} />}
            accentColor={colors.danger}
            style={styles.accountTile}
            onPress={() => navigation.navigate('FeedbackTickets')}
          />
        </>
      )}

      {/* Technicians: monthly signed service cards (Performance has its own bottom tab). Technicians and supervisors: own leave. */}
      {(role === 'technician' || role === 'supervisor') && (
        <>
          <View style={styles.sectionHeaderRow}>
            <DocumentIcon size={14} color={colors.textMuted} />
            <Text style={styles.sectionTitle} textBreakStrategy="simple" numberOfLines={1}>WORK</Text>
          </View>
          {role === 'technician' && (
            <RichActionTile
              title="Service cards"
              description="Upload each customer's signed card"
              icon={<DocumentIcon size={20} color={colors.textOnPrimary} />}
              ghostIcon={<DocumentIcon size={56} color={colors.accent} />}
              accentColor={colors.accent}
              style={styles.accountTile}
              onPress={() => navigation.navigate('ServiceCards')}
            />
          )}
          <RichActionTile
            title="My leave"
            description="Apply for leave and see the answer"
            icon={<CalendarIcon size={20} color={colors.textOnPrimary} />}
            ghostIcon={<CalendarIcon size={56} color={colors.success} />}
            accentColor={colors.success}
            style={styles.accountTile}
            onPress={() => navigation.navigate('MyLeave')}
          />
        </>
      )}

      {/* Refer & Earn: technicians and supervisors (no website for them; other staff refer on the website). */}
      {(role === 'technician' || role === 'supervisor') && (
        <>
          <View style={styles.sectionHeaderRow}>
            <UsersIcon size={14} color={colors.textMuted} />
            <Text style={styles.sectionTitle} textBreakStrategy="simple" numberOfLines={1}>REFER & EARN</Text>
          </View>
          <RichActionTile
            title="Refer & Earn"
            description="Refer a person for a job or a business"
            icon={<UsersIcon size={20} color={colors.textOnPrimary} />}
            ghostIcon={<UsersIcon size={56} color={colors.warning} />}
            accentColor={colors.warning}
            style={styles.accountTile}
            onPress={() => navigation.navigate('ReferEarn')}
          />
        </>
      )}

      {/* Every staff login: refer someone for work, bring a new customer (app-only forms for now). */}
      {staffForms.length > 0 && (
        <>
          <View style={styles.sectionHeaderRow}>
            <UsersIcon size={14} color={colors.textMuted} />
            <Text style={styles.sectionTitle} textBreakStrategy="simple" numberOfLines={1}>REFER</Text>
          </View>
          {staffForms.map((row) => {
            const accent = row.key === 'reference' ? colors.success : colors.warning;
            return (
              <RichActionTile
                key={row.key}
                title={row.label}
                description={row.hint}
                icon={<row.Icon size={20} color={colors.textOnPrimary} />}
                ghostIcon={<row.Icon size={56} color={accent} />}
                accentColor={accent}
                style={styles.accountTile}
                onPress={row.open}
              />
            );
          })}
        </>
      )}

      <View style={styles.sectionHeaderRow}>
        <help.Icon size={14} color={colors.textMuted} />
        <Text style={styles.sectionTitle} textBreakStrategy="simple" numberOfLines={1}>SUPPORT</Text>
      </View>
      <RichActionTile
        title={help.label}
        description={help.hint}
        icon={<help.Icon size={20} color={colors.textOnPrimary} />}
        ghostIcon={<help.Icon size={56} color={colors.info} />}
        accentColor={colors.info}
        style={styles.accountTile}
        onPress={help.open}
      />

      <View style={styles.sectionHeaderRow}>
        <SettingsIcon size={14} color={colors.textMuted} />
        <Text style={styles.sectionTitle} textBreakStrategy="simple" numberOfLines={1}>ACCOUNT</Text>
      </View>
      <RichActionTile
        title="Change password"
        description="Keep your account secure"
        icon={<LockIcon size={20} color={colors.textOnPrimary} />}
        ghostIcon={<LockIcon size={56} color={colors.primary} />}
        accentColor={colors.primary}
        style={styles.accountTile}
        onPress={() => navigation.navigate('ChangePassword')}
      />
      <RichActionTile
        title="Sign out"
        description="See you soon!"
        icon={<LogoutIcon size={20} color={colors.textOnPrimary} />}
        ghostIcon={<LogoutIcon size={56} color={colors.danger} />}
        accentColor={colors.danger}
        style={styles.accountTile}
        onPress={logout}
      />
    </ScreenContainer>
  );
}

/** One Contact row - a colored icon circle + a two-line value/label stack, matching the reference exactly rather than the previous single-line icon+text. */
function ContactRow({
  icon,
  accentColor,
  value,
  label,
}: {
  icon: React.ReactNode;
  accentColor: string;
  value: string;
  label: string;
}) {
  return (
    <View style={styles.contactRow}>
      <View style={[styles.contactIconWrap, { backgroundColor: `${accentColor}1A` }]}>{icon}</View>
      <View style={styles.contactTextCol}>
        <Text style={styles.contactValue} numberOfLines={1}>
          {value}
        </Text>
        <Text style={styles.contactLabel}>{label}</Text>
      </View>
    </View>
  );
}

function formatRoleLabel(role: string | undefined): string {
  if (!role) return '—';
  const known = normalizeRole(role);
  if (known) return roleLabel(known);
  const shown = showRole(role);
  return shown.charAt(0).toUpperCase() + shown.slice(1);
}

const styles = StyleSheet.create({
  header: {
    alignItems: 'center',
    marginBottom: spacing.xl,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.raised,
  },
  name: {
    ...typography.title,
    color: colors.textPrimary,
    marginTop: spacing.sm,
  },
  rolePill: {
    alignSelf: 'center',
    backgroundColor: colors.primarySoftBg,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    marginTop: spacing.xxs,
  },
  roleText: {
    ...typography.overline,
    fontSize: 11,
    color: colors.primaryPressed,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    marginBottom: spacing.sm,
  },
  sectionTitle: {
    ...typography.captionMedium,
    color: colors.textMuted,
    letterSpacing: 0.4,
    // Android measures letter-spaced text a little short; without this a short word like WORK wraps.
    paddingRight: 2,
  },
  contactCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.xl,
    ...shadows.card,
  },
  contactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  contactIconWrap: {
    width: 38,
    height: 38,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contactTextCol: {
    flex: 1,
  },
  contactValue: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
  },
  contactLabel: {
    ...typography.caption,
    color: colors.textMuted,
    marginTop: 1,
  },
  contactDivider: {
    height: 1,
    backgroundColor: colors.border,
  },
  accountTile: {
    marginBottom: spacing.sm,
  },
});
