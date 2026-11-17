'use client';
import { Alert, Button, Card, SelectField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

type Method = 'accrual' | 'cash';

/**
 * How the business recognises revenue and expenses in its Profit and Loss Statement. The books themselves are the same either
 * way: no transaction is changed or copied, only how the statement reads them.
 */
export function AccountingMethodCard({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<{ accountingMethod: Method }>('/org/settings');
  const [picked, setPicked] = useState<Method | null>(null);
  const save = useSubmit();
  const current = q.data?.accountingMethod;
  const value = picked ?? current ?? 'accrual';
  const changed = Boolean(current) && value !== current;

  return (
    <Card title="Accounting method">
      <p className="muted small">
        Choose how your Profit and Loss Statement recognises revenue and expenses. Invoices, bills
        and payments are recorded the same way either way, and unpaid ones stay available for
        tracking.
      </p>
      {q.isError && <Alert tone="danger">{q.error.message}</Alert>}
      {save.message && <Alert tone="danger">{save.message}</Alert>}
      <SelectField
        label="Method"
        value={value}
        onChange={(e) => setPicked(e.target.value as Method)}
        disabled={!canEdit || q.isPending}
      >
        <option value="accrual">Accrual basis</option>
        <option value="cash">Cash basis</option>
      </SelectField>
      {value === 'accrual' ? (
        <ul className="list small">
          <li>Sales are recognised when the invoice is issued, whether or not it is paid.</li>
          <li>Expenses are recognised when they are incurred, when the bill is posted.</li>
          <li>
            Unpaid customer invoices are tracked as Accounts Receivable, unpaid supplier bills as
            Accounts Payable.
          </li>
        </ul>
      ) : (
        <ul className="list small">
          <li>
            Sales are recognised as customers pay, in proportion to what each payment settles.
          </li>
          <li>
            Expenses are recognised as you pay them. An employee&rsquo;s out-of-pocket expense
            counts when they are paid back.
          </li>
          <li>
            Unpaid invoices and bills stay in your receivables and payables, but are not counted as
            income or expense.
          </li>
        </ul>
      )}
      <p className="muted small">
        <b>Stock and cost of goods sold work the same on both.</b> Stock you buy is an asset, not an
        expense. Its cost becomes cost of goods sold when the goods are sold, at the item&rsquo;s
        cost price, so cost never depends on when anyone paid. The balance sheet, trial balance and
        ageing reports always show your full position.
      </p>
      {canEdit && (
        <Button
          loading={save.pending}
          disabled={!changed}
          onClick={() =>
            void save.run(async () => {
              await api('/org/settings', { method: 'PATCH', body: { accountingMethod: value } });
              setPicked(null);
              await qc.invalidateQueries();
              toast(`Profit and loss now uses the ${value} basis`);
            })
          }
        >
          Save method
        </Button>
      )}
    </Card>
  );
}
