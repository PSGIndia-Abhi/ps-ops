import { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { leaveInboxCount } from '../../api/leaves';

/**
 * How many leave requests wait for the signed-in approver (Service Coordinator / Operations
 * Manager). Reloaded each time the screen comes back into view; 0 when `enabled` is false.
 */
export function useLeaveInboxCount(enabled: boolean): number {
  const [count, setCount] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (!enabled) {
        setCount(0);
        return undefined;
      }
      let alive = true;
      leaveInboxCount()
        .then((n) => alive && setCount(n))
        .catch(() => {});
      return () => {
        alive = false;
      };
    }, [enabled]),
  );
  return count;
}
