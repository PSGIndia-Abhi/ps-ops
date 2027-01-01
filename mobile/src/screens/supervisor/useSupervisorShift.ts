import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { ApiError } from '../../api';
import * as supervisorApi from '../../api/supervisor';
import type { OpenVisitSummary, SupervisorShift } from '../../api/supervisor';
import * as tracking from '../../leads/fieldTracking';
import { getQuickLocation, LocationError, type DeviceLocation } from '../../utils/location';

const coordsOf = (loc: DeviceLocation) => ({ latitude: loc.latitude, longitude: loc.longitude, accuracy_m: loc.accuracy });

/**
 * The supervisor's shift, read again each time the screen is shown. Keeps the phone's GPS service in
 * step with it: recording every 15 minutes while on shift, stopped when the server says there is no
 * shift (ended on another phone, or by itself at 23:59).
 */
export function useSupervisorShift() {
  /** undefined = not known yet (loading, or it could not be loaded). */
  const [shift, setShift] = useState<SupervisorShift | null | undefined>(undefined);
  const [openVisit, setOpenVisit] = useState<OpenVisitSummary | null>(null);
  const [busy, setBusy] = useState(false);
  /** Reading the shift failed / Start or End failed. Apart, so a refresh never wipes why a start failed. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  /** Goes up with each Start / End: a read that began before it is out of date and is dropped. */
  const actionNo = useRef(0);

  const reload = useCallback(async () => {
    const readAt = actionNo.current;
    try {
      const current = await supervisorApi.currentShift();
      if (readAt !== actionNo.current) return;
      setShift(current.shift);
      setOpenVisit(current.open_visit);
      setLoadError(null);
      if (current.shift) {
        tracking.ensureTracking(current.shift.tracking_id, supervisorApi.SHIFT_TRACK_INTERVAL_MS);
      } else if ((await tracking.trackedShiftId())?.startsWith(tracking.SUPERVISOR_SHIFT_PREFIX)) {
        tracking.stopTracking().catch(() => {});
      }
    } catch (err) {
      if (readAt === actionNo.current) setLoadError(err instanceof ApiError ? err.message : 'Could not load your shift.');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  /** Runs Start / End shift; true when the server took it. */
  const run = useCallback(async (action: () => Promise<void>, failed: string): Promise<boolean> => {
    actionNo.current += 1;
    setBusy(true);
    setActionError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setActionError(err instanceof LocationError || err instanceof ApiError ? err.message : failed);
      return false;
    } finally {
      actionNo.current += 1;
      setBusy(false);
    }
  }, []);

  const start = useCallback(
    () =>
      run(async () => {
        const started = await supervisorApi.startShift(coordsOf(await getQuickLocation()));
        setShift(started);
        tracking.startTracking(started.tracking_id, supervisorApi.SHIFT_TRACK_INTERVAL_MS).catch(() => {});
      }, 'Could not start your shift. Please try again.'),
    [run],
  );

  /** Ends the shift, unless a site visit is still open: that one is punched out first (with Audit or Visit chosen). True when it is. */
  const end = useCallback(async (): Promise<boolean> => {
    let visitOpen = false;
    await run(async () => {
      // Asked again here: the server would close an open visit with the shift, without its reason.
      const { open_visit } = await supervisorApi.currentShift();
      if (open_visit) {
        setOpenVisit(open_visit);
        visitOpen = true;
        return;
      }
      await supervisorApi.endShift(coordsOf(await getQuickLocation()));
      setShift(null);
      setOpenVisit(null);
      tracking.stopTracking().catch(() => {});
    }, 'Could not end your shift. Please try again.');
    return visitOpen;
  }, [run]);

  return { shift, openVisit, busy, loadError, actionError, reload, start, end };
}
