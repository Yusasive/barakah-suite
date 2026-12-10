'use client';
import { useUiText } from './ui-text';
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Alert } from './basics';
import { Icon } from './icon';
import { useToastLayer } from './toast';

export function Modal({
  open,
  onClose,
  title,
  sub,
  wide,
  error,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  sub?: string;
  wide?: boolean;
  error?: string | null;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const [el, setEl] = useState<HTMLDialogElement | null>(null);
  const setRef = useCallback((d: HTMLDialogElement | null) => {
    ref.current = d;
    setEl(d);
  }, []);
  // toasts raised while this is open show inside it, above its backdrop
  useToastLayer(el, open);
  const id = useId();
  const text = useUiText();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={setRef}
      className={`modal${wide ? ' wide' : ''}`}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <div className="modal-panel">
          <div className="modal-top">
            <div>
              <h2 id={id}>{title}</h2>
              {sub && <p className="muted small">{sub}</p>}
            </div>
            <button
              type="button"
              className="icon-btn modal-x"
              aria-label={text.close}
              onClick={onClose}
            >
              <Icon name="x" />
            </button>
          </div>
          {error && <Alert tone="danger">{error}</Alert>}
          {children}
        </div>
      )}
    </dialog>
  );
}
