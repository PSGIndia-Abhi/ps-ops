import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Modal, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useNavigationState } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Button } from '../../components/Button';
import { DocumentIcon } from '../../components/icons';
import { useAuth } from '../../auth/AuthContext';
import { useUserRole } from '../../auth/role';
import * as serviceCardsApi from '../../api/serviceCards';
import type { ServiceCardReminder as Reminder } from '../../api/serviceCards';
import { colors, radii, spacing, typography } from '../../theme';
import type { AuthenticatedStackParamList } from '../../navigation/types';

type Nav = NativeStackNavigationProp<AuthenticatedStackParamList>;

// Users who tapped "Later" - kept until the app is closed (this session only).
const dismissedFor = new Set<string>();
const CARD_SCREENS = ['ServiceCards'];

/**
 * Technicians only: after login and each time the app comes back to the foreground, asks the backend
 * whether any ended month still has outlets without a service card. If so, a blocking dialog lists
 * them (oldest month first) with "Upload now" and "Later". Not shown while already on the card screens.
 */
export function ServiceCardReminder() {
  const navigation = useNavigation<Nav>();
  const { user } = useAuth();
  const role = useUserRole();
  const userId = user?.id != null ? String(user.id) : null;
  // The screen on top: the stack's route, or the open tab when the stack shows the tabs.
  const routeName = useNavigationState((st) => {
    const top = st?.routes[st.index];
    const tabs = top?.state;
    return tabs && typeof tabs.index === 'number' ? tabs.routes[tabs.index]?.name : top?.name;
  });
  const onCardScreen = CARD_SCREENS.includes(String(routeName));

  const [reminder, setReminder] = useState<Reminder | null>(null);
  const busy = useRef(false);

  const check = useCallback(async () => {
    if (role !== 'technician' || !userId || dismissedFor.has(userId) || busy.current) return;
    busy.current = true;
    try {
      const r = await serviceCardsApi.getReminder();
      setReminder(r.show && r.months.length ? r : null);
    } catch {
      // No permission yet, offline, or the feature is not set up: stay quiet.
    } finally {
      busy.current = false;
    }
  }, [role, userId]);

  useEffect(() => {
    check();
    let previous = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      if (previous !== 'active' && next === 'active') check();
      previous = next;
    });
    return () => sub.remove();
  }, [check]);

  if (!reminder || onCardScreen || (userId && dismissedFor.has(userId))) return null;

  function later() {
    if (userId) dismissedFor.add(userId);
    setReminder(null);
  }

  function uploadNow() {
    const oldest = reminder?.months[0]?.month;
    setReminder(null);
    navigation.navigate('Tabs', { screen: 'ServiceCards', params: oldest ? { month: oldest } : undefined });
  }

  return (
    // Blocking: the back button does nothing; the technician picks one of the two buttons.
    <Modal visible transparent animationType="fade" onRequestClose={() => {}}>
      <View style={styles.overlay}>
        <View style={styles.box}>
          <View style={styles.icon}><DocumentIcon size={26} color={colors.warningText} /></View>
          <Text style={styles.title}>Service cards pending</Text>
          {reminder.months.map((m) => {
            const n = m.missing + m.rejected;
            return (
              <Text key={m.month} style={styles.line}>
                <Text style={styles.lineMonth}>{m.label}</Text>
                {` — ${n} customer${n === 1 ? '' : 's'}`}
                {m.rejected ? ` (${m.rejected} rejected)` : ''}
              </Text>
            );
          })}
          <Text style={styles.hint}>Upload the signed card of each outlet you served.</Text>
          <Button label="Upload now" onPress={uploadNow} style={styles.btn} />
          <Button label="Later" variant="ghost" onPress={later} style={styles.btnLater} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: colors.overlay, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  box: { width: '100%', maxWidth: 380, backgroundColor: colors.surface, borderRadius: radii.xl, padding: spacing.xl },
  icon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.warningBg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  title: { ...typography.subtitle, color: colors.textPrimary, marginBottom: spacing.sm },
  line: { ...typography.body, color: colors.textSecondary, marginBottom: 2 },
  lineMonth: { ...typography.bodyMedium, color: colors.textPrimary },
  hint: { ...typography.caption, color: colors.textMuted, marginTop: spacing.sm },
  btn: { marginTop: spacing.lg },
  btnLater: { marginTop: spacing.xs },
});
