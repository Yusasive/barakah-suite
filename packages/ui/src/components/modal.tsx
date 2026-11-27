'use client';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { Alert } from './basics';
import { Icon } from './icon';

/**
 * A dialog over the page, built on the native <dialog>: focus stays inside, Escape and the backdrop close it,
 * and focus returns to the button that opened it. Its content is only built while it is open, so a form starts fresh each time.
 */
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
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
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
            <button type="button" className="icon-btn modal-x" aria-label="Close" onClick={onClose}>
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
