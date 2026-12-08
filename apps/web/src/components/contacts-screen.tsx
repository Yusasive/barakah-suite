'use client';
import { ExportCsv } from '@/components/list-export';
import {
  Alert,
  Button,
  EmptyState,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { PartyCell } from './list-kit';
import { api } from '@/lib/api';
import { ContactModal } from './contact-modal';
import { ContactsImport } from './contacts-import';
import { ImportCsv } from './csv-import';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Contact } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

export function ContactsScreen({ kind }: { kind: 'customer' | 'supplier' }) {
  const noun = kind === 'customer' ? 'customer' : 'supplier';
  const Noun = kind === 'customer' ? 'Customer' : 'Supplier';
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<Contact | null>(null);
  const [inactive, setInactive] = useState(false);
  const [category, setCategory] = useState('');
  const cats = useApi<{ categories: string[] }>('/accounting/contact-categories', { kind });
  const q = useApi<{ contacts: Contact[] }>('/accounting/contacts', {
    search,
    kind,
    category,
    active: inactive ? 'false' : 'true',
    limit: 100,
  });
  const s = useSubmit();
  const edit = can('accounting:contact:edit');

  return (
    <>
      <PageHead
        title={`${Noun}s`}
        sub={
          kind === 'customer'
            ? 'People and businesses you sell to.'
            : 'People and businesses you buy from.'
        }
        actions={
          <div className="actions">
            <ExportCsv
              preset={kind === 'customer' ? 'customers' : 'suppliers'}
              query={{ search, kind, category, active: inactive ? 'false' : 'true' }}
            />
            {can('accounting:contact:create') && (
              <>
                <Button variant="secondary" onClick={() => setImporting(true)}>
                  Import from a file
                </Button>
                {kind === 'supplier' && (
                  <ImportCsv kind="supplierBanks" label="Import bank details" />
                )}
                <Button onClick={() => setAdding(true)}>Add {noun}</Button>
              </>
            )}
          </div>
        }
      />
      <ContactModal kind={kind} open={adding} onClose={() => setAdding(false)} />
      <ContactsImport kind={kind} open={importing} onClose={() => setImporting(false)} />
      <ContactModal
        kind={kind}
        contact={editing ?? undefined}
        open={editing !== null}
        onClose={() => setEditing(null)}
      />
      <div className="toolbar">
        <TextField
          grow
          label="Search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Name, phone or email"
        />
        {(cats.data?.categories.length ?? 0) > 0 && (
          <SelectField
            label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All</option>
            {cats.data?.categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </SelectField>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={inactive}
            onChange={(e) => setInactive(e.target.checked)}
          />{' '}
          Show deactivated
        </label>
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.contacts.length === 0 ? (
        <EmptyState
          icon="users"
          title={
            search ? `No ${noun}s match` : inactive ? `No deactivated ${noun}s` : `No ${noun}s yet`
          }
        >
          {search
            ? 'Try another name or number.'
            : kind === 'customer'
              ? 'Add the people you sell to so you can invoice them.'
              : 'Add the people you buy from so you can record their bills.'}
        </EmptyState>
      ) : (
        <div className="table-wrap stack" tabIndex={0} role="region" aria-label={`${Noun}s`}>
          <table className="table">
            <caption className="visually-hidden">{`${Noun}s`}</caption>
            <thead>
              <tr>
                <th>Name</th>
                <th>Category</th>
                <th>Phone</th>
                <th>Email</th>
                <th>Terms</th>
                <th className="num-col">{kind === 'customer' ? 'Owes you' : 'You owe'}</th>
                <th className="num-col">
                  {kind === 'customer' ? 'Unused credit (overpaid)' : 'Prepaid to them'}
                </th>
                {edit && (
                  <th>
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {q.data.contacts.map((c) => (
                <tr key={c.id}>
                  <td>
                    {kind === 'customer' ? (
                      <Link className="link" href={`/accounting/customers/${c.id}`}>
                        <PartyCell name={c.name} id={`contact-${c.id}`} />
                      </Link>
                    ) : (
                      <Link className="link" href={`/accounting/suppliers/${c.id}`}>
                        <PartyCell name={c.name} id={`contact-${c.id}`} />
                      </Link>
                    )}
                  </td>
                  <td>{c.category ?? '—'}</td>
                  <td>{c.phone ?? '—'}</td>
                  <td>{c.email ?? '—'}</td>
                  <td>{c.paymentTermsDays} days</td>
                  <td className="num-col">
                    <Money kobo={(kind === 'customer' ? c.receivable : c.payable) ?? '0'} />
                  </td>
                  <td className="num-col">
                    <Money kobo={(kind === 'customer' ? c.unusedCredit : c.prepaid) ?? '0'} />
                  </td>
                  {edit && (
                    <td className="row-actions">
                      <Button
                        small
                        variant="secondary"
                        aria-describedby={`contact-${c.id}`}
                        onClick={() => setEditing(c)}
                      >
                        Edit
                      </Button>
                      <Button
                        small
                        variant="ghost"
                        loading={s.pending}
                        aria-describedby={`contact-${c.id}`}
                        onClick={() =>
                          void s.run(async () => {
                            await api(`/accounting/contacts/${c.id}`, {
                              method: 'PATCH',
                              body: { isActive: !c.isActive },
                            });
                            await qc.invalidateQueries();
                            toast(
                              `${c.name} ${c.isActive ? 'was deactivated' : 'is active again'}`,
                            );
                          })
                        }
                      >
                        {c.isActive ? 'Deactivate' : 'Reactivate'}
                      </Button>
                    </td>
                  )}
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
