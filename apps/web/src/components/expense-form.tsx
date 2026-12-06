'use client';
import { PaymentMethodSelect, type PickedMethod } from '@/components/payment-method-select';
import {
  Alert,
  Button,
  Card,
  formatNaira,
  parseNairaToKobo,
  SelectField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState, useCallback } from 'react';
import { BankSelect } from '@/components/bank-select';
import { api } from '@/lib/api';
import { lagosToday } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Expense } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export function ExpenseForm({ expense }: { expense?: Expense }) {
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { can, hasModule } = useSession();
  const showProjects = hasModule('projects') && can('projects:project:read');
  const cats = useApi<{ categories: Array<{ id: string; code: string; name: string }> }>(
    '/accounting/expense-categories',
  );
  const prjQ = useApi<{
    projects: Array<{ id: string; code: string; name: string; status: string }>;
  }>('/projects', { limit: 200 }, { enabled: showProjects });
  const [categoryId, setCategoryId] = useState(expense?.category.id ?? '');
  const [projectId, setProjectId] = useState('');
  const [amount, setAmount] = useState(
    expense ? formatNaira(expense.amount, { symbol: false }) : '',
  );
  const [date, setDate] = useState(expense?.date ?? lagosToday());
  const [description, setDescription] = useState(expense?.description ?? '');
  const [merchant, setMerchant] = useState(expense?.merchant ?? '');
  const [paidBy, setPaidBy] = useState<'company' | 'employee'>(expense?.paidBy ?? 'company');
  const [method, setMethod] = useState(expense?.method ?? 'cash');
  // the business's own payment method; `method` is the kind it posts as
  const [methodId, setMethodId] = useState<string>(expense?.paymentMethodId ?? '');
  const pickMethod = useCallback((m: PickedMethod) => {
    setMethodId(m.id);
    setMethod(m.kind);
  }, []);
  const [bankId, setBankId] = useState(expense?.bankAccountId ?? '');
  const [tried, setTried] = useState(false);
  const s = useSubmit();
  const kobo = parseNairaToKobo(amount);
  const bad = {
    category: !categoryId,
    amount: kobo === null || kobo <= 0n,
    description: description.trim().length < 3,
    date: !date || date > lagosToday(),
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(bad).some(Boolean)) return;
    void s.run(async () => {
      const body = {
        categoryId,
        amount: kobo!.toString(),
        expenseDate: date,
        description: description.trim(),
        ...(merchant.trim() ? { merchant: merchant.trim() } : {}),
        paidBy,
        method,
        ...(methodId ? { paymentMethodId: methodId } : {}),
        ...(bankId && method !== 'cash' && paidBy === 'company' ? { bankAccountId: bankId } : {}),
        ...(projectId ? { projectId } : {}),
      };
      const saved = expense
        ? await api<Expense>(`/accounting/expenses/${expense.id}`, { method: 'PATCH', body })
        : await api<Expense>('/accounting/expenses', { method: 'POST', body });
      await qc.invalidateQueries();
      toast('Draft saved. Attach the receipt, then submit it for approval');
      router.push(`/accounting/expenses/${saved.id}`);
    });
  };
  return (
    <Card>
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <form onSubmit={submit} noValidate aria-label={expense ? 'Edit expense' : 'New expense'}>
        <div className="form-grid">
          <SelectField
            label="Category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            required
            error={tried && bad.category ? 'Choose what kind of expense this is.' : undefined}
          >
            <option value="">Choose a category</option>
            {cats.data?.categories.map((c) => (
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
            error={tried && bad.amount ? 'Enter an amount, for example 12,500.00.' : undefined}
          />
          <TextField
            label="Date"
            type="date"
            value={date}
            max={lagosToday()}
            onChange={(e) => setDate(e.target.value)}
            required
            error={tried && bad.date ? 'Use the date you paid, not a future date.' : undefined}
          />
          <TextField
            label="Paid to"
            value={merchant}
            onChange={(e) => setMerchant(e.target.value)}
            maxLength={200}
            hint="Optional: the shop or supplier."
          />
          <SelectField
            label="Who paid?"
            value={paidBy}
            onChange={(e) => setPaidBy(e.target.value === 'employee' ? 'employee' : 'company')}
            hint={
              paidBy === 'employee'
                ? 'You paid from your own pocket. Once approved, you are paid back.'
                : 'The business paid. It goes into the books when approved.'
            }
          >
            <option value="company">The business paid</option>
            <option value="employee">I paid and need to be reimbursed</option>
          </SelectField>
          <PaymentMethodSelect value={methodId} kind={method} onChange={pickMethod} />
          {paidBy === 'company' && (
            <BankSelect
              label="Paid from"
              method={method}
              value={bankId}
              onChange={setBankId}
              onMethod={setMethod}
            />
          )}
          {showProjects && (
            <SelectField
              label="Project (optional)"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
            >
              <option value="">Not linked to a project</option>
              {(prjQ.data?.projects ?? [])
                .filter((p) => !['completed', 'cancelled'].includes(p.status))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
            </SelectField>
          )}
        </div>
        <TextField
          label="What was it for?"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          required
          maxLength={500}
          error={tried && bad.description ? 'Say what it was for, in a few words.' : undefined}
        />
        <div className="form-actions submit-first">
          <Button type="submit" loading={s.pending}>
            Save expense
          </Button>
          <Link
            className="btn btn-ghost"
            href={expense ? `/accounting/expenses/${expense.id}` : '/accounting/expenses'}
          >
            Cancel
          </Link>
        </div>
      </form>
    </Card>
  );
}
