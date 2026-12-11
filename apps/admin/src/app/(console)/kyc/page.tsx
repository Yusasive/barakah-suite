'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHead,
  RowActions,
  Skeleton,
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Drawer, PAGE_SIZE, Pager, SectionTabs, Toolbar } from '@/components/console';
import { act, ApiError, download, fetchBlob, get, qs } from '@/lib/api';

type Tab = 'pending' | 'rejected' | 'expiring' | 'verified' | 'all';

interface BusinessRow {
  tenantId: string;
  companyName: string;
  approved: number;
  pending: number;
  rejected: number;
  expiring: number;
  totalCriteria: number;
  oldestPendingAt: string | null;
  lastSubmittedAt: string | null;
}

interface KycDocument {
  id: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
}

interface Check {
  criterion: string;
  label: string;
  mandatory: boolean;
  id: string | null;
  status: string;
  referenceNo: string | null;
  evidenceNote: string | null;
  reviewReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  expiresAt: string | null;
  documents: KycDocument[];
}

const TABS: ReadonlyArray<{ key: Tab; label: string; icon: string }> = [
  { key: 'pending', label: 'Needs review', icon: 'clock' },
  { key: 'rejected', label: 'Rejected', icon: 'x' },
  { key: 'expiring', label: 'Expiring', icon: 'alert-triangle' },
  { key: 'verified', label: 'Fully verified', icon: 'shield-check' },
  { key: 'all', label: 'All', icon: 'list' },
];

const STATUS: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }
> = {
  approved: { label: 'Approved', tone: 'success' },
  pending: { label: 'Awaiting review', tone: 'info' },
  rejected: { label: 'Rejected', tone: 'danger' },
  revoked: { label: 'Revoked', tone: 'danger' },
  expired: { label: 'Expired', tone: 'warning' },
  not_submitted: { label: 'Not submitted', tone: 'neutral' },
};

const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—';

/** "3 days" / "5 hours": how long the oldest check has waited */
const waited = (iso: string | null) => {
  if (!iso) return '—';
  const h = Math.max(0, (Date.now() - new Date(iso).getTime()) / 3_600_000);
  if (h < 1) return 'under an hour';
  if (h < 48) return `${Math.floor(h)} hour${Math.floor(h) === 1 ? '' : 's'}`;
  return `${Math.floor(h / 24)} days`;
};

const kb = (n: number) =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;

