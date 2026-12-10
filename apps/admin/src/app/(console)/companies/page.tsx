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
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { act, ApiError, download, get, qs } from '@/lib/api';
import {
  type Alerts,
  ATTENTION_LABEL,
  type CompanyRow,
  type Counts,
  day,
  type Facets,
  FILTER_KEYS,
  type Filters,
  LIFECYCLE,
  relative,
  when,
} from '@/lib/companies';
import { BulkBar } from '@/components/company/bulk-bar';
import { SavedViews } from '@/components/company/saved-views';
import { useDebounced } from '@/lib/use-debounced';

const PAGE = 25;
type Page = {
  companies: CompanyRow[];
  total: number;
  more: boolean;
  counts: Counts;
  permissions: string[];
};

const TABS: Array<{ key: string; label: string; count: keyof Counts; set: Filters }> = [
  { key: 'all', label: 'All', count: 'all', set: {} },
  {
    key: 'trial',
    label: 'Trials ending soon',
    count: 'trialEnding',
    set: { attention: 'trial_ending' },
  },
  {
    key: 'plan',
    label: 'Plans ending soon',
    count: 'planEnding',
    set: { attention: 'plan_ending', sort: 'plan_ending' },
  },
  { key: 'overdue', label: 'Payment overdue', count: 'overdue', set: { status: 'past_due' } },
  { key: 'expired', label: 'Expired', count: 'expired', set: { status: 'expired' } },
  { key: 'suspended', label: 'Suspended', count: 'suspended', set: { status: 'suspended' } },
];

function activeTab(f: Filters): string {
  if (f.status === 'past_due') return 'overdue';
  if (f.status === 'expired') return 'expired';
  if (f.status === 'suspended') return 'suspended';
  if (f.attention === 'trial_ending' && !f.status) return 'trial';
  if (f.attention === 'plan_ending' && !f.status) return 'plan';
  return !f.status && !f.attention ? 'all' : '';
}

