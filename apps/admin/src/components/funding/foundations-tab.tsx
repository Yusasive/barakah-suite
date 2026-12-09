'use client';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  RowActions,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState } from 'react';
import { act, ApiError, get } from '@/lib/api';
import {
  FOUNDATION_FOCUS_LABEL,
  type FoundationRequestRow,
  type ZakahFoundationRow,
} from '@/lib/funding-admin';

/**
 * Accredited Zakah & Waqf foundations in Admin Console → Funding: requests from organisations onboarded on Barakah
 * (to be accredited, or to be featured), the accredited list itself with featuring, and adding one by hand.
 */
export function FoundationsTab({ onError }: { onError: (message: string | null) => void }) {
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [foundations, setFoundations] = useState<ZakahFoundationRow[] | null>(null);
  const [requests, setRequests] = useState<FoundationRequestRow[] | null>(null);
  const [review, setReview] = useState<FoundationRequestRow | null>(null);
  const [declineNote, setDeclineNote] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [fName, setFName] = useState('');
  const [fReg, setFReg] = useState('');
  const [fBank, setFBank] = useState('');
  const [fAccNo, setFAccNo] = useState('');
  const [fAccName, setFAccName] = useState('');

  const load = useCallback(async () => {
    try {
      const [fndR, reqR] = await Promise.all([
        get<{ foundations: ZakahFoundationRow[] }>(`/admin/zakah-foundations`),
        get<{ requests: FoundationRequestRow[] }>(`/admin/foundation-requests`),
      ]);
      setFoundations(fndR.foundations);
      setRequests(reqR.requests);
      onError(null);
    } catch (e) {
      onError((e as ApiError).message);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (r: FoundationRequestRow, decision: 'approved' | 'declined') => {
    if (decision === 'declined' && !declineNote.trim()) {
      toast('Say why the request is declined. The organisation will see it.', 'danger');
      return;
    }
    setBusyId(r.id);
    try {
      await act('POST', `/admin/foundation-requests/${r.id}/decision`, {
        decision,
        note: declineNote.trim() || undefined,
      });
      toast(
        decision === 'declined'
          ? 'Request declined'
          : r.kind === 'accreditation'
            ? `${r.details.name ?? r.organisation_name} is now an accredited foundation`
            : `${r.organisation_name} is now featured`,
        'success',
      );
      setReview(null);
      setDeclineNote('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const update = async (f: ZakahFoundationRow, body: Record<string, unknown>, done: string) => {
    setBusyId(f.id);
    try {
      await act('PATCH', `/admin/zakah-foundations/${f.id}`, body);
      toast(done, 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const pending = (requests ?? []).filter((r) => r.status === 'pending');
  const decided = (requests ?? []).filter((r) => r.status !== 'pending').slice(0, 20);

  return (
    <div className="stack">
      <Card title={`Requests from organisations${pending.length ? ` (${pending.length})` : ''}`}>
        <p className="small muted">
          Zakah &amp; Waqf organisations on Barakah ask here to be listed as accredited foundations,
          and listed foundations ask to be featured. Approving adds or features them in the list
          businesses remit Zakah to.
        </p>
        {!requests ? (
          <Skeleton lines={3} />
        ) : pending.length === 0 ? (
          <EmptyState icon="inbox" title="No requests waiting" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <caption className="visually-hidden">Open requests</caption>
              <thead>
                <tr>
                  <th>Organisation</th>
                  <th>Asking for</th>
                  <th>Sent</th>
                  <th className="num-col">Action</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.details.name ?? r.organisation_name}</strong>
                      {r.details.name && r.details.name !== r.organisation_name && (
                        <div className="small muted">Account: {r.organisation_name}</div>
                      )}
                    </td>
                    <td>
                      {r.kind === 'accreditation' ? (
                        <Badge tone="info">
                          {r.foundation_id ? 'Update listing' : 'Accreditation'}
                        </Badge>
                      ) : (
                        <Badge tone="warning">To be featured</Badge>
                      )}
                    </td>
                    <td>{r.created_at.slice(0, 10)}</td>
                    <td className="num-col">
                      <Button
                        small
                        onClick={() => {
                          setReview(r);
                          setDeclineNote('');
                        }}
                      >
                        Review
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {decided.length > 0 && (
          <details style={{ marginTop: 12 }}>
            <summary className="small">Recent decisions</summary>
            <ul className="small" style={{ marginTop: 8 }}>
              {decided.map((r) => (
                <li key={r.id}>
                  {r.details.name ?? r.organisation_name}:{' '}
                  {r.kind === 'accreditation' ? 'accreditation' : 'featuring'} {r.status}
                  {r.reviewed_at ? ` on ${r.reviewed_at.slice(0, 10)}` : ''}
                  {r.decision_note ? ` (${r.decision_note})` : ''}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <Card title="Accredited Zakah & Waqf foundations">
        <div className="actions" style={{ justifyContent: 'flex-end', marginBottom: 10 }}>
          <Button small variant="secondary" onClick={() => setAddOpen(true)}>
            Add foundation
          </Button>
        </div>
        {!foundations ? (
          <Skeleton />
        ) : foundations.length === 0 ? (
          <EmptyState icon="heart-handshake" title="No accredited foundations yet" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <caption className="visually-hidden">Accredited foundations</caption>
              <thead>
                <tr>
                  <th>Foundation</th>
                  <th>Focus</th>
                  <th>Reg No</th>
                  <th>Settlement account</th>
                  <th>Status</th>
                  <th className="num-col">Action</th>
                </tr>
              </thead>
              <tbody>
                {foundations.map((f) => (
                  <tr key={f.id}>
                    <td>
                      <strong>{f.name}</strong>{' '}
                      {f.is_featured && <Badge tone="warning">Featured</Badge>}
                      {f.tenant_id && <div className="small muted">On Barakah</div>}
                      {f.email && <div className="small muted">{f.email}</div>}
                    </td>
                    <td>{FOUNDATION_FOCUS_LABEL[f.focus ?? 'zakah']}</td>
                    <td>{f.registration_no ?? 'None'}</td>
                    <td>
                      {f.bank_name} · <code>{f.bank_account_no}</code> ({f.bank_account_name})
                    </td>
                    <td>
                      <StatusBadge status={f.status} />
                    </td>
                    <td className="num-col">
                      <RowActions
                        title={f.name}
                        actions={[
                          {
                            label: 'Feature',
                            hidden: Boolean(f.is_featured) || f.status !== 'active',
                            onSelect: () =>
                              update(f, { isFeatured: true }, `${f.name} is now featured`),
                          },
                          {
                            label: 'Stop featuring',
                            hidden: !f.is_featured,
                            onSelect: () =>
                              update(f, { isFeatured: false }, `${f.name} is no longer featured`),
                          },
                          {
                            label: 'Deactivate',
                            hidden: f.status !== 'active',
                            onSelect: () =>
                              update(
                                f,
                                { status: 'inactive', isFeatured: false },
                                `${f.name} is no longer listed`,
                              ),
                          },
                          {
                            label: 'Reactivate',
                            hidden: f.status === 'active',
                            onSelect: () =>
                              update(f, { status: 'active' }, `${f.name} is listed again`),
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

      <Modal
        open={Boolean(review)}
        onClose={() => setReview(null)}
        title={
          review?.kind === 'feature'
            ? `Feature ${review.organisation_name}?`
            : `Accredit ${review?.details.name ?? review?.organisation_name ?? ''}?`
        }
      >
        {review && (
          <div className="stack">
            {review.kind === 'accreditation' ? (
              <dl
                className="small"
                style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 14px' }}
              >
                <dt className="muted">Name</dt>
                <dd>{review.details.name}</dd>
                <dt className="muted">Focus</dt>
                <dd>{FOUNDATION_FOCUS_LABEL[review.details.focus ?? 'zakah']}</dd>
                <dt className="muted">CAC / Reg No</dt>
                <dd>{review.details.registrationNo}</dd>
                <dt className="muted">Contact</dt>
                <dd>{[review.details.email, review.details.phone].filter(Boolean).join(' · ')}</dd>
                {review.details.location && (
                  <>
                    <dt className="muted">Location</dt>
                    <dd>{review.details.location}</dd>
                  </>
                )}
                {review.details.website && (
                  <>
                    <dt className="muted">Website</dt>
                    <dd>{review.details.website}</dd>
                  </>
                )}
                <dt className="muted">Settlement account</dt>
                <dd>
                  {review.details.bankName} · <code>{review.details.bankAccountNo}</code> (
                  {review.details.bankAccountName})
                </dd>
                <dt className="muted">About</dt>
                <dd>{review.details.description}</dd>
              </dl>
            ) : (
              <p className="small">
                {review.organisation_name} is an accredited foundation and asks to be featured at
                the top of the list businesses remit Zakah to.
              </p>
            )}
            {review.note && (
              <p className="small">
                <strong>Their note:</strong> {review.note}
              </p>
            )}
            <TextField
              label="Reason, if you decline (the organisation sees it)"
              value={declineNote}
              onChange={(e) => setDeclineNote(e.target.value)}
            />
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button
                variant="secondary"
                loading={busyId === review.id}
                onClick={() => decide(review, 'declined')}
              >
                Decline
              </Button>
              <Button loading={busyId === review.id} onClick={() => decide(review, 'approved')}>
                {review.kind === 'feature' ? 'Feature' : 'Approve and list'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add a foundation by hand">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusyId('foundation');
            try {
              await act('POST', '/admin/zakah-foundations', {
                name: fName,
                registrationNo: fReg || undefined,
                bankName: fBank,
                bankAccountNo: fAccNo,
                bankAccountName: fAccName,
              });
              toast('Zakah foundation added', 'success');
              setFName('');
              setFReg('');
              setFBank('');
              setFAccNo('');
              setFAccName('');
              setAddOpen(false);
              await load();
            } catch (err) {
              toast((err as Error).message, 'danger');
            } finally {
              setBusyId(null);
            }
          }}
          style={{ display: 'grid', gap: 10 }}
        >
          <p className="small muted">
            For a foundation that is not on Barakah. Organisations on Barakah apply from their own
            workspace instead.
          </p>
          <TextField
            label="Foundation name"
            required
            value={fName}
            onChange={(e) => setFName(e.target.value)}
          />
          <TextField label="CAC Reg No" value={fReg} onChange={(e) => setFReg(e.target.value)} />
          <TextField
            label="Bank name"
            required
            value={fBank}
            onChange={(e) => setFBank(e.target.value)}
          />
          <TextField
            label="Account number"
            required
            value={fAccNo}
            onChange={(e) => setFAccNo(e.target.value)}
          />
          <TextField
            label="Account name"
            required
            value={fAccName}
            onChange={(e) => setFAccName(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === 'foundation'}>
              Add foundation
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
