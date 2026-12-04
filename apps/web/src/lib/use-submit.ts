'use client';
import { useCallback, useRef, useState } from 'react';
import { messageFor } from './messages';

export function useSubmit() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [clientMessage, setClientMessage] = useState<string | null>(null);
  const busy = useRef(false);
  const run = useCallback(async (fn: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError(null);
    setClientMessage(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);
  const clear = useCallback(() => {
    setError(null);
    setClientMessage(null);
  }, []);
  const fail = useCallback((message: string) => {
    setError(null);
    setClientMessage(message);
  }, []);
  return {
    run,
    pending,
    error,
    message: clientMessage ?? (error ? messageFor(error) : null),
    clear,
    fail,
  };
}
