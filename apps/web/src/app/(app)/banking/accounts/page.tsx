'use client';
import {
  Alert,
  Button,
  Card,
  Modal,
  EmptyState,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  parseNairaToKobo,
  formatNaira,
  useToast,
  Badge,
  Stat,
  buttonClass,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useRef, useState } from 'react';
import { EditBankAccount } from '@/components/bank-account-edit';
import { BankDetailsFields, type BankCheck } from '@/components/bank-details-fields';
import { api, newIdempotencyKey } from '@/lib/api';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { BankAccount, CashAndBank, Transfer } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';
import { ExportRows, nairaCell } from '@/components/list-export';

export default function BankingPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const cash = useApi<CashAndBank>('/accounting/cash-and-bank', undefined, {
    enabled: can('accounting:bank_reconciliation:read'),
  });
  const banks = useApi<{ bankAccounts: BankAccount[] }>('/accounting/bank-accounts', undefined, {
    enabled: can('accounting:bank_reconciliation:read'),
  });
  const transfers = useApi<{ transfers: Transfer[] }>(
    '/accounting/transfers',
    { limit: 10 },
    { enabled: can('accounting:payment:read') },
  );
  const [adding, setAdding] = useState(false);
  const [editingBank, setEditingBank] = useState<BankAccount | null>(null);
  const [moving, setMoving] = useState(false);
  const [check, setCheck] = useState<BankCheck>('idle');
  const [f, setF] = useState({
    name: '',
    bankCode: '',
    bankName: '',
    accountNumber: '',
    opening: '',
    openingDate: lagosToday(),
  });
  const [t, setT] = useState({ from: '', to: '', amount: '', date: lagosToday(), reference: '' });
  const [tried, setTried] = useState(false);
  const [openingBad, setOpeningBad] = useState(false);
  const addS = useSubmit();
  const trS = useSubmit();
  const key = useRef(newIdempotencyKey());
  if (!can('accounting:bank_reconciliation:read'))
    return <Alert tone="warning">You do not have permission to see banking. Ask the owner.</Alert>;

  const addBank = (e: FormEvent) => {
    e.preventDefault();
    const opening = f.opening.trim() ? parseNairaToKobo(f.opening) : null;
    if (f.opening.trim() && opening === null) return setOpeningBad(true);
    setOpeningBad(false);
    void addS.run(async () => {
      await api('/accounting/bank-accounts', {
        method: 'POST',
        body: {
          ...(opening && opening > 0n
            ? { openingBalance: opening.toString(), openingDate: f.openingDate }
            : {}),
          name: f.name.trim(),
          // a bank chosen from the list is checked with the bank; without one the details are saved as typed
          ...(f.bankCode
            ? { bankCode: f.bankCode }
            : f.bankName.trim()
              ? { bankName: f.bankName.trim() }
              : {}),
          ...(f.accountNumber.trim() ? { accountNumber: f.accountNumber.trim() } : {}),
        },
      });
      setF({
        name: '',
        bankCode: '',
        bankName: '',
        accountNumber: '',
        opening: '',
        openingDate: lagosToday(),
      });
      setAdding(false);
      await qc.invalidateQueries();
      toast('Bank account added');
    });
  };
  const kobo = parseNairaToKobo(t.amount);
  const sameAccount = t.from !== '' && t.from === t.to;
  const transfer = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!t.from || !t.to || sameAccount || kobo === null || kobo <= 0n) return;
    void trS.run(async () => {
      const r = await api<Transfer>('/accounting/transfers', {
        method: 'POST',
        idempotencyKey: key.current,
        body: {
          fromAccountId: t.from,
          toAccountId: t.to,
          amount: kobo.toString(),
          date: t.date,
          ...(t.reference.trim() ? { reference: t.reference.trim() } : {}),
        },
      });
      key.current = newIdempotencyKey();
      setT({ from: '', to: '', amount: '', date: lagosToday(), reference: '' });
      setMoving(false);
      setTried(false);
      await qc.invalidateQueries();
      toast(`Transfer ${r.number} recorded`);
    });
  };
  const accounts = (cash.data?.accounts ?? []).filter((a) => a.active);
  const bankOf = (accountId: string) =>
    banks.data?.bankAccounts.find((b) => b.ledgerAccount.id === accountId);

  return (
    <>
      <PageHead
        title="Cash and bank"
        sub="Where your money is, straight from the books."
        actions={
          <>
            <ExportRows
              fileName="cash-and-bank"
              rows={cash.data?.accounts}
              columns={[
                { title: 'Code', value: (r) => r.code },
                { title: 'Account', value: (r) => r.name },
                { title: 'Type', value: (r) => r.kind },
                { title: 'Active', value: (r) => (r.active ? 'Yes' : 'No') },
                { title: 'Balance', value: (r) => nairaCell(r.balance) },
              ]}
            />
            {can('accounting:payment:create') && accounts.length >= 2 && (
              <Button variant="secondary" onClick={() => setMoving(true)}>
                Transfer between accounts
              </Button>
            )}
            {can('accounting:account:create') && (
              <Button onClick={() => setAdding(true)}>Add bank account</Button>
            )}
          </>
        }
      />
      {editingBank && <EditBankAccount b={editingBank} open onClose={() => setEditingBank(null)} />}
      <Modal open={adding} onClose={() => setAdding(false)} title="New bank account" wide>
        <>
          <form onSubmit={addBank} noValidate>
            <div className="form-grid">
              <TextField
                label="Name"
                value={f.name}
                onChange={(e) => setF({ ...f, name: e.target.value })}
                required
                hint="For example: GTBank current"
              />
              <BankDetailsFields
                bankCode={f.bankCode}
                bankName={f.bankName}
                accountNumber={f.accountNumber}
                onChange={(v) =>
                  setF((x) => ({
                    ...x,
                    ...v,
                    // suggest a name once a bank is chosen, never over one that was typed
                    name: x.name.trim() === '' && v.bankName ? `${v.bankName} account` : x.name,
                  }))
                }
                onCheck={setCheck}
              />
              <TextField
                label="Opening balance (₦)"
                inputMode="decimal"
                value={f.opening}
                onChange={(e) => setF({ ...f, opening: e.target.value })}
                hint="What is in the account now. Leave blank if it is empty."
                error={openingBad ? 'Enter an amount, for example 250,000.' : undefined}
              />
              <TextField
                label="Balance as at"
                type="date"
                value={f.openingDate}
                max={lagosToday()}
                onChange={(e) => setF({ ...f, openingDate: e.target.value })}
              />
            </div>
            <div className="modal-actions">
              <Button allowReadOnly type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                loading={addS.pending}
                disabled={
                  f.name.trim().length < 2 ||
                  check === 'checking' ||
                  check === 'not_found' ||
                  (f.bankCode !== '' && !/^\d{10}$/.test(f.accountNumber))
                }
              >
                Add bank account
              </Button>
            </div>
          </form>
        </>
      </Modal>
      {cash.isPending ? (
        <Skeleton lines={4} />
      ) : cash.isError ? (
        <Alert tone="danger">{cash.error.message}</Alert>
      ) : accounts.length === 0 ? (
        <EmptyState title="No cash or bank accounts">Add a bank account to start.</EmptyState>
      ) : (
        <>
          <div className="stats">
            <Stat
              label="Total in the books"
              icon="landmark"
              value={<Money kobo={cash.data.total} />}
              hint={`${accounts.length} account${accounts.length === 1 ? '' : 's'}`}
            />
            <Stat
              label="Bank"
              icon="building-2"
              chip="blue"
              value={accounts.filter((a) => a.kind === 'bank').length}
              hint="Bank accounts"
            />
            <Stat
              label="Cash"
              icon="coins"
              chip="gold"
              value={accounts.filter((a) => a.kind !== 'bank').length}
              hint="Cash accounts"
            />
          </div>
          <div
            className="table-wrap stack"
            tabIndex={0}
            role="region"
            aria-label="Cash and bank accounts"
          >
            <table className="table">
              <caption className="visually-hidden">Cash and bank accounts</caption>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Type</th>
                  <th>To check</th>
                  <th className="num-col">Balance</th>
                  <th>
                    <span className="visually-hidden">Book</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => {
                  const b = bankOf(a.accountId);
                  return (
                    <tr key={a.accountId}>
                      <td>
                        {}
                        <div
                          style={{ minInlineSize: 0, textAlign: 'start', overflowWrap: 'anywhere' }}
                        >
                          {b ? (
                            <>
                              <strong>{b.name}</strong>
                              {b.isDefault ? (
                                <>
                                  {' '}
                                  <Badge tone="neutral">Main</Badge>
                                </>
                              ) : null}
                              {b.bankName || b.accountNumber || (b.verified && b.accountHolder) ? (
                                <div className="muted small">
                                  {[b.bankName, b.accountNumber].filter(Boolean).join(' · ')}
                                  {b.verified && b.accountHolder
                                    ? `${b.bankName || b.accountNumber ? ' · ' : ''}Verified: ${b.accountHolder}`
                                    : ''}
                                </div>
                              ) : null}
                            </>
                          ) : (
                            a.name
                          )}
                        </div>
                      </td>
                      <td>
                        <Badge tone={a.kind === 'bank' ? 'info' : 'warning'}>
                          {a.kind === 'bank' ? 'Bank' : 'Cash'}
                        </Badge>
                      </td>
                      <td>
                        {b ? (
                          b.unmatchedStatementLines + b.unclearedLedgerLines === 0 ? (
                            <Badge tone="success">All matched</Badge>
                          ) : (
                            `${b.unmatchedStatementLines} statement, ${b.unclearedLedgerLines} books`
                          )
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="num-col">
                        <Money kobo={a.balance} />
                      </td>
                      <td>
                        {}
                        <div
                          role="group"
                          style={{
                            display: 'flex',
                            gap: 8,
                            alignItems: 'center',
                            justifyContent: 'flex-end',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {can('reports:report:read') && (
                            <Link
                              className={buttonClass('secondary', true)}
                              href={`/banking/accounts/book/${a.accountId}`}
                            >
                              {a.kind === 'bank' ? 'Bank book' : 'Cash book'}
                            </Link>
                          )}
                          {b && (
                            <Link
                              className={buttonClass('secondary', true)}
                              href={`/banking/accounts/${b.id}`}
                            >
                              Match and reconcile
                            </Link>
                          )}
                          {b && can('accounting:account:edit') && (
                            <Button small variant="ghost" onClick={() => setEditingBank(b)}>
                              Edit
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={3}>Total</th>
                  <th className="num-col" data-testid="total">
                    {formatNaira(cash.data.total)}
                  </th>
                  <th />
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
      {can('accounting:payment:create') && accounts.length >= 2 && (
        <Modal
          open={moving}
          onClose={() => setMoving(false)}
          title="Move money between accounts"
          wide
        >
          <form onSubmit={transfer} noValidate>
            <div className="form-grid">
              <SelectField
                label="From"
                value={t.from}
                onChange={(e) => setT({ ...t, from: e.target.value })}
                required
                error={tried && !t.from ? 'Choose where the money leaves.' : undefined}
              >
                <option value="">Choose…</option>
                {accounts.map((a) => (
                  <option key={a.accountId} value={a.accountId}>
                    {a.name}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="To"
                value={t.to}
                onChange={(e) => setT({ ...t, to: e.target.value })}
                required
                error={
                  tried && (!t.to || sameAccount)
                    ? sameAccount
                      ? 'Choose a different account.'
                      : 'Choose where it goes.'
                    : undefined
                }
              >
                <option value="">Choose…</option>
                {accounts.map((a) => (
                  <option key={a.accountId} value={a.accountId}>
                    {a.name}
                  </option>
                ))}
              </SelectField>
              <TextField
                label="Amount (₦)"
                inputMode="decimal"
                value={t.amount}
                onChange={(e) => setT({ ...t, amount: e.target.value })}
                required
                error={
                  tried && (kobo === null || kobo <= 0n)
                    ? 'Enter an amount, for example 50,000.00.'
                    : undefined
                }
              />
              <TextField
                label="Date"
                type="date"
                value={t.date}
                onChange={(e) => setT({ ...t, date: e.target.value })}
                required
              />
              <TextField
                label="Reference"
                value={t.reference}
                onChange={(e) => setT({ ...t, reference: e.target.value })}
              />
            </div>
            <div className="modal-actions">
              <Button allowReadOnly type="button" variant="ghost" onClick={() => setMoving(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={trS.pending}>
                Move money
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {transfers.data && transfers.data.transfers.length > 0 && (
        <Card title="Recent transfers">
          <ul className="list">
            {transfers.data.transfers.map((x) => (
              <li key={x.id}>
                <span>
                  {x.number} · {showDate(x.date)} · {x.from.name} to {x.to.name}
                </span>
                <Money kobo={x.amount} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
