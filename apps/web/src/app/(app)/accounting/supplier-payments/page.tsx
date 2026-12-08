'use client';
import { methodName } from '@/components/payment-method-select';
import { ImportCsv } from '@/components/csv-import';
import { ExportCsv } from '@/components/list-export';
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
import { Pager, PartyCell, SearchBox } from '@/components/list-kit';
import { useApi } from '@/lib/queries';
import { useDebounced } from '@/lib/use-debounced';
import { useSession } from '@/lib/session';
import type { SupplierPaymentRow } from '@/lib/types';

const PAGE = 20;

export default function SupplierPaymentsPage() {
  const { can } = useSession();
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [offset, setOffset] = useState(0);
  const q = useApi<{ payments: SupplierPaymentRow[] }>('/accounting/supplier-payments', {
    search: term,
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
          <div className="actions">
            <ExportCsv preset="supplierPayments" query={{ search: term }} />
            <ImportCsv kind="supplierPayments" />
            {can('accounting:payment:create') && (
              <Link className={buttonClass('primary')} href="/accounting/supplier-payments/new">
                New payment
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
          placeholder="Number or supplier"
        />
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : rows.length === 0 ? (
        <EmptyState title={term ? 'No payments match' : 'No payments yet'}>
          {term ? 'Try a different number or name.' : 'Payments you make to suppliers appear here.'}
        </EmptyState>
      ) : (
        <>
          <div
            className="table-wrap stack"
            tabIndex={0}
            role="region"
            aria-label="Supplier payments"
          >
            <table className="table">
              <caption className="visually-hidden">Supplier payments</caption>
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Supplier</th>
                  <th>Date</th>
                  <th>Method</th>
                  <th>Paid from</th>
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
                    <td>
                      <Link className="link" href={`/accounting/suppliers/${p.contact.id}`}>
                        <PartyCell name={p.contact.name} />
                      </Link>
                    </td>
                    <td>{showDate(p.date)}</td>
                    <td>{methodName(p)}</td>
                    <td>{p.bank ?? 'Cash'}</td>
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
          <Pager offset={offset} shown={rows.length} size={PAGE} more={more} onChange={setOffset} />
        </>
      )}
    </>
  );
}
