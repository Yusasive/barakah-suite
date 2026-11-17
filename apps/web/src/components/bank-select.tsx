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
  onMethod,
  label,
}: {
  method: string;
  value: string;
  onChange: (id: string) => void;
  /**
   * When given, the list also offers Cash on hand, so the account is chosen first and the method follows: picking Cash on hand
   * makes the payment cash, and picking a bank while the method is cash makes it a bank transfer.
   */
  onMethod?: (method: string) => void;
  label: string;
}) {
  const { can } = useSession();
  const banks = useApi<{ bankAccounts: Option[] }>('/accounting/bank-account-options', undefined, {
    enabled: can('accounting:payment:read') || can('accounting:quick_sale:read'),
  });
  const list = banks.data?.bankAccounts ?? [];
  // nothing to choose from when the list could not be read (a person who may not see bank accounts), or, without the cash option, for cash
  if (!banks.isSuccess || (!onMethod && method === 'cash')) return null;
  const CASH = '__cash';
  return (
    <SelectField
      label={label}
      value={onMethod && method === 'cash' ? CASH : value}
      onChange={(e) => {
        const v = e.target.value;
        if (v === CASH) {
          onChange('');
          onMethod?.('cash');
          return;
        }
        if (method === 'cash') onMethod?.('bank_transfer');
        onChange(v);
      }}
      hint={list.length <= 1 ? 'Add more bank accounts under Banking.' : undefined}
    >
      {onMethod && <option value={CASH}>Cash on hand</option>}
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
