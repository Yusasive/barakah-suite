'use client';
import { Alert, Button, Card, Modal, TextField, useToast } from '@barakah/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, apiFile, saveFile } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

/** The person's data rights (SEC-10): take a copy of their data, or delete their account. */
export function YourDataCard() {
  const { state, logout } = useSession();
  const toast = useToast();
  const router = useRouter();
  const download = useSubmit();
  const del = useSubmit();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState('');
  if (state.status !== 'ready') return null;
  const me = state.me;
  const ownsBusiness = me.tenants.some((t) => t.role === 'owner');

  return (
    <Card title="Your data">
      <p className="muted small">
        Under Nigeria&rsquo;s data protection law you can take a copy of what we hold about you, or
        ask us to delete your account.
      </p>
      {download.message && <Alert tone="danger">{download.message}</Alert>}
      <div className="actions">
        <Button
          variant="secondary"
          loading={download.pending}
          allowReadOnly
          onClick={() =>
            void download.run(async () => {
              const f = await apiFile('/me/export');
              saveFile(f.blob, f.fileName);
              toast('Your data is downloading', 'success');
            })
          }
        >
          Download my data
        </Button>
        <Button variant="danger" allowReadOnly onClick={() => setOpen(true)}>
          Delete my account
        </Button>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Delete your account?"
        sub="Your account is deleted 14 days after you ask. Until then, sign in and cancel if you change your mind. After that your name, e-mail and phone are removed; records you created stay with the businesses they belong to."
        error={del.message}
      >
        {ownsBusiness ? (
          <Alert tone="warning">
            You own a business. Hand ownership to someone else in Organization, Users, or close the
            business, before deleting your account.
          </Alert>
        ) : (
          <form
            className="stack-form"
            onSubmit={(e) => {
              e.preventDefault();
              void del.run(async () => {
                await api('/me/deletion', {
                  method: 'POST',
                  body: {
                    confirm,
                    ...(me.localLogin ? { password } : {}),
                    ...(me.twoFactorEnabled ? { code } : {}),
                  },
                });
                setOpen(false);
                await logout();
                router.replace('/login');
              });
            }}
          >
            {me.localLogin && (
              <TextField
                label="Your password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
            {me.twoFactorEnabled && (
              <TextField
                label="Code from your authenticator app"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            )}
            <TextField
              label="Type DELETE to confirm"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button
                type="button"
                variant="secondary"
                allowReadOnly
                onClick={() => setOpen(false)}
              >
                Keep my account
              </Button>
              <Button
                type="submit"
                variant="danger"
                allowReadOnly
                loading={del.pending}
                disabled={confirm.trim().toUpperCase() !== 'DELETE'}
              >
                Delete in 14 days
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </Card>
  );
}
