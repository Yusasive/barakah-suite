'use client';
import { useDismissToast, useToast } from '@barakah/ui';
import { useCallback, useRef, useState } from 'react';
import { messageFor } from './messages';

/**
 * Runs a form's action once at a time. A failure is shown as an error toast: it stays until dismissed, or until the
 * next try makes it out of date (as an inline error used to clear). `error` and `message` still say what went wrong,
 * for a page that marks the fields concerned.
 */
export function useSubmit() {
  const toast = useToast();
  const dismiss = useDismissToast();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [clientMessage, setClientMessage] = useState<string | null>(null);
  const busy = useRef(false);
  const shown = useRef<number | null>(null);

  const say = useCallback(
    (message: string) => {
      shown.current = toast(message, 'danger');
    },
    [toast],
  );
  const unsay = useCallback(() => {
    if (shown.current !== null) dismiss(shown.current);
    shown.current = null;
  }, [dismiss]);

  const run = useCallback(
    async (fn: () => Promise<void>) => {
      if (busy.current) return;
      busy.current = true;
      setPending(true);
      setError(null);
      setClientMessage(null);
      unsay();
      try {
        await fn();
      } catch (e) {
        setError(e);
        say(messageFor(e));
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    [say, unsay],
  );
  const clear = useCallback(() => {
    setError(null);
    setClientMessage(null);
    unsay();
  }, [unsay]);
  const fail = useCallback(
    (message: string) => {
      setError(null);
      setClientMessage(message);
      unsay();
      say(message);
    },
    [say, unsay],
  );
  return {
    run,
    pending,
    error,
    message: clientMessage ?? (error ? messageFor(error) : null),
    clear,
    fail,
  };
}
