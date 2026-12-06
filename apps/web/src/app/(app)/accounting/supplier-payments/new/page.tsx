'use client';
import { PaymentMethodSelect, type PickedMethod } from '@/components/payment-method-select';
import {
  Alert,
  Button,
  Card,
  formatNaira,
  PageHead,
  parseNairaToKobo,
  SelectField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useRef, useState, useCallback } from 'react';
import { api, newIdempotencyKey } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import { BankSelect } from '@/components/bank-select';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact, SupplierPayment } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

function NewPayment() {
  const { can } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const suppliers = useApi<{ contacts: Contact[] }>('/accounting/contacts', {
    kind: 'supplier',
    active: 'true',
    limit: 200,
  });
  const [contactId, setContactId] = useState(params.get('contactId') ?? '');
  const preset = params.get('amount');
  const [amount, setAmount] = useState(
    preset && /^\d+$/.test(preset) ? formatNaira(preset, { symbol: false }) : '',
  );
  const [method, setMethod] = useState('bank_transfer');
  // the business's own payment method; `method` is the kind it posts as
  const [methodId, setMethodId] = useState<string>('');
  const pickMethod = useCallback((m: PickedMethod) => {
    setMethodId(m.id);
    setMethod(m.kind);
  }, []);
  const [bankId, setBankId] = useState('');
  const [date, setDate] = useState(lagosToday());
  const [reference, setReference] = useState('');
  // What the payment is for: a supplier's bills (the default), or something paid for directly with no bill: rent, transport, utilities.
  const [purpose, setPurpose] = useState<'bills' | 'expense'>('bills');
  const [expenseId, setExpenseId] = useState('');
  const expenses = useApi<{ categories: Array<{ id: string; code: string; name: string }> }>(
    '/accounting/expense-categories',
    undefined,
    { enabled: can('accounting:expense:create') },
  );
  const [tried, setTried] = useState(false);
  const key = useRef(newIdempotencyKey());
  const s = useSubmit();
  if (!can('accounting:payment:create'))
    return (
      <Alert tone="warning">
        You do not have permission to make payments. Ask the owner or an administrator.
      </Alert>
    );
  const kobo = parseNairaToKobo(amount);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!contactId || kobo === null || kobo <= 0n || (purpose === 'expense' && !expenseId)) return;
    void s.run(async () => {
      const p = await api<SupplierPayment>('/accounting/supplier-payments', {
        method: 'POST',
        idempotencyKey: key.current,
        body: {
          contactId,
          paymentDate: date,
          method,
          ...(methodId ? { paymentMethodId: methodId } : {}),
          amount: kobo.toString(),
          ...(method !== 'cash' && bankId ? { bankAccountId: bankId } : {}),
          ...(purpose === 'expense' ? { expenseAccountId: expenseId } : {}),
          ...(reference.trim() ? { reference: reference.trim() } : {}),
        },
      });
      await qc.invalidateQueries();
      toast('Payment drafted. It now needs approval.');
      router.push(`/accounting/supplier-payments/${p.id}`);
    });
  };
  return (
    <>
      <PageHead
        title="New payment to a supplier"
        sub="It is drafted first, approved by someone else, then paid. The oldest bills are settled first."
      />
      <Card>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <form onSubmit={submit} noValidate>
          <div className="form-grid">
            <SelectField
              label="Supplier"
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              required
              error={tried && !contactId ? 'Choose who is being paid.' : undefined}
            >
              <option value="">Choose a supplier…</option>
              {suppliers.data?.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="This payment is for"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value === 'expense' ? 'expense' : 'bills')}
              hint={
                purpose === 'expense'
                  ? 'Paid for directly, with no bill. It is recorded as that expense.'
                  : 'It settles what you owe this supplier, oldest bills first.'
              }
            >
              <option value="bills">Settling this supplier&rsquo;s bills</option>
              <option value="expense">An expense, such as rent or transport</option>
            </SelectField>
            {purpose === 'expense' && (
              <SelectField
                label="Expense account"
                value={expenseId}
                onChange={(e) => setExpenseId(e.target.value)}
                required
                error={tried && !expenseId ? 'Choose what the payment was for.' : undefined}
              >
                <option value="">Choose an expense account…</option>
                {expenses.data?.categories.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} {a.name}
                  </option>
                ))}
              </SelectField>
            )}
            <TextField
              label="Amount (₦)"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
              error={
                tried && (kobo === null || kobo <= 0n)
                  ? 'Enter an amount, for example 25,000.00.'
                  : undefined
              }
            />
            <PaymentMethodSelect value={methodId} kind={method} onChange={pickMethod} />
            <BankSelect
              label="Paid from"
              method={method}
              value={bankId}
              onChange={setBankId}
              onMethod={setMethod}
            />
            <TextField
              label="Payment date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
            <TextField
              label="Reference"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              hint="Optional: transfer reference or cheque number."
            />
          </div>
          <div className="form-actions submit-first">
            <Button type="submit" loading={s.pending}>
              Save payment
            </Button>
            <Link className="btn btn-ghost" href="/accounting/supplier-payments">
              Cancel
            </Link>
          </div>
        </form>
      </Card>
    </>
  );
}

export default function NewPaymentPage() {
  return (
    <Suspense fallback={null}>
      <NewPayment />
    </Suspense>
  );
}
