'use client';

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
import { DonorModal } from '@/components/foundation/forms';
import { SearchBox } from '@/components/list-kit';
import { downloadCsv, koboToPlain, showDate } from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

interface DonorRow {
  id: string;
  donor_type: string;
  name: string;
  email: string | null;
  phone: string | null;
  anonymous: boolean;
  gifts: number;
  total_kobo: string;
  last_gift_date: string | null;
  funds_supported: number;
}

export default function DonorsPage() {
  const { can } = useSession();
  const q = useApi<{ donors: DonorRow[] }>('/foundation/donors');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [open, setOpen] = useState(false);

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data?.donors ?? []).filter(
      (d) =>
        (!type || d.donor_type === type) &&
        (!s || [d.name, d.email ?? '', d.phone ?? ''].some((v) => v.toLowerCase().includes(s))),
    );
  }, [q.data, search, type]);

  const all = q.data?.donors ?? [];
  const totalGiven = all.reduce((sum, d) => sum + BigInt(d.total_kobo), 0n);
  const recurring = all.filter((d) => d.gifts > 1).length;

  return (
    <>
      <PageHead
        title="Donors"
        sub="The people and organisations who give to you, with everything each has given."
        actions={
          can('islamic:donation:create') && (
            <Button onClick={() => setOpen(true)}>
              <Icon name="plus" size="sm" /> Add donor
            </Button>
          )
        }
      />
      <div className="stats">
        <Stat label="Donors" icon="users" value={q.data ? all.length : '…'} />
        <Stat
          label="Given by named donors"
          icon="hand-coins"
          chip="gold"
          value={q.data ? <Money kobo={totalGiven} /> : '…'}
          hint="All time, excluding general or walk-in gifts"
        />
        <Stat
          label="Gave more than once"
          icon="refresh-cw"
          value={q.data ? recurring : '…'}
          hint="Donors with two or more gifts"
        />
      </div>
      <Card>
        <div className="toolbar">
          <SearchBox value={search} onChange={setSearch} placeholder="Name, email or phone" />
          <SelectField label="Type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All donors</option>
            <option value="individual">Individuals</option>
            <option value="organisation">Organisations</option>
          </SelectField>
          <div className="toolbar-end">
            <Button
              allowReadOnly
              variant="secondary"
              disabled={!rows.length}
              onClick={() =>
                downloadCsv(
                  'donors',
                  ['Name', 'Type', 'Email', 'Phone', 'Gifts', 'Total given (NGN)', 'Last gift'],
                  rows.map((d) => [
                    d.name,
                    d.donor_type,
                    d.email ?? '',
                    d.phone ?? '',
                    d.gifts,
                    koboToPlain(d.total_kobo),
                    d.last_gift_date ?? '',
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
          <EmptyState icon="users" title={all.length ? 'No donor matches' : 'No donors yet'}>
            {all.length
              ? 'Try another name or type.'
              : 'Add the people and organisations who give, so every gift is linked to them.'}
          </EmptyState>
        )}
        {rows.length > 0 && (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Donor</th>
                  <th>Contact</th>
                  <th className="num-col">Gifts</th>
                  <th className="num-col">Total given</th>
                  <th>Last gift</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <Link href={`/foundation/donors/${d.id}`}>
                        <strong>{d.name}</strong>
                      </Link>
                      <div className="small muted">
                        {d.donor_type === 'organisation' ? 'Organisation' : 'Individual'}
                        {d.anonymous && (
                          <>
                            {' '}
                            <Badge tone="info">Anonymous</Badge>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="small">
                      <div>{d.email ?? '—'}</div>
                      <div className="muted">{d.phone ?? ''}</div>
                    </td>
                    <td className="num num-col">{d.gifts}</td>
                    <td className="num num-col">
                      <Money kobo={d.total_kobo} />
                    </td>
                    <td>{showDate(d.last_gift_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <DonorModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
