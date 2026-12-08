'use client';
import {
  Badge,
  Button,
  Card,
  Modal,
  PageHead,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ExportRows } from '@/components/list-export';

interface TaxRate {
  id: string;
  code: string;
  name: string;
  tax_type: 'vat' | 'wht' | 'cit' | 'edt' | 'other';
  rate_bps: number;
  is_default: boolean;
  is_active: boolean;
}

export default function TaxSettingsPage() {
  const toast = useToast();
  const [rates, setRates] = useState<TaxRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [taxType, setTaxType] = useState<'vat' | 'wht' | 'cit' | 'edt' | 'other'>('vat');
  const [ratePct, setRatePct] = useState('7.5');
  const [isDefault, setIsDefault] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ taxRates: TaxRate[] }>('/accounting/tax-rates');
      setRates(res.taxRates);
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const bps = Math.round(Number(ratePct) * 100);
      await api('/accounting/tax-rates', {
        method: 'POST',
        body: { code: code.trim(), name: name.trim(), taxType, rateBps: bps, isDefault },
      });
      toast('Tax rate added', 'success');
      setOpen(false);
      setCode('');
      setName('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(r: TaxRate) {
    setBusy(true);
    try {
      await api(`/accounting/tax-rates/${r.id}`, {
        method: 'PATCH',
        body: { isActive: !r.is_active },
      });
      toast(`Updated ${r.code}`, 'info');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Tax Rates & Schedules"
        sub="Manage VAT, Withholding Tax (WHT), CIT, and Education Tax codes used across invoices and bills."
        actions={
          <div className="actions">
            <ExportRows
              fileName="tax-rates"
              rows={rates}
              columns={[
                { title: 'Code', value: (r) => r.code },
                { title: 'Name', value: (r) => r.name },
                { title: 'Type', value: (r) => r.tax_type.toUpperCase() },
                { title: 'Rate %', value: (r) => r.rate_bps / 100 },
                { title: 'Default', value: (r) => (r.is_default ? 'Yes' : 'No') },
                { title: 'Active', value: (r) => (r.is_active ? 'Yes' : 'No') },
              ]}
            />
            <Button onClick={() => setOpen(true)}>Add tax rate</Button>
          </div>
        }
      />

      {loading && <Skeleton lines={5} />}

      {!loading && (
        <Card>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Type</th>
                  <th className="num">Rate</th>
                  <th>Flags</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rates.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <code>{r.code}</code>
                    </td>
                    <td>
                      <strong>{r.name}</strong>
                    </td>
                    <td>{r.tax_type.toUpperCase()}</td>
                    <td className="num">{(r.rate_bps / 100).toFixed(2)}%</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <Badge tone={r.is_active ? 'success' : 'neutral'}>
                          {r.is_active ? 'Active' : 'Inactive'}
                        </Badge>
                        {r.is_default && <Badge tone="info">Default</Badge>}
                      </div>
                    </td>
                    <td>
                      <Button
                        small
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void toggleActive(r)}
                      >
                        {r.is_active ? 'Disable' : 'Enable'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Create tax rate">
        <form onSubmit={submit} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Tax code"
            required
            placeholder="e.g. WHT-NG-02"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <TextField
            label="Display name"
            required
            placeholder="WHT Construction (2%)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <SelectField
            label="Tax type"
            value={taxType}
            onChange={(e) => setTaxType(e.target.value as TaxRate['tax_type'])}
          >
            <option value="vat">VAT</option>
            <option value="wht">WHT (Withholding)</option>
            <option value="cit">CIT</option>
            <option value="edt">EDT</option>
            <option value="other">Other</option>
          </SelectField>
          <TextField
            label="Rate (%)"
            type="number"
            step="0.01"
            min="0"
            max="100"
            required
            value={ratePct}
            onChange={(e) => setRatePct(e.target.value)}
          />
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            Set as default for this tax type
          </label>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save tax rate
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