export default function AdminKycPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('pending');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<{
    items: BusinessRow[];
    total: number;
    counts: Record<Tab, number>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<BusinessRow | null>(null);

  const load = useCallback(
    () =>
      get<{ items: BusinessRow[]; total: number; counts: Record<Tab, number> }>(
        `/admin/kyc/businesses${qs({ tab, search: applied || undefined, limit: PAGE_SIZE, offset })}`,
      )
        .then((r) => {
          setData(r);
          setError(null);
        })
        .catch((e: ApiError) => setError(e.message)),
    [tab, applied, offset],
  );

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <PageHead
        title="KYC review"
        sub="Each business's verification checks in one place. Approvals update its Barakah Amanah Index straight away."
      />

      <SectionTabs
        label="KYC queues"
        value={tab}
        onChange={(t) => {
          setTab(t);
          setOffset(0);
        }}
        items={TABS.map((t) => ({ ...t, count: data?.counts?.[t.key] }))}
      />

      <Card>
        <Toolbar
          label="Search businesses"
          onSubmit={() => {
            setApplied(search.trim());
            setOffset(0);
          }}
        >
          <TextField
            label="Business name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name"
            grow
          />
          <div className="toolbar-end actions">
            <Button type="submit" variant="secondary">
              <Icon name="search" size="sm" /> Search
            </Button>
            {applied && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setSearch('');
                  setApplied('');
                  setOffset(0);
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </Toolbar>

        {error && <Alert tone="danger">{error}</Alert>}

        {!data ? (
          <Skeleton lines={6} />
        ) : data.items.length === 0 ? (
          <EmptyState
            icon="shield-check"
            title={tab === 'pending' ? 'Nothing waiting for review' : 'No businesses here'}
          >
            {tab === 'pending'
              ? 'New KYC submissions appear here as soon as a business sends them.'
              : 'Try another tab or clear the search.'}
          </EmptyState>
        ) : (
          <div className="table-wrap stack">
            <table className="table kyc-queue">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Progress</th>
                  <th>Needs attention</th>
                  <th>{tab === 'pending' ? 'Waiting' : 'Last submitted'}</th>
                  <th className="num-col">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((b) => {
                  const pct = Math.round((b.approved / b.totalCriteria) * 100);
                  return (
                    <tr key={b.tenantId} className="row-link" onClick={() => setOpen(b)}>
                      <td>
                        <strong>{b.companyName}</strong>
                      </td>
                      <td>
                        <div className="kyc-progress">
                          <div className="progress" aria-hidden="true">
                            <i style={{ inlineSize: `${pct}%` }} />
                          </div>
                          <span className="small">
                            {b.approved} of {b.totalCriteria} approved
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="kyc-chips">
                          {b.pending > 0 && <Badge tone="info">{b.pending} to review</Badge>}
                          {b.rejected > 0 && <Badge tone="danger">{b.rejected} rejected</Badge>}
                          {b.expiring > 0 && <Badge tone="warning">{b.expiring} expiring</Badge>}
                          {b.pending + b.rejected + b.expiring === 0 && (
                            <span className="small muted">—</span>
                          )}
                        </div>
                      </td>
                      <td className="small">
                        {tab === 'pending' ? waited(b.oldestPendingAt) : when(b.lastSubmittedAt)}
                      </td>
                      <td className="num-col" onClick={(e) => e.stopPropagation()}>
                        <RowActions
                          title={b.companyName}
                          actions={[
                            { label: 'Review checks', icon: 'eye', onSelect: () => setOpen(b) },
                            {
                              label: 'Open business profile',
                              icon: 'building-2',
                              onSelect: () => router.push(`/companies/${b.tenantId}`),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager total={data?.total} offset={offset} onChange={setOffset} noun="businesses" />
      </Card>

      {open && (
        <ReviewPanel business={open} onClose={() => setOpen(null)} onChanged={() => void load()} />
      )}
    </>
  );
}

function ReviewPanel({
  business,
  onClose,
  onChanged,
}: {
  business: BusinessRow;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      get<{ checks: Check[] }>(`/admin/kyc/businesses/${business.tenantId}`)
        .then((r) => {
          setChecks(r.checks);
          setError(null);
        })
        .catch((e: ApiError) => setError(e.message)),
    [business.tenantId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const approved = checks?.filter((c) => c.status === 'approved').length ?? business.approved;
  const total = checks?.length ?? business.totalCriteria;

  return (
    <Drawer
      open
      onClose={onClose}
      title={business.companyName}
      sub={
        <>
          {approved} of {total} checks approved ·{' '}
          <Link className="link" href={`/companies/${business.tenantId}`}>
            Business profile
          </Link>
        </>
      }
    >
      {error && <Alert tone="danger">{error}</Alert>}
      {!checks ? (
        <Skeleton lines={8} />
      ) : (
        <div className="kyc-checks">
          {checks.map((c) => (
            <CheckCard
              key={c.criterion}
              tenantId={business.tenantId}
              check={c}
              onReviewed={() => {
                void load();
                onChanged();
              }}
            />
          ))}
        </div>
      )}
    </Drawer>
  );
}

function CheckCard({
  tenantId,
  check: c,
  onReviewed,
}: {
  tenantId: string;
  check: Check;
  onReviewed: () => void;
}) {
  const toast = useToast();
  const [mode, setMode] = useState<'idle' | 'approve' | 'reject'>('idle');
  const [reason, setReason] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [busy, setBusy] = useState(false);
  const st = STATUS[c.status] ?? { label: c.status, tone: 'neutral' as const };
  const reviewable = c.status !== 'not_submitted';

  const decide = async (decision: 'approved' | 'rejected') => {
    if (decision === 'rejected' && !reason.trim()) {
      toast('Give a reason: the business sees it', 'danger');
      return;
    }
    setBusy(true);
    try {
      const r = await act<{ listing?: string; message?: string }>(
        'POST',
        `/admin/kyc/${tenantId}/${c.criterion}/review`,
        {
          decision,
          reason: decision === 'rejected' ? reason.trim() : undefined,
          expiresAt: decision === 'approved' && expiresAt ? expiresAt : undefined,
        },
      );
      toast(
        `${c.label}: ${decision === 'approved' ? 'approved' : 'rejected'}`,
        decision === 'approved' ? 'success' : 'info',
      );
      // a Zakah & Waqf organisation is listed for businesses once its KYC is complete
      if (r?.listing === 'listed')
        toast(
          'KYC complete: the foundation is now listed for businesses to remit Zakah to.',
          'success',
        );
      else if (r?.listing === 'delisted')
        toast('The foundation was taken off the list businesses remit Zakah to.', 'info');
      else if (r?.listing === 'needs_bank_account' && r.message) toast(r.message, 'info');
      setMode('idle');
      setReason('');
      setExpiresAt('');
      onReviewed();
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`kyc-check kyc-check-${c.status}`} aria-label={c.label}>
      <header className="kyc-check-head">
        <div>
          <strong>{c.label}</strong>
          {!c.mandatory && <span className="small muted"> · optional</span>}
        </div>
        <Badge tone={st.tone}>{st.label}</Badge>
      </header>

      {!reviewable ? (
        <p className="small muted">The business has not submitted this check yet.</p>
      ) : (
        <>
          <dl className="kyc-facts">
            <div>
              <dt>Reference</dt>
              <dd>{c.referenceNo ? <code>{c.referenceNo}</code> : '—'}</dd>
            </div>
            <div>
              <dt>Submitted</dt>
              <dd>{when(c.submittedAt)}</dd>
            </div>
            {c.expiresAt && (
              <div>
                <dt>Valid until</dt>
                <dd>{when(c.expiresAt)}</dd>
              </div>
            )}
            {c.evidenceNote && (
              <div className="wide">
                <dt>Business's note</dt>
                <dd>{c.evidenceNote}</dd>
              </div>
            )}
            {c.reviewReason && (
              <div className="wide">
                <dt>Review note</dt>
                <dd className="danger-text">{c.reviewReason}</dd>
              </div>
            )}
          </dl>

          {c.documents.length === 0 ? (
            <Alert tone="warning">No document was uploaded with this check.</Alert>
          ) : (
            <div className="kyc-docs">
              {c.documents.map((d, i) => (
                <DocPreview
                  key={d.id}
                  path={`/admin/kyc/${tenantId}/${c.id}/documents/${d.id}`}
                  doc={d}
                  startOpen={c.status === 'pending' && i === 0}
                />
              ))}
            </div>
          )}

          {mode === 'idle' ? (
            <div className="actions kyc-check-actions">
              {c.status !== 'approved' && (
                <Button small onClick={() => setMode('approve')}>
                  <Icon name="check" size="sm" /> Approve
                </Button>
              )}
              {c.status !== 'rejected' && (
                <Button small variant="danger" onClick={() => setMode('reject')}>
                  <Icon name="x" size="sm" />{' '}
                  {c.status === 'approved' ? 'Revoke / reject' : 'Reject'}
                </Button>
              )}
            </div>
          ) : (
            <div className="kyc-decision">
              {mode === 'approve' ? (
                <TextField
                  label="Valid until (optional)"
                  type="date"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  hint="Set this for documents that expire, such as an ID card or utility bill."
                />
              ) : (
                <TextField
                  label="Reason (the business sees this)"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. The CAC certificate is unreadable. Upload a clearer scan."
                  autoFocus
                />
              )}
              <div className="actions">
                <Button small variant="secondary" disabled={busy} onClick={() => setMode('idle')}>
                  Cancel
                </Button>
                <Button
                  small
                  variant={mode === 'approve' ? 'primary' : 'danger'}
                  loading={busy}
                  onClick={() => void decide(mode === 'approve' ? 'approved' : 'rejected')}
                >
                  {mode === 'approve' ? 'Confirm approval' : 'Confirm rejection'}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** A document with an inline preview for images and PDFs, fetched with the staff token (it cannot be a plain link). */
function DocPreview({
  path,
  doc,
  startOpen,
}: {
  path: string;
  doc: KycDocument;
  startOpen: boolean;
}) {
  const toast = useToast();
  const [shown, setShown] = useState(startOpen);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const previewable = doc.mime.startsWith('image/') || doc.mime === 'application/pdf';

  useEffect(() => {
    if (!shown || !previewable || url) return;
    let made: string | null = null;
    let alive = true;
    fetchBlob(path)
      .then((b) => {
        made = URL.createObjectURL(b);
        if (alive) setUrl(made);
        else URL.revokeObjectURL(made);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [shown, previewable, path, url]);

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  return (
    <div className="kyc-doc">
      <div className="kyc-doc-head">
        <Icon name="file-text" size="sm" />
        <span className="kyc-doc-name">{doc.fileName}</span>
        <span className="small muted">{kb(doc.sizeBytes)}</span>
        <span className="actions">
          {previewable && (
            <Button small variant="ghost" onClick={() => setShown((v) => !v)}>
              {shown ? 'Hide' : 'Preview'}
            </Button>
          )}
          {url && (
            <a
              className="btn btn-ghost btn-sm"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open
            </a>
          )}
          <Button
            small
            variant="ghost"
            onClick={() =>
              download(path, doc.fileName).catch((e: Error) => toast(e.message, 'danger'))
            }
          >
            Download
          </Button>
        </span>
      </div>
      {shown && previewable && (
        <div className="kyc-doc-preview">
          {failed ? (
            <p className="small muted">The preview could not be loaded. Try Download.</p>
          ) : !url ? (
            <Skeleton lines={4} />
          ) : doc.mime === 'application/pdf' ? (
            <iframe src={url} title={doc.fileName} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={doc.fileName} />
          )}
        </div>
      )}
    </div>
  );
}
