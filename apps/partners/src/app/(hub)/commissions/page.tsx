'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Icon,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  Skeleton,
  Stat,
  StatusBadge,
  TextField,
  type Tone,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, get } from '@/lib/api';
import { showDate } from '@/lib/format';
import { usePartnerSession } from '@/lib/session';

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

/** each movement of money, in a partner's words */
const ENTRY: Record<string, [string, Tone]> = {
  accrual: ['Earned', 'success'],
  bonus: ['Bonus', 'success'],
  reversal: ['Taken back (refund)', 'danger'],
  settlement: ['Cleared to withdraw', 'info'],
  reservation: ['Set aside for your payout', 'warning'],
  release: ['Returned to available', 'info'],
  payout: ['Paid to your bank', 'neutral'],
};

export default function PartnerCommissionsPage() {
  const toast = useToast();
  const { state } = usePartnerSession();
  const partner = state.status === 'ready' ? state.partner : null;
  const [data, setData] = useState<LedgerData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [tried, setTried] = useState(false);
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

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data || !partner) return <Skeleton lines={6} />;

  const { balances, entries, payouts } = data;
  const available = BigInt(balances.availableKobo);
  // the same rules the server applies, so the reason shows before anyone tries
  const blocked =
    partner.onboardingStage !== 'active' || partner.kycStatus !== 'approved'
      ? {
          text: 'You can withdraw once your partner account is set up and approved.',
          href: '/onboarding',
          cta: 'Finish setup',
        }
      : !partner.bankName || !partner.bankAccountNo || !partner.bankAccountName
        ? {
            text: 'Add the bank account to pay you into first.',
            href: '/onboarding#identity',
            cta: 'Add bank details',
          }
        : available <= 0n
          ? {
              text: 'Nothing is available yet. Earnings become available after the monthly review.',
              href: null,
              cta: null,
            }
          : null;
  const kobo = parseNairaToKobo(amount);
  const amountError = !tried
    ? undefined
    : !kobo || kobo <= 0n
      ? 'Enter how much to withdraw.'
      : kobo > available
        ? `You can withdraw up to ${formatNaira(balances.availableKobo)}.`
        : undefined;

  async function onWithdraw(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!kobo || kobo <= 0n || kobo > available) return;
    setBusy(true);
    try {
      await act('POST', '/partner/payouts/withdraw', {
        amountKobo: kobo.toString(),
        notes: notes.trim() || undefined,
      });
      toast(
        `${formatNaira(kobo.toString())} requested. We will let you know when it is paid.`,
        'success',
      );
      setOpen(false);
      setAmount('');
      setNotes('');
      setTried(false);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Commissions and payouts"
        sub="What you have earned, what you can withdraw, and what has been paid to your bank."
        actions={
          !blocked && (
            <Button onClick={() => setOpen(true)}>
              <Icon name="banknote" size="sm" /> Withdraw
            </Button>
          )
        }
      />

      {blocked && (
        <Alert tone="info">
          <span>
            {blocked.text}{' '}
            {blocked.href && (
              <Link className="link" href={blocked.href}>
                <strong>{blocked.cta}</strong>
              </Link>
            )}
          </span>
        </Alert>
      )}

      <div className="stats">
        <Stat
          label="Waiting to be settled"
          icon="hourglass"
          chip="gold"
          value={formatNaira(balances.pendingKobo)}
          hint="Reviewed once a month"
        />
        <Stat
          label="Available to withdraw"
          icon="wallet"
          value={formatNaira(balances.availableKobo)}
          hint="Yours to take out now"
        />
        <Stat
          label="On its way to your bank"
          icon="send"
          chip="blue"
          value={formatNaira(balances.reservedKobo)}
          hint="Requested, not yet paid"
        />
        <Stat
          label="Paid to you"
          icon="circle-check"
          value={formatNaira(balances.paidKobo)}
          hint={`${formatNaira(balances.totalEarnedKobo)} earned in total`}
        />
      </div>

      <Card title="Your withdrawals">
        {payouts.length === 0 ? (
          <EmptyState icon="banknote" title="No withdrawals yet">
            When you withdraw, each request shows here until the money reaches your bank.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <caption className="visually-hidden">Your withdrawals</caption>
              <thead>
                <tr>
                  <th>Requested</th>
                  <th className="num-col">Amount</th>
                  <th>Status</th>
                  <th>Bank reference</th>
                </tr>
              </thead>
              <tbody>
                {payouts.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Requested">
                      {showDate(p.created_at)}
                      {p.paid_at && <div className="small muted">Paid {showDate(p.paid_at)}</div>}
                    </td>
                    <td data-label="Amount" className="num num-col">
                      {formatNaira(p.amount_kobo)}
                    </td>
                    <td data-label="Status">
                      <StatusBadge status={p.status} />
                      {(p.failure_reason || p.notes) && (
                        <div className="small muted">{p.failure_reason ?? p.notes}</div>
                      )}
                    </td>
                    <td data-label="Bank reference">{p.bank_reference ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <div>
            <h2>Every movement of your money</h2>
            <p className="small muted" style={{ margin: 0 }}>
              A permanent record: nothing here is ever edited or removed.
            </p>
          </div>
        </div>
        {entries.length === 0 ? (
          <EmptyState icon="coins" title="Nothing yet">
            Each time a business you referred pays, what you earned from it is recorded here.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <caption className="visually-hidden">Every movement of your money</caption>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>What</th>
                  <th>From</th>
                  <th className="num-col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => {
                  const [label, tone] = ENTRY[e.entry_type] ?? [e.entry_type, 'neutral' as Tone];
                  return (
                    <tr key={e.id}>
                      <td data-label="Date">{showDate(e.created_at)}</td>
                      <td data-label="What">
                        <Badge tone={tone}>{label}</Badge>
                        <div className="small muted">
                          <code>{e.reference}</code>
                        </div>
                      </td>
                      <td data-label="From">
                        {e.company_name ?? e.source_partner_name ?? e.notes ?? '—'}
                        {e.level && (
                          <div className="small muted">
                            {e.level === 1
                              ? 'A business you referred'
                              : 'Through a partner you recruited'}
                          </div>
                        )}
                      </td>
                      <td data-label="Amount" className="num num-col">
                        {formatNaira(e.amount_kobo)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} title="Withdraw your commission" onClose={() => setOpen(false)}>
        <form onSubmit={onWithdraw} className="stack-form" noValidate>
          <p style={{ marginBlockStart: 0 }}>
            Available now: <strong>{formatNaira(balances.availableKobo)}</strong>{' '}
            <button
              type="button"
              className="link small"
              onClick={() => setAmount((Number(available) / 100).toFixed(2))}
            >
              Withdraw all of it
            </button>
          </p>
          <MoneyField
            label="Amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={amountError}
          />
          <TextField
            label="Note"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            hint="Optional."
          />
          <p className="small muted" style={{ margin: 0 }}>
            Paid to {partner.bankName} account ending {partner.bankAccountNo?.slice(-4)} (
            {partner.bankAccountName}). The amount is set aside straight away, and paid once our
            finance team approves it.
          </p>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Request withdrawal
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
