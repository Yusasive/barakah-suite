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
import { ApprovalTrail } from '@/components/approval-trail';
import { Attachments } from '@/components/attachments';
import { ApprovalBanner } from '@/components/approval-banner';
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
      {waiting && <ApprovalBanner approval={p.approval} />}
      <section className="approval-summary" aria-label="Summary">
        <div>
          <span className="muted small">Amount</span>
          <strong className="approval-big">
            <Money kobo={p.amount} />
          </strong>
        </div>
        <div>
          <span className="muted small">Supplier</span>
          <strong>
            <Link className="link" href={`/accounting/suppliers/${p.contact.id}`}>
              {p.contact.name}
            </Link>
          </strong>
        </div>
        <div>
          <span className="muted small">Date</span>
          <strong>{showDate(p.date)}</strong>
        </div>
        {p.expenseAccount && (
          <div>
            <span className="muted small">Paid for</span>
            <strong>{p.expenseAccount.name}</strong>
          </div>
        )}
        <div>
          <span className="muted small">Paid from</span>
          <strong>{p.bank?.name ?? 'Cash'}</strong>
        </div>
        <div>
          <span className="muted small">Method</span>
          <strong>{METHOD_LABEL[p.method] ?? p.method}</strong>
          {p.reference && <span className="muted small">{p.reference}</span>}
        </div>
        {posted && (
          <div>
            <span className="muted small">Not yet applied to a bill</span>
            <strong>
              <Money kobo={p.unallocated} />
            </strong>
          </div>
        )}
      </section>
      {!p.expenseAccount && (
        <Card title="Applied to">
          {!posted && <p className="muted small">Bills are settled once the payment is made.</p>}
          {posted && p.allocations.length === 0 && (
            <p className="muted small">Not applied to any bill yet.</p>
          )}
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
      )}
      <Attachments type="supplier_payment" id={p.id} canAdd={can('accounting:payment:create')} />
      <ApprovalTrail workflowId={p.workflowId} />
    </>
  );
}
