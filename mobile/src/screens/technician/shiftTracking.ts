import { useEffect } from 'react';
import { AppState } from 'react-native';
import { shiftsApi } from '../../api';
import * as tracking from '../../leads/fieldTracking';

/**
 * Background location for the technician's shift.
 *
 * The same native service as the sales executives' field day (src/leads/fieldTracking.ts): a GPS
 * fix about every minute, kept on the phone when there is no network, uploaded in batches while
 * the app is open, closed or swiped away. Technicians' points go to POST /api/shifts/points
 * (saved in technician_location_history; the admin sees them on the live map and route history).
 *
 * Every call here points the service at the technician endpoint first, so it never uploads a
 * technician's points to the sales one.
 */

/** Start Shift: start recording for this shift. */
export async function startShiftTracking(shiftId: string): Promise<void> {
  tracking.setUploadTarget('technician');
  await tracking.startTracking(shiftId);
}

/** End Shift: stop recording and upload what is still on the phone. */
export async function stopShiftTracking(): Promise<void> {
  tracking.setUploadTarget('technician');
  await tracking.stopTracking();
}

/**
 * Keep the phone in step with the server: resume recording for an open shift (app reopened, phone
 * restarted, Android stopped the service), stop it when the shift was closed (nightly job, web).
 * Never throws.
 */
export async function syncShiftTracking(shiftId: string | null): Promise<void> {
  try {
    tracking.setUploadTarget('technician');
    if (shiftId) await tracking.ensureTracking(shiftId);
    else if (await tracking.isTracking()) await tracking.stopTracking();
  } catch {
    // Not fatal: tried again on the next app open / Shift screen load.
  }
}

export const backgroundAllowed = tracking.backgroundAllowed;
export const openBatterySettings = tracking.openBatterySettings;

/**
 * Mounted once for the technician's tabs: checks the open shift when the app starts and whenever it
 * comes back to the foreground, so tracking resumes even if the Shift tab is never opened.
 */
export function useShiftTrackingSync(): void {
  useEffect(() => {
    let cancelled = false;
    const sync = async () => {
      try {
        const current = await shiftsApi.getCurrentShift();
        if (!cancelled) await syncShiftTracking(current.active && current.shift ? current.shift.id : null);
      } catch {
        // offline or signed out - next time
      }
    };
    sync();
    let previous = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      if (previous !== 'active' && next === 'active') sync();
      previous = next;
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);
}
