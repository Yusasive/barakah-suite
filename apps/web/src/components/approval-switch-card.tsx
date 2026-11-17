'use client';
import { Alert, Badge, Button, Card, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

interface Setting {
  docType: string;
  steps: 1 | 2;
  enabled: boolean | null;
}

/**
 * Whether a kind of document (sales invoices, purchase invoices) is approved before it takes effect. Off by default, so a
 * business that handles these itself carries on as before. Turning it on affects documents drafted from then on; ones already
 * drafted keep the rule they began with.
 */
export function ApprovalSwitchCard({
  docType,
  title,
  description,
  canEdit,
  isOwner,
}: {
  docType: string;
  title: string;
  description: string;
  canEdit: boolean;
  isOwner: boolean;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<{ settings: Setting[] }>('/workflow/settings');
  const save = useSubmit();
  const s = q.data?.settings.find((x) => x.docType === docType);
  const on = s?.enabled === true;

  const set = (enabled: boolean) =>
    void save.run(async () => {
      await api(`/workflow/settings/${docType}`, { method: 'PUT', body: { enabled } });
      await qc.invalidateQueries();
      toast(enabled ? 'Approval is on' : 'Approval is off');
    });

  return (
    <Card title={title}>
      <p className="muted small">{description}</p>
      {q.isPending ? null : q.isError || !s ? (
        <Alert tone="danger">
          {q.isError ? q.error.message : 'Approval settings are missing.'}
        </Alert>
      ) : (
        <>
          {save.message && <Alert tone="danger">{save.message}</Alert>}
          <p>
            <Badge tone={on ? 'success' : 'neutral'}>{on ? 'On' : 'Off'}</Badge>
          </p>
          {canEdit &&
            (on ? (
              <Button
                variant="secondary"
                loading={save.pending}
                disabled={!isOwner}
                onClick={() => set(false)}
              >
                Turn off approval
              </Button>
            ) : (
              <Button loading={save.pending} onClick={() => set(true)}>
                Turn on approval
              </Button>
            ))}
          {canEdit && on && !isOwner && (
            <p className="muted small">Only an owner can turn approval off.</p>
          )}
        </>
      )}
    </Card>
  );
}
