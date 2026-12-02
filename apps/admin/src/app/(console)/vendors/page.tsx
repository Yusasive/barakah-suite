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
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { act, ApiError, get } from '@/lib/api';

interface AdminVendorRow {
  id: string;
  company_name: string;
  vendor_code: string;
  trading_name: string;
  category: string;
  state: string | null;
  tier: string;
  subscription_status: string;
  verification_status: string;
  compliance_restricted: boolean;
  restriction_reason: string | null;
  product_count: number;
}

export default function AdminVendorsPage() {
  const toast = useToast();
  const [status, setStatus] = useState<'all' | 'pending' | 'approved' | 'restricted'>('all');
  const [rows, setRows] = useState<AdminVendorRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [suspending, setSuspending] = useState<AdminVendorRow | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(
    () =>
      get<{ vendors: AdminVendorRow[] }>(`/admin/vendors?status=${status}`)
        .then((r) => {
          setRows(r.vendors);
          setError(null);
        })
        .catch((e: ApiError) => setError(e.message)),
    [status],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (v: AdminVendorRow, action: 'approve' | 'reactivate') => {
    setBusyId(v.id);
    try {
      await act('POST', `/admin/vendors/${v.id}/review`, { action });
      toast(
        action === 'approve'
          ? `${v.trading_name} approved and now eligible for Vendor Database discovery`
          : `${v.trading_name} reactivated`,
        'success',
      );
      await load();
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const suspend = async (e: FormEvent) => {
    e.preventDefault();
    if (!suspending) return;
    setBusyId(suspending.id);
    try {
      await act('POST', `/admin/vendors/${suspending.id}/review`, { action: 'suspend', reason });
      toast(`${suspending.trading_name} suspended from Vendor Database`, 'info');
      setSuspending(null);
      setReason('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHead
        title="Vendor Management"
        sub="Approve, suspend, and govern Barakah Vendor Network profiles."
        actions={
          <div className="segmented">
            {(['all', 'pending', 'approved', 'restricted'] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={status === s}
                onClick={() => setStatus(s)}
              >
                {s[0]!.toUpperCase() + s.slice(1)}
              </button>
            ))}
          </div>
        }
      />
      {error && <Alert tone="danger">{error}</Alert>}
      {!rows ? (
        <Card>
          <Skeleton />
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon="store" title="No vendors in this filter">
            Onboarded Barakah Vendor Network members will appear here for verification and
            governance.
          </EmptyState>
        </Card>
      ) : (
        <Card>
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Vendor / Org</th>
                  <th>Category &amp; Location</th>
                  <th>Tier</th>
                  <th className="num-col">Products</th>
                  <th>Verification</th>
                  <th className="num-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <strong>{v.trading_name}</strong>
                      <div className="small muted">
                        {v.vendor_code} · {v.company_name}
                      </div>
                    </td>
                    <td>
                      {v.category}
                      {v.state ? ` · ${v.state}` : ''}
                    </td>
                    <td>
                      <Badge tone="neutral">{v.tier.toUpperCase()}</Badge>
                    </td>
                    <td className="num-col num">{v.product_count}</td>
                    <td>
                      {v.compliance_restricted ? (
                        <Badge tone="danger">Suspended</Badge>
                      ) : (
                        <Badge tone={v.verification_status === 'approved' ? 'success' : 'warning'}>
                          {v.verification_status}
                        </Badge>
                      )}
                    </td>
                    <td className="num-col">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        {v.verification_status !== 'approved' && (
                          <Button
                            small
                            loading={busyId === v.id}
                            onClick={() => runAction(v, 'approve')}
                          >
                            Approve
                          </Button>
                        )}
                        {v.compliance_restricted ? (
                          <Button
                            small
                            variant="secondary"
                            loading={busyId === v.id}
                            onClick={() => runAction(v, 'reactivate')}
                          >
                            Reactivate
                          </Button>
                        ) : (
                          <Button
                            small
                            variant="secondary"
                            onClick={() => {
                              setSuspending(v);
                              setReason('');
                            }}
                          >
                            Suspend
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={Boolean(suspending)} onClose={() => setSuspending(null)} title="Suspend vendor">
        <form onSubmit={suspend} style={{ display: 'grid', gap: 14 }}>
          <TextField
            label="Compliance reason"
            name="reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Misleading stock listing or pending complaint investigation"
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setSuspending(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busyId === suspending?.id}>
              Suspend vendor
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
