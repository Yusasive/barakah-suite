'use client';
import { Alert, Badge, EmptyState, PageHead, Skeleton, TextField } from '@barakah/ui';
import { useEffect, useState } from 'react';
import { ApiError, get, qs } from '@/lib/api';
import { useDebounced } from '@/lib/use-debounced';

interface Company {
  id: string;
  name: string;
  status: string;
  state: string | null;
  createdAt: string;
  plan: string | null;
  subscription: string | null;
  trialEndsAt: string | null;
  people: number;
  ownerEmail: string | null;
}
const PAGE = 25;
const SUB: Record<
  string,
  { label: string; tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral' }
> = {
  active: { label: 'Paying', tone: 'success' },
  trialing: { label: 'On a trial', tone: 'info' },
  past_due: { label: 'Payment overdue', tone: 'warning' },
  expired: { label: 'Expired', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  });

/** Every business on the platform, newest first. Read-only in this milestone; changing a business comes with the full console. */
export default function CompaniesPage() {
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ companies: Company[]; more: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    get<{ companies: Company[]; more: boolean }>(
      `/admin/companies${qs({ search: term, limit: PAGE, offset })}`,
    )
      .then((d) => live && setData(d))
      .catch((e: ApiError) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [term, offset]);

  return (
    <>
      <PageHead title="Companies" sub="Every business on the platform, newest first." />
      <div className="toolbar">
        <TextField
          grow
          label="Search"
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOffset(0);
          }}
          placeholder="Business name or owner’s e-mail"
          autoComplete="off"
        />
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {!data && !error ? (
        <Skeleton lines={6} />
      ) : data && data.companies.length === 0 ? (
        <EmptyState icon="building-2" title={term ? 'No business matches' : 'No businesses yet'}>
          {term
            ? 'Try part of the name, or the owner’s e-mail.'
            : 'Businesses appear here as they sign up.'}
        </EmptyState>
      ) : data ? (
        <>
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Companies">
            <table className="table">
              <caption className="visually-hidden">Companies</caption>
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Owner</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th className="num-col">People</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {data.companies.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <span className="party">
                        <span className="party-badge" aria-hidden="true">
                          {(c.name.trim()[0] ?? '?').toUpperCase()}
                        </span>
                        <span>
                          <strong>{c.name}</strong>
                          {c.state && (
                            <>
                              <br />
                              <span className="muted small">{c.state}</span>
                            </>
                          )}
                        </span>
                      </span>
                    </td>
                    <td>{c.ownerEmail ?? '—'}</td>
                    <td>{c.plan ?? '—'}</td>
                    <td>
                      {c.status !== 'active' ? (
                        <Badge tone="danger">
                          {c.status === 'suspended' ? 'Suspended' : 'Closed'}
                        </Badge>
                      ) : c.subscription ? (
                        <Badge tone={SUB[c.subscription]?.tone ?? 'neutral'}>
                          {SUB[c.subscription]?.label ?? c.subscription}
                        </Badge>
                      ) : (
                        <span className="muted">No plan</span>
                      )}
                      {c.subscription === 'trialing' && c.trialEndsAt && (
                        <>
                          <br />
                          <span className="muted small">ends {day(c.trialEndsAt)}</span>
                        </>
                      )}
                    </td>
                    <td className="num-col">{c.people}</td>
                    <td>{day(c.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span>
              Showing {offset + 1} to {offset + data.companies.length}
            </span>
            <span className="pager-btns">
              <button
                className="btn btn-secondary btn-sm"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE))}
              >
                Previous
              </button>
              <button
                className="btn btn-secondary btn-sm"
                disabled={!data.more}
                onClick={() => setOffset(offset + PAGE)}
              >
                Next
              </button>
            </span>
          </div>
        </>
      ) : null}
    </>
  );
}
