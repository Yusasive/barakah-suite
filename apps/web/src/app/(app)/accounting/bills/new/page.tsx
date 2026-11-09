'use client';
import { Alert, PageHead } from '@barakah/ui';
import { BillForm } from '@/components/bill-form';
import { useSession } from '@/lib/session';

export default function NewBillPage() {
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
      <BillForm />
    </>
  );
}
