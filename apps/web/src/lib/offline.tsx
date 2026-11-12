'use client';
import { useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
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
import { api, ApiError, isNetworkFailure } from './api';
import { messageFor } from './messages';
import {
  flush,
  listSales,
  markRefused,
  queueSale,
  type QueuedSale,
  removeSale,
  type SendResult,
} from './offline-queue';
import { useSession } from './session';

interface Offline {
  /** False while the device has no connection (as far as the browser can tell). */
  online: boolean;
  /** Sales saved on this device, not yet accepted by the server, including any it refused. */
  waiting: QueuedSale[];
  /** Is a send in progress. */
  sending: boolean;
  save: (s: Pick<QueuedSale, 'key' | 'body' | 'total' | 'method'>) => Promise<boolean>;
  send: () => Promise<void>;
  discard: (key: string) => Promise<void>;
}
const Ctx = createContext<Offline | null>(null);
export const useOffline = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useOffline needs OfflineProvider');
  return c;
};

/** Keeps track of the connection, holds sales made without one, and sends them when it returns. */
export function OfflineProvider({ children }: { children: ReactNode }) {
  const { state } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [online, setOnline] = useState(true);
  const [waiting, setWaiting] = useState<QueuedSale[]>([]);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const who =
    state.status === 'ready' && state.me.tenant
      ? { userId: state.me.id, tenantId: state.me.tenant.id }
      : null;

  const refresh = useCallback(async () => {
    if (!who) return setWaiting([]);
    try {
      setWaiting(await listSales(who.userId, who.tenantId));
    } catch {
      /* device storage is unavailable (a private window): nothing can be saved, and the sale screen says so */
    }
  }, [who?.userId, who?.tenantId]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useCallback(async () => {
    if (!who || busy.current) return;
    busy.current = true;
    setSending(true);
    try {
      const r = await flush(who.userId, who.tenantId, async (s): Promise<SendResult> => {
        try {
          await api('/accounting/quick-sales', {
            method: 'POST',
            idempotencyKey: s.key,
            body: s.body,
          });
          return 'sent';
        } catch (e) {
          if (isNetworkFailure(e)) return 'retry';
          // refused for good (a rule, a permission, a lapsed plan): keep it so a person can read why. A busy or failing server is retried later.
          if (
            e instanceof ApiError &&
            e.status >= 400 &&
            e.status < 500 &&
            e.status !== 429 &&
            e.status !== 408 &&
            e.status !== 401
          ) {
            await markRefused(s.key, messageFor(e));
            return 'refused';
          }
          return 'retry';
        }
      });
      if (r.sent > 0) {
        toast(
          `${r.sent} sale${r.sent === 1 ? '' : 's'} made offline ${r.sent === 1 ? 'was' : 'were'} sent`,
        );
        await qc.invalidateQueries();
      }
      if (r.refused > 0)
        toast(
          `${r.refused} sale${r.refused === 1 ? ' was' : 's were'} not accepted. Open Quick sale to see why`,
        );
    } finally {
      busy.current = false;
      setSending(false);
      await refresh();
    }
  }, [who?.userId, who?.tenantId, toast, qc, refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  useEffect(() => void refresh(), [refresh]);
  // when the connection returns, and now and then while anything waits, try to send
  const sendable = waiting.filter((s) => !s.refused).length;
  useEffect(() => {
    if (!online || sendable === 0) return;
    void send();
    const t = setInterval(() => void send(), 30_000);
    return () => clearInterval(t);
  }, [online, sendable, send]);

  const value = useMemo<Offline>(
    () => ({
      online,
      waiting,
      sending,
      send,
      save: async (s) => {
        if (!who) return false;
        try {
          await queueSale({
            ...s,
            userId: who.userId,
            tenantId: who.tenantId,
            createdAt: new Date().toISOString(),
          });
          await refresh();
          return true;
        } catch {
          return false;
        }
      },
      discard: async (key) => {
        await removeSale(key);
        await refresh();
      },
    }),
    [online, waiting, sending, send, who?.userId, who?.tenantId, refresh], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
