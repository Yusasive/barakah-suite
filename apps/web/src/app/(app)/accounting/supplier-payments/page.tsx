'use client';
import {
  Alert,
  Button,
  buttonClass,
  EmptyState,
  Money,
  PageHead,
  Skeleton,
  StatusBadge,
} from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { showDate } from '@/lib/invoice-form';
import { METHOD_LABEL } from '@/lib/methods';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { SupplierPaymentRow } from '@/lib/types';

const PAGE = 20;

export default function SupplierPaymentsPage() {
  const { can } = useSession();
  const [offset, setOffset] = useState(0);
  const q = useApi<{ payments: SupplierPaymentRow[] }>('/accounting/supplier-payments', {
    limit: PAGE + 1,
    offset,
  });
  const rows = q.data?.payments.slice(0, PAGE) ?? [];
  const more = (q.data?.payments.length ?? 0) > PAGE;
  return (
    <>
      <PageHead
        title="Payments to suppliers"
        sub="Each payment is approved by someone other than its author before it is paid."
        actions={
          can('accounting:payment:create') && (
            <Link className={buttonClass('primary')} href="/accounting/supplier-payments/new">
              New payment
            </Link>
          )
        }
      />
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState title="No payments yet">Payments you make to suppliers appear here.</EmptyState>
      ) : (
        <>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Supplier payments">
            <table className="table">
              <caption className="visually-hidden">Supplier payments</caption>
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Supplier</th>
                  <th>Date</th>
                  <th>Method</th>
                  <th>Status</th>
                  <th className="num-col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Link className="link" href={`/accounting/supplier-payments/${p.id}`}>
                        {p.number ?? 'Draft'}
                      </Link>
                    </td>
                    <td>{p.contact.name}</td>
                    <td>{showDate(p.date)}</td>
                    <td>{METHOD_LABEL[p.method] ?? p.method}</td>
                    <td>
                      <StatusBadge
                        status={p.status === 'posted' ? 'paid' : (p.approval ?? 'draft')}
                      />
                    </td>
                    <td className="num-col">
                      <Money kobo={p.amount} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="muted small" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>
              Showing {offset + 1} to {offset + rows.length}
            </span>
            <span>
              <Button
                small
                variant="ghost"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE))}
              >
                Previous
              </Button>{' '}
              <Button
                small
                variant="ghost"
                disabled={!more}
                onClick={() => setOffset(offset + PAGE)}
              >
                Next
              </Button>
            </span>
          </div>
        </>
      )}
    </>
  );
}
