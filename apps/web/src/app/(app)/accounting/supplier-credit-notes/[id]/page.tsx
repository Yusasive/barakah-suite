'use client';
import {
  Alert,
  Button,
  buttonClass,
  Card,
  formatNaira,
  Money,
  PageHead,
  Skeleton,
  StatusBadge,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use } from 'react';
import { DeleteDraft } from '@/components/confirm';
import { api } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { milliText } from '@/lib/quantity';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { SupplierCreditNote } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function SupplierCreditNotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<SupplierCreditNote>(`/accounting/supplier-credit-notes/${id}`);
  const act = useSubmit();
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That credit note was not found.' : q.error.message}
      </Alert>
    );
  const c = q.data;
  const draft = c.status === 'draft';
  return (
    <>
      <PageHead
        title={c.number ? `Supplier credit note ${c.number}` : 'Draft supplier credit note'}
        sub={c.contact.name}
        actions={
          <>
            <StatusBadge status={c.status} />
            {draft && can('accounting:bill:approve') && (
              <Button
                loading={act.pending}
                onClick={() =>
                  void act.run(async () => {
                    await api(`/accounting/supplier-credit-notes/${c.id}/issue`, {
                      method: 'POST',
                      body: {},
                    });
                    await qc.invalidateQueries();
                    toast('Credit note recorded');
                  })
                }
              >
                Record credit note
              </Button>
            )}
            <Link className={buttonClass('ghost')} href={`/accounting/bills/${c.bill.id}`}>
              Back to the bill
            </Link>
          </>
        }
      />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      {draft && (
        <Alert tone="info">
          A draft changes nothing in the books. Recording it lowers what you owe {c.contact.name} on
          bill {c.bill.number}.
        </Alert>
      )}
      <section className="approval-summary" aria-label="Summary">
        <div>
          <span className="muted small">Credit</span>
          <strong className="approval-big">
            <Money kobo={c.totals.total} />
          </strong>
        </div>
        <div>
          <span className="muted small">Supplier</span>
          <strong>
            <Link className="link" href={`/accounting/suppliers/${c.contact.id}`}>
              {c.contact.name}
            </Link>
          </strong>
        </div>
        <div>
          <span className="muted small">Bill</span>
          <Link className="link" href={`/accounting/bills/${c.bill.id}`}>
            {c.bill.number}
          </Link>
        </div>
        <div>
          <span className="muted small">Date</span>
          <strong>{showDate(c.date)}</strong>
          {c.supplierRef && <span className="muted small">Their ref {c.supplierRef}</span>}
        </div>
        {!draft && (
          <div>
            <span className="muted small">Not yet used</span>
            <strong>
              <Money kobo={c.unapplied} />
            </strong>
          </div>
        )}
      </section>
      <div className="cols-3-1">
        <Card title="Credited items">
          <p className="credit-reason">
            <span className="muted small">Reason</span>
            {c.reason}
          </p>
          <div
            className="table-wrap stack lines"
            tabIndex={0}
            role="region"
            aria-label="Credited items"
          >
            <table className="table">
              <caption className="visually-hidden">Credited items</caption>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Description</th>
                  <th className="num-col">Qty</th>
                  <th className="num-col">Price</th>
                  <th className="num-col">Amount</th>
                </tr>
              </thead>
              <tbody>
                {c.lines.map((l) => (
                  <tr key={l.lineNo}>
                    <td>{l.lineNo}</td>
                    <td>{l.description}</td>
                    <td className="num-col">{milliText(l.quantityMilli)}</td>
                    <td className="num-col">
                      <Money kobo={l.unitPrice} />
                    </td>
                    <td className="num-col">
                      <Money kobo={l.net} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <div>
          <Card className="totals">
            <dl>
              <div>
                <dt>Subtotal</dt>
                <dd className="money">{formatNaira(c.totals.net)}</dd>
              </div>
              <div>
                <dt>VAT</dt>
                <dd className="money">{formatNaira(c.totals.vat)}</dd>
              </div>
              <div className="grand">
                <dt>Total credited</dt>
                <dd className="money">{formatNaira(c.totals.total)}</dd>
              </div>
            </dl>
          </Card>
          {draft && can('accounting:bill:edit') && (
            <DeleteDraft
              noun="supplier credit note"
              onDelete={async () => {
                await api(`/accounting/supplier-credit-notes/${c.id}`, { method: 'DELETE' });
                await qc.invalidateQueries();
                toast('Draft deleted');
                router.push(`/accounting/bills/${c.bill.id}`);
              }}
            />
          )}
        </div>
      </div>
    </>
  );
}
