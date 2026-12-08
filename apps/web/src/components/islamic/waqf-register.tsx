'use client';

import {
  Alert,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  RowActions,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { WAQF_ASSET_TYPES, type WaqfAssetType } from '@barakah/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { lagosToday as today } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { ExportRows, nairaCell } from '@/components/list-export';

interface WaqfData {
  assets: Array<{
    id: string;
    asset_code: string;
    name: string;
    asset_type: string;
    capital_value_kobo: string;
    purpose: string;
    acquired_date: string;
    total_income_kobo: string;
    total_expense_kobo: string;
    total_distributed_kobo: string;
    distributableIncomeKobo: string;
  }>;
}

/**
 * The Waqf asset register: endowed assets whose capital is preserved, with their income, upkeep and distributions.
 * The business Halal Finance screen shows it as a page; the charity Waqf fund screen embeds it as a section.
 */
export function WaqfRegister({ embedded = false }: { embedded?: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useSession();
  const q = useApi<WaqfData>('/islamic/waqf');
  const [txnBen, setTxnBen] = useState('');

  const [assetOpen, setAssetOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<WaqfAssetType>('building');
  const [cap, setCap] = useState('');
  const [purpose, setPurpose] = useState('');
  const [acqDate, setAcqDate] = useState(today());

  const [txnTarget, setTxnTarget] = useState<WaqfData['assets'][number] | null>(null);
  const [txnType, setTxnType] = useState<'income' | 'expense' | 'distribution'>('income');
  const [txnAmt, setTxnAmt] = useState('');
  const [txnDate, setTxnDate] = useState(today());
  const [txnDesc, setTxnDesc] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = () => qc.invalidateQueries();
  const canSeeBeneficiaries = can('islamic:disbursement:read');
  const bq = useApi<{ beneficiaries: Array<{ id: string; name: string; status: string }> }>(
    '/islamic/disbursements',
    undefined,
    { enabled: Boolean(txnTarget) && txnType === 'distribution' && canSeeBeneficiaries },
  );

  const createAsset = async (e: FormEvent) => {
    e.preventDefault();
    const kobo = parseNairaToKobo(cap);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid capital value.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/islamic/waqf/assets', {
        method: 'POST',
        body: {
          assetCode: code,
          name,
          assetType: type,
          capitalValueKobo: kobo.toString(),
          purpose,
          acquiredDate: acqDate,
        },
      });
      await refresh();
      toast('Waqf asset registered', 'success');
      setAssetOpen(false);
      setCode('');
      setName('');
      setCap('');
      setPurpose('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const recordTxn = async (e: FormEvent) => {
    e.preventDefault();
    if (!txnTarget) return;
    const kobo = parseNairaToKobo(txnAmt);
    if (!kobo || kobo <= 0n) {
      toast('Enter a valid amount.', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api(`/islamic/waqf/assets/${txnTarget.id}/transactions`, {
        method: 'POST',
        body: {
          txnType,
          amountKobo: kobo.toString(),
          txnDate,
          description: txnDesc,
          beneficiaryId: txnType === 'distribution' && txnBen ? txnBen : undefined,
        },
      });
      await refresh();
      toast('Waqf transaction recorded', 'success');
      setTxnTarget(null);
      setTxnAmt('');
      setTxnDesc('');
      setTxnBen('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const assets = q.data?.assets ?? [];

  const addAsset = (
    <div className="actions">
      <ExportRows
        fileName="waqf-assets"
        rows={q.data?.assets}
        columns={[
          { title: 'Code', value: (r) => r.asset_code },
          { title: 'Asset', value: (r) => r.name },
          { title: 'Type', value: (r) => r.asset_type },
          { title: 'Purpose', value: (r) => r.purpose },
          { title: 'Acquired', value: (r) => r.acquired_date },
          { title: 'Capital (preserved)', value: (r) => nairaCell(r.capital_value_kobo) },
          { title: 'Income', value: (r) => nairaCell(r.total_income_kobo) },
          { title: 'Upkeep', value: (r) => nairaCell(r.total_expense_kobo) },
          { title: 'Distributed', value: (r) => nairaCell(r.total_distributed_kobo) },
          { title: 'Available to distribute', value: (r) => nairaCell(r.distributableIncomeKobo) },
        ]}
      />
      {can('islamic:waqf:create') && (
        <Button onClick={() => setAssetOpen(true)}>Add Waqf Asset</Button>
      )}
    </div>
  );

  return (
    <>
      {!embedded && (
        <>
          <PageHead
            title="Waqf Asset Register"
            sub="Preserve Waqf capital corpus permanently while tracking asset income, upkeep, and beneficiary distributions."
            actions={addAsset}
          />
          <Alert tone="info">
            Waqf capital is permanently preserved; distributions are strictly capped at net positive
            distributable income.
          </Alert>
        </>
      )}

      {q.isLoading && (
        <Card>
          <Skeleton />
        </Card>
      )}

      {!q.isLoading && (
        <Card title={embedded ? undefined : 'Waqf Assets'}>
          {embedded && (
            <div className="card-head">
              <div>
                <h2>Endowed assets</h2>
                <p className="small muted">
                  Land, buildings, equipment and cash endowed as Waqf. The capital is never spent;
                  only net income can be distributed.
                </p>
              </div>
              {addAsset}
            </div>
          )}
          {assets.length === 0 ? (
            <EmptyState icon="building-2" title="No Waqf assets registered" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th className="num-col">Preserved Capital</th>
                    <th className="num-col">Income</th>
                    <th className="num-col">Distributed</th>
                    <th className="num-col">Distributable</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {assets.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <strong>
                          {a.asset_code} · {a.name}
                        </strong>
                        <div className="small muted">
                          {a.asset_type.replace(/_/g, ' ')} · {a.purpose}
                        </div>
                      </td>
                      <td className="num num-col">{formatNaira(a.capital_value_kobo)}</td>
                      <td className="num num-col">{formatNaira(a.total_income_kobo)}</td>
                      <td className="num num-col">{formatNaira(a.total_distributed_kobo)}</td>
                      <td className="num num-col">{formatNaira(a.distributableIncomeKobo)}</td>
                      <td className="num-col">
                        <RowActions
                          title={a.name}
                          sub={a.asset_code}
                          actions={[
                            {
                              label: 'Record entry',
                              hidden: !can('islamic:waqf:create'),
                              onSelect: () => setTxnTarget(a),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Modal open={assetOpen} onClose={() => setAssetOpen(false)} title="Register Waqf Asset">
        <form onSubmit={createAsset} style={{ display: 'grid', gap: 12 }}>
          <div className="form-row">
            <TextField
              label="Asset code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <SelectField
              label="Asset type"
              value={type}
              onChange={(e) => setType(e.target.value as WaqfAssetType)}
            >
              {WAQF_ASSET_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, ' ')}
                </option>
              ))}
            </SelectField>
          </div>
          <TextField
            label="Asset name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="form-row">
            <MoneyField
              label="Capital value"
              required
              value={cap}
              onChange={(e) => setCap(e.target.value)}
            />
            <TextField
              label="Acquired date"
              type="date"
              required
              value={acqDate}
              onChange={(e) => setAcqDate(e.target.value)}
            />
          </div>
          <TextField
            label="Endowment purpose"
            required
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setAssetOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save asset
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(txnTarget)}
        onClose={() => setTxnTarget(null)}
        title={`Waqf Entry · ${txnTarget?.name ?? ''}`}
      >
        <form onSubmit={recordTxn} style={{ display: 'grid', gap: 12 }}>
          <SelectField
            label="Entry type"
            value={txnType}
            onChange={(e) => setTxnType(e.target.value as 'income' | 'expense' | 'distribution')}
          >
            <option value="income">Rental / asset income</option>
            <option value="expense">Maintenance / upkeep expense</option>
            <option value="distribution">Beneficiary income distribution</option>
          </SelectField>
          <div className="form-row">
            <MoneyField
              label="Amount"
              required
              value={txnAmt}
              onChange={(e) => setTxnAmt(e.target.value)}
            />
            <TextField
              label="Date"
              type="date"
              required
              value={txnDate}
              onChange={(e) => setTxnDate(e.target.value)}
            />
          </div>
          {txnType === 'distribution' && canSeeBeneficiaries && (
            <SelectField
              label="Beneficiary (optional)"
              value={txnBen}
              onChange={(e) => setTxnBen(e.target.value)}
            >
              <option value="">Not to a registered beneficiary</option>
              {(bq.data?.beneficiaries ?? [])
                .filter((b) => b.status === 'active')
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
            </SelectField>
          )}
          <TextField
            label="Description"
            required
            value={txnDesc}
            onChange={(e) => setTxnDesc(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setTxnTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save entry
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
