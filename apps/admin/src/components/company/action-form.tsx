'use client';
import { Button, Modal, TextAreaField, useToast } from '@barakah/ui';
import { type FormEvent, type ReactNode, useState } from 'react';
import { ApiError } from '@/lib/api';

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
  doneFrom,
  children,
}: {
  title: string;
  sub?: string;

  consequence?: ReactNode;
  submit: string;
  danger?: boolean;
  reasonLabel?: string;
  reasonHint?: string;
  noReason?: boolean;
  onClose: () => void;
  onDone: () => void;

  run: (reason: string) => Promise<unknown>;

  done: string;
  /** Builds the message shown afterwards from what `run` returned, in place of `done`. */
  doneFrom?: (result: unknown) => string;
  children?: ReactNode;
}) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(e: FormEvent) {
    e.preventDefault();
    const r = reason.trim();
    if (!noReason && r.length < 3) {
      toast('Please give a reason of at least 3 characters.', 'danger');
      return;
    }
    setBusy(true);
    try {
      const result = await run(r);
      toast(doneFrom ? doneFrom(result) : done);
      onClose();
      onDone();
    } catch (x) {
      toast(x instanceof ApiError ? x.message : 'That did not work. Please try again.', 'danger');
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
