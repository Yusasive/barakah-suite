'use client';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Icon,
  Money,
  PageHead,
  SelectField,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { useState } from 'react';
import { apiFile, saveFile } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

export default function CrmReportsPage() {
  const { can } = useSession();
  const toast = useToast();
  const s = useSubmit();

  const [by, setBy] = useState<'owner' | 'source'>('source');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const [staffOwner, setStaffOwner] = useState('');
  const [staffFrom, setStaffFrom] = useState('');
  const [staffTo, setStaffTo] = useState('');

  const membersQ = useApi<{ members: Array<{ userId: string; name: string }> }>(
    '/org/users',
    undefined,
    { enabled: can('org:user:read') },
  );

  const staffQ = useApi<{
    rows: Array<{
      ownerId: string | null;
      name: string;
      totalLeads: number;
      openLeads: number;
      wonLeads: number;
      lostLeads: number;
      convertedCustomers: number;
      wonValue: string;
      invoicedIncome: string;
      collectedIncome: string;
      winRateBps: number | null;
    }>;
    totals: {
      totalLeads: number;
      wonLeads: number;
      convertedCustomers: number;
      wonValue: string;
      invoicedIncome: string;
      collectedIncome: string;
    };
  }>('/crm/reports/staff', {
    ownerId: staffOwner || undefined,
    from: staffFrom || undefined,
    to: staffTo || undefined,
  });

  const pipeQ = useApi<{
    stages: Array<{ stage: string; count: number; value: string; weightedValue: string }>;
    totalValue: string;
    totalWeightedValue: string;
  }>('/crm/reports/pipeline');

  const convQ = useApi<{
    rows: Array<{
      label: string;
      total: number;
      won: number;
      lost: number;
      open: number;
      wonValue: string;
      winRateBps: number | null;
    }>;
  }>('/crm/reports/conversion', {
    by,
    from: from || undefined,
    to: to || undefined,
  });

  const download = (format: 'xlsx' | 'pdf') =>
    void s.run(async () => {
      const f = await apiFile('/crm/reports/conversion', {
        query: { by, from: from || undefined, to: to || undefined, format },
      });
      saveFile(f.blob, f.fileName);
      toast(`Downloaded ${format.toUpperCase()}`);
    });

  const downloadStaff = (format: 'xlsx' | 'pdf') =>
    void s.run(async () => {
      const f = await apiFile('/crm/reports/staff', {
        query: {
          ownerId: staffOwner || undefined,
          from: staffFrom || undefined,
          to: staffTo || undefined,
          format,
        },
      });
      saveFile(f.blob, f.fileName);
      toast(`Downloaded ${format.toUpperCase()}`);
    });

  return (
    <>
      <PageHead
        title="CRM reports"
        sub="Pipeline value by stage (gross and stage-weighted) and conversion rates by owner or lead source."
      />

      <div className="stats">
        <Stat
          icon="trending-up"
          label="Active pipeline"
          value={<Money kobo={pipeQ.data?.totalValue ?? '0'} />}
        />
        <Stat
          icon="trending-up"
          label="Weighted pipeline"
          value={<Money kobo={pipeQ.data?.totalWeightedValue ?? '0'} />}
        />
      </div>

      <Card>
        <div className="card-head">
          <div>
            <h2>Sales rep performance</h2>
            <p className="muted small">
              Leads handled, customers converted, and invoiced &amp; collected income by sales rep.
            </p>
          </div>
        </div>
        <div className="toolbar">
          {(membersQ.data?.members.length ?? 0) > 0 && (
            <SelectField
              label="Sales rep"
              value={staffOwner}
              onChange={(e) => setStaffOwner(e.target.value)}
            >
              <option value="">All staff</option>
              {membersQ.data!.members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </SelectField>
          )}
          <TextField
            label="From"
            type="date"
            value={staffFrom}
            onChange={(e) => setStaffFrom(e.target.value)}
          />
          <TextField
            label="To"
            type="date"
            value={staffTo}
            onChange={(e) => setStaffTo(e.target.value)}
          />
          {can('crm:lead:export') && (
            <div className="toolbar-end actions">
              <Button
                allowReadOnly
                variant="secondary"
                loading={s.pending}
                onClick={() => downloadStaff('xlsx')}
              >
                <Icon name="download" size="sm" /> Excel
              </Button>
              <Button
                allowReadOnly
                variant="secondary"
                loading={s.pending}
                onClick={() => downloadStaff('pdf')}
              >
                <Icon name="download" size="sm" /> PDF
              </Button>
            </div>
          )}
        </div>

        {staffQ.data && (
          <div className="stats">
            <Stat icon="user-check" label="Leads" value={String(staffQ.data.totals.totalLeads)} />
            <Stat
              icon="circle-check"
              label="Converted customers"
              value={String(staffQ.data.totals.convertedCustomers)}
            />
            <Stat
              icon="trending-up"
              label="Invoiced income"
              value={<Money kobo={staffQ.data.totals.invoicedIncome} />}
            />
            <Stat
              icon="trending-up"
              label="Collected income"
              value={<Money kobo={staffQ.data.totals.collectedIncome} />}
            />
          </div>
        )}

        {staffQ.isPending ? (
          <Skeleton lines={4} />
        ) : staffQ.isError ? (
          <Alert tone="danger">{staffQ.error.message}</Alert>
        ) : staffQ.data.rows.length === 0 ? (
          <EmptyState icon="users" title="No sales rep activity in this period">
            Assign leads to staff members and convert won deals into customers to track sales rep
            income here.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Sales rep</th>
                  <th className="num-col">Leads</th>
                  <th className="num-col">Won</th>
                  <th className="num-col">Converted customers</th>
                  <th className="num-col">Won deal value</th>
                  <th className="num-col">Invoiced income</th>
                  <th className="num-col">Collected</th>
                  <th className="num-col">Win rate</th>
                </tr>
              </thead>
              <tbody>
                {staffQ.data.rows.map((r) => (
                  <tr key={r.ownerId ?? 'unassigned'}>
                    <td>
                      <strong>{r.name}</strong>
                    </td>
                    <td className="num-col">{r.totalLeads}</td>
                    <td className="num-col">{r.wonLeads}</td>
                    <td className="num-col">{r.convertedCustomers}</td>
                    <td className="num-col">
                      <Money kobo={r.wonValue} />
                    </td>
                    <td className="num-col">
                      <strong>
                        <Money kobo={r.invoicedIncome} />
                      </strong>
                    </td>
                    <td className="num-col">
                      <Money kobo={r.collectedIncome} />
                    </td>
                    <td className="num-col">
                      {r.winRateBps === null ? '—' : `${(r.winRateBps / 100).toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <h2>Sales pipeline by stage</h2>
        </div>
        {pipeQ.isPending ? (
          <Skeleton lines={5} />
        ) : pipeQ.isError ? (
          <Alert tone="danger">{pipeQ.error.message}</Alert>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Stage</th>
                  <th className="num-col">Leads</th>
                  <th className="num-col">Expected value</th>
                  <th className="num-col">Weighted value</th>
                </tr>
              </thead>
              <tbody>
                {pipeQ.data.stages.map((st) => (
                  <tr key={st.stage}>
                    <td style={{ textTransform: 'capitalize' }}>
                      <strong>{st.stage}</strong>
                    </td>
                    <td className="num-col">{st.count}</td>
                    <td className="num-col">
                      <Money kobo={st.value} />
                    </td>
                    <td className="num-col">
                      <Money kobo={st.weightedValue} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <h2>Conversion report</h2>
        </div>
        <div className="toolbar">
          <SelectField
            label="Group by"
            value={by}
            onChange={(e) => setBy(e.target.value as 'owner' | 'source')}
          >
            <option value="source">Lead source</option>
            <option value="owner">Owner</option>
          </SelectField>
          <TextField
            label="From"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          {can('crm:lead:export') && (
            <div className="toolbar-end actions">
              <Button
                allowReadOnly
                variant="secondary"
                loading={s.pending}
                onClick={() => download('xlsx')}
              >
                <Icon name="download" size="sm" /> Excel
              </Button>
              <Button
                allowReadOnly
                variant="secondary"
                loading={s.pending}
                onClick={() => download('pdf')}
              >
                <Icon name="download" size="sm" /> PDF
              </Button>
            </div>
          )}
        </div>

        {convQ.isPending ? (
          <Skeleton lines={4} />
        ) : convQ.isError ? (
          <Alert tone="danger">{convQ.error.message}</Alert>
        ) : convQ.data.rows.length === 0 ? (
          <EmptyState icon="trending-up" title="No leads in this date range" />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>{by === 'owner' ? 'Owner' : 'Source'}</th>
                  <th className="num-col">Total</th>
                  <th className="num-col">Won</th>
                  <th className="num-col">Lost</th>
                  <th className="num-col">Open</th>
                  <th className="num-col">Won value</th>
                  <th className="num-col">Win rate</th>
                </tr>
              </thead>
              <tbody>
                {convQ.data.rows.map((r) => (
                  <tr key={r.label}>
                    <td>
                      <strong>{r.label}</strong>
                    </td>
                    <td className="num-col">{r.total}</td>
                    <td className="num-col">{r.won}</td>
                    <td className="num-col">{r.lost}</td>
                    <td className="num-col">{r.open}</td>
                    <td className="num-col">
                      <Money kobo={r.wonValue} />
                    </td>
                    <td className="num-col">
                      {r.winRateBps === null ? '—' : `${(r.winRateBps / 100).toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
