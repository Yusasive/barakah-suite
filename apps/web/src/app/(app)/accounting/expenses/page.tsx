'use client';
import { ExportCsv } from '@/components/list-export';
import {
  Alert,
  buttonClass,
  EmptyState,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  StatusBadge,
} from '@barakah/ui';
import Link from 'next/link';
import { useState } from 'react';
import { PartyCell } from '@/components/list-kit';
import { showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Expense } from '@/lib/types';

const STATES: Array<[string, string]> = [
  ['draft', 'Draft'],
  ['pending_approval', 'Pending approval'],
  ['under_review', 'Under review'],
  ['changes_requested', 'Changes requested'],
  ['approved', 'Approved'],
  ['rejected', 'Rejected'],
  ['posted', 'Posted'],
  ['cancelled', 'Cancelled'],
];

export default function ExpensesPage() {
  const { can } = useSession();
  const [state, setState] = useState('');
  const q = useApi<{ expenses: Expense[] }>('/accounting/expenses', { state, limit: 100 });
  return (
    <>
      <PageHead
        title="Expenses"
        sub={
          can('accounting:expense:approve')
            ? 'Expenses claimed by everyone in the business.'
            : 'Your expenses.'
        }
        actions={
          <div className="actions">
            <ExportCsv preset="expenses" query={{ state }} />
            {can('accounting:expense:create') && (
              <Link className={buttonClass('primary')} href="/accounting/expenses/new">
                New expense
              </Link>
            )}
          </div>
        }
      />
      <div className="toolbar">
        <SelectField label="Status" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">All</option>
          {STATES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </SelectField>
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.expenses.length === 0 ? (
        <EmptyState title={state ? 'No expenses match' : 'No expenses yet'}>
          Record a cost with its receipt, and it goes to someone for approval.
        </EmptyState>
      ) : (
        <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Expenses">
          <table className="table">
            <caption className="visually-hidden">Expenses</caption>
            <thead>
              <tr>
                <th>Date</th>
                <th>Expense</th>
                <th>Category</th>
                <th>Claimed by</th>
                <th>Status</th>
                <th className="num-col">Amount</th>
              </tr>
            </thead>
            <tbody>
              {q.data.expenses.map((e) => (
                <tr key={e.id}>
                  <td>{showDate(e.date)}</td>
                  <td>
                    <Link className="link" href={`/accounting/expenses/${e.id}`}>
                      {e.description}
                    </Link>
                  </td>
                  <td>{e.category.name}</td>
                  <td>
                    <PartyCell name={e.claimant.name} />
                  </td>
                  <td>
                    <StatusBadge status={e.state} />
                  </td>
                  <td className="num-col">
                    <Money kobo={e.amount} />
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
