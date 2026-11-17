'use client';
import { Alert, PageHead, Skeleton } from '@barakah/ui';
import { use } from 'react';
import { ExpenseForm } from '@/components/expense-form';
import { useApi } from '@/lib/queries';
import type { Expense } from '@/lib/types';

export default function EditExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useApi<Expense>(`/accounting/expenses/${id}`);
  if (q.isPending) return <Skeleton lines={5} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;
  if (!['draft', 'changes_requested'].includes(q.data.state))
    return <Alert tone="warning">This expense can no longer be changed.</Alert>;
  return (
    <>
      <PageHead title="Edit expense" />
      <ExpenseForm expense={q.data} />
    </>
  );
}
