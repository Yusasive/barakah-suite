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
  Stat,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { act, ApiError, get } from '@/lib/api';

type PlanTier = 'free' | 'starter' | 'growth' | 'enterprise' | 'foundation';
const TIER_ORDER: PlanTier[] = ['free', 'starter', 'growth', 'enterprise', 'foundation'];
const TIER_ICON: Record<string, string> = {
  free: 'sparkles',
  starter: 'store',
  growth: 'trending-up',
  enterprise: 'building-2',
  foundation: 'heart-handshake',
};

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
  { key: 'foundation', label: 'Zakah & Waqf workspace (charity interface)' },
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
  const tiers = [
    'all' as const,
    ...TIER_ORDER.filter((t) => (plans ?? []).some((p) => p.tier === t)),
  ];
  const groups = TIER_ORDER.map((t) => [t, visible.filter((p) => p.tier === t)] as const).filter(
    ([, l]) => l.length > 0,
  );

  return (
    <>
      <PageHead
        title="Plans and Pricing"
        sub="Edit subscription tiers, user limits, included modules, and monthly/annual Naira pricing. Price changes automatically version cleanly for new checkouts while preserving existing subscribers."
        actions={
          <Button onClick={openCreate}>
            <Icon name="plus" size="sm" /> New plan
          </Button>
        }
      />

      {plans && (
        <div className="stats">
          <Stat
            label="Plans on sale"
            icon="credit-card"
            value={plans.filter((p) => p.isActive).length}
          />
          <Stat
            label="Active subscribers"
            icon="users"
            chip="blue"
            value={plans.reduce((n, p) => n + p.activeSubscribers, 0)}
          />
          <Stat
            label="Most subscribed"
            icon="trending-up"
            chip="gold"
            value={
              [...plans].sort((x, y) => y.activeSubscribers - x.activeSubscribers)[0]
                ?.activeSubscribers
                ? [...plans].sort((x, y) => y.activeSubscribers - x.activeSubscribers)[0]!.name
                : 'None yet'
            }
          />
          <Stat
            label="Archived plans"
            icon="clock"
            value={plans.filter((p) => !p.isActive).length}
          />
        </div>
      )}

      <div className="page-tools">
        <div className="segmented" role="group" aria-label="Filter by tier">
          {tiers.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tierFilter === t}
              onClick={() => setTierFilter(t)}
            >
              {t === 'all' ? 'All tiers' : t}
              <span className="seg-count">
                {t === 'all'
                  ? (plans?.length ?? 0)
                  : (plans ?? []).filter((p) => p.tier === t).length}
              </span>
            </button>
          ))}
        </div>
      </div>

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
        groups.map(([tier, list]) => (
          <section key={tier} className="tier-group" aria-label={`${tier} plans`}>
            <h2>
              <Icon name={TIER_ICON[tier] ?? 'credit-card'} size="sm" />
              {tier} tier · {list.length} plan{list.length === 1 ? '' : 's'}
            </h2>
            <div className="plan-grid">
              {list.map((p) => {
                const v = p.currentVersion;
                const yearly = v ? BigInt(v.yearlyPrice) : 0n;
                const twelve = v ? BigInt(v.monthlyPrice) * 12n : 0n;
                const saving =
                  twelve > 0n && yearly < twelve ? Number(((twelve - yearly) * 100n) / twelve) : 0;
                const modules = p.modules.filter(
                  (m) => !ALL_MODULES.find((x) => x.key === m)?.core,
                );
                return (
                  <Card key={p.id} className={`plan-card${p.isActive ? '' : ' retired'}`}>
                    <div className="plan-card-head">
                      <div style={{ display: 'grid', gap: 2, minInlineSize: 0 }}>
                        <h3>{p.name}</h3>
                        <span className="mono muted">{p.key}</span>
                      </div>
                      <Badge tone={p.isActive ? 'success' : 'neutral'}>
                        {p.isActive ? 'Active' : 'Archived'}
                      </Badge>
                    </div>
                    <div className="plan-price">
                      <strong className="money">{v ? formatNaira(v.monthlyPrice) : '—'}</strong>
                      <span className="muted small">a month</span>
                    </div>
                    <span className="muted small">
                      {v ? `${formatNaira(v.yearlyPrice)} a year` : 'No price set'}
                      {saving > 0 ? ` · saves ${saving}%` : ''}
                    </span>
                    {p.description && (
                      <p className="small muted" style={{ margin: 0 }}>
                        {p.description}
                      </p>
                    )}
                    <div className="plan-facts">
                      <span>
                        <Icon name="users" size="sm" />
                        {p.userLimit === null ? 'Unlimited users' : `Up to ${p.userLimit} users`}
                      </span>
                      <span>
                        <Icon name="building-2" size="sm" />
                        {p.activeSubscribers} subscriber{p.activeSubscribers === 1 ? '' : 's'}
                      </span>
                      <span>
                        <Icon name="tag" size="sm" />v{v?.version ?? 1}
                      </span>
                    </div>
                    {modules.length > 0 && (
                      <div className="perm-chips" aria-label="Included modules">
                        {modules.map((m) => (
                          <span key={m} className="perm-chip" style={{ fontFamily: 'var(--font)' }}>
                            {ALL_MODULES.find((x) => x.key === m)?.label ?? m}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="plan-card-foot">
                      <Button small variant="secondary" onClick={() => setHistoryOf(p)}>
                        <Icon name="history" size="sm" />
                        Price history
                      </Button>
                      <Button small onClick={() => openEdit(p)}>
                        <Icon name="pencil" size="sm" />
                        Edit
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>
        ))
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
            <label className="check-row" style={{ paddingBlockEnd: 8 }}>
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
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={form.multi_currency}
                  onChange={(e) => setForm({ ...form, multi_currency: e.target.checked })}
                />
                <span className="small">Multi-currency</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={form.api_access}
                  onChange={(e) => setForm({ ...form, api_access: e.target.checked })}
                />
                <span className="small">API access</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={form.priority_support}
                  onChange={(e) => setForm({ ...form, priority_support: e.target.checked })}
                />
                <span className="small">Priority support</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={form.custom_pricing}
                  onChange={(e) => setForm({ ...form, custom_pricing: e.target.checked })}
                />
                <span className="small">Custom organisation pricing</span>
              </label>
              <label className="check-row">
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
