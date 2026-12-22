import { useEffect, useState } from 'react';
import { httpClient } from '../api/httpClient';

/**
 * The contact person's designation on a commercial lead: the Contact Designations master
 * (crm_contact_designations, kept by the sales manager / MD / PA / admin on the web's Contact
 * Designations page) - GET /api/crm/contact-designations, active titles only, in order.
 * A lead saves the title's text. "Other" is not in the master: the form always adds it last.
 *
 * These built-in titles are used until the master has loaded, and whenever it cannot be read
 * (offline, or a server from before the master existed - it then returns an empty list).
 * Kept in memory once loaded.
 */
export const BUILT_IN_DESIGNATIONS = [
  'Manager',
  'Owner',
  'Facility Manager',
  'Facility Head',
  'Security',
  'Purchase Manager',
  'Admin',
  'HR',
  'Security Manager',
];

let cache: string[] | null = null;
let pending: Promise<string[]> | null = null;
const listeners = new Set<(names: string[]) => void>();

export function loadContactDesignations(force = false): Promise<string[]> {
  if (cache && !force) return Promise.resolve(cache);
  if (!pending) {
    pending = httpClient
      .get<{ name: unknown; is_active?: unknown }[]>('/api/crm/contact-designations')
      .then(({ data }) => {
        const names = (data || [])
          .filter(r => r.is_active !== false)
          .map(r => String(r.name ?? '').trim())
          .filter(n => n && n.toLowerCase() !== 'other');
        if (names.length) {
          cache = names;
          listeners.forEach(l => l(names));
        }
        return cache ?? BUILT_IN_DESIGNATIONS;
      })
      .finally(() => {
        pending = null;
      });
  }
  return pending;
}

/** The titles offered now (the master's, or the built-in ones), without "Other". */
export const currentDesignations = () => cache ?? BUILT_IN_DESIGNATIONS;

/** Re-renders the screen when the master loads, so the dropdown shows its titles. */
export function useContactDesignations() {
  const [, setNames] = useState<string[]>(currentDesignations());
  useEffect(() => {
    listeners.add(setNames);
    loadContactDesignations().catch(() => undefined);
    return () => {
      listeners.delete(setNames);
    };
  }, []);
}
