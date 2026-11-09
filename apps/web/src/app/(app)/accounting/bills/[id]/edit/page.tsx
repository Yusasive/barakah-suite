'use client';
import { Alert, PageHead, Skeleton } from '@barakah/ui';
import { use } from 'react';
import { BillForm } from '@/components/bill-form';
import { useApi } from '@/lib/queries';
import type { Bill } from '@/lib/types';

export default function EditBillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useApi<Bill>(`/accounting/bills/${id}`);
  if (q.isPending) return <Skeleton lines={6} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;
  if (q.data.status !== 'draft')
    return (
      <Alert tone="warning">
        Only a draft can be edited. To correct a recorded bill, cancel it or ask your supplier for a
        credit note.
      </Alert>
    );
  return (
    <>
      <PageHead title="Edit draft bill" />
      <BillForm bill={q.data} />
    </>
  );
}
