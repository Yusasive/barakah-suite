'use client';
import { methodName } from '@/components/payment-method-select';
import { ImportCsv } from '@/components/csv-import';
import { ExportCsv } from '@/components/list-export';
import { Alert, buttonClass, EmptyState, Money, PageHead, Skeleton } from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { showDate } from '@/lib/invoice-form';
import { Pager, PartyCell, SearchBox } from '@/components/list-kit';
import { useApi } from '@/lib/queries';
import { useDebounced } from '@/lib/use-debounced';
import { useSession } from '@/lib/session';
import type { ReceiptRow } from '@/lib/types';

const PAGE = 20;

export default function ReceiptsPage() {
  const { can } = useSession();
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [offset, setOffset] = useState(0);
  const q = useApi<{ receipts: ReceiptRow[] }>('/accounting/receipts', {
    search: term,
    limit: PAGE + 1,
    offset,
  });
  const rows = q.data?.receipts.slice(0, PAGE) ?? [];
  const more = (q.data?.receipts.length ?? 0) > PAGE;
  return (
    <>
      <PageHead
        title="Receipts"
        sub="Money customers have paid you."
        actions={
          <div className="actions">
            <ExportCsv preset="receipts" query={{ search: term }} />
            <ImportCsv kind="receipts" />
            {can('accounting:payment:create') && (
              <Link className={buttonClass('primary')} href="/accounting/receipts/new">
                New receipt
              </Link>
            )}
          </div>
        }
      />
      <div className="toolbar">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setOffset(0);
          }}
          placeholder="Number or customer"
        />
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState title={term ? 'No receipts match' : 'No receipts yet'}>
          {term ? 'Try a different number or name.' : 'Payments you record appear here.'}
        </EmptyState>
      ) : (
        <>
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Receipts">
            <table className="table">
              <caption className="visually-hidden">Receipts</caption>
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Customer</th>
                  <th>Date</th>
                  <th>Method</th>
                  <th>Paid into</th>
                  <th className="num-col">Amount</th>
                  <th className="num-col">Not yet applied</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link className="link" href={`/accounting/receipts/${r.id}`}>
                        {r.number}
                      </Link>
                    </td>
                    <td>
                      <Link className="link" href={`/accounting/customers/${r.contact.id}`}>
                        <PartyCell name={r.contact.name} />
                      </Link>
                    </td>
                    <td>{showDate(r.date)}</td>
                    <td>{methodName(r)}</td>
                    <td>{r.bank ?? 'Cash'}</td>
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
          <Pager offset={offset} shown={rows.length} size={PAGE} more={more} onChange={setOffset} />
        </>
      )}
    </>
  );
}
