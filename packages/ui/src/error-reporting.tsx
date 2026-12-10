'use client';
import { useEffect } from 'react';
import { Icon } from './components/icon';

/**
 * Crash reports from the browser to the API's monitoring (OPS-02). At most 10 a page load, each kind once, and
 * never anything from browser extensions. Reporting must never cause an error of its own.
 */
let target: { apiUrl: string; app: 'web' | 'admin' } | null = null;
const sent = new Set<string>();

const IGNORE = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i, // a cross-origin script: no details to act on
  /chrome-extension:|moz-extension:|safari-extension:/i,
  /AbortError|The user aborted a request/i,
];

export function reportError(err: unknown, extra: { digest?: string } = {}): void {
  try {
    if (!target || typeof window === 'undefined') return;
    const e = err instanceof Error ? err : new Error(String(err));
    const text = `${e.name}: ${e.message}\n${e.stack ?? ''}`;
    if (IGNORE.some((r) => r.test(text))) return;
    const key = `${e.name}|${e.message}`.slice(0, 300);
    if (sent.has(key) || sent.size >= 10) return;
    sent.add(key);
    void fetch(`${target.apiUrl}/monitoring/client-errors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        app: target.app,
        name: e.name.slice(0, 100),
        message: (e.message || 'Unknown error').slice(0, 1000),
        stack: e.stack?.slice(0, 8000),
        url: window.location.href.slice(0, 500),
        ...(extra.digest ? { digest: extra.digest.slice(0, 100) } : {}),
      }),
    }).catch(() => undefined);
  } catch {
    // never let reporting fail the page
  }
}

/** Starts listening for errors nothing else caught. Call once, from the app's providers. */
export function useErrorReporting(apiUrl: string, app: 'web' | 'admin'): void {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' && !process.env.NEXT_PUBLIC_REPORT_ERRORS) return;
    target = { apiUrl, app };
    const onError = (e: ErrorEvent) => reportError(e.error ?? e.message);
    const onRejection = (e: PromiseRejectionEvent) => reportError(e.reason);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, [apiUrl, app]);
}

/** What a person sees when a screen crashes: what happened, that it was reported, and a way on. */
export function ErrorScreen({
  error,
  reset,
  homeHref,
  homeLabel,
  text,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  homeHref: string;
  homeLabel: string;
  /** the wording in the page's language; English when left out */
  text?: { title: string; body: string; reference: (digest: string) => string; retry: string };
}) {
  useEffect(() => reportError(error, { digest: error.digest }), [error]);
  return (
    <section className="card error-screen" role="alert" aria-labelledby="error-screen-title">
      <span className="list-icon" aria-hidden="true">
        <Icon name="triangle-alert" />
      </span>
      <h1 id="error-screen-title">{text?.title ?? 'This screen ran into a problem'}</h1>
      <p className="muted">
        {text?.body ??
          'Nothing you saved has been lost. The problem has been reported to our team automatically. Try again, or go back and carry on with something else.'}
      </p>
      {error.digest && (
        <p className="muted small">
          {text ? text.reference(error.digest) : `Reference: ${error.digest}`}
        </p>
      )}
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={reset}>
          {text?.retry ?? 'Try again'}
        </button>
        <a className="btn btn-secondary" href={homeHref}>
          {homeLabel}
        </a>
      </div>
    </section>
  );
}
