'use client';
import { useUiText } from './ui-text';
import { useState } from 'react';
import { Button } from './button';
import { Icon } from './icon';
import { Modal } from './modal';

export interface RowAction {
  label: string;
  /** an icon name from the shared registry */
  icon?: string;
  /** May return a promise: the action shows as busy until it settles, then the box closes. */
  onSelect: () => unknown;
  /** destructive actions (disable, cancel, delete, reject) */
  danger?: boolean;
  disabled?: boolean;
  /** leave the action out, e.g. when it does not apply to this row's state */
  hidden?: boolean;
  /** still allowed while the subscription is read-only */
  allowReadOnly?: boolean;
}

/**
 * A row's actions behind one three-dot button. Pressing it opens a box listing what can be done to the row.
 * Renders nothing when no action applies.
 */
export function RowActions({
  title,
  sub,
  actions,
  label,
}: {
  /** what the box is about, e.g. the row's name */
  title: string;
  sub?: string;
  actions: RowAction[];
  /** accessible name of the three-dot button */
  label?: string;
}) {
  const text = useUiText();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = actions.filter((a) => !a.hidden);
  if (shown.length === 0) return null;

  const close = () => {
    if (busy !== null) return;
    setOpen(false);
    setError(null);
  };
  const run = async (i: number) => {
    setError(null);
    setBusy(i);
    try {
      await shown[i]!.onSelect();
      setOpen(false);
    } catch (e) {
      setError((e as Error)?.message || text.actionFailed);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <button
        type="button"
        className="icon-btn row-actions-btn"
        aria-label={`${label ?? text.actions}: ${title}`}
        aria-haspopup="dialog"
        title={label ?? text.actions}
        onClick={() => setOpen(true)}
      >
        <Icon name="more-horizontal" />
      </button>
      <Modal open={open} onClose={close} title={title} sub={sub} error={error}>
        <div className="row-actions-list" role="list">
          {shown.map((a, i) => (
            <div role="listitem" key={a.label}>
              <Button
                type="button"
                variant={a.danger ? 'danger' : 'secondary'}
                disabled={a.disabled || (busy !== null && busy !== i)}
                loading={busy === i}
                allowReadOnly={a.allowReadOnly}
                onClick={() => void run(i)}
              >
                {a.icon && <Icon name={a.icon} size="sm" />}
                {a.label}
              </Button>
            </div>
          ))}
        </div>
      </Modal>
    </>
  );
}
