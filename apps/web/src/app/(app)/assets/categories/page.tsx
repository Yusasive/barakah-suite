'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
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
import { api } from '@/lib/api';
import type { AssetCategory, DepreciationMethod } from '@/lib/assets-types';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

export default function AssetCategoriesPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const s = useSubmit();

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AssetCategory | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [method, setMethod] = useState<DepreciationMethod>('straight_line');
  const [assetClass, setAssetClass] = useState<'tangible' | 'intangible'>('tangible');
  const [life, setLife] = useState('36');
  const [residualPct, setResidualPct] = useState('0');
  const [assetAccountId, setAssetAccountId] = useState('');
  const [accumDepAccountId, setAccumDepAccountId] = useState('');
  const [depExpenseAccountId, setDepExpenseAccountId] = useState('');

  const q = useApi<{ categories: AssetCategory[] }>('/assets/categories');
  const accQ = useApi<{
    accounts: Array<{ id: string; code: string; name: string; type: string }>;
  }>('/accounting/accounts', undefined, {
    enabled: can('accounting:chart:read') || can('assets:asset:edit'),
  });
  const categories = q.data?.categories ?? [];
  const allAccounts = accQ.data?.accounts ?? [];
  const assetAccounts = allAccounts.filter((a) => a.type === 'asset');
  const expenseAccounts = allAccounts.filter((a) => a.type === 'expense');

  const openNew = () => {
    setEditing(null);
    setCode('');
    setName('');
    setMethod('straight_line');
    setAssetClass('tangible');
    setLife('36');
    setResidualPct('0');
    setAssetAccountId('');
    setAccumDepAccountId('');
    setDepExpenseAccountId('');
    setOpen(true);
  };

  const openEdit = (c: AssetCategory) => {
    setEditing(c);
    setCode(c.code ?? '');
    setName(c.name);
    setMethod(c.depreciationMethod);
    setAssetClass(c.assetClass ?? 'tangible');
    setLife(String(c.usefulLifeMonths));
    setResidualPct((c.residualValueBps / 100).toString());
    setAssetAccountId(c.assetAccountId ?? '');
    setAccumDepAccountId(c.accumDepAccountId ?? '');
    setDepExpenseAccountId(c.depExpenseAccountId ?? '');
    setOpen(true);
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      code: code.trim() || null,
      name: name.trim(),
      depreciationMethod: assetClass === 'intangible' ? 'straight_line' : method,
      assetClass,
      usefulLifeMonths: Number(life),
      residualValueBps: Math.round(Number(residualPct) * 100),
      assetAccountId: assetAccountId || null,
      accumDepAccountId: accumDepAccountId || null,
      depExpenseAccountId: depExpenseAccountId || null,
    };
    void s.run(async () => {
      if (editing) {
        await api(`/assets/categories/${editing.id}`, { method: 'PATCH', body });
        toast('Category updated');
      } else {
        await api('/assets/categories', { method: 'POST', body });
        toast('Category created');
      }
      setOpen(false);
      await qc.invalidateQueries();
    });
  };

  return (
    <>
      <PageHead
        title="Asset categories"
        sub="Default useful life, residual value percentage, and depreciation method inherited by new assets."
        actions={
          can('assets:asset:create') && (
            <Button onClick={openNew}>
              <Icon name="plus" size="sm" /> New category
            </Button>
          )
        }
      />

      <Card>
        {q.isPending ? (
          <Skeleton lines={5} />
        ) : q.isError ? (
          <Alert tone="danger">{q.error.message}</Alert>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Category</th>
                  <th>Method</th>
                  <th className="num-col">Useful life</th>
                  <th className="num-col">Residual %</th>
                  <th className="num-col">Assets</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{c.code ?? '—'}</td>
                    <td>
                      <strong>{c.name}</strong>
                    </td>
                    <td>
                      {c.assetClass === 'intangible' ? (
                        <Badge tone="warning">amortized</Badge>
                      ) : (
                        <Badge tone="info">{c.depreciationMethod.replace('_', ' ')}</Badge>
                      )}
                    </td>
                    <td className="num-col">{c.usefulLifeMonths} months</td>
                    <td className="num-col">{(c.residualValueBps / 100).toFixed(1)}%</td>
                    <td className="num-col">{c.assetCount}</td>
                    <td className="num-col">
                      {can('assets:asset:edit') && (
                        <Button small variant="ghost" onClick={() => openEdit(c)}>
                          Edit
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? 'Edit asset category' : 'New asset category'}
      >
        <form onSubmit={save}>
          <div className="form-grid">
            <TextField
              label="Code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. GEN"
            />
            <TextField
              label="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Generators & Solar"
              required
            />
            <SelectField
              label="Type of asset"
              value={assetClass}
              onChange={(e) => setAssetClass(e.target.value as 'tangible' | 'intangible')}
              hint={
                assetClass === 'intangible'
                  ? 'Software, licences, trademarks: amortized evenly over their life, to Amortization expense (6510) and Accumulated amortization (1630) unless you choose other accounts.'
                  : 'Equipment, vehicles, buildings: depreciated.'
              }
            >
              <option value="tangible">Tangible (depreciated)</option>
              <option value="intangible">Intangible (amortized)</option>
            </SelectField>
            {assetClass === 'tangible' && (
              <SelectField
                label="Depreciation method"
                value={method}
                onChange={(e) => setMethod(e.target.value as DepreciationMethod)}
              >
                <option value="straight_line">Straight line</option>
                <option value="reducing_balance">Reducing balance</option>
              </SelectField>
            )}
            <TextField
              label="Useful life (months)"
              type="number"
              min="1"
              max="600"
              value={life}
              onChange={(e) => setLife(e.target.value)}
              required
            />
            <TextField
              label="Default residual value (%)"
              type="number"
              step="0.5"
              min="0"
              max="99"
              value={residualPct}
              onChange={(e) => setResidualPct(e.target.value)}
            />
            <SelectField
              label="Fixed asset GL account (optional)"
              value={assetAccountId}
              onChange={(e) => setAssetAccountId(e.target.value)}
            >
              <option value="">Default (1600 Fixed Assets)</option>
              {assetAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Accum. depreciation GL account (optional)"
              value={accumDepAccountId}
              onChange={(e) => setAccumDepAccountId(e.target.value)}
            >
              <option value="">Default (1610 Accum. Depreciation)</option>
              {assetAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Depreciation expense GL account (optional)"
              value={depExpenseAccountId}
              onChange={(e) => setDepExpenseAccountId(e.target.value)}
            >
              <option value="">Default (6500 Depreciation)</option>
              {expenseAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </SelectField>
          </div>
          <div className="form-actions">
            <Button allowReadOnly type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={s.pending}>
              Save category
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
