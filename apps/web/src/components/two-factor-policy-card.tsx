'use client';
import { Alert, Badge, Button, Card, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

/** Owners and admins can require two-step check for everyone in the company (SEC-09). */
export function TwoFactorPolicyCard({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { state } = useSession();
  const q = useApi<{ requireTwoFactor: boolean }>('/org/settings');
  const save = useSubmit();
  const on = q.data?.requireTwoFactor === true;
  const meHasIt = state.status === 'ready' && state.me.twoFactorEnabled;

  const toggle = () =>
    save.run(async () => {
      await api('/org/settings', { method: 'PATCH', body: { requireTwoFactor: !on } });
      await qc.invalidateQueries();
      toast(on ? 'Two-step check is now optional' : 'Two-step check is now required', 'success');
    });

  return (
    <Card>
      <div className="card-head">
        <h2>Two-step check</h2>
        <Badge tone={on ? 'success' : 'neutral'}>{on ? 'Required for everyone' : 'Optional'}</Badge>
      </div>
      <p className="muted small">
        When required, everyone in the company must confirm sign-in with an authenticator app.
        Anyone who has not set it up can sign in, but sees only the steps to set it up until they
        do.
      </p>
      {q.isError && <Alert tone="danger">{q.error.message}</Alert>}
      {save.message && <Alert tone="danger">{save.message}</Alert>}
      {canEdit && !on && !meHasIt && (
        <Alert tone="info">
          Set up two-step check for your own account first, so you are never locked out.{' '}
          <Link className="link" href="/profile#two-step">
            Set it up
          </Link>
        </Alert>
      )}
      {canEdit && (
        <div className="actions" style={{ justifyContent: 'flex-end' }}>
          <Button
            variant={on ? 'secondary' : 'primary'}
            loading={save.pending}
            disabled={q.isPending || (!on && !meHasIt)}
            onClick={() => void toggle()}
          >
            {on ? 'Make it optional' : 'Require for everyone'}
          </Button>
        </div>
      )}
    </Card>
  );
}
