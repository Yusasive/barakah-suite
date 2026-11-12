'use client';
import {
  Alert,
  buttonClass,
  Card,
  EmptyState,
  Money,
  PageHead,
  Skeleton,
  StatusBadge,
} from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { BillingInvoice, BillingInvoiceRow } from '@/lib/types';

const KIND: Record<string, string> = {
  initial: 'New subscription',
  renewal: 'Renewal',
  upgrade: 'Upgrade',
  period_change: 'Billing period change',
};

export default function BillingHistoryPage() {
  const { can } = useSession();
  const [open, setOpen] = useState<string | null>(null);
  const q = useApi<{ invoices: BillingInvoiceRow[] }>('/billing/invoices');
  const detail = useApi<BillingInvoice>(`/billing/invoices/${open}`, undefined, {
    enabled: open !== null,
  });
  if (!can('billing:subscription:read'))
    return <Alert tone="warning">You do not have permission to see billing. Ask the owner.</Alert>;

  return (
    <>
      <PageHead
        title="Billing history"
        sub="Invoices and receipts for your subscription."
        actions={
          <Link className={buttonClass('ghost')} href="/billing">
            Plan and billing
          </Link>
        }
      />
      {q.isPending ? (
        <Skeleton lines={4} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.invoices.length === 0 ? (
        <EmptyState icon="credit-card" title="No billing invoices yet">
          When you choose a plan, its invoice and receipt appear here.
        </EmptyState>
      ) : (
        <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Billing invoices">
          <table className="table">
            <caption className="visually-hidden">Billing invoices</caption>
            <thead>
              <tr>
                <th>Number</th>
                <th>Date</th>
                <th>For</th>
                <th>Status</th>
                <th className="num-col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {q.data.invoices.map((i) => (
                <tr key={i.id}>
                  <td>
                    <button
                      className="link"
                      style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }}
                      aria-expanded={open === i.id}
                      onClick={() => setOpen(open === i.id ? null : i.id)}
                    >
                      {i.number}
                    </button>
                  </td>
                  <td>{showDate(i.createdAt)}</td>
                  <td>
                    {i.plan} · {KIND[i.kind] ?? i.kind} · {i.billingPeriod}
                  </td>
                  <td>
                    <StatusBadge status={i.status === 'open' ? 'submitted' : i.status} />
                  </td>
                  <td className="num-col">
                    <Money kobo={i.total} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <Card title="Invoice details">
          {detail.isPending ? (
            <Skeleton />
          ) : detail.isError ? (
            <Alert tone="danger">{detail.error.message}</Alert>
          ) : (
            <dl className="kv">
              <>
                <dt>Invoice</dt>
                <dd>{detail.data.number}</dd>
              </>
              <>
                <dt>Company</dt>
                <dd>{detail.data.company}</dd>
              </>
              <>
                <dt>Plan</dt>
                <dd>
                  {detail.data.plan} ({detail.data.billingPeriod})
                </dd>
              </>
              <>
                <dt>Amount</dt>
                <dd>
                  <Money kobo={detail.data.total} />
                </dd>
              </>
              {detail.data.payment ? (
                <>
                  <dt>Paid</dt>
                  <dd>
                    {showDate(detail.data.payment.paidAt)} by{' '}
                    {detail.data.payment.method ?? detail.data.payment.provider}
                  </dd>
                </>
              ) : detail.data.authorizationUrl ? (
                <>
                  <dt>Payment</dt>
                  <dd>
                    <a className="link" href={detail.data.authorizationUrl}>
                      Pay now
                    </a>
                  </dd>
                </>
              ) : null}
            </dl>
          )}
        </Card>
      )}
    </>
  );
}
