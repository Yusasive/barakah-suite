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
import { SalesPersonSelect } from '@/components/sales-person-select';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact, Receipt } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

function NewReceipt() {
  const { can } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const customers = useApi<{ contacts: Contact[] }>('/accounting/contacts', {
    kind: 'customer',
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
  const [salesPersonId, setSalesPersonId] = useState('');
  const [bankId, setBankId] = useState('');
  const [date, setDate] = useState(lagosToday());
  const [reference, setReference] = useState('');
  const [tried, setTried] = useState(false);
  const key = useRef(newIdempotencyKey());
  const s = useSubmit();
  if (!can('accounting:payment:create'))
    return (
      <Alert tone="warning">
        You do not have permission to record receipts. Ask the owner or an administrator.
      </Alert>
    );
  const kobo = parseNairaToKobo(amount);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!contactId || kobo === null || kobo <= 0n) return;
    void s.run(async () => {
      const r = await api<Receipt>('/accounting/receipts', {
        method: 'POST',
        idempotencyKey: key.current,
        body: {
          contactId,
          receivedDate: date,
          method,
          ...(methodId ? { paymentMethodId: methodId } : {}),
          amount: kobo.toString(),
          ...(method !== 'cash' && bankId ? { bankAccountId: bankId } : {}),
          ...(salesPersonId ? { salesPersonId } : {}),
          ...(reference.trim() ? { reference: reference.trim() } : {}),
        },
      });
      await qc.invalidateQueries();
      toast(`Receipt ${r.number} recorded`);
      router.push(`/accounting/receipts/${r.id}`);
    });
  };
  return (
    <>
      <PageHead
        title="New receipt"
        sub="Record money received. It settles the oldest unpaid invoices first."
      />
      <Card>
        {s.message && <Alert tone="danger">{s.message}</Alert>}
        <form onSubmit={submit} noValidate>
          <div className="form-grid">
            <SelectField
              label="Customer"
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              required
              error={tried && !contactId ? 'Choose who paid.' : undefined}
            >
              <option value="">Choose a customer…</option>
              {customers.data?.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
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
              label="Paid into"
              method={method}
              value={bankId}
              onChange={setBankId}
              onMethod={setMethod}
            />
            <SalesPersonSelect value={salesPersonId} onChange={setSalesPersonId} />
            <TextField
              label="Date received"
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
              Record receipt
            </Button>
            <Link className="btn btn-ghost" href="/accounting/receipts">
              Cancel
            </Link>
          </div>
        </form>
      </Card>
    </>
  );
}

export default function NewReceiptPage() {
  return (
    <Suspense fallback={null}>
      <NewReceipt />
    </Suspense>
  );
}
