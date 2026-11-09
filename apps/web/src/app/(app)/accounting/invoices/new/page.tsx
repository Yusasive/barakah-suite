'use client';
import { Alert, PageHead } from '@barakah/ui';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { InvoiceForm } from '@/components/invoice-form';
import { useSession } from '@/lib/session';

function NewInvoice() {
  const { can } = useSession();
  const contactId = useSearchParams().get('contactId') ?? undefined;
  if (!can('accounting:invoice:create'))
    return (
      <Alert tone="warning">
        You do not have permission to create invoices. Ask the owner or an administrator.
      </Alert>
    );
  return (
    <>
      <PageHead
        title="New invoice"
        sub="Check the totals, then issue it. An issued invoice cannot be edited, only credited or cancelled."
      />
      <InvoiceForm initialContactId={contactId} />
    </>
  );
}

export default function NewInvoicePage() {
  return (
    <Suspense fallback={null}>
      <NewInvoice />
    </Suspense>
  );
}
