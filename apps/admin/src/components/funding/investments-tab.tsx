'use client';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  parseNairaToKobo,
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { act, get } from '@/lib/api';
import { type AdminInvestmentApp, type AdminInvestmentListing, today } from '@/lib/funding-admin';
import { loadError, type OnError, useFundingAction } from './shared';

type ListingType = 'equity' | 'sukuk' | 'fund' | 'partnership' | 'murabahah_pool';

/** Shari'ah investment listings and the investor applications for them (ADM-07). */
export function InvestmentsTab({ onError }: { onError: OnError }) {
  const toast = useToast();
  const { busyId, run } = useFundingAction();
  const [listings, setListings] = useState<AdminInvestmentListing[] | null>(null);
  const [apps, setApps] = useState<AdminInvestmentApp[] | null>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [type, setType] = useState<ListingType>('sukuk');
  const [issuer, setIssuer] = useState('');
  const [sector, setSector] = useState('Agribusiness');
  const [min, setMin] = useState('500,000');
  const [target, setTarget] = useState('50,000,000');
  const [returnBps, setReturnBps] = useState('1400');
  const [disclosure, setDisclosure] = useState(
    'Capital is at risk; returns are indicative and non-guaranteed.',
  );
  const [signOff, setSignOff] = useState<AdminInvestmentListing | null>(null);
  const [signOffRef, setSignOffRef] = useState('');

  const load = useCallback(async () => {
    try {
      const [l, a] = await Promise.all([
        get<{ listings: AdminInvestmentListing[] }>('/admin/investments/listings'),
        get<{ applications: AdminInvestmentApp[] }>('/admin/investments/applications'),
      ]);
      setListings(l.listings);
      setApps(a.applications);
      onError(null);
    } catch (e) {
      onError(loadError(e));
    }
  }, [onError]);
  useEffect(() => {
    void load();
  }, [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const minKobo = parseNairaToKobo(min);
    const targetKobo = parseNairaToKobo(target);
    if (!minKobo || !targetKobo) {
      toast('Enter valid minimum and target amounts.', 'danger');
      return;
    }
    const ok = await run(
      'inv',
      () =>
        act('POST', '/admin/investments/listings', {
          title,
          description: desc,
          listingType: type,
          issuer,
          sector,
          minimumAmountKobo: minKobo.toString(),
          targetAmountKobo: targetKobo.toString(),
          expectedReturnBps: Number(returnBps) || 0,
          riskLevel: 'moderate',
          riskDisclosure: disclosure,
          startDate: today(),
          endDate: '2027-12-31',
        }),
      { message: 'Investment listing created as draft' },
    );
    if (ok) {
      setOpen(false);
      setTitle('');
      setDesc('');
      await load();
    }
  };

  const submitSignOff = async (e: FormEvent) => {
    e.preventDefault();
    if (!signOff) return;
    const l = signOff;
    const ok = await run(
      l.id,
      () =>
        act('POST', `/admin/investments/listings/${l.id}/sign-off`, {
          regulatorySignoffRef: signOffRef,
        }),
      { message: 'Regulatory compliance sign-off recorded' },
    );
    if (ok) {
      setSignOff(null);
      setSignOffRef('');
      await load();
    }
  };

  const listingAction = (id: string, action: 'publish' | 'close') =>
    run(id, () => act('POST', `/admin/investments/listings/${id}/${action}`), {
      message: `Listing ${action}ed`,
    }).then(async (ok) => {
      if (ok) await load();
    });

  const reviewApp = (id: string, status: 'approved' | 'rejected') =>
    run(id, () => act('POST', `/admin/investments/applications/${id}/review`, { status }), {
      message: `Investment application ${status}`,
    }).then(async (ok) => {
      if (ok) await load();
    });

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <Card>
        <div className="card-head">
          <div>
            <h2>Shari’ah Investment Listings (INVST-001..007)</h2>
            <p className="small muted">
              Regulatory compliance sign-off is required before any listing can be published.
            </p>
          </div>
          <Button onClick={() => setOpen(true)}>Create listing</Button>
        </div>
        {!listings ? (
          <Skeleton />
        ) : listings.length === 0 ? (
          <EmptyState icon="trending-up" title="No investment listings yet" />
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Listing</th>
                  <th>Issuer</th>
                  <th className="num-col">Subscribed / Target</th>
                  <th>Compliance</th>
                  <th>Status</th>
                  <th className="num-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {listings.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <strong>{l.title}</strong>
                      <div className="small muted">
                        {l.listing_type} · {l.sector} · {(l.expected_return_bps / 100).toFixed(1)}%
                      </div>
                    </td>
                    <td>{l.issuer}</td>
                    <td className="num num-col">
                      {formatNaira(l.subscribed_amount_kobo)} / {formatNaira(l.target_amount_kobo)}
                    </td>
                    <td>
                      {l.regulatory_signed_off ? (
                        <Badge tone="success">Signed off ({l.regulatory_signoff_ref})</Badge>
                      ) : (
                        <Badge tone="warning">Needs sign-off</Badge>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={l.status} />
                    </td>
                    <td className="num-col">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        {!l.regulatory_signed_off && (
                          <Button
                            small
                            variant="secondary"
                            onClick={() => {
                              setSignOff(l);
                              setSignOffRef('');
                            }}
                          >
                            Sign off
                          </Button>
                        )}
                        {l.status === 'draft' && l.regulatory_signed_off && (
                          <Button
                            small
                            loading={busyId === l.id}
                            onClick={() => void listingAction(l.id, 'publish')}
                          >
                            Publish
                          </Button>
                        )}
                        {l.status === 'open' && (
                          <Button
                            small
                            variant="secondary"
                            loading={busyId === l.id}
                            onClick={() => void listingAction(l.id, 'close')}
                          >
                            Close
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Investor Applications Queue">
        {!apps ? (
          <Skeleton />
        ) : apps.length === 0 ? (
          <p className="small muted">No investor applications yet.</p>
        ) : (
          <div className="table-wrap stack">
            <table className="table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Listing</th>
                  <th className="num-col">Amount</th>
                  <th>Status</th>
                  <th className="num-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {apps.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <strong>{a.company_name}</strong>
                    </td>
                    <td>{a.listing_title}</td>
                    <td className="num num-col">{formatNaira(a.amount_kobo)}</td>
                    <td>
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="num-col">
                      {(a.status === 'submitted' || a.status === 'under_review') && (
                        <div className="actions" style={{ justifyContent: 'flex-end' }}>
                          <Button
                            small
                            loading={busyId === a.id}
                            onClick={() => void reviewApp(a.id, 'approved')}
                          >
                            Approve
                          </Button>
                          <Button
                            small
                            variant="danger"
                            loading={busyId === a.id}
                            onClick={() => void reviewApp(a.id, 'rejected')}
                          >
                            Reject
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Create Shari’ah Investment Listing">
        <form onSubmit={create} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <div className="form-row">
            <SelectField
              label="Type"
              value={type}
              onChange={(e) => setType(e.target.value as ListingType)}
            >
              <option value="sukuk">Sukuk</option>
              <option value="equity">Equity</option>
              <option value="fund">Ethical Fund</option>
              <option value="partnership">Partnership</option>
              <option value="murabahah_pool">Murabahah Pool</option>
            </SelectField>
            <TextField
              label="Issuer"
              required
              value={issuer}
              onChange={(e) => setIssuer(e.target.value)}
            />
          </div>
          <div className="form-row">
            <TextField
              label="Sector"
              required
              value={sector}
              onChange={(e) => setSector(e.target.value)}
            />
            <TextField
              label="Expected return (bps, e.g. 1400 = 14%)"
              type="number"
              required
              value={returnBps}
              onChange={(e) => setReturnBps(e.target.value)}
            />
          </div>
          <div className="form-row">
            <MoneyField
              label="Minimum"
              required
              value={min}
              onChange={(e) => setMin(e.target.value)}
            />
            <MoneyField
              label="Target"
              required
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
          </div>
          <TextAreaField
            label="Description"
            required
            rows={2}
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
          <TextAreaField
            label="Mandatory risk disclosure"
            required
            rows={2}
            value={disclosure}
            onChange={(e) => setDisclosure(e.target.value)}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === 'inv'}>
              Create draft listing
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(signOff)}
        onClose={() => setSignOff(null)}
        title={`Regulatory Sign-Off · ${signOff?.title ?? ''}`}
      >
        <form onSubmit={submitSignOff} style={{ display: 'grid', gap: 12 }}>
          <TextField
            label="Securities / Shariah compliance sign-off reference"
            required
            value={signOffRef}
            onChange={(e) => setSignOffRef(e.target.value)}
            placeholder="e.g. SEC-NG-SUKUK-2026-09"
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setSignOff(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busyId === signOff?.id}>
              Confirm compliance sign-off
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
