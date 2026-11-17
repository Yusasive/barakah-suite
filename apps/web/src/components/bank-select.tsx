'use client';
import { SelectField } from '@barakah/ui';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface Option {
  id: string;
  name: string;
  bankName: string | null;
  last4: string | null;
  isDefault: boolean;
}

/**
 * Which bank account money goes into (a receipt) or comes out of (a payment): a list of the bank accounts set up under Banking.
 * The main account is first and stands for "no particular account" (empty value). Cash never touches a bank account, so nothing
 * is shown for it.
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
  const banks = useApi<{ bankAccounts: Option[] }>('/accounting/bank-account-options', undefined, {
    enabled: can('accounting:payment:read') || can('accounting:quick_sale:read'),
  });
  const list = banks.data?.bankAccounts ?? [];
  if (method === 'cash' || list.length === 0) return null;
  return (
    <SelectField
      label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      hint={list.length === 1 ? 'Add more bank accounts under Banking.' : undefined}
    >
      {list.map((b) => (
        <option key={b.id} value={b.isDefault ? '' : b.id}>
          {b.name}
          {b.bankName ? ` (${b.bankName}${b.last4 ? ` ····${b.last4}` : ''})` : ''}
          {b.isDefault ? ' - main' : ''}
        </option>
      ))}
    </SelectField>
  );
}
