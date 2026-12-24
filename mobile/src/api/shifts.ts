import { httpClient } from './httpClient';
import type { CurrentShift, HomeLocation } from '../types/shift';

/** GET /api/shifts/current - requires VIEW_OWN_SHIFT. */
export async function getCurrentShift(): Promise<CurrentShift> {
  const { data } = await httpClient.get<CurrentShift>('/api/shifts/current');
  return data;
}

/** POST /api/shifts/start - requires START_SHIFT. The backend insists on the technician's location. */
export async function startShift(latitude: number, longitude: number): Promise<CurrentShift> {
  const { data } = await httpClient.post<CurrentShift>('/api/shifts/start', { latitude, longitude });
  return data;
}

/** POST /api/shifts/end - requires END_SHIFT. Returns the finished shift (with `ended_at`). */
export async function endShift(latitude: number, longitude: number): Promise<CurrentShift> {
  const { data } = await httpClient.post<CurrentShift>('/api/shifts/end', { latitude, longitude });
  return data;
}

/** GET /api/shifts/home-location - the technician's own saved home, or null when not set yet. */
export async function getHomeLocation(): Promise<HomeLocation | null> {
  const { data } = await httpClient.get<{ homeLocation: HomeLocation | null }>('/api/shifts/home-location');
  return data.homeLocation;
}

/** PUT /api/shifts/home-location - save or change it. Applies from the next shift. */
export async function saveHomeLocation(latitude: number, longitude: number, address: string | null): Promise<HomeLocation> {
  const { data } = await httpClient.put<{ homeLocation: HomeLocation }>('/api/shifts/home-location', {
    latitude,
    longitude,
    address,
  });
  return data.homeLocation;
}
