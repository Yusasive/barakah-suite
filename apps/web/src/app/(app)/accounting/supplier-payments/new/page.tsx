'use client';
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
import { type FormEvent, Suspense, useRef, useState } from 'react';
import { api, newIdempotencyKey } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import { BankSelect } from '@/components/bank-select';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact, SupplierPayment } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';
import { METHOD_LABEL } from '@/lib/methods';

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
  const [bankId, setBankId] = useState('');
  const [date, setDate] = useState(lagosToday());
  const [reference, setReference] = useState('');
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
    if (!contactId || kobo === null || kobo <= 0n) return;
    void s.run(async () => {
      const p = await api<SupplierPayment>('/accounting/supplier-payments', {
        method: 'POST',
        idempotencyKey: key.current,
        body: {
          contactId,
          paymentDate: date,
          method,
          amount: kobo.toString(),
          ...(method !== 'cash' && bankId ? { bankAccountId: bankId } : {}),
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
            <SelectField label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)}>
              {Object.entries(METHOD_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </SelectField>
            <BankSelect label="Paid from" method={method} value={bankId} onChange={setBankId} />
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
