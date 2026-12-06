'use client';
import { ExportCsv } from '@/components/list-export';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  Money,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { TagCodeField, TagScanBox } from '@/components/asset-tag';
import { ImportCsv } from '@/components/csv-import';
import { Pager, SearchBox } from '@/components/list-kit';
import { api, ApiError } from '@/lib/api';
import { ASSET_STATUS_TONE, type AssetCategory, type FixedAsset } from '@/lib/assets-types';
import type { Employee } from '@/lib/hr-types';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { useSubmit } from '@/lib/use-submit';

export default function AssetsRegisterPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [status, setStatus] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [offset, setOffset] = useState(0);
  const PAGE = 25;

  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [tagCode, setTagCode] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(lagosToday());
  const [capitalisationDate, setCapitalisationDate] = useState('');
  const [purchaseCost, setPurchaseCost] = useState('');
  const [residualValue, setResidualValue] = useState('');
  const [usefulLifeMonths, setUsefulLifeMonths] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [branchId, setBranchId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [billId, setBillId] = useState('');
  const [location, setLocation] = useState('');
  const [custodianId, setCustodianId] = useState('');
  const [postCapitalisation, setPostCapitalisation] = useState(true);
  const [notes, setNotes] = useState('');

  const q = useApi<{ assets: FixedAsset[]; more?: boolean }>('/assets', {
    search: term || undefined,
    status: status || undefined,
    categoryId: catFilter || undefined,
    limit: PAGE,
    offset,
  });
  const catsQ = useApi<{ categories: AssetCategory[] }>('/assets/categories');
  const branchesQ = useApi<{ branches: Array<{ id: string; code: string; name: string }> }>(
    '/org/branches',
  );
  const suppliersQ = useApi<{ contacts: Array<{ id: string; name: string }> }>(
    '/accounting/contacts',
    { kind: 'supplier', limit: 200 },
    { enabled: open && can('accounting:contact:read') },
  );
  const billsQ = useApi<{
    bills: Array<{ id: string; number: string | null; contact: { id: string; name: string } }>;
  }>('/accounting/bills', { limit: 100 }, { enabled: open && can('accounting:bill:read') });
  const empsQ = useApi<{ employees: Employee[] }>(
    '/hr/employees',
    { status: 'active', limit: 200 },
    { enabled: can('hr:employee:read') },
  );

  const assets = q.data?.assets ?? [];
  const categories = catsQ.data?.categories ?? [];
  const activeAssets = assets.filter(
    (a) => a.status === 'active' || a.status === 'under_maintenance',
  );
  const totalCost = activeAssets.reduce((sum, a) => sum + BigInt(a.purchaseCost), 0n);
  const totalAccum = activeAssets.reduce((sum, a) => sum + BigInt(a.accumulatedDepreciation), 0n);
  const totalNbv = activeAssets.reduce((sum, a) => sum + BigInt(a.netBookValue), 0n);

  const registerAsset = (e: React.FormEvent) => {
    e.preventDefault();
    const costKobo = parseNairaToKobo(purchaseCost);
    if (!costKobo || costKobo <= 0n) {
      s.fail('Enter a valid purchase cost greater than 0.');
      return;
    }
    const resKobo = residualValue.trim() ? parseNairaToKobo(residualValue) : null;
    const lifeNum = usefulLifeMonths.trim() ? Number(usefulLifeMonths) : undefined;
    void s.run(async () => {
      await api('/assets', {
        method: 'POST',
        body: {
          code: code.trim().toUpperCase(),
          tagCode: tagCode.trim() || null,
          name: name.trim(),
          categoryId,
          purchaseDate,
          capitalisationDate: capitalisationDate || undefined,
          purchaseCost: costKobo.toString(),
          residualValue: resKobo !== null ? resKobo.toString() : undefined,
          usefulLifeMonths: lifeNum && Number.isFinite(lifeNum) ? lifeNum : undefined,
          serialNumber: serialNumber.trim() || null,
          supplierId: supplierId || null,
          billId: billId || null,
          branchId: branchId || null,
          location: location.trim() || null,
          custodianId: custodianId || null,
          postCapitalisation: billId ? false : postCapitalisation,
          notes: notes.trim() || null,
        },
      });
      toast('Fixed asset registered');
      setOpen(false);
      setCode('');
      setTagCode('');
      setName('');
      setCapitalisationDate('');
      setPurchaseCost('');
      setResidualValue('');
      setUsefulLifeMonths('');
      setSerialNumber('');
      setSupplierId('');
      setBillId('');
      setBranchId('');
      setLocation('');
      setNotes('');
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title="Asset register"
        sub="Track equipment, vehicles, furniture and property from capitalisation through monthly depreciation, maintenance, transfers and disposal."
        actions={
          <div className="actions">
            <ExportCsv
              preset="assets"
              query={{
                search: term || undefined,
                status: status || undefined,
                categoryId: catFilter || undefined,
              }}
            />
            <ImportCsv kind="assets" />
            {can('assets:asset:create') && (
              <Button onClick={() => setOpen(true)}>
                <Icon name="plus" size="sm" /> Register asset
              </Button>
            )}
          </div>
        }
      />

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <div className="stats">
        <Stat icon="package" label="Active assets" value={String(activeAssets.length)} />
        <Stat icon="arrow-down-right" label="Total cost" value={<Money kobo={totalCost} />} />
        <Stat icon="coins" label="Accum. depreciation" value={<Money kobo={totalAccum} />} />
        <Stat icon="coins" label="Net book value" value={<Money kobo={totalNbv} />} />
      </div>

      <Card>
        <TagScanBox />
        <div className="toolbar">
          <SearchBox
            value={search}
            onChange={(v) => {
              setSearch(v);
              setOffset(0);
            }}
            placeholder="Tag code, asset code, name or serial..."
          />
          <SelectField
            label="Category"
            value={catFilter}
            onChange={(e) => {
              setCatFilter(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="under_maintenance">Under maintenance</option>
            <option value="disposed">Disposed</option>
            <option value="written_off">Written off</option>
          </SelectField>
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : assets.length === 0 ? (
          <EmptyState icon="building-2" title="No fixed assets yet">
            Register your first asset to start tracking depreciation and net book value.
          </EmptyState>
        ) : (
          <>
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Asset Tag Code</th>
                    <th>Asset</th>
                    <th>Category</th>
                    <th>Purchased</th>
                    <th className="num-col">Cost</th>
                    <th className="num-col">Accum. dep.</th>
                    <th className="num-col">Net book value</th>
                    <th>Custodian / Location</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {assets.map((a) => (
                    <tr key={a.id}>
                      <td className="mono">
                        {a.tagCode ?? <span className="muted">Not tagged</span>}
                      </td>
                      <td>
                        <Link href={`/assets/${a.id}`}>
                          <strong>{a.name}</strong>
                        </Link>
                        <div className="muted mono">{a.code}</div>
                      </td>
                      <td>
                        {a.categoryName}
                        <div className="muted">{a.depreciationMethod.replace('_', ' ')}</div>
                      </td>
                      <td>{showDate(a.purchaseDate)}</td>
                      <td className="num-col">
                        <Money kobo={a.purchaseCost} />
                      </td>
                      <td className="num-col">
                        <Money kobo={a.accumulatedDepreciation} />
                      </td>
                      <td className="num-col">
                        <strong>
                          <Money kobo={a.netBookValue} />
                        </strong>
                      </td>
                      <td>{a.custodianName ?? a.location ?? '—'}</td>
                      <td>
                        <Badge tone={ASSET_STATUS_TONE[a.status] ?? 'neutral'}>
                          {a.status.replace('_', ' ')}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              offset={offset}
              size={PAGE}
              shown={assets.length}
              more={Boolean(q.data?.more)}
              onChange={setOffset}
            />
          </>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Register fixed asset"
        sub="One physical item, one record, one tag: five identical laptops are five assets, each with its own tag code."
        error={s.message}
      >
        <form onSubmit={registerAsset}>
          <div className="form-grid">
            <TextField
              label="Asset code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. FA-001"
              required
            />
            <TextField
              label="Asset name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Delivery Van"
              required
            />
            <TagCodeField
              value={tagCode}
              onChange={setTagCode}
              categoryId={categoryId || undefined}
              error={s.error instanceof ApiError ? s.error.field('tagCode') : undefined}
            />
            <SelectField
              label="Category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              required
            >
              <option value="">Choose category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.usefulLifeMonths}m · {c.depreciationMethod.replace('_', ' ')})
                </option>
              ))}
            </SelectField>
            <TextField
              label="Purchase date"
              type="date"
              value={purchaseDate}
              onChange={(e) => setPurchaseDate(e.target.value)}
              required
            />
            <TextField
              label="Capitalisation date (optional)"
              type="date"
              value={capitalisationDate}
              onChange={(e) => setCapitalisationDate(e.target.value)}
            />
            <TextField
              label="Purchase cost (NGN)"
              value={purchaseCost}
              onChange={(e) => setPurchaseCost(e.target.value)}
              placeholder="1500000.00"
              required
            />
            <TextField
              label="Residual value override (NGN, optional)"
              value={residualValue}
              onChange={(e) => setResidualValue(e.target.value)}
              placeholder="Inherit from category"
            />
            <TextField
              label="Useful life override (months, optional)"
              type="number"
              min="1"
              max="600"
              value={usefulLifeMonths}
              onChange={(e) => setUsefulLifeMonths(e.target.value)}
              placeholder="Inherit from category"
            />
            <TextField
              label="Serial number (optional)"
              value={serialNumber}
              onChange={(e) => setSerialNumber(e.target.value)}
            />
            <SelectField
              label="Branch (optional)"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
            >
              <option value="">Company-wide / Head office</option>
              {(branchesQ.data?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </SelectField>
            <TextField
              label="Location"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. Lagos Head Office"
            />
            <SelectField
              label="Custodian (optional)"
              value={custodianId}
              onChange={(e) => setCustodianId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {(empsQ.data?.employees ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName} ({e.staffNo})
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Supplier (optional)"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">None</option>
              {(suppliersQ.data?.contacts ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Linked purchase bill (optional)"
              value={billId}
              onChange={(e) => {
                const v = e.target.value;
                setBillId(v);
                if (v) setPostCapitalisation(false);
              }}
            >
              <option value="">Manual capitalisation</option>
              {(billsQ.data?.bills ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.number ?? 'DRAFT'} — {b.contact.name}
                </option>
              ))}
            </SelectField>
            <div className="full">
              <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            {!billId && (
              <label className="check full">
                <input
                  type="checkbox"
                  checked={postCapitalisation}
                  onChange={(e) => setPostCapitalisation(e.target.checked)}
                />{' '}
                Post capitalisation journal (DR Fixed Assets 1600 / CR Bank 1110)
              </label>
            )}
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Register asset
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
