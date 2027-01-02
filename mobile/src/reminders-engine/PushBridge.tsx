import { useEffect } from 'react';
import { Platform } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import type { AuthenticatedStackParamList } from '../navigation/types';
import { ensurePermission } from './engine';
import { clearOpenedRoute, consumeOpenedLeave, onReminderOpened } from './native';
import { listenForLeavePush, registerForPush, type LeaveRoute } from './push';

/**
 * Mounted once for every signed-in person, whichever app they are in (technician and supervisor too):
 *  - asks to show notifications, and registers this phone for pushes;
 *  - leave pushes (a request to answer, forwarded, approved, rejected, cancelled): shown while the
 *    app is open, and a tap opens that request.
 * The other pushes stay with each app (useReminders) and HelpdeskPushBridge. Renders nothing.
 */
export function PushBridge() {
  const navigation = useNavigation<NavigationProp<AuthenticatedStackParamList>>();

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const open = (route: LeaveRoute) => navigation.navigate(route.screen, route.params);
    const openRaw = (raw: string | null) => {
      if (!raw) return;
      try {
        const route = JSON.parse(raw) as LeaveRoute;
        if (route.app === 'leave') open(route);
      } catch {
        // Not a route we know - stay where we are.
      }
    };
    ensurePermission().catch(() => {});
    registerForPush();
    const offPush = listenForLeavePush(open);
    // Our own popup, tapped: it started the app, or the app was running.
    consumeOpenedLeave().then(openRaw).catch(() => {});
    const offOpened = onReminderOpened((raw) => {
      clearOpenedRoute();
      openRaw(raw);
    });
    return () => {
      offPush();
      offOpened();
    };
  }, [navigation]);

  return null;
}
