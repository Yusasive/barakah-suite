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
import { useState } from 'react';
import { Attachments } from '@/components/attachments';
import { BarcodeLabels } from '@/components/barcode';
import { ExpiryAlert } from '@/components/expiry-alert';
import { ConfirmDialog } from '@/components/confirm';
import { Pager, PartyCell, SearchBox } from '@/components/list-kit';
import { api } from '@/lib/api';
import { fmtQty, type InventoryItem, type ItemGroup, type Uom } from '@/lib/inventory-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { useSubmit } from '@/lib/use-submit';
import { CsvTemplate, TEMPLATES } from '@/components/csv-template';

const PAGE = 20;

const TYPE_LABEL: Record<string, string> = {
  stock: 'Stock',
  service: 'Service',
  consumable: 'Consumable',
};
const TYPE_TONE: Record<string, 'info' | 'neutral' | 'warning'> = {
  stock: 'info',
  service: 'neutral',
  consumable: 'warning',
};

const toKobo = (naira: string): string => {
  const parsed = parseNairaToKobo(naira);
  return parsed === null ? '0' : String(parsed);
};
const toNaira = (kobo: string | null | undefined): string =>
  kobo ? (Number(kobo) / 100).toFixed(2) : '';

export default function InventoryItemsPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [itemType, setItemType] = useState('');
  const [groupId, setGroupId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [showRetired, setShowRetired] = useState(false);
  const [offset, setOffset] = useState(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [retiring, setRetiring] = useState<InventoryItem | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [labels, setLabels] = useState<InventoryItem | null>(null);

  // Item form state
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [type, setType] = useState<'stock' | 'service' | 'consumable'>('stock');
  const [grp, setGrp] = useState('');
  const [uomId, setUomId] = useState('');
  const [unit, setUnit] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [reorder, setReorder] = useState('0');
  const [vatPct, setVatPct] = useState('0');
  const [description, setDescription] = useState('');

  // CSV import state
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<{
    summary: { total: number; valid: number; duplicates: number; invalid: number };
    rows: Array<{ line: number; name: string; sku?: string; status: string; reason?: string }>;
  } | null>(null);

  const q = useApi<{ items: InventoryItem[]; more: boolean }>('/inventory/items', {
    search: term,
    itemType: itemType || undefined,
    itemGroupId: groupId || undefined,
    warehouseId: warehouseId || undefined,
    lowStockOnly: lowStockOnly ? 'true' : undefined,
    active: showRetired ? 'false' : 'true',
    limit: PAGE,
    offset,
  });
  const balQ = useApi<{ totalValue: string; rows: Array<{ itemId: string }> }>(
    '/inventory/reports/stock-balance',
    { warehouseId: warehouseId || undefined },
  );
  const warehousesQ = useApi<{
    warehouses: Array<{ id: string; code: string; name: string; isDefault: boolean }>;
  }>('/inventory/warehouses');
  const lowQ = useApi<{ items: Array<{ itemId: string }> }>('/inventory/reports/low-stock');
  const inspectQ = useApi<{
    id: string;
    name: string;
    sku: string | null;
    unit: string | null;
    stockMilli: string | null;
    totalValue: string | null;
    reorderLevelMilli: string;
    warehouses: Array<{
      warehouseId: string;
      warehouseCode: string;
      warehouseName: string;
      quantityMilli: string;
      avgCost: string;
      value: string;
    }>;
  }>(`/inventory/items/${inspectId}`, undefined, { enabled: inspectId !== null });
  const groupsQ = useApi<{ groups: ItemGroup[] }>('/inventory/item-groups');
  const uomsQ = useApi<{ uoms: Uom[] }>('/inventory/uoms');

  const s = useSubmit();
  const canCreate = can('inventory:item:create');
  const canEdit = can('inventory:item:edit');
  const filtered = Boolean(
    term || itemType || groupId || warehouseId || lowStockOnly || showRetired,
  );

  const openNew = () => {
    setEditing(null);
    setName('');
    setSku('');
    setType('stock');
    setGrp('');
    setUomId('');
    setUnit('');
    setUnitPrice('');
    setCostPrice('');
    setReorder('0');
    setVatPct('0');
    setDescription('');
    setModalOpen(true);
  };

  const openEdit = (it: InventoryItem) => {
    setEditing(it);
    setName(it.name);
    setSku(it.sku ?? '');
    setType(it.itemType);
    setGrp(it.itemGroupId ?? '');
    setUomId(it.uomId ?? '');
    setUnit(it.unit ?? '');
    setUnitPrice(toNaira(it.unitPrice));
    setCostPrice(it.costPrice ? toNaira(it.costPrice) : '');
    setReorder(fmtQty(it.reorderLevelMilli));
    setVatPct(String(it.taxRateBp / 100));
    setDescription(it.description ?? '');
    setModalOpen(true);
  };

  const saveItem = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const body = {
        name,
        sku: sku || undefined,
        itemType: type,
        itemGroupId: grp || null,
        uomId: uomId || null,
        unit: unit || undefined,
        unitPrice: toKobo(unitPrice),
        costPrice: costPrice.trim() ? toKobo(costPrice) : null,
        reorderLevel: reorder.trim() || '0',
        taxRateBp: Math.round((Number(vatPct) || 0) * 100),
        description: description || undefined,
      };
      if (editing) {
        await api(`/inventory/items/${editing.id}`, { method: 'PATCH', body });
        toast(`${name} updated`);
      } else {
        await api('/inventory/items', { method: 'POST', body });
        toast(`${name} added to inventory`);
      }
      setModalOpen(false);
      await qc.invalidateQueries();
    });
  };

  const setActive = (it: InventoryItem, isActive: boolean) =>
    void s.run(async () => {
      await api(`/inventory/items/${it.id}`, { method: 'PATCH', body: { isActive } });
      setRetiring(null);
      await qc.invalidateQueries();
      toast(isActive ? `${it.name} restored` : `${it.name} retired`);
    });

  const onCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result ?? ''));
      setPreview(null);
    };
    reader.readAsText(file);
  };

  const runImport = (commit: boolean) =>
    void s.run(async () => {
      const res = await api<{
        committed: boolean;
        imported: number;
        openingEntryNumber: string | null;
        summary: { total: number; valid: number; duplicates: number; invalid: number };
        rows: Array<{ line: number; name: string; sku?: string; status: string; reason?: string }>;
      }>('/inventory/items/import', {
        method: 'POST',
        body: { csv: csvText, commit },
      });
      if (!commit) {
        setPreview({ summary: res.summary, rows: res.rows });
      } else {
        toast(
          `Imported ${res.imported} item${res.imported === 1 ? '' : 's'}${res.openingEntryNumber ? ` (${res.openingEntryNumber})` : ''}`,
        );
        setImportOpen(false);
        setCsvText('');
        setPreview(null);
        await qc.invalidateQueries();
      }
    });

  const lowCount = lowQ.data?.items.length ?? 0;

  return (
    <>
      <PageHead
        title="Inventory items"
        sub="Stock items, services and consumables with weighted average cost, reorder levels and warehouse balances."
        actions={
          <div className="actions">
            <ExportCsv
              preset="inventoryItems"
              query={{
                search: term,
                itemType: itemType || undefined,
                itemGroupId: groupId || undefined,
                lowStockOnly: lowStockOnly ? 'true' : undefined,
                active: showRetired ? 'false' : 'true',
              }}
            />
            {canCreate && (
              <div className="actions">
                <Button variant="secondary" onClick={() => setImportOpen(true)}>
                  <Icon name="download" size="sm" /> Import CSV
                </Button>
                <Button onClick={openNew}>
                  <Icon name="plus" size="sm" /> Add item
                </Button>
              </div>
            )}
          </div>
        }
      />

      <ExpiryAlert />

      <div className="stats">
        <Stat
          icon="coins"
          label="Total stock valuation"
          value={balQ.data ? <Money kobo={balQ.data.totalValue} /> : '—'}
        />
        <Stat
          icon="package"
          label="Stocked lines"
          value={balQ.data ? String(balQ.data.rows.length) : '—'}
        />
        <Stat
          icon="triangle-alert"
          label="Low stock alerts"
          value={
            lowCount > 0 ? (
              <Badge tone="warning">{lowCount} need reorder</Badge>
            ) : (
              <Badge tone="success">All healthy</Badge>
            )
          }
        />
      </div>

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        <div className="toolbar">
          <SearchBox
            value={search}
            onChange={(v) => {
              setSearch(v);
              setOffset(0);
            }}
            placeholder="Name, SKU or description"
          />
          <SelectField
            label="Type"
            value={itemType}
            onChange={(e) => {
              setItemType(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All types</option>
            <option value="stock">Stock items</option>
            <option value="service">Services</option>
            <option value="consumable">Consumables</option>
          </SelectField>
          <SelectField
            label="Warehouse"
            value={warehouseId}
            onChange={(e) => {
              setWarehouseId(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All warehouses</option>
            {(warehousesQ.data?.warehouses ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.code})
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Group"
            value={groupId}
            onChange={(e) => {
              setGroupId(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All groups</option>
            {(groupsQ.data?.groups ?? []).map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </SelectField>
          <label className="check">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(e) => {
                setLowStockOnly(e.target.checked);
                setOffset(0);
              }}
            />{' '}
            Low stock only
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={showRetired}
              onChange={(e) => {
                setShowRetired(e.target.checked);
                setOffset(0);
              }}
            />{' '}
            Show retired
          </label>
          {filtered && (
            <Button
              allowReadOnly
              variant="ghost"
              small
              onClick={() => {
                setSearch('');
                setItemType('');
                setGroupId('');
                setWarehouseId('');
                setLowStockOnly(false);
                setShowRetired(false);
                setOffset(0);
              }}
            >
              Clear filters
            </Button>
          )}
        </div>

        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : q.data.items.length === 0 ? (
          <EmptyState
            icon="package"
            title={filtered ? 'No matching items' : 'No inventory items yet'}
            action={
              !filtered && canCreate ? (
                <Button onClick={openNew}>Add your first item</Button>
              ) : undefined
            }
          >
            {filtered
              ? 'Try another search word or clear your filters.'
              : 'Add stock items or import them from a CSV file to start tracking quantities and weighted average costs.'}
          </EmptyState>
        ) : (
          <>
            <div
              className="table-wrap stack"
              tabIndex={0}
              role="region"
              aria-label="Inventory items"
            >
              <table className="table">
                <caption className="visually-hidden">Inventory items</caption>
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>SKU</th>
                    <th>Type</th>
                    <th>Group</th>
                    <th className="num-col">On hand</th>
                    <th className="num-col">Avg cost</th>
                    <th className="num-col">Stock value</th>
                    <th className="num-col">Sales price</th>
                    {canEdit && (
                      <th>
                        <span className="visually-hidden">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {q.data.items.map((it) => (
                    <tr key={it.id}>
                      <td>
                        <PartyCell name={it.name} id={`inv-item-${it.id}`} />
                        {it.lowStock && <Badge tone="warning">Low stock</Badge>}
                      </td>
                      <td className="mono">{it.sku ?? '—'}</td>
                      <td>
                        <Badge tone={TYPE_TONE[it.itemType] ?? 'neutral'}>
                          {TYPE_LABEL[it.itemType] ?? it.itemType}
                        </Badge>
                      </td>
                      <td>{it.groupName ?? '—'}</td>
                      <td className="num-col">
                        {it.trackStock ? (
                          <button
                            type="button"
                            className="link"
                            onClick={() => setInspectId(it.id)}
                          >
                            {fmtQty(it.stockMilli)}
                            {it.unit ? ` ${it.unit}` : ''}
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="num-col">
                        {it.trackStock && it.avgCost ? <Money kobo={it.avgCost} /> : '—'}
                      </td>
                      <td className="num-col">
                        {it.trackStock && it.totalValue ? <Money kobo={it.totalValue} /> : '—'}
                      </td>
                      <td className="num-col">
                        <Money kobo={it.unitPrice} />
                      </td>
                      {canEdit && (
                        <td>
                          <div className="actions">
                            {it.isActive ? (
                              <>
                                <Button small variant="ghost" onClick={() => openEdit(it)}>
                                  Edit
                                </Button>
                                {it.sku && (
                                  <Button
                                    small
                                    variant="ghost"
                                    aria-label={`Print barcode labels for ${it.name}`}
                                    onClick={() => setLabels(it)}
                                  >
                                    Barcode
                                  </Button>
                                )}
                                <Button small variant="ghost" onClick={() => setRetiring(it)}>
                                  Retire
                                </Button>
                              </>
                            ) : (
                              <Button small variant="secondary" onClick={() => setActive(it, true)}>
                                Restore
                              </Button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              offset={offset}
              shown={q.data.items.length}
              size={PAGE}
              more={q.data.more}
              onChange={setOffset}
            />
          </>
        )}
      </Card>

      <ConfirmDialog
        open={retiring !== null}
        title={retiring ? `Retire ${retiring.name}?` : ''}
        confirmLabel="Retire item"
        danger
        pending={s.pending}
        onClose={() => setRetiring(null)}
        onConfirm={() => {
          if (retiring) setActive(retiring, false);
        }}
      >
        Retired items are hidden from pickers and new stock entries. Existing invoices, bills and
        stock history stay intact, and you can restore the item later.
      </ConfirmDialog>

      <Modal
        open={labels !== null}
        onClose={() => setLabels(null)}
        title={labels ? `Barcode labels: ${labels.name}` : 'Barcode labels'}
        wide
        error={s.message}
      >
        {labels && (
          <BarcodeLabels
            item={{
              id: labels.id,
              name: labels.name,
              sku: labels.sku,
              unitPrice: labels.unitPrice,
              description: null,
              unit: null,
              costPrice: null,
              taxRateBp: 0,
              isActive: true,
            }}
            onClose={() => setLabels(null)}
          />
        )}
      </Modal>

      <Modal
        open={inspectId !== null}
        onClose={() => setInspectId(null)}
        title={inspectQ.data ? `${inspectQ.data.name} — Warehouse stock` : 'Warehouse stock'}
        wide
        error={s.message}
      >
        {inspectQ.isPending ? (
          <Skeleton lines={4} />
        ) : inspectQ.isError ? (
          <Alert tone="danger">{inspectQ.error.message}</Alert>
        ) : inspectQ.data ? (
          <>
            <div className="stats">
              <Stat
                icon="package"
                label="Total on hand"
                value={`${fmtQty(inspectQ.data.stockMilli)}${inspectQ.data.unit ? ` ${inspectQ.data.unit}` : ''}`}
              />
              <Stat
                icon="coins"
                label="Total valuation"
                value={<Money kobo={inspectQ.data.totalValue ?? '0'} />}
              />
              <Stat
                icon="package"
                label="Reorder level"
                value={`${fmtQty(inspectQ.data.reorderLevelMilli)}${inspectQ.data.unit ? ` ${inspectQ.data.unit}` : ''}`}
              />
            </div>
            {inspectQ.data.warehouses.length === 0 ? (
              <EmptyState icon="building" title="No warehouse movements yet">
                Record an opening stock entry or purchase bill to place this item into a warehouse.
              </EmptyState>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Warehouse</th>
                      <th>Code</th>
                      <th className="num-col">On hand</th>
                      <th className="num-col">Avg cost</th>
                      <th className="num-col">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inspectQ.data.warehouses.map((w) => (
                      <tr key={w.warehouseId}>
                        <td>{w.warehouseName}</td>
                        <td className="mono">{w.warehouseCode}</td>
                        <td className="num-col">
                          {fmtQty(w.quantityMilli)}
                          {inspectQ.data.unit ? ` ${inspectQ.data.unit}` : ''}
                        </td>
                        <td className="num-col">
                          <Money kobo={w.avgCost} />
                        </td>
                        <td className="num-col">
                          <Money kobo={w.value} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : null}
      </Modal>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Add inventory item'}
        wide
        error={s.message}
      >
        <form onSubmit={saveItem}>
          <div className="form-grid">
            <TextField
              label="Item name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <TextField
              label="SKU / Code"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              placeholder="e.g. RICE-50"
            />
            <SelectField
              label="Item type"
              value={type}
              onChange={(e) => setType(e.target.value as 'stock' | 'service' | 'consumable')}
              hint={
                type === 'consumable'
                  ? 'Counted in stock. Each time you receive it, you can record the manufacturing and expiry dates, and you are warned before it expires.'
                  : undefined
              }
            >
              <option value="stock">Stock item</option>
              <option value="service">Non-stock (Service)</option>
              <option value="consumable">Consumable</option>
            </SelectField>
            <SelectField label="Item group" value={grp} onChange={(e) => setGrp(e.target.value)}>
              <option value="">None</option>
              {(groupsQ.data?.groups ?? []).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Unit of measure"
              value={uomId}
              onChange={(e) => {
                setUomId(e.target.value);
                const found = (uomsQ.data?.uoms ?? []).find((u) => u.id === e.target.value);
                if (found) setUnit(found.symbol);
              }}
            >
              <option value="">Custom / none</option>
              {(uomsQ.data?.uoms ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.symbol})
                </option>
              ))}
            </SelectField>
            <TextField
              label="Sales price (NGN)"
              inputMode="decimal"
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
              placeholder="0.00"
              required
            />
            <TextField
              label="Purchase / Cost price (NGN)"
              inputMode="decimal"
              value={costPrice}
              onChange={(e) => setCostPrice(e.target.value)}
              placeholder="0.00"
            />
            <TextField
              label="Reorder level"
              inputMode="decimal"
              value={reorder}
              onChange={(e) => setReorder(e.target.value)}
              placeholder="0"
            />
            <TextField
              label="VAT (%)"
              inputMode="decimal"
              value={vatPct}
              onChange={(e) => setVatPct(e.target.value)}
              placeholder="0"
            />
            <TextField
              label="Description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              {editing ? 'Save changes' : 'Add item'}
            </Button>
          </div>
        </form>
        {editing && (
          <div style={{ marginBlockStart: '1rem' }}>
            <Attachments
              type="item"
              id={editing.id}
              canAdd={canEdit}
              title="Product photo & spec sheets"
            />
          </div>
        )}
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
          setPreview(null);
        }}
        title="Import items and opening stock (CSV)"
        wide
        error={s.message}
      >
        <CsvTemplate {...TEMPLATES.inventory} />
        <div className="field">
          <label className="label" htmlFor="inv-csv-file">
            Upload CSV file
          </label>
          <input id="inv-csv-file" type="file" accept=".csv,text/csv" onChange={onCsvFile} />
        </div>
        <div className="field">
          <label className="label" htmlFor="inv-csv-text">
            Or paste CSV
          </label>
          <textarea
            id="inv-csv-text"
            className="input"
            rows={6}
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setPreview(null);
            }}
            placeholder={
              'Name,SKU,Type,Unit,Sales Price,Cost Price,Reorder Level,Opening Stock\nRice 50kg,RICE-50,stock,bag,90000,72000,5,20'
            }
          />
        </div>
        {preview && (
          <>
            <Alert tone={preview.summary.invalid > 0 ? 'warning' : 'info'}>
              Checked {preview.summary.total} row{preview.summary.total === 1 ? '' : 's'}:{' '}
              <strong>{preview.summary.valid} ready</strong>, {preview.summary.duplicates}{' '}
              duplicate, {preview.summary.invalid} invalid.
            </Alert>
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Item</th>
                    <th>Status</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.slice(0, 50).map((r) => (
                    <tr key={r.line}>
                      <td>{r.line}</td>
                      <td>{r.name || '—'}</td>
                      <td>
                        <Badge
                          tone={
                            r.status === 'ok'
                              ? 'success'
                              : r.status === 'duplicate'
                                ? 'warning'
                                : 'danger'
                          }
                        >
                          {r.status === 'ok'
                            ? 'Ready'
                            : r.status === 'duplicate'
                              ? 'Duplicate'
                              : 'Invalid'}
                        </Badge>
                      </td>
                      <td>{r.reason ?? 'Will be imported'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <div className="form-actions">
          <Button
            type="button"
            variant="secondary"
            disabled={!csvText.trim() || s.pending}
            onClick={() => runImport(false)}
          >
            Preview rows
          </Button>
          <Button
            type="button"
            disabled={!preview || preview.summary.valid === 0 || s.pending}
            loading={s.pending}
            onClick={() => runImport(true)}
          >
            Import {preview?.summary.valid ?? 0} valid item
            {(preview?.summary.valid ?? 0) === 1 ? '' : 's'}
          </Button>
        </div>
      </Modal>
    </>
  );
}
