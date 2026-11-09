'use client';
import {
  Alert,
  Button,
  buttonClass,
  Card,
  Money,
  PageHead,
  Skeleton,
  StatusBadge,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { use } from 'react';
import { api } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { SupplierPayment } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';
import { METHOD_LABEL } from '@/lib/methods';

export default function PaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<SupplierPayment>(`/accounting/supplier-payments/${id}`);
  const act = useSubmit();
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That payment was not found.' : q.error.message}
      </Alert>
    );
  const p = q.data;
  const posted = p.status === 'posted';
  const waiting = !posted && p.approval !== 'approved';
  return (
    <>
      <PageHead
        title={p.number ? `Payment ${p.number}` : 'Draft payment'}
        sub={p.contact.name}
        actions={
          <>
            <StatusBadge status={posted ? 'paid' : (p.approval ?? 'draft')} />
            {p.workflowId && !posted && (
              <Link className={buttonClass('secondary')} href={`/approvals/${p.workflowId}`}>
                {waiting ? 'Open approval request' : 'See approval'}
              </Link>
            )}
            {!posted && p.approval === 'approved' && can('accounting:payment:create') && (
              <Button
                loading={act.pending}
                onClick={() =>
                  void act.run(async () => {
                    await api(`/accounting/supplier-payments/${p.id}/post`, {
                      method: 'POST',
                      body: {},
                    });
                    await qc.invalidateQueries();
                    toast('Payment made');
                  })
                }
              >
                Make payment
              </Button>
            )}
          </>
        }
      />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      {waiting && (
        <Alert tone="info">
          This payment is {String(p.approval ?? 'draft').replace(/_/g, ' ')}. It can be paid once
          someone other than its author approves it.
        </Alert>
      )}
      <Card>
        <dl className="kv">
          <>
            <dt>Supplier</dt>
            <dd>{p.contact.name}</dd>
          </>
          <>
            <dt>Date</dt>
            <dd>{showDate(p.date)}</dd>
          </>
          <>
            <dt>Method</dt>
            <dd>{METHOD_LABEL[p.method] ?? p.method}</dd>
          </>
          <>
            <dt>Amount</dt>
            <dd>
              <Money kobo={p.amount} />
            </dd>
          </>
          {p.reference && (
            <>
              <dt>Reference</dt>
              <dd>{p.reference}</dd>
            </>
          )}
          {posted && (
            <>
              <dt>Not yet applied to a bill</dt>
              <dd>
                <Money kobo={p.unallocated} />
              </dd>
            </>
          )}
        </dl>
        {posted && p.allocations.length > 0 && (
          <ul className="list">
            {p.allocations.map((a) => (
              <li key={a.billId}>
                <Link className="link" href={`/accounting/bills/${a.billId}`}>
                  Bill {a.bill ?? ''}
                </Link>
                <Money kobo={a.amount} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
