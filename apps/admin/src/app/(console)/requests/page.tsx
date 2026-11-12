'use client';
import { Alert, Badge, Button, EmptyState, PageHead, Skeleton, TextField } from '@barakah/ui';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, get, patch, qs } from '@/lib/api';
import { useDebounced } from '@/lib/use-debounced';

interface Enquiry {
  id: string;
  kind: string;
  name: string;
  email: string;
  phone: string | null;
  business: string | null;
  message: string | null;
  createdAt: string;
  handledAt: string | null;
  handledBy: string | null;
}
type Status = 'waiting' | 'handled' | 'all';
const PAGE = 25;
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Lagos',
  });

/** The leads: contact and demo requests from the public site (PRD WEB-005). Read the request, reply, then mark it dealt with. */
export default function RequestsPage() {
  const [status, setStatus] = useState<Status>('waiting');
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{ enquiries: Enquiry[]; more: boolean; waiting: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    () =>
      get<{ enquiries: Enquiry[]; more: boolean; waiting: number }>(
        `/admin/enquiries${qs({ status, search: term, limit: PAGE, offset })}`,
      )
        .then((d) => {
          setData(d);
          setError(null);
        })
        .catch((e: ApiError) => setError(e.message)),
    [status, term, offset],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const set = async (e: Enquiry, handled: boolean) => {
    setBusy(e.id);
    try {
      await patch(`/admin/enquiries/${e.id}`, { handled });
      await load();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHead
        title="Requests"
        sub="Contact and demo requests from the public site. Reply by e-mail or phone, then mark each as dealt with."
      />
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
          placeholder="Name, e-mail, business or message"
          autoComplete="off"
        />
        <div className="segmented" role="group" aria-label="Show requests">
          {(
            [
              ['waiting', data ? `Waiting (${data.waiting})` : 'Waiting'],
              ['handled', 'Dealt with'],
              ['all', 'All'],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              aria-pressed={status === v}
              onClick={() => {
                setStatus(v);
                setOffset(0);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {!data && !error ? (
        <Skeleton lines={5} />
      ) : data && data.enquiries.length === 0 ? (
        <EmptyState
          icon="inbox"
          title={
            term
              ? 'No request matches'
              : status === 'waiting'
                ? 'Nothing is waiting'
                : 'No requests here'
          }
        >
          {term
            ? 'Try another word.'
            : status === 'waiting'
              ? 'Every request has been dealt with. New ones from the site appear here.'
              : 'Requests from the site appear here.'}
        </EmptyState>
      ) : data ? (
        <>
          <ul className="leads">
            {data.enquiries.map((e) => (
              <li key={e.id} className={`lead${e.handledAt ? ' done' : ''}`}>
                <div className="lead-head">
                  <div>
                    <strong>{e.name}</strong>
                    {e.business && <span className="muted"> · {e.business}</span>}
                  </div>
                  <span className="lead-tags">
                    <Badge tone={e.kind === 'demo' ? 'info' : 'neutral'}>
                      {e.kind === 'demo' ? 'Demo' : 'Contact'}
                    </Badge>
                    {e.handledAt ? (
                      <Badge tone="success">Dealt with</Badge>
                    ) : (
                      <Badge tone="warning">Waiting</Badge>
                    )}
                  </span>
                </div>
                {e.message && <p className="lead-message">{e.message}</p>}
                <div className="lead-meta">
                  <a className="link" href={`mailto:${e.email}`}>
                    {e.email}
                  </a>
                  {e.phone && (
                    <a className="link" href={`tel:${e.phone.replace(/\s+/g, '')}`}>
                      {e.phone}
                    </a>
                  )}
                  <span className="muted small">{when(e.createdAt)}</span>
                </div>
                <div className="lead-foot">
                  {e.handledAt && (
                    <span className="muted small">
                      Dealt with {when(e.handledAt)}
                      {e.handledBy ? ` by ${e.handledBy}` : ''}
                    </span>
                  )}
                  <Button
                    small
                    variant={e.handledAt ? 'ghost' : 'secondary'}
                    loading={busy === e.id}
                    aria-label={`${e.handledAt ? 'Reopen' : 'Mark as dealt with'}: request from ${e.name}`}
                    onClick={() => void set(e, !e.handledAt)}
                  >
                    {e.handledAt ? 'Reopen' : 'Mark as dealt with'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <div className="pager">
            <span>
              Showing {offset + 1} to {offset + data.enquiries.length}
            </span>
            <span className="pager-btns">
              <Button
                small
                variant="secondary"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE))}
              >
                Previous
              </Button>
              <Button
                small
                variant="secondary"
                disabled={!data.more}
                onClick={() => setOffset(offset + PAGE)}
              >
                Next
              </Button>
            </span>
          </div>
        </>
      ) : null}
    </>
  );
}
