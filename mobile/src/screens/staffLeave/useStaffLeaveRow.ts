import type React from 'react';
import { useCallback, useState } from 'react';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';
import { hasStaffLeave, staffLeaveInboxCount } from '../../api/staffLeaves';
import { useRawRole } from '../../auth/role';
import { CalendarIcon } from '../../components/icons';
import type { AuthenticatedStackParamList } from '../../navigation/types';

export interface StaffLeaveRow {
  label: string;
  hint: string;
  /** Requests waiting for this person's answer. */
  badge: number;
  Icon: React.ComponentType<{ size?: number; color?: string }>;
  open: () => void;
}

/**
 * The "Leave" row of a staff login's Profile / More screen: apply, and answer the team's requests.
 * Null for technicians and supervisors, who have their own leave pages.
 */
export function useStaffLeaveRow(): StaffLeaveRow | null {
  const navigation = useNavigation<NavigationProp<AuthenticatedStackParamList>>();
  const shown = hasStaffLeave(useRawRole());
  const [badge, setBadge] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (!shown) return undefined;
      let alive = true;
      staffLeaveInboxCount()
        .then((n) => alive && setBadge(n))
        .catch(() => {});
      return () => {
        alive = false;
      };
    }, [shown]),
  );
  if (!shown) return null;
  return {
    label: 'Leave',
    hint: badge ? `${badge} waiting for your answer` : 'Apply, and see your team’s requests',
    badge,
    Icon: CalendarIcon,
    open: () => navigation.navigate('StaffLeave'),
  };
}
