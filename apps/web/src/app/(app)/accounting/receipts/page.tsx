'use client';
import { Alert, buttonClass, EmptyState, Money, PageHead, Skeleton } from '@barakah/ui';
import Link from 'next/link';
import { showDate } from '@/lib/invoice-form';
import { METHOD_LABEL } from '@/lib/methods';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { ReceiptRow } from '@/lib/types';

export default function ReceiptsPage() {
  const { can } = useSession();
  const q = useApi<{ receipts: ReceiptRow[] }>('/accounting/receipts', { limit: 100 });
  return (
    <>
      <PageHead
        title="Receipts"
        sub="Money customers have paid you."
        actions={
          can('accounting:payment:create') && (
            <Link className={buttonClass('primary')} href="/accounting/receipts/new">
              New receipt
            </Link>
          )
        }
      />
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.receipts.length === 0 ? (
        <EmptyState title="No receipts yet">Payments you record appear here.</EmptyState>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Receipts">
          <table className="table">
            <caption className="visually-hidden">Receipts</caption>
            <thead>
              <tr>
                <th>Number</th>
                <th>Customer</th>
                <th>Date</th>
                <th>Method</th>
                <th className="num-col">Amount</th>
                <th className="num-col">Not yet applied</th>
              </tr>
            </thead>
            <tbody>
              {q.data.receipts.map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link className="link" href={`/accounting/receipts/${r.id}`}>
                      {r.number}
                    </Link>
                  </td>
                  <td>{r.contact.name}</td>
                  <td>{showDate(r.date)}</td>
                  <td>{METHOD_LABEL[r.method] ?? r.method}</td>
                  <td className="num-col">
                    <Money kobo={r.amount} />
                  </td>
                  <td className="num-col">
                    <Money kobo={r.unallocated} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
