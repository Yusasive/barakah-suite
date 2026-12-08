'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import {
  get,
  type PartnerProfile,
  type PartnerSession,
  postPublic,
  renew,
  setAccessToken,
} from './api';

type State =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'ready'; partner: PartnerProfile };

interface Ctx {
  state: State;
  accept: (s: PartnerSession) => void;
  refreshProfile: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<Ctx | null>(null);

export function PartnerSessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  useEffect(() => {
    let alive = true;
    void renew().then((s) => {
      if (!alive) return;
      if (s) setState({ status: 'ready', partner: s.partner });
      else setState({ status: 'anonymous' });
    });
    return () => {
      alive = false;
    };
  }, []);

  const accept = useCallback((s: PartnerSession) => {
    setAccessToken(s.accessToken);
    setState({ status: 'ready', partner: s.partner });
  }, []);

  const refreshProfile = useCallback(async () => {
    const res = await get<{ partner: PartnerProfile }>('/partner/me');
    setState({ status: 'ready', partner: res.partner });
  }, []);

  const logout = useCallback(async () => {
    await postPublic('/partner/auth/logout', {}, true).catch(() => undefined);
    setAccessToken(null);
    setState({ status: 'anonymous' });
  }, []);

  return (
    <SessionContext.Provider value={{ state, accept, refreshProfile, logout }}>
      {children}
    </SessionContext.Provider>
  );
}

export function usePartnerSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('usePartnerSession must be used inside PartnerSessionProvider');
  return ctx;
}
