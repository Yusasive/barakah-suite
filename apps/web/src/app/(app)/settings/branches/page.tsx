'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { BankAccount, Branch } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

interface Draft {
  code: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  bankAccountId: string;
  invoicePrefix: string;
}
const empty: Draft = {
  code: '',
  name: '',
  address: '',
  phone: '',
  email: '',
  bankAccountId: '',
  invoicePrefix: '',
};

/**
 * Branches that run on their own: each has its own address and phone on its documents, its own bank account for customers to
 * pay into, and (if wanted) its own invoice numbers. People can be limited to their branch from Users.
 */
export default function BranchesPage() {
  const { state, can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const multiBranch = Boolean(state.status === 'ready' && state.access?.plan.features.multi_branch);
  const q = useApi<{ branches: Branch[] }>('/org/branches', undefined, {
    enabled: can('org:branch:read'),
  });
  const banks = useApi<{ bankAccounts: BankAccount[] }>('/accounting/bank-accounts', undefined, {
    enabled: can('accounting:bank_reconciliation:read'),
  });
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);
  const [f, setF] = useState<Draft>(empty);
  const s = useSubmit();
  const act = useSubmit();

  if (!can('org:branch:read'))
    return <Alert tone="warning">You do not have permission to see branches.</Alert>;

  const open = (b: Branch | 'new') => {
    s.clear();
    setEditing(b);
    setF(
      b === 'new'
        ? empty
        : {
            code: b.code,
            name: b.name,
            address: b.address ?? '',
            phone: b.phone ?? '',
            email: b.email ?? '',
            bankAccountId: b.bankAccountId ?? '',
            invoicePrefix: b.invoicePrefix ?? '',
          },
    );
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    void s.run(async () => {
      const details = {
        address: f.address.trim() || null,
        phone: f.phone.trim() || null,
        email: f.email.trim() || null,
        bankAccountId: f.bankAccountId || null,
        invoicePrefix: f.invoicePrefix.trim().toUpperCase() || null,
      };
      if (editing === 'new')
        await api('/org/branches', {
          method: 'POST',
          body: { code: f.code.trim().toUpperCase(), name: f.name.trim(), ...details },
        });
      else
        await api(`/org/branches/${editing.id}`, {
          method: 'PATCH',
          body: { name: f.name.trim(), ...details },
        });
      await qc.invalidateQueries();
      toast(editing === 'new' ? 'Branch added' : 'Branch saved');
      setEditing(null);
    });
  };
  const toggle = (b: Branch) =>
    void act.run(async () => {
      await api(`/org/branches/${b.id}`, { method: 'PATCH', body: { isActive: !b.isActive } });
      await qc.invalidateQueries();
      toast(b.isActive ? `${b.name} closed` : `${b.name} reopened`);
    });
  const set = (k: keyof Draft) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  return (
    <>
      <PageHead
        title="Branches"
        sub="Each branch can print its own address, take payment into its own bank account, and number its own invoices."
        actions={
          can('org:branch:create') &&
          multiBranch && (
            <Button onClick={() => open('new')}>
              <Icon name="plus" size="sm" /> Add branch
            </Button>
          )
        }
      />
      {!multiBranch && (
        <Alert tone="info">
          Multiple branches and branch switching are available on <strong>Enterprise</strong> plans
          only.{' '}
          {can('billing:subscription:read') && (
            <Link href="/billing" className="link">
              Upgrade to Enterprise
            </Link>
          )}
        </Alert>
      )}
      {act.message && <Alert tone="danger">{act.message}</Alert>}
      {q.isPending ? (
        <Skeleton lines={4} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.branches.length === 0 ? (
        <EmptyState title="No branches yet">Add your first branch to get started.</EmptyState>
      ) : (
        <Card>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Address and phone</th>
                  <th>Paid into</th>
                  <th>Invoice numbers</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {q.data.branches.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <strong>{b.name}</strong> <span className="muted small mono">{b.code}</span>{' '}
                      {b.isDefault && <Badge tone="info">Head office</Badge>}
                      {!b.isActive && <Badge tone="neutral">Closed</Badge>}
                    </td>
                    <td className="small">
                      {b.address || b.phone ? (
                        [b.address, b.phone].filter(Boolean).join(' · ')
                      ) : (
                        <span className="muted">The company’s</span>
                      )}
                    </td>
                    <td className="small">
                      {b.bankAccountName ?? <span className="muted">Main bank account</span>}
                    </td>
                    <td className="small mono">
                      {b.invoicePrefix ? (
                        `${b.invoicePrefix}-00001`
                      ) : (
                        <span className="muted">INV-00001 (shared)</span>
                      )}
                    </td>
                    <td className="num-col">
                      {can('org:branch:edit') && (
                        <div className="actions">
                          <Button small variant="ghost" onClick={() => open(b)}>
                            Edit
                          </Button>
                          {!b.isDefault && (
                            <Button small variant="ghost" onClick={() => toggle(b)}>
                              {b.isActive ? 'Close' : 'Reopen'}
                            </Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            Invoices, receipts and waybills raised for a branch print that branch’s details. To keep
            a person to one branch, set their branches in Users.
          </p>
        </Card>
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add branch' : 'Edit branch'}
        wide
        error={s.message}
      >
        <form onSubmit={save}>
          {s.message && <Alert tone="danger">{s.message}</Alert>}
          <div className="form-grid">
            {editing === 'new' && (
              <TextField
                label="Code"
                value={f.code}
                onChange={set('code')}
                required
                maxLength={12}
                hint="2 to 12 letters or numbers, e.g. IKJ."
              />
            )}
            <TextField label="Name" value={f.name} onChange={set('name')} required />
            <div className="full">
              <TextField
                label="Address"
                value={f.address}
                onChange={set('address')}
                hint="Printed on this branch’s documents. Blank uses the company’s address."
              />
            </div>
            <TextField label="Phone" value={f.phone} onChange={set('phone')} />
            <TextField label="Email" type="email" value={f.email} onChange={set('email')} />
            {can('accounting:bank_reconciliation:read') && (
              <SelectField
                label="Customers pay into"
                value={f.bankAccountId}
                onChange={set('bankAccountId')}
                hint="Shown as the payment details on this branch’s invoices."
              >
                <option value="">The main bank account</option>
                {(banks.data?.bankAccounts ?? [])
                  .filter((a) => a.isActive)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </SelectField>
            )}
            <TextField
              label="Own invoice prefix"
              value={f.invoicePrefix}
              onChange={(e) => setF((x) => ({ ...x, invoicePrefix: e.target.value.toUpperCase() }))}
              maxLength={10}
              hint={
                f.invoicePrefix.trim()
                  ? `This branch’s invoices are numbered ${f.invoicePrefix.trim().toUpperCase()}-00001, ${f.invoicePrefix.trim().toUpperCase()}-00002…`
                  : 'Blank: this branch shares the company’s INV- numbers.'
              }
            />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              {editing === 'new' ? 'Add branch' : 'Save branch'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
