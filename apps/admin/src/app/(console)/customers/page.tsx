'use client';
import { PAGE_SIZE, Pager } from '@/components/console';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, download, get, qs } from '@/lib/api';

interface CustomerRow {
  id: string;
  tenantId: string;
  companyName: string;
  name: string;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  creditLimitKobo: string | null;
  isActive: boolean;
  invoiceCount: number;
  totalInvoicedKobo: string;
  outstandingKobo: string;
}

export default function AdminCustomersPage() {
  const toast = useToast();
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState<number>();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (qSearch?: string, qStatus?: string, off = 0) => {
    setError(null);
    setLoading(true);
    try {
      const res = await get<{ customers: CustomerRow[]; total: number }>(
        `/admin/customers${qs({ search: qSearch?.trim(), status: qStatus, limit: PAGE_SIZE, offset: off })}`,
      );
      setCustomers(res.customers);
      setTotal(res.total);
      setOffset(off);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load customers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load('', '');
  }, [load]);

  function onFilter(e: FormEvent) {
    e.preventDefault();
    void load(search, status);
  }

  async function handleExport() {
    setExporting(true);
    try {
      await download(
        `/admin/customers/export.csv${qs({ search: search.trim(), status })}`,
        'customers.csv',
      );
      toast('Exported cross-tenant customer directory', 'success');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHead
        title="Cross-Tenant Customers"
        sub="Read-only view of business customers across tenants with invoice totals and CSV export."
        actions={
          <Button variant="secondary" loading={exporting} onClick={() => void handleExport()}>
            Export CSV
          </Button>
        }
      />

      <form className="toolbar filter-panel" onSubmit={onFilter}>
        <TextField
          label="Search name, email, or company"
          grow
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search…"
        />
        <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </SelectField>
        <Button type="submit">Apply filters</Button>
      </form>

      {error && <Alert tone="danger">{error}</Alert>}
      {loading && (
        <Card>
          <Skeleton lines={6} />
        </Card>
      )}

      {!loading && customers.length === 0 && (
        <Card>
          <EmptyState icon="users" title="No customers found">
            Try adjusting the search or status filter.
          </EmptyState>
        </Card>
      )}

      {!loading && customers.length > 0 && (
        <Card>
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Tenant Company</th>
                  <th>Contact</th>
                  <th className="num">Invoices</th>
                  <th className="num">Total Invoiced</th>
                  <th className="num">Outstanding</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.name}</strong>
                      {c.contactPerson && <div className="small muted">{c.contactPerson}</div>}
                    </td>
                    <td>{c.companyName}</td>
                    <td>
                      <div>{c.email ?? '—'}</div>
                      <div className="small muted">{c.phone ?? ''}</div>
                    </td>
                    <td className="num">{c.invoiceCount}</td>
                    <td className="num num-col">{formatNaira(c.totalInvoicedKobo)}</td>
                    <td className="num num-col">{formatNaira(c.outstandingKobo)}</td>
                    <td>
                      <Badge tone={c.isActive ? 'success' : 'neutral'}>
                        {c.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            total={total}
            offset={offset}
            onChange={(o) => void load(search, status, o)}
            noun="customers"
          />
        </Card>
      )}
    </>
  );
}
