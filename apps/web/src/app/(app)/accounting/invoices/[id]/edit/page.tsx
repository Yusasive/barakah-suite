'use client';
import { Alert, PageHead, Skeleton } from '@barakah/ui';
import { use } from 'react';
import { InvoiceForm } from '@/components/invoice-form';
import { useApi } from '@/lib/queries';
import type { Invoice } from '@/lib/types';

export default function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useApi<Invoice>(`/accounting/invoices/${id}`);
  if (q.isPending) return <Skeleton lines={6} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;
  if (q.data.status !== 'draft')
    return (
      <Alert tone="warning">
        Only a draft can be edited. To correct an issued invoice, issue a credit note.
      </Alert>
    );
  return (
    <>
      <PageHead title="Edit draft invoice" />
      <InvoiceForm invoice={q.data} />
    </>
  );
}
