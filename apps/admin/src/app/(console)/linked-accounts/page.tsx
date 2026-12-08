'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  Icon,
  PageHead,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { CompanySelect } from '@/components/company-select';
import { PAGE_SIZE, Pager, Toolbar } from '@/components/console';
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
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState<number>();
  const [error, setError] = useState<string | null>(null);

  const [revokeTarget, setRevokeTarget] = useState<LinkedAccount | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'revoked'>('all');
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter(
      (a) =>
        (status === 'all' || (status === 'active') === a.isActive) &&
        (!q ||
          [a.companyName, a.name, a.bankName ?? '', a.accountNumberMasked ?? '']
            .join(' ')
            .toLowerCase()
            .includes(q)),
    );
  }, [accounts, search, status]);
  const active = accounts.filter((a) => a.isActive).length;
  // with more than one page, the per-status figures describe only the page on screen
  const partial = (total ?? 0) > accounts.length;

  const load = useCallback(async (tenantId?: string, off = 0) => {
    setError(null);
    setLoading(true);
    try {
      const res = await get<{ accounts: LinkedAccount[]; total: number }>(
        `/admin/linked-accounts${qs({ tenantId: tenantId?.trim() || undefined, limit: PAGE_SIZE, offset: off })}`,
      );
      setAccounts(res.accounts);
      setTotal(res.total);
      setOffset(off);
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
      />

      {error && <Alert tone="danger">{error}</Alert>}

      <div className="stats">
        <Stat
          label="Linked accounts"
          icon="credit-card"
          value={loading ? '…' : (total ?? accounts.length)}
        />
        <Stat
          label="Active"
          icon="circle-check"
          value={loading ? '…' : active}
          hint={partial ? 'On this page' : undefined}
        />
        <Stat
          label="Revoked"
          icon="ban"
          chip="red"
          value={loading ? '…' : accounts.length - active}
          hint={partial ? 'On this page' : undefined}
        />
        <Stat
          label="Businesses"
          icon="building-2"
          chip="blue"
          value={loading ? '…' : new Set(accounts.map((a) => a.tenantId)).size}
          hint={partial ? 'On this page' : undefined}
        />
      </div>

      <Toolbar label="Filter linked accounts" onSubmit={() => void load(tenantFilter)}>
        <TextField
          label="Search"
          grow
          placeholder="Business, account label, bank or last digits"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <CompanySelect
          label="Company"
          value={tenantFilter}
          onChange={setTenantFilter}
          emptyLabel="All businesses"
        />
        <Button type="submit" variant="secondary">
          <Icon name="filter" size="sm" />
          Apply
        </Button>
        <div className="toolbar-end segmented" role="group" aria-label="Status">
          {(['all', 'active', 'revoked'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={status === k} onClick={() => setStatus(k)}>
              {k}
            </button>
          ))}
        </div>
      </Toolbar>

      {loading ? (
        <Card>
          <Skeleton lines={6} />
        </Card>
      ) : shown.length === 0 ? (
        <Card>
          <EmptyState icon="credit-card" title="No linked bank accounts">
            {accounts.length === 0
              ? 'Businesses link settlement accounts from their banking settings.'
              : 'No account matches these filters.'}
          </EmptyState>
        </Card>
      ) : (
        <div className="table-wrap stack">
          <table className="table">
            <thead>
              <tr>
                <th>Business</th>
                <th>Account</th>
                <th>Bank</th>
                <th>Number</th>
                <th>Currency</th>
                <th>Status</th>
                <th>
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => (
                <tr key={a.id}>
                  <td>
                    <strong>{a.companyName}</strong>
                    <span className="cell-sub">
                      Linked{' '}
                      {new Date(a.createdAt).toLocaleDateString('en-NG', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </span>
                  </td>
                  <td>
                    <span className="chips">
                      {a.name}
                      {a.isDefault && <Badge tone="info">Default</Badge>}
                    </span>
                  </td>
                  <td>{a.bankName ?? <span className="muted">Not set</span>}</td>
                  <td>
                    <span className="mono">{a.accountNumberMasked ?? '—'}</span>
                  </td>
                  <td>{a.currency}</td>
                  <td>
                    <Badge tone={a.isActive ? 'success' : 'neutral'}>
                      {a.isActive ? 'Active' : 'Revoked'}
                    </Badge>
                  </td>
                  <td>
                    <div className="row-actions">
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
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager
        total={total}
        offset={offset}
        onChange={(o) => void load(tenantFilter, o)}
        noun="linked accounts"
      />

      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title={`Revoke linked account · ${revokeTarget?.name ?? ''}`}
      >
        <form onSubmit={submitRevoke} className="stack-form">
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
