'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, get } from '@/lib/api';

interface LedgerData {
  balances: {
    pendingKobo: string;
    availableKobo: string;
    reservedKobo: string;
    paidKobo: string;
    totalEarnedKobo: string;
  };
  entries: Array<{
    id: string;
    entry_type: string;
    bucket: string;
    amount_kobo: string;
    level: number | null;
    reference: string;
    notes: string | null;
    created_at: string;
    company_name: string | null;
    source_partner_name: string | null;
  }>;
  payouts: Array<{
    id: string;
    amount_kobo: string;
    bank_reference: string | null;
    status: string;
    notes: string | null;
    failure_reason: string | null;
    paid_at: string | null;
    created_at: string;
  }>;
}

export default function PartnerCommissionsPage() {
  const toast = useToast();
  const [data, setData] = useState<LedgerData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await get<LedgerData>('/partner/ledger');
      setData(res);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function onWithdraw(e: FormEvent) {
    e.preventDefault();
    const kobo = parseNairaToKobo(amount);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid withdrawal amount', 'danger');
      return;
    }
    setBusy(true);
    try {
      await act('POST', '/partner/payouts/withdraw', {
        amountKobo: kobo.toString(),
        notes: notes.trim() || undefined,
      });
      toast('Withdrawal requested — funds reserved pending Finance approval', 'success');
      setOpen(false);
      setAmount('');
      setNotes('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data) return <Skeleton lines={6} />;

  const { balances, entries, payouts } = data;
  const canWithdraw = BigInt(balances.availableKobo) > 0n;

  return (
    <>
      <PageHead
        title="Commissions, Settlement & Payouts"
        sub="Pending commissions move to Available after monthly finance review. Withdrawals reserve funds immediately until bank confirmation."
        actions={
          <Button disabled={!canWithdraw} onClick={() => setOpen(true)}>
            Request withdrawal
          </Button>
        }
      />

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
          gap: 12,
          marginBottom: 20,
        }}
      >
        <Card>
          <div className="small muted">Pending (Unsettled)</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(balances.pendingKobo)}
          </div>
        </Card>
        <Card>
          <div className="small muted">Available (Withdrawable)</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(balances.availableKobo)}
          </div>
        </Card>
        <Card>
          <div className="small muted">Reserved for Payout</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(balances.reservedKobo)}
          </div>
        </Card>
        <Card>
          <div className="small muted">Confirmed Paid</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: 4 }}>
            {formatNaira(balances.paidKobo)}
          </div>
        </Card>
      </div>

      <div style={{ display: 'grid', gap: 16 }}>
        <Card title="Payout Requests">
          {payouts.length === 0 ? (
            <EmptyState icon="banknote" title="No payout requests yet" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Requested</th>
                    <th className="num-col">Amount</th>
                    <th>Bank Reference</th>
                    <th>Status</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {payouts.map((p) => (
                    <tr key={p.id}>
                      <td className="small">{new Date(p.created_at).toLocaleDateString()}</td>
                      <td className="num num-col">{formatNaira(p.amount_kobo)}</td>
                      <td>{p.bank_reference ?? '—'}</td>
                      <td>
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="small muted">{p.failure_reason ?? p.notes ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title="Append-Only Commission Ledger">
          {entries.length === 0 ? (
            <EmptyState icon="coins" title="No ledger entries yet">
              Verified subscription payments from your attributed customers will appear here.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Reference</th>
                    <th>Type / Bucket</th>
                    <th>Context</th>
                    <th className="num-col">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => (
                    <tr key={e.id}>
                      <td className="small">{new Date(e.created_at).toLocaleDateString()}</td>
                      <td>
                        <code>{e.reference}</code>
                      </td>
                      <td>
                        <Badge tone="neutral">{e.entry_type}</Badge>{' '}
                        <span className="small muted">({e.bucket})</span>
                      </td>
                      <td className="small">
                        {e.level ? `L${e.level} · ` : ''}
                        {e.company_name ?? e.source_partner_name ?? e.notes ?? '—'}
                      </td>
                      <td className="num num-col">{formatNaira(e.amount_kobo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Modal open={open} title="Request Commission Withdrawal" onClose={() => setOpen(false)}>
        <form onSubmit={onWithdraw} className="stack-form">
          <div className="small muted">
            Available balance: <strong>{formatNaira(balances.availableKobo)}</strong>
          </div>
          <MoneyField
            label="Withdrawal amount (NGN)"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <TextField
            label="Notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Submit withdrawal request
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
