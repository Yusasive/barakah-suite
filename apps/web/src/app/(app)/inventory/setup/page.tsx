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
import { useState } from 'react';
import { ConfirmDialog } from '@/components/confirm';
import { api } from '@/lib/api';
import { fmtQty, type ItemGroup, type Uom, type UomConversion } from '@/lib/inventory-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

export default function InventorySetupPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const groupsQ = useApi<{ groups: ItemGroup[] }>('/inventory/item-groups');
  const uomsQ = useApi<{ uoms: Uom[]; conversions: UomConversion[] }>('/inventory/uoms');

  const [grpOpen, setGrpOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<ItemGroup | null>(null);
  const [grpName, setGrpName] = useState('');
  const [grpDesc, setGrpDesc] = useState('');

  const [uomOpen, setUomOpen] = useState(false);
  const [uomName, setUomName] = useState('');
  const [uomSymbol, setUomSymbol] = useState('');

  const [convOpen, setConvOpen] = useState(false);
  const [fromUomId, setFromUomId] = useState('');
  const [toUomId, setToUomId] = useState('');
  const [factor, setFactor] = useState('');
  const [removingConv, setRemovingConv] = useState<UomConversion | null>(null);

  const canCreate = can('inventory:item:create');
  const canEdit = can('inventory:item:edit');
  const canDelete = can('inventory:item:delete');

  const openNewGroup = () => {
    setEditingGroup(null);
    setGrpName('');
    setGrpDesc('');
    setGrpOpen(true);
  };

  const openEditGroup = (g: ItemGroup) => {
    setEditingGroup(g);
    setGrpName(g.name);
    setGrpDesc(g.description ?? '');
    setGrpOpen(true);
  };

  const saveGroup = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      const body = { name: grpName, description: grpDesc || undefined };
      if (editingGroup) {
        await api(`/inventory/item-groups/${editingGroup.id}`, { method: 'PATCH', body });
        toast(`Group "${grpName}" updated`);
      } else {
        await api('/inventory/item-groups', { method: 'POST', body });
        toast(`Group "${grpName}" added`);
      }
      setGrpOpen(false);
      await qc.invalidateQueries();
    });
  };

  const createUom = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/inventory/uoms', {
        method: 'POST',
        body: { name: uomName, symbol: uomSymbol },
      });
      toast(`Unit "${uomName}" added`);
      setUomOpen(false);
      setUomName('');
      setUomSymbol('');
      await qc.invalidateQueries();
    });
  };

  const createConversion = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api('/inventory/uom-conversions', {
        method: 'POST',
        body: { fromUomId, toUomId, factor },
      });
      toast('Unit conversion saved');
      setConvOpen(false);
      setFromUomId('');
      setToUomId('');
      setFactor('');
      await qc.invalidateQueries();
    });
  };

  const removeConversion = (id: string) =>
    void s.run(async () => {
      await api(`/inventory/uom-conversions/${id}`, { method: 'DELETE' });
      setRemovingConv(null);
      toast('Conversion removed');
      await qc.invalidateQueries();
    });

  return (
    <>
      <PageHead
        title="Item groups and units"
        sub="Organise items into categories and define unit conversions (such as 1 carton = 12 pieces)."
      />
      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        <div className="card-head">
          <div>
            <h2>Item groups</h2>
            <p className="muted">Group products for filtering and valuation reports.</p>
          </div>
          {canCreate && (
            <Button small onClick={openNewGroup}>
              <Icon name="plus" size="sm" /> Add group
            </Button>
          )}
        </div>
        {groupsQ.isPending ? (
          <Skeleton lines={3} />
        ) : groupsQ.isError ? (
          <Alert tone="danger">{groupsQ.error.message}</Alert>
        ) : groupsQ.data.groups.length === 0 ? (
          <EmptyState icon="tag" title="No item groups yet">
            Group items by category such as Grains, Beverages or Spare Parts.
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Description</th>
                  <th className="num-col">Items</th>
                  {canEdit && (
                    <th>
                      <span className="visually-hidden">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {groupsQ.data.groups.map((g) => (
                  <tr key={g.id}>
                    <td>
                      <strong>{g.name}</strong>
                    </td>
                    <td>{g.description ?? '—'}</td>
                    <td className="num-col">{g.itemCount}</td>
                    {canEdit && (
                      <td>
                        <Button small variant="ghost" onClick={() => openEditGroup(g)}>
                          Edit
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <div className="card-head">
          <div>
            <h2>Units of measure</h2>
            <p className="muted">
              Base units and conversions used when receiving or moving stock in packs or cartons.
            </p>
          </div>
          {canCreate && (
            <div className="actions">
              <Button small variant="secondary" onClick={() => setConvOpen(true)}>
                <Icon name="scale" size="sm" /> Add conversion
              </Button>
              <Button small onClick={() => setUomOpen(true)}>
                <Icon name="plus" size="sm" /> Add unit
              </Button>
            </div>
          )}
        </div>
        {uomsQ.isPending ? (
          <Skeleton lines={3} />
        ) : uomsQ.isError ? (
          <Alert tone="danger">{uomsQ.error.message}</Alert>
        ) : (
          <>
            {uomsQ.data.uoms.length === 0 ? (
              <EmptyState icon="scale" title="No units of measure yet">
                Add units such as Piece (pcs), Carton (ctn), Bag (bag) or Kilogram (kg).
              </EmptyState>
            ) : (
              <div className="table-wrap stack">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Unit name</th>
                      <th>Symbol</th>
                    </tr>
                  </thead>
                  <tbody>
                    {uomsQ.data.uoms.map((u) => (
                      <tr key={u.id}>
                        <td>{u.name}</td>
                        <td>
                          <Badge tone="neutral">{u.symbol}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {uomsQ.data.conversions.length > 0 && (
              <>
                <div className="card-head" style={{ marginTop: '1.25rem' }}>
                  <h3>Unit conversions</h3>
                </div>
                <div className="table-wrap stack">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Conversion rule</th>
                        <th>Applies to</th>
                        {canDelete && (
                          <th>
                            <span className="visually-hidden">Actions</span>
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {uomsQ.data.conversions.map((c) => (
                        <tr key={c.id}>
                          <td>
                            1 {c.fromName} ({c.fromSymbol}) ={' '}
                            <strong>{fmtQty(c.factorMilli)}</strong> {c.toName} ({c.toSymbol})
                          </td>
                          <td>{c.itemName ?? 'All items'}</td>
                          {canDelete && (
                            <td>
                              <Button small variant="ghost" onClick={() => setRemovingConv(c)}>
                                Remove
                              </Button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </Card>

      <ConfirmDialog
        open={removingConv !== null}
        title="Remove this unit conversion?"
        confirmLabel="Remove conversion"
        danger
        pending={s.pending}
        onClose={() => setRemovingConv(null)}
        onConfirm={() => {
          if (removingConv) removeConversion(removingConv.id);
        }}
      >
        {removingConv &&
          `Removing 1 ${removingConv.fromSymbol} = ${fmtQty(removingConv.factorMilli)} ${removingConv.toSymbol} stops future stock entries from converting automatically. Past entries stay unchanged.`}
      </ConfirmDialog>

      <Modal
        open={grpOpen}
        onClose={() => setGrpOpen(false)}
        title={editingGroup ? `Edit ${editingGroup.name}` : 'Add item group'}
        error={s.message}
      >
        <form onSubmit={saveGroup}>
          <div className="form-grid">
            <TextField
              label="Group name"
              value={grpName}
              onChange={(e) => setGrpName(e.target.value)}
              required
            />
            <TextField
              label="Description"
              value={grpDesc}
              onChange={(e) => setGrpDesc(e.target.value)}
            />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setGrpOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              {editingGroup ? 'Save changes' : 'Add group'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={uomOpen}
        onClose={() => setUomOpen(false)}
        title="Add unit of measure"
        error={s.message}
      >
        <form onSubmit={createUom}>
          <div className="form-grid">
            <TextField
              label="Unit name"
              value={uomName}
              onChange={(e) => setUomName(e.target.value)}
              placeholder="e.g. Carton"
              required
            />
            <TextField
              label="Symbol"
              value={uomSymbol}
              onChange={(e) => setUomSymbol(e.target.value)}
              placeholder="e.g. ctn"
              required
            />
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setUomOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Add unit
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={convOpen}
        onClose={() => setConvOpen(false)}
        title="Add unit conversion"
        error={s.message}
      >
        <form onSubmit={createConversion}>
          <div className="form-grid">
            <SelectField
              label="1 of this unit"
              value={fromUomId}
              onChange={(e) => setFromUomId(e.target.value)}
              required
            >
              <option value="">Choose unit</option>
              {(uomsQ.data?.uoms ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.symbol})
                </option>
              ))}
            </SelectField>
            <TextField
              label="Equals how many"
              inputMode="decimal"
              value={factor}
              onChange={(e) => setFactor(e.target.value)}
              placeholder="e.g. 12"
              required
            />
            <div className="full">
              <SelectField
                label="Of this base unit"
                value={toUomId}
                onChange={(e) => setToUomId(e.target.value)}
                required
              >
                <option value="">Choose base unit</option>
                {(uomsQ.data?.uoms ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({u.symbol})
                  </option>
                ))}
              </SelectField>
            </div>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setConvOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save conversion
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
