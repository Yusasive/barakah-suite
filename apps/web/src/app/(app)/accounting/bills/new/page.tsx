'use client';
import { Alert, PageHead } from '@barakah/ui';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { BillForm } from '@/components/bill-form';
import { useSession } from '@/lib/session';

function NewBill() {
  const { can } = useSession();
  if (!can('accounting:bill:create'))
    return (
      <Alert tone="warning">
        You do not have permission to record bills. Ask the owner or an administrator.
      </Alert>
    );
  return (
    <>
      <PageHead
        title="Record a bill"
        sub="Enter what the supplier billed you and where the cost belongs. Once recorded it counts as money you owe."
      />
      <BillForm initialContactId={useSearchParams().get('contactId') ?? undefined} />
    </>
  );
}

export default function NewBillPage() {
  return (
    <Suspense>
      <NewBill />
    </Suspense>
  );
}
