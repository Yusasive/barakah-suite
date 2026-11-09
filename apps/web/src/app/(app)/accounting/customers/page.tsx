'use client';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Money,
  PageHead,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export default function CustomersPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ name: '', email: '', phone: '', address: '' });
  const [matches, setMatches] = useState<string[]>([]);
  const q = useApi<{ contacts: Contact[] }>('/accounting/contacts', {
    search,
    kind: 'customer',
    limit: 100,
  });
  const s = useSubmit();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  const create = (force: boolean) => (e?: FormEvent) => {
    e?.preventDefault();
    void s.run(async () => {
      try {
        await api('/accounting/contacts', {
          method: 'POST',
          body: {
            name: f.name.trim(),
            ...(f.email.trim() ? { email: f.email.trim() } : {}),
            ...(f.phone.trim() ? { phone: f.phone.trim() } : {}),
            ...(f.address.trim() ? { address: f.address.trim() } : {}),
            ...(force ? { force: true } : {}),
          },
        });
      } catch (err) {
        // A similar customer already exists: show who, and let the person choose (design: duplicate warning, ACC-024).
        if (err instanceof ApiError && err.code === 'DUPLICATE_CONTACT')
          return setMatches(err.errors.map((x) => x.message.replace(/\s*\([0-9a-f-]{36}\)$/, '')));
        throw err;
      }
      setMatches([]);
      setF({ name: '', email: '', phone: '', address: '' });
      setAdding(false);
      await qc.invalidateQueries();
      toast('Customer added');
    });
  };

  return (
    <>
      <PageHead
        title="Customers"
        sub="People and businesses you sell to."
        actions={
          can('accounting:contact:create') && (
            <Button onClick={() => setAdding((a) => !a)}>
              {adding ? 'Close' : 'Add customer'}
            </Button>
          )
        }
      />
      {adding && (
        <Card title="New customer">
          {s.message && <Alert tone="danger">{s.message}</Alert>}
          {matches.length > 0 && (
            <Alert tone="warning">
              A similar customer already exists: <strong>{matches.join(', ')}</strong>. Check before
              adding another.
              <div style={{ marginBlockStart: 8 }}>
                <Button variant="secondary" small onClick={create(true)}>
                  Add anyway
                </Button>
              </div>
            </Alert>
          )}
          <form onSubmit={create(false)} noValidate>
            <div className="form-grid">
              <TextField
                label="Name"
                value={f.name}
                onChange={set('name')}
                required
                autoComplete="off"
              />
              <TextField label="Email" type="email" value={f.email} onChange={set('email')} />
              <TextField
                label="Phone"
                type="tel"
                value={f.phone}
                onChange={set('phone')}
                hint="Any format: +234 803… and 0803… are the same number."
              />
              <TextField label="Address" value={f.address} onChange={set('address')} />
            </div>
            <Button type="submit" loading={s.pending} disabled={f.name.trim().length < 2}>
              Add customer
            </Button>
          </form>
        </Card>
      )}
      <div className="toolbar">
        <TextField
          grow
          label="Search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Name, phone or email"
        />
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.contacts.length === 0 ? (
        <EmptyState icon="users" title={search ? 'No customers match' : 'No customers yet'}>
          {search
            ? 'Try another name or number.'
            : 'Add the people you sell to so you can invoice them.'}
        </EmptyState>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Customers">
          <table className="table">
            <caption className="visually-hidden">Customers</caption>
            <thead>
              <tr>
                <th>Name</th>
                <th>Phone</th>
                <th>Email</th>
                <th>Terms</th>
              </tr>
            </thead>
            <tbody>
              {q.data.contacts.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>{c.phone ?? '—'}</td>
                  <td>{c.email ?? '—'}</td>
                  <td>{c.paymentTermsDays} days</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <span hidden>
        <Money kobo="0" />
      </span>
    </>
  );
}
