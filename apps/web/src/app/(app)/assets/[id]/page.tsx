'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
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
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AssetLabels, TagCodeField } from '@/components/asset-tag';
import { Attachments } from '@/components/attachments';
import { api, ApiError } from '@/lib/api';
import { ASSET_STATUS_TONE, type FixedAssetDetail } from '@/lib/assets-types';
import type { Employee } from '@/lib/hr-types';
import { lagosToday, showDate } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

export default function AssetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editTag, setEditTag] = useState('');
  const [labelOpen, setLabelOpen] = useState(false);
  const [editStatus, setEditStatus] = useState<'active' | 'under_maintenance'>('active');
  const [editLocation, setEditLocation] = useState('');
  const [editSerial, setEditSerial] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const [transferOpen, setTransferOpen] = useState(false);
  const [transferDate, setTransferDate] = useState(lagosToday());
  const [toBranchId, setToBranchId] = useState('');
  const [toCustodianId, setToCustodianId] = useState('');
  const [toLocation, setToLocation] = useState('');
  const [transferReason, setTransferReason] = useState('');

  const [maintOpen, setMaintOpen] = useState(false);
  const [maintDate, setMaintDate] = useState(lagosToday());
  const [nextDue, setNextDue] = useState('');
  const [maintDesc, setMaintDesc] = useState('');
  const [maintCost, setMaintCost] = useState('');
  const [capitalise, setCapitalise] = useState(false);
  const [maintExpenseAccountId, setMaintExpenseAccountId] = useState('');

  const [disposeOpen, setDisposeOpen] = useState(false);
  const [disposalDate, setDisposalDate] = useState(lagosToday());
  const [mode, setMode] = useState<'disposed' | 'written_off'>('disposed');
  const [proceeds, setProceeds] = useState('');
  const [disposeReason, setDisposeReason] = useState('');

  const q = useApi<FixedAssetDetail>(`/assets/${id}`);
  const branchesQ = useApi<{ branches: Array<{ id: string; code: string; name: string }> }>(
    '/org/branches',
  );
  const accQ = useApi<{
    accounts: Array<{ id: string; code: string; name: string; type: string }>;
  }>('/accounting/accounts', undefined, { enabled: maintOpen && !capitalise });
  const empsQ = useApi<{ employees: Employee[] }>(
    '/hr/employees',
    { status: 'active', limit: 200 },
    { enabled: can('hr:employee:read') },
  );

  if (q.isPending) return <Skeleton lines={8} />;
  if (q.isError) return <Alert tone="danger">{q.error.message}</Alert>;

  const a = q.data;
  const openAsset = a.status === 'active' || a.status === 'under_maintenance';
  const expenseAccounts = (accQ.data?.accounts ?? []).filter((ac) => ac.type === 'expense');

  const submitEdit = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api(`/assets/${id}`, {
        method: 'PATCH',
        body: {
          name: editName.trim(),
          tagCode: editTag.trim() || null,
          status: editStatus,
          location: editLocation.trim() || null,
          serialNumber: editSerial.trim() || null,
          notes: editNotes.trim() || null,
        },
      });
      toast('Asset updated');
      setEditOpen(false);
      await qc.invalidateQueries();
    });
  };

  const submitTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    void s.run(async () => {
      await api(`/assets/${id}/transfer`, {
        method: 'POST',
        body: {
          transferDate,
          toBranchId: toBranchId || null,
          toCustodianId: toCustodianId || null,
          toLocation: toLocation.trim() || null,
          reason: transferReason.trim() || null,
        },
      });
      toast('Asset transferred');
      setTransferOpen(false);
      setTransferReason('');
      await qc.invalidateQueries();
    });
  };

  const submitMaint = (e: React.FormEvent) => {
    e.preventDefault();
    const costKobo = maintCost.trim() ? (parseNairaToKobo(maintCost) ?? 0n) : 0n;
    void s.run(async () => {
      await api(`/assets/${id}/maintenance`, {
        method: 'POST',
        body: {
          maintenanceDate: maintDate,
          nextDueDate: nextDue || null,
          description: maintDesc.trim(),
          cost: costKobo.toString(),
          capitalise,
          expenseAccountId: !capitalise && maintExpenseAccountId ? maintExpenseAccountId : null,
        },
      });
      toast('Maintenance logged');
      setMaintOpen(false);
      setMaintDesc('');
      setMaintCost('');
      setMaintExpenseAccountId('');
      await qc.invalidateQueries();
    });
  };

  const submitDispose = (e: React.FormEvent) => {
    e.preventDefault();
    const procKobo =
      mode === 'disposed' && proceeds.trim() ? (parseNairaToKobo(proceeds) ?? 0n) : 0n;
    void s.run(async () => {
      await api(`/assets/${id}/dispose`, {
        method: 'POST',
        body: {
          disposalDate,
          mode,
          proceeds: procKobo.toString(),
          reason: disposeReason.trim(),
        },
      });
      toast(mode === 'written_off' ? 'Asset written off' : 'Asset disposed and journal posted');
      setDisposeOpen(false);
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title={`${a.code} — ${a.name}`}
        sub={`${a.categoryName} · ${a.depreciationMethod.replace('_', ' ')} (${a.usefulLifeMonths} months) · Purchased ${showDate(a.purchaseDate)}`}
        actions={
          <div className="actions">
            <Badge tone={ASSET_STATUS_TONE[a.status] ?? 'neutral'}>
              {a.status.replace('_', ' ')}
            </Badge>
            <Link href="/assets" className="btn btn-ghost">
              Back to register
            </Link>
          </div>
        }
      />

      {s.message && <Alert tone="danger">{s.message}</Alert>}

      <Card>
        <div className="card-head">
          <div>
            <span className="muted small">Asset Tag Code</span>
            <h2 className="mono">{a.tagCode ?? 'Not tagged yet'}</h2>
            <p className="muted small">
              {a.tagCode
                ? 'Printed on the item. It stays the same when the asset changes branch, department or custodian.'
                : 'Add the code from the item’s label, or generate one, under Edit details.'}
            </p>
          </div>
          {a.tagCode && (
            <Button variant="secondary" allowReadOnly onClick={() => setLabelOpen(true)}>
              <Icon name="tag" size="sm" /> Print label
            </Button>
          )}
        </div>
      </Card>

      <div className="stats">
        <Stat icon="coins" label="Purchase cost" value={<Money kobo={a.purchaseCost} />} />
        <Stat
          icon="coins"
          label="Accum. depreciation"
          value={<Money kobo={a.accumulatedDepreciation} />}
        />
        <Stat icon="coins" label="Net book value" value={<Money kobo={a.netBookValue} />} />
        <Stat icon="coins" label="Residual value" value={<Money kobo={a.residualValue} />} />
      </div>

      {(a.capitalisationJournalId || a.disposalJournalId) && (
        <Alert tone="info">
          Ledger journals:{' '}
          {a.capitalisationJournalId && (
            <Link
              href={`/accounting/journal-entries/${a.capitalisationJournalId}`}
              className="link"
            >
              Capitalisation journal
            </Link>
          )}
          {a.capitalisationJournalId && a.disposalJournalId && ' · '}
          {a.disposalJournalId && (
            <Link href={`/accounting/journal-entries/${a.disposalJournalId}`} className="link">
              Disposal journal
            </Link>
          )}
        </Alert>
      )}

      {(a.status === 'disposed' || a.status === 'written_off') && (
        <Alert tone={a.status === 'written_off' ? 'danger' : 'info'}>
          <strong>{a.status === 'written_off' ? 'Written off' : 'Disposed'}</strong>
          {a.disposalDate ? ` on ${showDate(a.disposalDate)}` : ''}
          {a.disposalProceeds !== null && (
            <>
              {' · '}Proceeds: <Money kobo={a.disposalProceeds} />
            </>
          )}
          {a.disposalGainLoss !== null && (
            <>
              {' · '}Gain/Loss: <Money kobo={a.disposalGainLoss} />
            </>
          )}
          {a.disposalReason ? ` · Reason: ${a.disposalReason}` : ''}
        </Alert>
      )}

      {openAsset && (
        <Card>
          <div className="actions">
            {can('assets:asset:edit') && (
              <>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setEditName(a.name);
                    setEditTag(a.tagCode ?? '');
                    setEditStatus(
                      a.status === 'under_maintenance' ? 'under_maintenance' : 'active',
                    );
                    setEditLocation(a.location ?? '');
                    setEditSerial(a.serialNumber ?? '');
                    setEditNotes(a.notes ?? '');
                    setEditOpen(true);
                  }}
                >
                  Edit details / status
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setToBranchId(a.branchId ?? '');
                    setToCustodianId(a.custodianId ?? '');
                    setToLocation(a.location ?? '');
                    setTransferOpen(true);
                  }}
                >
                  Transfer branch / custodian
                </Button>
                <Button variant="secondary" onClick={() => setMaintOpen(true)}>
                  Log maintenance
                </Button>
              </>
            )}
            {can('assets:asset:approve') && (
              <Button variant="danger" onClick={() => setDisposeOpen(true)}>
                Dispose / write off
              </Button>
            )}
          </div>
        </Card>
      )}

      <Card>
        <div className="card-head">
          <h2>Depreciation history ({a.depreciationHistory.length})</h2>
        </div>
        {a.depreciationHistory.length === 0 ? (
          <p className="muted">No monthly depreciation runs posted for this asset yet.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Run date</th>
                  <th className="num-col">Charge</th>
                  <th className="num-col">Accumulated</th>
                  <th className="num-col">Net book value</th>
                </tr>
              </thead>
              <tbody>
                {a.depreciationHistory.map((d) => (
                  <tr key={d.id}>
                    <td className="mono">{d.period}</td>
                    <td>{showDate(d.runDate)}</td>
                    <td className="num-col">
                      <Money kobo={d.amount} />
                    </td>
                    <td className="num-col">
                      <Money kobo={d.accumulatedAfter} />
                    </td>
                    <td className="num-col">
                      <Money kobo={d.netBookValueAfter} />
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
          <h2>Maintenance log ({a.maintenanceLogs.length})</h2>
        </div>
        {a.maintenanceLogs.length === 0 ? (
          <p className="muted">No maintenance recorded yet.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Treatment</th>
                  <th className="num-col">Cost</th>
                  <th>Next due</th>
                  <th>Journal</th>
                </tr>
              </thead>
              <tbody>
                {a.maintenanceLogs.map((m) => (
                  <tr key={m.id}>
                    <td>{showDate(m.maintenanceDate)}</td>
                    <td>{m.description}</td>
                    <td>
                      <Badge tone={m.capitalise ? 'info' : 'neutral'}>
                        {m.capitalise ? 'Capitalised' : 'Expensed'}
                      </Badge>
                    </td>
                    <td className="num-col">
                      <Money kobo={m.cost} />
                    </td>
                    <td>{m.nextDueDate ? showDate(m.nextDueDate) : '—'}</td>
                    <td>
                      {m.journalId ? (
                        <Link href={`/accounting/journal-entries/${m.journalId}`} className="link">
                          View journal
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {a.transfers.length > 0 && (
        <Card>
          <div className="card-head">
            <h2>Transfer history ({a.transfers.length})</h2>
          </div>
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Branch</th>
                  <th>Custodian</th>
                  <th>Location</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {a.transfers.map((t) => (
                  <tr key={t.id}>
                    <td>{showDate(t.transferDate)}</td>
                    <td>
                      {t.fromBranch ?? '—'} → {t.toBranch ?? '—'}
                    </td>
                    <td>
                      {t.fromCustodian ?? 'Unassigned'} → {t.toCustodian ?? 'Unassigned'}
                    </td>
                    <td>
                      {t.fromLocation ?? '—'} → {t.toLocation ?? '—'}
                    </td>
                    <td>{t.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Attachments
        type="fixed_asset"
        id={a.id}
        canAdd={can('assets:asset:edit')}
        title="Photos & purchase documents"
      />

      <Modal
        open={labelOpen}
        onClose={() => setLabelOpen(false)}
        wide
        title={`Print label — ${a.tagCode ?? ''}`}
        sub="Prints the same code again: use it for a new item's first label or to replace a worn one."
      >
        <AssetLabels asset={a} onClose={() => setLabelOpen(false)} />
      </Modal>

      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit asset details"
        error={s.message}
      >
        <form onSubmit={submitEdit}>
          <div className="form-grid">
            <TextField
              label="Asset name"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              required
            />
            <TagCodeField
              value={editTag}
              onChange={setEditTag}
              exceptId={a.id}
              categoryId={a.categoryId}
              error={s.error instanceof ApiError ? s.error.field('tagCode') : undefined}
            />
            <SelectField
              label="Status"
              value={editStatus}
              onChange={(e) => setEditStatus(e.target.value as 'active' | 'under_maintenance')}
            >
              <option value="active">Active</option>
              <option value="under_maintenance">Under maintenance</option>
            </SelectField>
            <TextField
              label="Location"
              value={editLocation}
              onChange={(e) => setEditLocation(e.target.value)}
            />
            <TextField
              label="Serial number"
              value={editSerial}
              onChange={(e) => setEditSerial(e.target.value)}
            />
            <div className="full">
              <TextField
                label="Notes"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
              />
            </div>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save changes
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        title="Transfer asset"
        error={s.message}
      >
        <form onSubmit={submitTransfer}>
          <div className="form-grid">
            <TextField
              label="Transfer date"
              type="date"
              value={transferDate}
              onChange={(e) => setTransferDate(e.target.value)}
              required
            />
            <SelectField
              label="New branch"
              value={toBranchId}
              onChange={(e) => setToBranchId(e.target.value)}
            >
              <option value="">Company-wide / Head office</option>
              {(branchesQ.data?.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </SelectField>
            <SelectField
              label="New custodian"
              value={toCustodianId}
              onChange={(e) => setToCustodianId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {(empsQ.data?.employees ?? []).map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName} ({e.staffNo})
                </option>
              ))}
            </SelectField>
            <TextField
              label="New location"
              value={toLocation}
              onChange={(e) => setToLocation(e.target.value)}
            />
            <div className="full">
              <TextField
                label="Reason"
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
              />
            </div>
          </div>
          <div className="form-actions">
            <Button
              allowReadOnly
              type="button"
              variant="ghost"
              onClick={() => setTransferOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Record transfer
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={maintOpen}
        onClose={() => setMaintOpen(false)}
        title="Log maintenance"
        error={s.message}
      >
        <form onSubmit={submitMaint}>
          <div className="form-grid">
            <TextField
              label="Date"
              type="date"
              value={maintDate}
              onChange={(e) => setMaintDate(e.target.value)}
              required
            />
            <TextField
              label="Next due date (optional)"
              type="date"
              value={nextDue}
              onChange={(e) => setNextDue(e.target.value)}
            />
            <div className="full">
              <TextField
                label="Description"
                value={maintDesc}
                onChange={(e) => setMaintDesc(e.target.value)}
                required
              />
            </div>
            <TextField
              label="Cost (NGN)"
              value={maintCost}
              onChange={(e) => setMaintCost(e.target.value)}
              placeholder="0.00"
            />
            <label className="check">
              <input
                type="checkbox"
                checked={capitalise}
                onChange={(e) => setCapitalise(e.target.checked)}
              />{' '}
              Capitalise cost (increases asset cost)
            </label>
            {!capitalise && (
              <div className="full">
                <SelectField
                  label="Expense GL account (optional)"
                  value={maintExpenseAccountId}
                  onChange={(e) => setMaintExpenseAccountId(e.target.value)}
                >
                  <option value="">Default (6300 Utilities / Maintenance)</option>
                  {expenseAccounts.map((ac) => (
                    <option key={ac.id} value={ac.id}>
                      {ac.code} — {ac.name}
                    </option>
                  ))}
                </SelectField>
              </div>
            )}
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setMaintOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save maintenance
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={disposeOpen}
        onClose={() => setDisposeOpen(false)}
        title="Dispose or write off asset"
        error={s.message}
      >
        <form onSubmit={submitDispose}>
          <p className="muted">
            Current net book value: <Money kobo={a.netBookValue} />. Posts derecognition and
            gain/loss journal automatically.
          </p>
          <div className="form-grid">
            <SelectField
              label="Action"
              value={mode}
              onChange={(e) => setMode(e.target.value as 'disposed' | 'written_off')}
            >
              <option value="disposed">Disposed / Sold</option>
              <option value="written_off">Written off (zero proceeds)</option>
            </SelectField>
            <TextField
              label="Disposal date"
              type="date"
              value={disposalDate}
              onChange={(e) => setDisposalDate(e.target.value)}
              required
            />
            {mode === 'disposed' && (
              <TextField
                label="Sale proceeds (NGN)"
                value={proceeds}
                onChange={(e) => setProceeds(e.target.value)}
                placeholder="0.00"
              />
            )}
            <div className="full">
              <TextField
                label="Reason"
                value={disposeReason}
                onChange={(e) => setDisposeReason(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="form-actions">
            <Button
              allowReadOnly
              type="button"
              variant="ghost"
              onClick={() => setDisposeOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={s.pending}>
              Confirm disposal
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
