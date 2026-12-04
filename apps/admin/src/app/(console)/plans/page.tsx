'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Icon,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { act, ApiError, get } from '@/lib/api';

type PlanTier = 'free' | 'starter' | 'growth' | 'enterprise' | 'foundation';

interface PlanVersionRow {
  id: string;
  version: number;
  monthlyPrice: string;
  yearlyPrice: string;
  partnerMonthlyPrice: string;
  partnerYearlyPrice: string;
  isCurrent: boolean;
  createdAt: string;
}

interface AdminPlanRow {
  id: string;
  key: string;
  name: string;
  tier: PlanTier;
  description: string | null;
  userLimit: number | null;
  modules: string[];
  features: Record<string, boolean>;
  isActive: boolean;
  sortOrder: number;
  activeSubscribers: number;
  currentVersion: PlanVersionRow | null;
  versions: PlanVersionRow[];
}

const ALL_MODULES: Array<{ key: string; label: string; core?: boolean }> = [
  { key: 'dashboard', label: 'Dashboard', core: true },
  { key: 'reports', label: 'Reports', core: true },
  { key: 'org', label: 'Organization & Settings', core: true },
  { key: 'billing', label: 'Billing', core: true },
  { key: 'accounting', label: 'Accounting' },
  { key: 'hr', label: 'HR' },
  { key: 'payroll', label: 'Payroll' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'islamic', label: 'Zakah & Halal Finance' },
  { key: 'crm', label: 'CRM' },
  { key: 'assets', label: 'Fixed Assets' },
  { key: 'projects', label: 'Projects' },
  { key: 'documents', label: 'Documents' },
  { key: 'funding', label: 'Readiness & Funding' },
  { key: 'budgeting', label: 'Budgeting' },
  { key: 'qhse', label: 'QHSE' },
];

const koboToInput = (kobo: string | undefined): string => {
  if (!kobo) return '0';
  const v = BigInt(kobo);
  const whole = (v / 100n).toString();
  const frac = (v % 100n).toString().padStart(2, '0');
  return frac === '00' ? whole : `${whole}.${frac}`;
};

interface FormState {
  key: string;
  name: string;
  tier: PlanTier;
  description: string;
  unlimitedUsers: boolean;
  userLimit: string;
  monthlyNaira: string;
  yearlyNaira: string;
  partnerMonthlyNaira: string;
  partnerYearlyNaira: string;
  modules: string[];
  multi_currency: boolean;
  api_access: boolean;
  priority_support: boolean;
  custom_pricing: boolean;
  isActive: boolean;
  sortOrder: string;
}

const EMPTY_FORM: FormState = {
  key: '',
  name: '',
  tier: 'starter',
  description: '',
  unlimitedUsers: false,
  userLimit: '1',
  monthlyNaira: '0',
  yearlyNaira: '0',
  partnerMonthlyNaira: '0',
  partnerYearlyNaira: '0',
  modules: ['dashboard', 'reports', 'org', 'billing', 'accounting'],
  multi_currency: false,
  api_access: false,
  priority_support: false,
  custom_pricing: false,
  isActive: true,
  sortOrder: '10',
};

