'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  PageHead,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, ApiError, get, qs } from '@/lib/api';

interface LinkedAccount {
  id: string;
  tenantId: string;
  companyName: string;
  name: string;
  bankName: string | null;
  accountNumberMasked: string | null;
  currency: string;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
}

export default function LinkedAccountsPage() {
  const toast = useToast();
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [tenantFilter, setTenantFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [revokeTarget, setRevokeTarget] = useState<LinkedAccount | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (tenantId?: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await get<{ accounts: LinkedAccount[] }>(
        `/admin/linked-accounts${qs({ tenantId: tenantId?.trim() || undefined })}`,
      );
      setAccounts(res.accounts);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load linked accounts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitRevoke(e: FormEvent) {
    e.preventDefault();
    if (!revokeTarget) return;
    setBusy(true);
    try {
      await act('POST', `/admin/linked-accounts/${revokeTarget.id}/revoke`, {
        reason: reason.trim(),
      });
      toast(`Revoked bank link "${revokeTarget.name}"`, 'success');
      setRevokeTarget(null);
      setReason('');
      await load(tenantFilter);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Linked Bank Accounts"
        sub="Monitor tenant settlement and bank accounts across the platform. Account numbers remain masked by default, and revocations are audited."
        actions={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void load(tenantFilter);
            }}
            style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}
          >
            <TextField
              label="Filter by Company UUID"
              placeholder="Optional tenant UUID"
              value={tenantFilter}
              onChange={(e) => setTenantFilter(e.target.value)}
            />
            <Button type="submit" variant="secondary">
              Filter
            </Button>
          </form>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && <Skeleton lines={6} />}

      {!loading && accounts.length === 0 && (
        <EmptyState title="No linked bank accounts">No accounts matched your filter.</EmptyState>
      )}

      {!loading && accounts.length > 0 && (
        <Card>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Account Label</th>
                  <th>Bank</th>
                  <th>Account Number</th>
                  <th>Currency</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id}>
                    <td>{a.companyName}</td>
                    <td>
                      <strong>{a.name}</strong>
                      {a.isDefault && (
                        <span style={{ marginInlineStart: 6 }}>
                          <Badge tone="info">Default</Badge>
                        </span>
                      )}
                    </td>
                    <td>{a.bankName ?? '—'}</td>
                    <td>
                      <code>{a.accountNumberMasked ?? '—'}</code>
                    </td>
                    <td>{a.currency}</td>
                    <td>
                      <Badge tone={a.isActive ? 'success' : 'neutral'}>
                        {a.isActive ? 'Active' : 'Revoked'}
                      </Badge>
                    </td>
                    <td>
                      {a.isActive && (
                        <Button
                          small
                          variant="danger"
                          onClick={() => {
                            setRevokeTarget(a);
                            setReason('');
                          }}
                        >
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title={`Revoke linked account · ${revokeTarget?.name ?? ''}`}
      >
        <form onSubmit={submitRevoke} style={{ display: 'grid', gap: 12 }}>
          <p className="small muted">
            Deactivating this linked bank account stops new payout/reconciliation use by{' '}
            <strong>{revokeTarget?.companyName}</strong> and writes a permanent platform audit
            entry.
          </p>
          <TextField
            label="Reason for revocation"
            required
            placeholder="e.g. Compliance hold or mismatched mandate"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setRevokeTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busy}>
              Confirm revocation
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
