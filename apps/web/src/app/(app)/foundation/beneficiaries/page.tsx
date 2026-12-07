'use client';

import { BENEFICIARY_CATEGORIES } from '@barakah/contracts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
} from '@barakah/ui';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { BeneficiaryModal } from '@/components/foundation/forms';
import { SearchBox } from '@/components/list-kit';
import {
  categoryLabel,
  categoryShort,
  downloadCsv,
  isAsnaf,
  koboToPlain,
  showDate,
  type BeneficiaryRow,
} from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

export default function BeneficiariesPage() {
  const { can } = useSession();
  const q = useApi<{ beneficiaries: BeneficiaryRow[] }>('/foundation/beneficiaries');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('active');
  const [open, setOpen] = useState(false);

  const all = q.data?.beneficiaries ?? [];
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return all.filter(
      (b) =>
        (!category || b.category === category) &&
        (!status || b.status === status) &&
        (!s || [b.name, b.phone ?? '', b.address ?? ''].some((v) => v.toLowerCase().includes(s))),
    );
  }, [all, search, category, status]);

  const active = all.filter((b) => b.status === 'active');
  const people = active.reduce((s, b) => s + (b.household_size ?? 1), 0);
  const received = all.reduce((s, b) => s + BigInt(b.received_kobo), 0n);

  return (
    <>
      <PageHead
        title="Beneficiaries"
        sub="The people, households and groups you support, with their Zakah category and everything they have received."
        actions={
          can('islamic:disbursement:create') && (
            <Button onClick={() => setOpen(true)}>
              <Icon name="plus" size="sm" /> Register beneficiary
            </Button>
          )
        }
      />
      <div className="stats">
        <Stat
          label="Active beneficiaries"
          icon="heart-handshake"
          value={q.data ? active.length : '…'}
        />
        <Stat
          label="People in their households"
          icon="users"
          value={q.data ? people : '…'}
          hint="Counts one where household size is not recorded"
        />
        <Stat
          label="Support given"
          icon="hand-coins"
          chip="gold"
          value={q.data ? <Money kobo={received} /> : '…'}
          hint="Paid disbursements and Waqf distributions, all time"
        />
      </div>
      <Card>
        <div className="toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder="Name, phone or address" />
          <SelectField
            label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All categories</option>
            {BENEFICIARY_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {categoryShort(c)}
              </option>
            ))}
          </SelectField>
          <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="">All</option>
          </SelectField>
          <div className="toolbar-end">
            <Button
              allowReadOnly
              variant="secondary"
              disabled={!rows.length}
              onClick={() =>
                downloadCsv(
                  'beneficiaries',
                  [
                    'Name',
                    'Category',
                    'Zakah eligible',
                    'Household size',
                    'Phone',
                    'Address',
                    'Status',
                    'Received (NGN)',
                    'Last support',
                  ],
                  rows.map((b) => [
                    b.name,
                    categoryLabel(b.category),
                    isAsnaf(b.category) ? 'Yes' : 'No',
                    b.household_size ?? '',
                    b.phone ?? '',
                    b.address ?? '',
                    b.status,
                    koboToPlain(b.received_kobo),
                    b.last_support_date ?? '',
                  ]),
                )
              }
            >
              <Icon name="download" size="sm" /> Export CSV
            </Button>
          </div>
        </div>
        {q.isLoading && <Skeleton />}
        {q.data && rows.length === 0 && (
          <EmptyState
            icon="heart-handshake"
            title={all.length ? 'No beneficiary matches' : 'No beneficiaries yet'}
          >
            {all.length
              ? 'Try another name, category or status.'
              : 'Register the people and households you support. Their category decides which funds can pay them.'}
          </EmptyState>
        )}
        {rows.length > 0 && (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Beneficiary</th>
                  <th>Category</th>
                  <th className="num-col">Household</th>
                  <th className="num-col">Received</th>
                  <th>Last support</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <Link href={`/foundation/beneficiaries/${b.id}`}>
                        <strong>{b.name}</strong>
                      </Link>
                      {b.phone && <div className="small muted">{b.phone}</div>}
                    </td>
                    <td>
                      <div>{categoryShort(b.category)}</div>
                      {!isAsnaf(b.category) && (
                        <div className="small muted">Not eligible for Zakah</div>
                      )}
                    </td>
                    <td className="num num-col">{b.household_size ?? '—'}</td>
                    <td className="num num-col">
                      <Money kobo={b.received_kobo} />
                    </td>
                    <td>{showDate(b.last_support_date)}</td>
                    <td>
                      <Badge tone={b.status === 'active' ? 'success' : 'neutral'}>
                        {b.status === 'active' ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <BeneficiaryModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