export default function AdminPlansPage() {
  const toast = useToast();
  const [plans, setPlans] = useState<AdminPlanRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tierFilter, setTierFilter] = useState<'all' | PlanTier>('all');
  const [editing, setEditing] = useState<AdminPlanRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [historyOf, setHistoryOf] = useState<AdminPlanRow | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const load = useCallback(
    () =>
      get<{ plans: AdminPlanRow[] }>('/admin/plans')
        .then((r) => {
          setPlans(r.plans);
          setError(null);
        })
        .catch((e: ApiError) => setError(e.message)),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const openEdit = (p: AdminPlanRow) => {
    setCreating(false);
    setEditing(p);
    setForm({
      key: p.key,
      name: p.name,
      tier: p.tier,
      description: p.description ?? '',
      unlimitedUsers: p.userLimit === null,
      userLimit: p.userLimit === null ? '10' : String(p.userLimit),
      monthlyNaira: koboToInput(p.currentVersion?.monthlyPrice),
      yearlyNaira: koboToInput(p.currentVersion?.yearlyPrice),
      partnerMonthlyNaira: koboToInput(p.currentVersion?.partnerMonthlyPrice),
      partnerYearlyNaira: koboToInput(p.currentVersion?.partnerYearlyPrice),
      modules: [...new Set(['dashboard', 'reports', 'org', 'billing', ...p.modules])],
      multi_currency: Boolean(p.features.multi_currency),
      api_access: Boolean(p.features.api_access),
      priority_support: Boolean(p.features.priority_support),
      custom_pricing: Boolean(p.features.custom_pricing),
      isActive: p.isActive,
      sortOrder: String(p.sortOrder),
    });
  };

  const openCreate = () => {
    setEditing(null);
    setCreating(true);
    setForm({ ...EMPTY_FORM, sortOrder: String(plans?.length ?? 11) });
  };

  const applyTenPercentYearlyAndPartner = () => {
    const m = parseNairaToKobo(form.monthlyNaira || '0');
    if (m === null) {
      toast('Enter a valid monthly naira amount first.', 'danger');
      return;
    }
    const y = (m * 12n * 9n) / 10n;
    const pm = m / 3n;
    const py = y / 3n;
    setForm((prev) => ({
      ...prev,
      yearlyNaira: koboToInput(y.toString()),
      partnerMonthlyNaira: koboToInput(pm.toString()),
      partnerYearlyNaira: koboToInput(py.toString()),
    }));
  };

  const toggleModule = (modKey: string, core?: boolean) => {
    if (core) return;
    setForm((prev) => ({
      ...prev,
      modules: prev.modules.includes(modKey)
        ? prev.modules.filter((m) => m !== modKey)
        : [...prev.modules, modKey],
    }));
  };

  const submitForm = async (e: FormEvent) => {
    e.preventDefault();
    const monthlyKobo = parseNairaToKobo(form.monthlyNaira || '0');
    const yearlyKobo = parseNairaToKobo(form.yearlyNaira || '0');
    const partnerMonthlyKobo = parseNairaToKobo(form.partnerMonthlyNaira || '0');
    const partnerYearlyKobo = parseNairaToKobo(form.partnerYearlyNaira || '0');
    if (
      monthlyKobo === null ||
      yearlyKobo === null ||
      partnerMonthlyKobo === null ||
      partnerYearlyKobo === null
    ) {
      toast('One or more price fields contain an invalid Naira amount.', 'danger');
      return;
    }
    const userLimit = form.unlimitedUsers ? null : Number(form.userLimit);
    if (!form.unlimitedUsers && (!Number.isInteger(userLimit) || (userLimit ?? 0) <= 0)) {
      toast('User limit must be a positive whole number or Unlimited.', 'danger');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        tier: form.tier,
        description: form.description.trim() || null,
        userLimit,
        modules: form.modules,
        features: {
          multi_currency: form.multi_currency,
          api_access: form.api_access,
          priority_support: form.priority_support,
          custom_pricing: form.custom_pricing,
        },
        monthlyPrice: monthlyKobo.toString(),
        yearlyPrice: yearlyKobo.toString(),
        partnerMonthlyPrice: partnerMonthlyKobo.toString(),
        partnerYearlyPrice: partnerYearlyKobo.toString(),
        isActive: form.isActive,
        sortOrder: Number(form.sortOrder) || 0,
      };
      if (editing) {
        await act('PATCH', `/admin/plans/${editing.id}`, payload);
        toast(`Saved updates to ${payload.name}`, 'success');
        setEditing(null);
      } else {
        await act('POST', '/admin/plans', { ...payload, key: form.key.trim() });
        toast(`Created plan ${payload.name}`, 'success');
        setCreating(false);
      }
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setSaving(false);
    }
  };

  const visible = (plans ?? []).filter((p) => tierFilter === 'all' || p.tier === tierFilter);

  return (
    <>
      <PageHead
        title="Plans and Pricing"
        sub="Edit subscription tiers, user limits, included modules, and monthly/annual Naira pricing. Price changes automatically version cleanly for new checkouts while preserving existing subscribers."
        actions={
          <div className="actions">
            <div className="segmented" role="group" aria-label="Filter by tier">
              {(['all', 'free', 'starter', 'growth', 'enterprise'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tierFilter === t}
                  onClick={() => setTierFilter(t)}
                >
                  {t === 'all' ? 'All' : t[0]!.toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
            <Button onClick={openCreate}>
              <Icon name="plus" size="sm" /> New plan
            </Button>
          </div>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}

      {!plans ? (
        <Card>
          <Skeleton lines={6} />
        </Card>
      ) : visible.length === 0 ? (
        <Card>
          <EmptyState icon="credit-card" title="No plans match this filter">
            Switch tier filters or create a new plan package.
          </EmptyState>
        </Card>
      ) : (
        <Card>
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Plan</th>
                  <th>Tier</th>
                  <th>Users</th>
                  <th className="num-col">Monthly (₦)</th>
                  <th className="num-col">Annual (₦)</th>
                  <th>Version</th>
                  <th className="num-col">Subscribers</th>
                  <th>Status</th>
                  <th className="num-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div>
                        <strong>{p.name}</strong> <span className="muted small">({p.key})</span>
                      </div>
                      {p.description && <div className="small muted">{p.description}</div>}
                    </td>
                    <td>
                      <Badge tone="neutral">{p.tier}</Badge>
                    </td>
                    <td>{p.userLimit === null ? 'Unlimited' : `Up to ${p.userLimit}`}</td>
                    <td className="num-col money">
                      {p.currentVersion ? formatNaira(p.currentVersion.monthlyPrice) : '—'}
                    </td>
                    <td className="num-col money">
                      {p.currentVersion ? formatNaira(p.currentVersion.yearlyPrice) : '—'}
                    </td>
                    <td>v{p.currentVersion?.version ?? 1}</td>
                    <td className="num-col num">{p.activeSubscribers}</td>
                    <td>
                      <Badge tone={p.isActive ? 'success' : 'neutral'}>
                        {p.isActive ? 'Active' : 'Archived'}
                      </Badge>
                    </td>
                    <td className="num-col">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        <Button small variant="secondary" onClick={() => setHistoryOf(p)}>
                          History
                        </Button>
                        <Button small onClick={() => openEdit(p)}>
                          Edit
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal
        open={Boolean(editing) || creating}
        onClose={() => {
          setEditing(null);
          setCreating(false);
        }}
        title={editing ? `Edit ${editing.name}` : 'Create new plan'}
      >
        <form onSubmit={submitForm} style={{ display: 'grid', gap: 14 }}>
          {creating && (
            <TextField
              label="Plan key"
              name="key"
              required
              value={form.key}
              onChange={(e) => setForm({ ...form, key: e.target.value })}
              placeholder="e.g. starter-plus"
              hint="Lowercase letters, numbers and hyphens. Cannot be changed later."
            />
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <TextField
              label="Display name"
              name="name"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <SelectField
              label="Tier"
              name="tier"
              value={form.tier}
              onChange={(e) => setForm({ ...form, tier: e.target.value as PlanTier })}
            >
              <option value="free">Free</option>
              <option value="starter">Starter</option>
              <option value="growth">Growth</option>
              <option value="enterprise">Enterprise</option>
              <option value="foundation">Foundation</option>
            </SelectField>
          </div>
          <TextField
            label="Package description"
            name="description"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Summary shown on pricing cards"
          />

          <div
            style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, alignItems: 'end' }}
          >
            <TextField
              label="User limit"
              name="userLimit"
              type="number"
              min={1}
              disabled={form.unlimitedUsers}
              value={form.userLimit}
              onChange={(e) => setForm({ ...form, userLimit: e.target.value })}
            />
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, paddingBlockEnd: 8 }}>
              <input
                type="checkbox"
                checked={form.unlimitedUsers}
                onChange={(e) => setForm({ ...form, unlimitedUsers: e.target.checked })}
              />
              <span>Unlimited users</span>
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <MoneyField
              label="Monthly price (₦)"
              name="monthlyNaira"
              required
              value={form.monthlyNaira}
              onChange={(e) => setForm({ ...form, monthlyNaira: e.target.value })}
            />
            <MoneyField
              label="Annual price (₦)"
              name="yearlyNaira"
              required
              value={form.yearlyNaira}
              onChange={(e) => setForm({ ...form, yearlyNaira: e.target.value })}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button small type="button" variant="ghost" onClick={applyTenPercentYearlyAndPartner}>
              Auto-fill 10% annual discount & 1/3 partner share
            </Button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <MoneyField
              label="Partner monthly share (₦)"
              name="partnerMonthlyNaira"
              required
              value={form.partnerMonthlyNaira}
              onChange={(e) => setForm({ ...form, partnerMonthlyNaira: e.target.value })}
            />
            <MoneyField
              label="Partner annual share (₦)"
              name="partnerYearlyNaira"
              required
              value={form.partnerYearlyNaira}
              onChange={(e) => setForm({ ...form, partnerYearlyNaira: e.target.value })}
            />
          </div>

          <div>
            <div className="small" style={{ fontWeight: 600, marginBlockEnd: 6 }}>
              Included modules
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
                gap: 6,
              }}
            >
              {ALL_MODULES.map((m) => (
                <label key={m.key} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    disabled={m.core}
                    checked={form.modules.includes(m.key)}
                    onChange={() => toggleModule(m.key, m.core)}
                  />
                  <span className="small">
                    {m.label}
                    {m.core ? ' (core)' : ''}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <div className="small" style={{ fontWeight: 600, marginBlockEnd: 6 }}>
              Feature flags & visibility
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={form.multi_currency}
                  onChange={(e) => setForm({ ...form, multi_currency: e.target.checked })}
                />
                <span className="small">Multi-currency</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={form.api_access}
                  onChange={(e) => setForm({ ...form, api_access: e.target.checked })}
                />
                <span className="small">API access</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={form.priority_support}
                  onChange={(e) => setForm({ ...form, priority_support: e.target.checked })}
                />
                <span className="small">Priority support</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={form.custom_pricing}
                  onChange={(e) => setForm({ ...form, custom_pricing: e.target.checked })}
                />
                <span className="small">Custom organisation pricing</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />
                <span className="small">Active on pricing page</span>
              </label>
            </div>
          </div>

          <TextField
            label="Sort order"
            name="sortOrder"
            type="number"
            min={0}
            value={form.sortOrder}
            onChange={(e) => setForm({ ...form, sortOrder: e.target.value })}
          />

          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setEditing(null);
                setCreating(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {editing ? 'Save plan & pricing' : 'Create plan'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(historyOf)}
        onClose={() => setHistoryOf(null)}
        title={historyOf ? `${historyOf.name} — Version history` : 'Version history'}
      >
        {historyOf && (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th className="num-col">Monthly</th>
                  <th className="num-col">Yearly</th>
                  <th className="num-col">Partner monthly</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {historyOf.versions.map((v) => (
                  <tr key={v.id}>
                    <td>v{v.version}</td>
                    <td className="num-col money">{formatNaira(v.monthlyPrice)}</td>
                    <td className="num-col money">{formatNaira(v.yearlyPrice)}</td>
                    <td className="num-col money">{formatNaira(v.partnerMonthlyPrice)}</td>
                    <td>
                      <Badge tone={v.isCurrent ? 'success' : 'neutral'}>
                        {v.isCurrent ? 'Current' : 'Historical'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </>
  );
}
