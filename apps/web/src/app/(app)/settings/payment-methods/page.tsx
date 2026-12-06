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
import { type FormEvent, useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import type { PaymentMethodOption } from '@/components/payment-method-select';
import { api } from '@/lib/api';
import { METHOD_LABEL } from '@/lib/methods';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

const KINDS = Object.entries(METHOD_LABEL);

/** The ways the business is paid and pays: named as it likes, each working like one built-in kind. */
export default function PaymentMethodsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const edit = can('org:settings:edit');
  const q = useApi<{ methods: PaymentMethodOption[] }>('/accounting/payment-methods', {
    all: 'true',
  });
  const act = useSubmit();
  const [form, setForm] = useState<{
    id: string | null;
    name: string;
    kind: string;
    description: string;
  } | null>(null);
  const [removing, setRemoving] = useState<PaymentMethodOption | null>(null);

  const refresh = () =>
    qc.invalidateQueries({
      predicate: (k) => JSON.stringify(k.queryKey).includes('payment-methods'),
    });

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    void act.run(async () => {
      const body = {
        name: form.name.trim(),
        kind: form.kind,
        description: form.description.trim() || null,
      };
      if (form.id) await api(`/accounting/payment-methods/${form.id}`, { method: 'PATCH', body });
      else await api('/accounting/payment-methods', { method: 'POST', body });
      toast(form.id ? 'Payment method saved' : `${body.name} added`, 'success');
      setForm(null);
      await refresh();
    });
  };
  const change = (m: PaymentMethodOption, body: object, done: string) =>
    void act.run(async () => {
      await api(`/accounting/payment-methods/${m.id}`, { method: 'PATCH', body });
      toast(done, 'success');
      await refresh();
    });

  const methods = q.data?.methods ?? [];
  return (
    <>
      <PageHead
        title="Payment methods"
        sub="The ways customers pay you and you pay suppliers. Rename them to match how you work, add your own, and choose the one forms start with."
        actions={
          edit ? (
            <Button
              onClick={() =>
                setForm({ id: null, name: '', kind: 'bank_transfer', description: '' })
              }
            >
              <Icon name="plus" size="sm" />
              New method
            </Button>
          ) : undefined
        }
      />
      {act.message && !form && !removing && <Alert tone="danger">{act.message}</Alert>}
      <Card>
        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : methods.length === 0 ? (
          <EmptyState icon="wallet" title="No payment methods">
            Add the ways your business is paid.
          </EmptyState>
        ) : (
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Payment methods">
            <table className="table">
              <caption className="visually-hidden">Payment methods</caption>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Works like</th>
                  <th>Default</th>
                  <th>Status</th>
                  <th className="num">Used</th>
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {methods.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <b>{m.name}</b>
                      {m.description && <div className="muted small">{m.description}</div>}
                    </td>
                    <td>{METHOD_LABEL[m.kind] ?? m.kind}</td>
                    <td>
                      {m.isDefault ? (
                        <Badge tone="success">Default</Badge>
                      ) : edit && m.isActive ? (
                        <Button
                          small
                          variant="ghost"
                          onClick={() =>
                            void act.run(async () => {
                              await api(`/accounting/payment-methods/${m.id}/default`, {
                                method: 'POST',
                                body: {},
                              });
                              toast(`${m.name} is now the default`, 'success');
                              await refresh();
                            })
                          }
                        >
                          Make default
                        </Button>
                      ) : null}
                    </td>
                    <td>
                      <Badge tone={m.isActive ? 'success' : 'neutral'}>
                        {m.isActive ? 'On' : 'Off'}
                      </Badge>
                    </td>
                    <td className="num">{m.timesUsed}</td>
                    <td>
                      {edit && (
                        <div className="actions" style={{ justifyContent: 'flex-end' }}>
                          <Button
                            small
                            variant="ghost"
                            onClick={() =>
                              setForm({
                                id: m.id,
                                name: m.name,
                                kind: m.kind,
                                description: m.description ?? '',
                              })
                            }
                          >
                            <Icon name="pencil" size="sm" />
                            Edit
                          </Button>
                          {!m.isDefault && (
                            <Button
                              small
                              variant="ghost"
                              onClick={() =>
                                change(
                                  m,
                                  { isActive: !m.isActive },
                                  m.isActive ? `${m.name} switched off` : `${m.name} switched on`,
                                )
                              }
                            >
                              {m.isActive ? 'Switch off' : 'Switch on'}
                            </Button>
                          )}
                          {!m.isDefault && m.timesUsed === 0 && (
                            <Button small variant="ghost" onClick={() => setRemoving(m)}>
                              <Icon name="trash-2" size="sm" />
                              Delete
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
        )}
        <p className="muted small">
          &ldquo;Works like&rdquo; decides where the money goes in your books: cash to your cash
          account, everything else to the bank account chosen on the payment. A method already used
          on a payment cannot be deleted, so past records keep it; switch it off instead.
        </p>
      </Card>

      <Modal
        open={form !== null}
        onClose={() => setForm(null)}
        title={form?.id ? 'Edit payment method' : 'New payment method'}
      >
        {form && (
          <form onSubmit={save} className="stack">
            {act.message && <Alert tone="danger">{act.message}</Alert>}
            <TextField
              label="Name"
              placeholder="For example, OPay or Moniepoint POS"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              maxLength={60}
              required
            />
            <SelectField
              label="Works like"
              value={form.kind}
              onChange={(e) => setForm({ ...form, kind: e.target.value })}
              hint="Cash goes to your cash account; the rest to a bank account."
            >
              {KINDS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Description (optional)"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              maxLength={200}
            />
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={act.pending} disabled={!form.name.trim()}>
                {form.id ? 'Save' : 'Add method'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={removing !== null}
        title={`Delete "${removing?.name ?? ''}"?`}
        confirmLabel="Delete method"
        pending={act.pending}
        error={act.message}
        onClose={() => setRemoving(null)}
        onConfirm={() =>
          void act.run(async () => {
            await api(`/accounting/payment-methods/${removing!.id}`, { method: 'DELETE' });
            toast('Payment method deleted', 'success');
            setRemoving(null);
            await refresh();
          })
        }
      >
        It has never been used on a payment, so nothing else changes.
      </ConfirmDialog>
    </>
  );
}