function CompaniesList() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const toast = useToast();

  // Everything the list shows is in the address: filters, sort and page. Typing in the search box is debounced into it.
  const filters = useMemo(() => {
    const f: Filters = {};
    for (const k of FILTER_KEYS) {
      const v = params.get(k);
      if (v) f[k] = v;
    }
    return f;
  }, [params]);
  const offset = Math.max(0, Number(params.get('offset') ?? 0) || 0);
  const [search, setSearch] = useState(filters.search ?? '');
  const term = useDebounced(search.trim());

  const go = useCallback(
    (next: Filters, nextOffset = 0) => {
      const q = qs({ ...next, offset: nextOffset || undefined });
      router.replace(`${path}${q}`, { scroll: false });
    },
    [router, path],
  );
  useEffect(() => {
    if ((filters.search ?? '') !== term) go({ ...filters, search: term || undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term]);

  const [data, setData] = useState<Page | null>(null);
  const [facets, setFacets] = useState<Facets | null>(null);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [ticked, setTicked] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);

  const [addOpen, setAddOpen] = useState(false);
  const [bizName, setBizName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [planKey, setPlanKey] = useState('');
  const [partnerCode, setPartnerCode] = useState('');
  const [partnerOpts, setPartnerOpts] = useState<PartnerOption[] | null>(null);
  const [adding, setAdding] = useState(false);

  // the partners a new business can be credited to, fetched when the form opens
  useEffect(() => {
    if (!addOpen) return;
    get<{ partners: PartnerOption[] }>('/admin/onboarding/partner-options')
      .then((d) => setPartnerOpts(d.partners))
      .catch(() => setPartnerOpts([]));
  }, [addOpen]);
  const pickedPartner = partnerOpts?.find((o) => o.referralCode === partnerCode);

  useEffect(() => {
    get<Facets>('/admin/companies/facets')
      .then(setFacets)
      .catch(() => undefined);
    get<Alerts>('/admin/companies/alerts')
      .then(setAlerts)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    let live = true;
    setError(null);
    get<Page>(`/admin/companies${qs({ ...filters, limit: PAGE, offset })}`)
      .then((d) => live && setData(d))
      .catch((e: ApiError) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [filters, offset, reloadKey]);
  // a different page or filter is a different set of rows, so ticks do not carry over
  useEffect(() => setTicked([]), [filters, offset]);

  const set = (k: keyof Filters, v: string) => go({ ...filters, [k]: v || undefined });
  const tab = activeTab(filters);
  const anyFilter = FILTER_KEYS.some((k) => k !== 'sort' && filters[k]);
  const attention = alerts
    ? alerts.trialEnding.length +
      alerts.overdue.length +
      alerts.payments.length +
      alerts.mismatches.length +
      alerts.emails.length
    : 0;

  const exportCsv = async () => {
    setExporting(true);
    try {
      await download(`/admin/companies/export${qs(filters)}`, 'companies.csv');
      toast('Spreadsheet saved');
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'The spreadsheet could not be made', 'danger');
    } finally {
      setExporting(false);
    }
  };

  const addCompany = async (e: FormEvent) => {
    e.preventDefault();
    setAdding(true);
    try {
      await act('POST', '/admin/companies', {
        businessName: bizName.trim(),
        ownerName: ownerName.trim(),
        email: ownerEmail.trim(),
        phone: ownerPhone.trim(),
        password: ownerPassword,
        planKey: planKey.trim() || undefined,
        referralCode: partnerCode || undefined,
      });
      toast(
        pickedPartner
          ? `Onboarded "${bizName.trim()}" for ${pickedPartner.name}`
          : `Onboarded "${bizName.trim()}"`,
        'success',
      );
      setAddOpen(false);
      setBizName('');
      setOwnerName('');
      setOwnerEmail('');
      setOwnerPhone('');
      setOwnerPassword('');
      setPlanKey('');
      setPartnerCode('');
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setAdding(false);
    }
  };

  return (
    <>
      <PageHead
        title="Companies"
        sub="Every business on the platform. Open one to see its people, plan and billing."
        actions={
          <div className="actions">
            <Button onClick={() => setAddOpen(true)}>Add company</Button>
            <Button variant="secondary" loading={exporting} onClick={() => void exportCsv()}>
              <Icon name="download" size="sm" /> Export spreadsheet
            </Button>
          </div>
        }
      />

      <nav className="tabs" aria-label="Quick views">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className="tab"
            aria-current={tab === t.key ? 'page' : undefined}
            onClick={() =>
              go({ ...filters, status: undefined, attention: undefined, sort: undefined, ...t.set })
            }
          >
            {t.label}
            {data && <span className="tab-count">{data.counts[t.count]}</span>}
          </button>
        ))}
      </nav>

      {attention > 0 && alerts && (
        <Card title="Needs attention">
          <div className="attention-grid">
            {alerts.trialEnding.length > 0 && (
              <div>
                <h3>Trials ending within 3 days</h3>
                <ul className="list">
                  {alerts.trialEnding.map((c) => (
                    <li key={c.id}>
                      <Link className="link" href={`/companies/${c.id}`}>
                        {c.name}
                      </Link>
                      <span className="muted small">ends {relative(c.endsAt)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {alerts.overdue.length > 0 && (
              <div>
                <h3>Payment overdue</h3>
                <ul className="list">
                  {alerts.overdue.map((c) => (
                    <li key={c.id}>
                      <Link className="link" href={`/companies/${c.id}`}>
                        {c.name}
                      </Link>
                      <span className="muted small">since {day(c.endsAt)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {(alerts.payments.length > 0 || alerts.mismatches.length > 0) && (
              <div>
                <h3>Payment problems, last 14 days</h3>
                <ul className="list">
                  {alerts.mismatches.map((m) => (
                    <li key={`${m.id}${m.at}`}>
                      <Link className="link" href={`/companies/${m.id}`}>
                        {m.name}
                      </Link>
                      <span className="muted small">paid the wrong amount, {when(m.at)}</span>
                    </li>
                  ))}
                  {alerts.payments.map((p) => (
                    <li key={p.at + p.type}>
                      <span>{p.type}</span>
                      <span className="muted small">
                        {p.status}, {when(p.at)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {alerts.emails.length > 0 && (
              <div>
                <h3>E-mails that did not arrive, last 7 days</h3>
                <ul className="list">
                  {alerts.emails.map((c) => (
                    <li key={c.id}>
                      <Link className="link" href={`/companies/${c.id}`}>
                        {c.name}
                      </Link>
                      <span className="muted small">{c.count} failed</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Card>
      )}

      <SavedViews
        filters={filters}
        apply={(f) => {
          setSearch(f.search ?? '');
          go(f);
        }}
      />

      <div className="toolbar filter-bar">
        <TextField
          grow
          label="Search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Business name or anyone's e-mail"
          autoComplete="off"
        />
        <SelectField
          label="Status"
          value={filters.status ?? ''}
          onChange={(e) => set('status', e.target.value)}
        >
          <option value="">Any</option>
          {(
            [
              'trialing',
              'active',
              'past_due',
              'expired',
              'cancelled',
              'none',
              'suspended',
              'closed',
            ] as const
          ).map((s) => (
            <option key={s} value={s}>
              {LIFECYCLE[s].label}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Plan"
          value={filters.plan ?? ''}
          onChange={(e) => set('plan', e.target.value)}
        >
          <option value="">Any</option>
          {facets?.plans.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="State"
          value={filters.state ?? ''}
          onChange={(e) => set('state', e.target.value)}
        >
          <option value="">Any</option>
          {facets?.states.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Worth a look"
          value={filters.attention ?? ''}
          onChange={(e) => set('attention', e.target.value)}
        >
          <option value="">Anything</option>
          {Object.entries(ATTENTION_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Tag"
          value={filters.tag ?? ''}
          onChange={(e) => set('tag', e.target.value)}
        >
          <option value="">Any</option>
          {facets?.tags.map((t) => (
            <option key={t.tag} value={t.tag}>
              {t.tag} ({t.count})
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Looked after by"
          value={filters.assignee ?? ''}
          onChange={(e) => set('assignee', e.target.value)}
        >
          <option value="">Anyone</option>
          <option value="me">Me</option>
          <option value="none">Nobody yet</option>
          {facets?.staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Sort by"
          value={filters.sort ?? 'newest'}
          onChange={(e) => set('sort', e.target.value === 'newest' ? '' : e.target.value)}
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="name">Name, A to Z</option>
          <option value="trial_ending">Trial ending soonest</option>
          <option value="plan_ending">Plan ending soonest</option>
          <option value="people">Most people</option>
          <option value="last_active">Most recently active</option>
        </SelectField>
        {anyFilter && (
          <Button
            variant="ghost"
            onClick={() => {
              setSearch('');
              go({});
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      {error && <Alert tone="danger">{error}</Alert>}
      {!data && !error ? (
        <Skeleton lines={6} />
      ) : data && data.companies.length === 0 ? (
        <EmptyState
          icon="building-2"
          title={anyFilter ? 'No business matches' : 'No businesses yet'}
        >
          {anyFilter
            ? 'Try fewer filters, or part of the name or an e-mail.'
            : 'Businesses appear here as they sign up.'}
        </EmptyState>
      ) : data ? (
        <>
          {ticked.length > 0 && (
            <BulkBar
              ids={ticked}
              permissions={data.permissions}
              staff={facets?.staff ?? []}
              clear={() => setTicked([])}
              onDone={() => setReloadKey((k) => k + 1)}
            />
          )}
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Companies">
            <table className="table">
              <caption className="visually-hidden">Companies</caption>
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Tick every business on this page"
                      checked={data.companies.length > 0 && ticked.length === data.companies.length}
                      onChange={(e) =>
                        setTicked(e.target.checked ? data.companies.map((c) => c.id) : [])
                      }
                    />
                  </th>
                  <th>Business</th>
                  <th>Owner</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th className="num-col">People</th>
                  <th>Last active</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {data.companies.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Tick ${c.name}`}
                        checked={ticked.includes(c.id)}
                        onChange={(e) =>
                          setTicked((t) =>
                            e.target.checked ? [...t, c.id] : t.filter((x) => x !== c.id),
                          )
                        }
                      />
                    </td>
                    <td>
                      <span className="party">
                        <span className="party-badge" aria-hidden="true">
                          {(c.name.trim()[0] ?? '?').toUpperCase()}
                        </span>
                        <span>
                          <Link className="link" href={`/companies/${c.id}`}>
                            <strong>{c.name}</strong>
                          </Link>
                          {c.state && (
                            <>
                              <br />
                              <span className="muted small">{c.state}</span>
                            </>
                          )}
                          <span className="chips">
                            {c.signals.stalled && <Badge tone="warning">No invoice yet</Badge>}
                            {c.signals.unverified && (
                              <Badge tone="info">E-mail not confirmed</Badge>
                            )}
                            {c.signals.inactive && <Badge tone="warning">Gone quiet</Badge>}
                            {c.tags.map((t) => (
                              <Badge key={t}>{t}</Badge>
                            ))}
                          </span>
                        </span>
                      </span>
                    </td>
                    <td>
                      {c.ownerEmail ?? '—'}
                      {c.assignee && (
                        <>
                          <br />
                          <span className="muted small">looked after by {c.assignee.name}</span>
                        </>
                      )}
                    </td>
                    <td>{c.plan ?? '—'}</td>
                    <td>
                      <Badge tone={LIFECYCLE[c.lifecycle].tone}>
                        {LIFECYCLE[c.lifecycle].label}
                      </Badge>
                      {c.lifecycle === 'trialing' && c.trialEndsAt && (
                        <>
                          <br />
                          <span className="muted small">
                            ends {day(c.trialEndsAt)}
                            {c.signals.trialEnding ? ', soon' : ''}
                          </span>
                        </>
                      )}
                      {c.lifecycle !== 'trialing' && c.planEndsAt && (
                        <>
                          <br />
                          <span className="muted small">
                            {c.lifecycle === 'active' ? 'ends' : 'ended'} {day(c.planEndsAt)}
                            {c.signals.planEnding ? ', soon' : ''}
                          </span>
                        </>
                      )}
                    </td>
                    <td className="num-col">{c.people}</td>
                    <td title={c.lastActiveAt ? when(c.lastActiveAt) : undefined}>
                      {relative(c.lastActiveAt)}
                    </td>
                    <td>{day(c.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span>
              Showing {offset + 1} to {offset + data.companies.length} of {data.total}
            </span>
            <span className="pager-btns">
              <button
                className="btn btn-secondary btn-sm"
                disabled={offset === 0}
                onClick={() => go(filters, Math.max(0, offset - PAGE))}
              >
                Previous
              </button>
              <button
                className="btn btn-secondary btn-sm"
                disabled={!data.more}
                onClick={() => go(filters, offset + PAGE)}
              >
                Next
              </button>
            </span>
          </div>
        </>
      ) : null}

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Onboard new business">
        <form onSubmit={addCompany} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Business name"
            required
            value={bizName}
            onChange={(e) => setBizName(e.target.value)}
          />
          <TextField
            label="Owner full name"
            required
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
          />
          <TextField
            label="Owner e-mail"
            type="email"
            required
            value={ownerEmail}
            onChange={(e) => setOwnerEmail(e.target.value)}
          />
          <TextField
            label="Owner phone (e.g. +2348012345678)"
            required
            value={ownerPhone}
            onChange={(e) => setOwnerPhone(e.target.value)}
          />
          <TextField
            label="Initial password (min 12 chars)"
            type="password"
            required
            value={ownerPassword}
            onChange={(e) => setOwnerPassword(e.target.value)}
          />
          <TextField
            label="Plan key (optional)"
            placeholder="e.g. starter, growth, enterprise"
            value={planKey}
            onChange={(e) => setPlanKey(e.target.value)}
          />
          <SelectField
            label="Partner (optional)"
            value={partnerCode}
            onChange={(e) => setPartnerCode(e.target.value)}
            disabled={!partnerOpts}
          >
            <option value="">{partnerOpts ? 'No partner' : 'Loading partners…'}</option>
            {partnerOpts?.map((o) => (
              <option key={o.id} value={o.referralCode}>
                {o.name}
                {o.organizationName ? ` · ${o.organizationName}` : ''} ({o.referralCode})
              </option>
            ))}
          </SelectField>
          <p className="small muted" style={{ margin: '-6px 0 0' }}>
            {pickedPartner && !pickedPartner.activated
              ? `${pickedPartner.name} is still onboarding: this business is credited to them now, and commission starts once they are activated.`
              : 'The partner who brought this business in. They earn commission on its subscription payments.'}
          </p>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={adding}>
              Create company
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

interface PartnerOption {
  id: string;
  name: string;
  organizationName: string | null;
  referralCode: string;
  category: string;
  activated: boolean;
}

export default function CompaniesPage() {
  return (
    <Suspense fallback={<Skeleton lines={6} />}>
      <CompaniesList />
    </Suspense>
  );
}
