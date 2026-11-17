'use client';
import { Alert, PageHead } from '@barakah/ui';
import { ExpenseForm } from '@/components/expense-form';
import { useSession } from '@/lib/session';

export default function NewExpensePage() {
  const { can } = useSession();
  if (!can('accounting:expense:create'))
    return <Alert tone="warning">You do not have permission to record expenses.</Alert>;
  return (
    <>
      <PageHead
        title="New expense"
        sub="Say what it cost and what it was for. You then attach the receipt and send it for approval."
      />
      <ExpenseForm />
    </>
  );
}
