'use client';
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
  SelectField,
  Skeleton,
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import { ImportCsv } from '@/components/csv-import';
import { api } from '@/lib/api';
import type { Warehouse } from '@/lib/inventory-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';
import { ExportRows, nairaCell } from '@/components/list-export';

export default function WarehousesPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();

  const [showInactive, setShowInactive] = useState(false);
  const q = useApi<{ warehouses: Warehouse[] }>('/inventory/warehouses', {
    active: showInactive ? 'false' : 'true',
  });
  const branchesQ = useApi<{ branches: Array<{ id: string; code: string; name: string }> }>(
    '/org/branches',
  );
  const s = useSubmit();

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Warehouse | null>(null);
  const [deactivating, setDeactivating] = useState<Warehouse | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [branchId, setBranchId] = useState('');
  const [address, setAddress] = useState('');
  const [isDefault, setIsDefault] = useState(false);

  const canCreate = can('inventory:warehouse:create');
  const canEdit = can('inventory:warehouse:edit');

  const warehouses = q.data?.warehouses ?? [];
  const totalValue = warehouses.reduce((sum, w) => sum + BigInt(w.totalValue), 0n);
  const defaultWh = warehouses.find((w) => w.isDefault);

  const openNew = () => {
    setEditing(null);
    setCode('');
    setName('');
    setBranchId('');
    setAddress('');
    setIsDefault(false);
    setOpen(true);
  };

  const openEdit = (w: Warehouse) => {
    setEditing(w);
    setCode(w.code);
    setName(w.name);
    setBranchId(w.branchId ?? '');
    setAddress(w.address ?? '');
    setIsDefault(w.isDefault);
    setOpen(true);
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const body = {
        code,
        name,
        branchId: branchId || null,
        address: address || undefined,
        isDefault,
      };
      if (editing) {
        await api(`/inventory/warehouses/${editing.id}`, { method: 'PATCH', body });
        toast(`${name} updated`);
      } else {
        await api('/inventory/warehouses', { method: 'POST', body });
        toast(`${name} added`);
      }
      setOpen(false);
      await qc.invalidateQueries();
    });
  };

  const setActive = (w: Warehouse, isActive: boolean) =>
    void s.run(async () => {
      await api(`/inventory/warehouses/${w.id}`, { method: 'PATCH', body: { isActive } });
      setDeactivating(null);
      await qc.invalidateQueries();
      toast(isActive ? `${w.name} reactivated` : `${w.name} deactivated`);
    });

  return (
    <>
      <PageHead
        title="Warehouses"
        sub="Locations where stock is held. Stock balances and weighted average costs are tracked per warehouse."
        actions={
          <div className="actions">
            <ExportRows
              fileName="warehouses"
              rows={q.data?.warehouses}
              columns={[
                { title: 'Code', value: (r) => r.code },
                { title: 'Name', value: (r) => r.name },
                { title: 'Branch', value: (r) => r.branchName },
                { title: 'Address', value: (r) => r.address },
                { title: 'Main', value: (r) => (r.isDefault ? 'Yes' : 'No') },
                { title: 'Active', value: (r) => (r.isActive ? 'Yes' : 'No') },
                { title: 'Items', value: (r) => r.itemCount },
                { title: 'Stock value', value: (r) => nairaCell(r.totalValue) },
              ]}
            />
            <ImportCsv kind="warehouses" />
            {canCreate && (
              <Button onClick={openNew}>
                <Icon name="plus" size="sm" /> Add warehouse
              </Button>
            )}
          </div>
        }
      />

      <div className="stats">
        <Stat icon="building" label="Warehouses" value={String(warehouses.length)} />
        <Stat
          icon="coins"
          label="Total stock value"
          value={<Money kobo={totalValue.toString()} />}
        />
        <Stat icon="building" label="Default warehouse" value={defaultWh ? defaultWh.name : '—'} />
      </div>

      <Card>
        <div className="toolbar">
          <label className="check">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(e) => setShowInactive(e.target.checked)}
            />{' '}
            Include inactive warehouses
          </label>
        </div>

        {q.isPending ? (
          <Skeleton lines={4} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : warehouses.length === 0 ? (
          <EmptyState
            icon="building"
            title="No warehouses yet"
            action={canCreate ? <Button onClick={openNew}>Add warehouse</Button> : undefined}
          >
            Add a warehouse to start holding and transferring stock.
          </EmptyState>
        ) : (
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Warehouses">
            <table className="table">
              <caption className="visually-hidden">Warehouses</caption>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Branch</th>
                  <th>Address</th>
                  <th className="num-col">Stocked items</th>
                  <th className="num-col">Stock value</th>
                  <th>Status</th>
                  {canEdit && (
                    <th>
                      <span className="visually-hidden">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {warehouses.map((w) => (
                  <tr key={w.id}>
                    <td className="mono">{w.code}</td>
                    <td>
                      <strong>{w.name}</strong>{' '}
                      {w.isDefault && <Badge tone="success">Default</Badge>}
                    </td>
                    <td>{w.branchName ?? 'All branches'}</td>
                    <td>{w.address ?? '—'}</td>
                    <td className="num-col">{w.itemCount}</td>
                    <td className="num-col">
                      <Money kobo={w.totalValue} />
                    </td>
                    <td>
                      <Badge tone={w.isActive ? 'success' : 'neutral'}>
                        {w.isActive ? 'Active' : 'Inactive'}
                      </Badge>
                    </td>
                    {canEdit && (
                      <td>
                        <div className="actions">
                          <Button small variant="ghost" onClick={() => openEdit(w)}>
                            Edit
                          </Button>
                          {w.isActive && !w.isDefault && (
                            <Button small variant="ghost" onClick={() => setDeactivating(w)}>
                              Deactivate
                            </Button>
                          )}
                          {!w.isActive && (
                            <Button small variant="secondary" onClick={() => setActive(w, true)}>
                              Reactivate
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
        )}
      </Card>

      <ConfirmDialog
        open={deactivating !== null}
        title={deactivating ? `Deactivate ${deactivating.name}?` : ''}
        confirmLabel="Deactivate warehouse"
        danger
        pending={s.pending}
        onClose={() => setDeactivating(null)}
        onConfirm={() => {
          if (deactivating) setActive(deactivating, false);
        }}
      >
        Inactive warehouses cannot receive or issue stock. All stock must be transferred out first.
        Past movements remain in the stock ledger.
      </ConfirmDialog>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Add warehouse'}
      >
        <form onSubmit={save}>
          <div className="form-grid">
            <TextField
              label="Code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. KAN"
              required
            />
            <TextField
              label="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Kano Depot"
              required
            />
            <SelectField
              label="Branch (optional)"
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
            >
              <option value="">All branches</option>
              {(branchesQ.data?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </SelectField>
            <TextField
              label="Address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street, city"
            />
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />{' '}
            Make this the default warehouse
          </label>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              {editing ? 'Save changes' : 'Add warehouse'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
