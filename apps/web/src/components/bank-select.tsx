'use client';
import { SelectField } from '@barakah/ui';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { BankAccount } from '@/lib/types';

/**
 * Which bank account money goes into (income) or comes out of (expenses). Empty means the main account. Cash never touches a
 * bank account, so nothing is shown for it, and with only the main account there is nothing to choose.
 */
export function BankSelect({
  method,
  value,
  onChange,
  label,
}: {
  method: string;
  value: string;
  onChange: (id: string) => void;
  label: string;
}) {
  const { can } = useSession();
  const banks = useApi<{ bankAccounts: BankAccount[] }>('/accounting/bank-accounts', undefined, {
    enabled: can('accounting:bank_reconciliation:read'),
  });
  const list = banks.data?.bankAccounts ?? [];
  if (method === 'cash' || list.filter((b) => b.isActive).length < 2) return null;
  return (
    <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Main account</option>
      {list
        .filter((b) => !b.isDefault && b.isActive)
        .map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
    </SelectField>
  );
}
