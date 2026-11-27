'use client';
import {
  Alert,
  Button,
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
import { api, apiFile, saveFile } from '@/lib/api';
import { showDate } from '@/lib/invoice-form';
import { milliText } from '@/lib/quantity';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { CreditNote } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function CreditNotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<CreditNote>(`/accounting/credit-notes/${id}`);
  const act = useSubmit();
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError)
    return (
      <Alert tone="danger">
        {q.error.status === 404 ? 'That credit note was not found.' : q.error.message}
      </Alert>
    );
  const c = q.data;
  return (
    <>
      <PageHead
        title={c.number ? `Credit note ${c.number}` : 'Draft credit note'}
        sub={c.contact.name}
        actions={
          <>
            <StatusBadge status={c.status} />
            {c.status === 'draft' && can('accounting:credit_note:approve') && (
              <Button
                loading={act.pending}
                onClick={() =>
                  void act.run(async () => {
                    await api(`/accounting/credit-notes/${c.id}/issue`, {
                      method: 'POST',
                      body: {},
                    });
                    await qc.invalidateQueries();
                    toast('Credit note issued');
                  })
                }
              >
                Issue credit note
              </Button>
            )}
            {c.status === 'issued' && can('accounting:credit_note:export') && (
              <Button
                allowReadOnly
                variant="secondary"
                onClick={() =>
                  void act.run(async () => {
                    const f = await apiFile(`/accounting/credit-notes/${c.id}/pdf`);
                    saveFile(f.blob, f.fileName);
                  })
                }
              >
                Download PDF
              </Button>
            )}
          </>
        }
      />
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      {c.status === 'draft' && (
        <Alert tone="info">
          A draft changes nothing in the books. Issuing it lowers what {c.contact.name} owes on
          invoice {c.invoice.number}.
        </Alert>
      )}
      <div className="cols-3-1">
        <Card title="Credited items">
          <p className="muted small">
            <strong>Customer:</strong>{' '}
            <Link className="link" href={`/accounting/customers/${c.contact.id}`}>
              {c.contact.name}
            </Link>{' '}
            · <strong>Invoice:</strong>{' '}
            <Link className="link" href={`/accounting/invoices/${c.invoice.id}`}>
              {c.invoice.number}
            </Link>{' '}
            · <strong>Date:</strong> {showDate(c.date)}
          </p>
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
          {c.status === 'draft' && can('accounting:credit_note:edit') && (
            <DeleteDraft
              noun="credit note"
              onDelete={async () => {
                await api(`/accounting/credit-notes/${c.id}`, { method: 'DELETE' });
                await qc.invalidateQueries();
                toast('Draft deleted');
                router.push(`/accounting/invoices/${c.invoice.id}`);
              }}
            />
          )}
        </div>
      </div>
    </>
  );
}
