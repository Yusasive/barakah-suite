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

/** Used only until the first session arrives; after that the API's value (ADMIN_IDLE_SECONDS) applies (SEC-12). */
const DEFAULT_IDLE_SECONDS = 900;
const warnFor = (idle: number) => Math.min(60, Math.floor(idle / 2));

/** "15 minutes", "1 hour", "14 seconds": how the idle limit is worded in the console. */
export function idleWords(seconds: number): string {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const mins = Math.round(seconds / 60);
  if (mins < 60 || mins % 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const hrs = mins / 60;
  return `${hrs} hour${hrs === 1 ? '' : 's'}`;
}

interface Ctx {
  state: State;

  idleWarning: number | null;
  /** the idle limit the API set for staff sessions, in seconds */
  idleSeconds: number;

  login(email: string, password: string): Promise<string>;

  verify(mfaToken: string, code: string): Promise<void>;
  /** Finishes accepting a staff invitation with a code from the newly set-up app, and signs the person in. */
  acceptInvite(token: string, code: string): Promise<void>;
  logout(): Promise<void>;
  stay(): void;
  /** Reflect a change to the signed-in staff member (name, picture) without signing in again. */
  updateStaff(patch: Partial<Staff>): void;
}
const SessionCtx = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [idleWarning, setIdleWarning] = useState<number | null>(null);
  const [idleSeconds, setIdleSeconds] = useState(DEFAULT_IDLE_SECONDS);
  const lastActive = useRef(Date.now());
  const ready = state.status === 'ready';

  const adopt = useCallback((s: Session) => {
    setAccessToken(s.accessToken);
    if (s.idleSeconds) setIdleSeconds(s.idleSeconds);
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
      // signing out still ends the session here; the server also forgets idle sessions on its own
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
        if (Date.now() - lastActive.current < idleSeconds * 1000)
          void renew().then((s) =>
            s ? adopt(s) : setState({ status: 'anonymous', reason: 'ended' }),
          );
      },
      13 * 60 * 1000,
    );
    return () => clearInterval(t);
  }, [ready, adopt, idleSeconds]);

  // Idle watch: any input counts as activity.
  useEffect(() => {
    if (!ready) return;
    lastActive.current = Date.now();
    const WARN_SECONDS = warnFor(idleSeconds);
    const bump = () => {
      if (Date.now() - lastActive.current < (idleSeconds - WARN_SECONDS) * 1000)
        lastActive.current = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'scroll'] as const;
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    const tick = setInterval(() => {
      const idle = (Date.now() - lastActive.current) / 1000;
      if (idle >= idleSeconds) void logout('idle');
      else
        setIdleWarning(idle >= idleSeconds - WARN_SECONDS ? Math.ceil(idleSeconds - idle) : null);
    }, 1000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      clearInterval(tick);
    };
  }, [ready, logout, idleSeconds]);

  const value = useMemo<Ctx>(
    () => ({
      state,
      idleWarning,
      idleSeconds,
      login: async (email, password) =>
        (await post<{ mfaToken: string }>('/admin/auth/login', { email, password })).mfaToken,
      verify: async (mfaToken, code) =>
        adopt(await post<Session>('/admin/auth/mfa', { mfaToken, code }, true)),
      acceptInvite: async (token, code) =>
        adopt(await post<Session>('/admin/auth/invite/confirm', { token, code }, true)),
      logout: () => logout('ended'),
      stay: () => {
        lastActive.current = Date.now();
        setIdleWarning(null);
      },
      updateStaff: (patch) =>
        setState((s) => (s.status === 'ready' ? { ...s, staff: { ...s.staff, ...patch } } : s)),
    }),
    [state, idleWarning, idleSeconds, adopt, logout],
  );
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

export function useSession(): Ctx {
  const c = useContext(SessionCtx);
  if (!c) throw new Error('useSession needs a SessionProvider');
  return c;
}
