'use client';
import { Alert, Button, Modal, TextAreaField, useToast } from '@barakah/ui';
import { type FormEvent, type ReactNode, useState } from 'react';
import { ApiError } from '@/lib/api';

/**
 * One shape for every change staff make: a dialog with the fields, a reason that is always required, a plain statement of what will
 * happen, and the server's own words if it refuses. It closes and reloads only when the change was saved.
 */
export function ActionForm({
  title,
  sub,
  consequence,
  submit,
  danger,
  reasonLabel = 'Reason',
  reasonHint = 'Kept in the staff record. Say why in a sentence or two.',
  noReason,
  onClose,
  onDone,
  run,
  done,
  children,
}: {
  title: string;
  sub?: string;
  /** What will happen, in plain words, shown before the button. */
  consequence?: ReactNode;
  submit: string;
  danger?: boolean;
  reasonLabel?: string;
  reasonHint?: string;
  noReason?: boolean;
  onClose: () => void;
  onDone: () => void;
  /** Sends the change. Receives the reason, already trimmed. */
  run: (reason: string) => Promise<unknown>;
  /** What the toast says once it is saved. */
  done: string;
  children?: ReactNode;
}) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    const r = reason.trim();
    if (!noReason && r.length < 3) {
      setError('Please give a reason of at least 3 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await run(r);
      toast(done);
      onClose();
      onDone();
    } catch (x) {
      setError(x instanceof ApiError ? x.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={title} sub={sub}>
      <form onSubmit={send} className="stack-form" noValidate>
        {children}
        {!noReason && (
          <TextAreaField
            label={reasonLabel}
            hint={reasonHint}
            value={reason}
            maxLength={500}
            rows={3}
            required
            onChange={(e) => setReason(e.target.value)}
          />
        )}
        {consequence && <p className="muted small">{consequence}</p>}
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="modal-actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? 'danger' : 'primary'} loading={busy}>
            {submit}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
