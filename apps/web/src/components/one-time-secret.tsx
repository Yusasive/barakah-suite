'use client';
import { Alert, Button, Icon, Modal, useToast } from '@barakah/ui';
import type { ReactNode } from 'react';

/** A secret shown once, with a copy button and a warning that it will not be shown again. */
export function OneTimeSecret({
  title,
  value,
  onClose,
  children,
}: {
  title: string;
  value: string | null;
  onClose: () => void;
  children: ReactNode;
}) {
  const toast = useToast();
  return (
    <Modal open={value !== null} onClose={onClose} title={title}>
      <Alert tone="warning">
        Copy it now and keep it somewhere safe. For your security it is not shown again.
      </Alert>
      <p className="muted small">{children}</p>
      <div className="copy-row">
        <code className="secret-value" aria-label={title}>
          {value}
        </code>
        <Button
          variant="secondary"
          onClick={() =>
            void navigator.clipboard.writeText(value ?? '').then(() => toast('Copied', 'success'))
          }
        >
          <Icon name="copy" size="sm" />
          Copy
        </Button>
      </div>
      <div className="actions" style={{ justifyContent: 'flex-end' }}>
        <Button onClick={onClose}>I have copied it</Button>
      </div>
    </Modal>
  );
}
