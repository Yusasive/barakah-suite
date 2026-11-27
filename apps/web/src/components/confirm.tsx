'use client';
import { Alert, Button, Modal } from '@barakah/ui';
import { type ReactNode, useState } from 'react';
import { useSubmit } from '@/lib/use-submit';

/**
 * The one way the app asks "are you sure?". The rule: anything that deletes, cancels, reverses or locks someone out asks first, in
 * a dialog that says what will happen. Things that are easily undone (switching a customer off and on again) do not.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  keepLabel = 'Keep it',
  danger = true,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  keepLabel?: string;
  danger?: boolean;
  pending?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="muted">{children}</div>
        <div className="modal-actions">
          <Button allowReadOnly variant="ghost" onClick={onClose}>
            {keepLabel}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={pending} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </>
    </Modal>
  );
}

/** "Delete draft": a draft changes nothing in the books, but deleting it cannot be undone, so it asks first. */
export function DeleteDraft({ noun, onDelete }: { noun: string; onDelete: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const s = useSubmit();
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        Delete draft
      </Button>
      <ConfirmDialog
        open={open}
        title={`Delete this ${noun} draft?`}
        confirmLabel="Delete draft"
        pending={s.pending}
        error={s.message}
        onClose={() => setOpen(false)}
        onConfirm={() => void s.run(onDelete)}
      >
        It has not been recorded in the books, so nothing else changes. But the draft is removed for
        good and cannot be brought back.
      </ConfirmDialog>
    </>
  );
}
