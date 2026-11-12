'use client';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { post, renew, type Session, setAccessToken, type Staff } from './api';

type State =
  | { status: 'loading' }
  | { status: 'anonymous'; reason?: 'idle' | 'ended' }
  | { status: 'ready'; staff: Staff };

/** Staff are signed out after 15 minutes without any activity (PRD AUTH-008), warned a minute before. */
export const IDLE_SECONDS = Number(process.env.NEXT_PUBLIC_ADMIN_IDLE_SECONDS ?? 900);
export const WARN_SECONDS = Math.min(60, Math.floor(IDLE_SECONDS / 2));

interface Ctx {
  state: State;
  /** Seconds left before an idle sign-out, once under the warning limit; null otherwise. */
  idleWarning: number | null;
  /** Step one: e-mail and password. Returns the pass for the code step. */
  login(email: string, password: string): Promise<string>;
  /** Step two: the six-digit code. */
  verify(mfaToken: string, code: string): Promise<void>;
  logout(): Promise<void>;
  stay(): void;
}
const SessionCtx = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [idleWarning, setIdleWarning] = useState<number | null>(null);
  const lastActive = useRef(Date.now());
  const ready = state.status === 'ready';

  const adopt = useCallback((s: Session) => {
    setAccessToken(s.accessToken);
    setState({ status: 'ready', staff: s.staff });
  }, []);

  // A page reload: the renewal cookie, if there is one, brings the session back.
  useEffect(() => {
    let alive = true;
    void renew().then((s) => {
      if (!alive) return;
      if (s) adopt(s);
      else setState({ status: 'anonymous' });
    });
    return () => {
      alive = false;
    };
  }, [adopt]);

  const logout = useCallback(async (reason?: 'idle' | 'ended') => {
    try {
      await post('/admin/auth/logout', {}, true);
    } catch {
      /* the cookie is cleared by the next failed renewal anyway */
    }
    setAccessToken(null);
    setIdleWarning(null);
    setState({ status: 'anonymous', reason });
  }, []);

  // Quiet renewal a minute before the access token ends, only while the person is still active.
  useEffect(() => {
    if (!ready) return;
    const t = setInterval(
      () => {
        if (Date.now() - lastActive.current < IDLE_SECONDS * 1000)
          void renew().then((s) =>
            s ? adopt(s) : setState({ status: 'anonymous', reason: 'ended' }),
          );
      },
      13 * 60 * 1000,
    );
    return () => clearInterval(t);
  }, [ready, adopt]);

  // Idle watch: any input counts as activity.
  useEffect(() => {
    if (!ready) return;
    lastActive.current = Date.now();
    const bump = () => {
      if (Date.now() - lastActive.current < (IDLE_SECONDS - WARN_SECONDS) * 1000)
        lastActive.current = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'scroll'] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const tick = setInterval(() => {
      const idle = (Date.now() - lastActive.current) / 1000;
      if (idle >= IDLE_SECONDS) void logout('idle');
      else
        setIdleWarning(idle >= IDLE_SECONDS - WARN_SECONDS ? Math.ceil(IDLE_SECONDS - idle) : null);
    }, 1000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      clearInterval(tick);
    };
  }, [ready, logout]);

  const value = useMemo<Ctx>(
    () => ({
      state,
      idleWarning,
      login: async (email, password) =>
        (await post<{ mfaToken: string }>('/admin/auth/login', { email, password })).mfaToken,
      verify: async (mfaToken, code) =>
        adopt(await post<Session>('/admin/auth/mfa', { mfaToken, code }, true)),
      logout: () => logout('ended'),
      stay: () => {
        lastActive.current = Date.now();
        setIdleWarning(null);
      },
    }),
    [state, idleWarning, adopt, logout],
  );
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export function useSession(): Ctx {
  const c = useContext(SessionCtx);
  if (!c) throw new Error('useSession needs a SessionProvider');
  return c;
}
