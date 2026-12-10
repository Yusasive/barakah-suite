'use client';
import { useUiText } from './ui-text';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './icon';

type ToastTone = 'success' | 'danger' | 'info';
interface ToastItem {
  id: number;
  tone: ToastTone;
  text: string;
}
const Ctx = createContext<{
  toast: (text: string, tone?: ToastTone) => number;
  dismiss: (id: number) => void;
} | null>(null);

/**
 * Open modal dialogs, newest last. A modal dialog sits above the page and makes everything outside it inert, so a
 * toast shown while one is open is put inside it: otherwise it would be hidden behind it, unclickable and unannounced.
 */
const LayerCtx = createContext<{
  add: (el: HTMLElement) => void;
  remove: (el: HTMLElement) => void;
} | null>(null);

const TONE_ICON: Record<ToastTone, string> = {
  success: 'circle-check',
  danger: 'circle-alert',
  info: 'sparkles',
};
/** Confirmations fade on their own; an error stays until it is dismissed, so nobody misses it (WCAG 2.2.1). */
const FADE_MS = 6000;
const MAX_SHOWN = 4;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const text = useUiText();
  const [layers, setLayers] = useState<HTMLElement[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const dismiss = useCallback((id: number) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
  }, []);
  const toast = useCallback((text: string, tone: ToastTone = 'success') => {
    const id = Date.now() + Math.random();
    setItems((xs) => {
      // the same message again (a second click on a failing button) is not stacked twice
      const rest = xs.filter((x) => !(x.text === text && x.tone === tone));
      return [...rest, { id, tone, text }].slice(-MAX_SHOWN);
    });
    if (tone !== 'danger')
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), FADE_MS);
    return id;
  }, []);
  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);
  const layer = useMemo(
    () => ({
      add: (el: HTMLElement) => setLayers((ls) => [...ls.filter((l) => l !== el), el]),
      remove: (el: HTMLElement) => setLayers((ls) => ls.filter((l) => l !== el)),
    }),
    [],
  );

  const list = (
    <div className="toasts" aria-live="polite" aria-atomic="false">
      {items.map((t) => (
        <div
          key={t.id}
          className={`toast toast-${t.tone}`}
          role={t.tone === 'danger' ? 'alert' : 'status'}
        >
          <Icon name={TONE_ICON[t.tone]} size="sm" className="toast-ico" />
          <span className="toast-text">{t.text}</span>
          <button
            type="button"
            className="toast-close"
            aria-label={text.dismiss}
            onClick={() => dismiss(t.id)}
          >
            <Icon name="x" size="sm" />
          </button>
        </div>
      ))}
    </div>
  );
  const host = layers[layers.length - 1];
  return (
    <Ctx.Provider value={value}>
      <LayerCtx.Provider value={layer}>
        {children}
        {ready && host ? createPortal(list, host) : list}
      </LayerCtx.Provider>
    </Ctx.Provider>
  );
}

/** Shows a toast and returns its id. */
export function useToast() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useToast needs a ToastProvider');
  return c.toast;
}

/** Takes a toast away early, by the id `useToast()` gave: an error that a retry has made out of date. */
export function useDismissToast() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useDismissToast needs a ToastProvider');
  return c.dismiss;
}

/**
 * Shows `text` as a toast each time it changes to a new message: for news that arrives with the page or from an
 * effect (a link that was just sent, a sign-out for being idle) rather than from a click handler. Nothing is shown
 * while it is empty.
 */
export function useToastWhen(text: string | null | false | undefined, tone: ToastTone = 'success') {
  const c = useContext(Ctx);
  useEffect(() => {
    if (text && c) c.toast(text, tone);
  }, [text, tone, c]);
}

/** For a modal dialog: while it is open, toasts are shown inside it (see LayerCtx). Does nothing without a provider. */
export function useToastLayer(el: HTMLElement | null, open: boolean) {
  const layer = useContext(LayerCtx);
  useEffect(() => {
    if (!layer || !el || !open) return;
    layer.add(el);
    return () => layer.remove(el);
  }, [layer, el, open]);
}
