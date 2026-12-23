import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { getAccess } from './api';
import type { TenderAccess } from './types';

interface TenderAccessValue {
  /** null while loading. */
  access: TenderAccess | null;
  error: string | null;
  reload: () => void;
}

const Ctx = createContext<TenderAccessValue>({ access: null, error: null, reload: () => undefined });

/** What the signed-in person may do in the Tender app (GET /api/tenders/me), loaded once. */
export function TenderAccessProvider({ children }: { children: React.ReactNode }) {
  const [access, setAccess] = useState<TenderAccess | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    setError(null);
    getAccess()
      .then(setAccess)
      .catch((err: Error) => setError(err.message || 'Could not load your tender access.'));
  }, []);
  useEffect(reload, [reload]);
  const value = useMemo(() => ({ access, error, reload }), [access, error, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTenderAccess(): TenderAccessValue {
  return useContext(Ctx);
}
