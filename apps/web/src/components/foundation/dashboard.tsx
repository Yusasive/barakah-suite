'use client';

import {
  Badge,
  Button,
  buttonClass,
  Card,
  formatNaira,
  Icon,
  Money,
  PageHead,
  Skeleton,
  Stat,
  StatusBadge,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { percentOf, showDate, today } from '@/lib/foundation';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { DisbursementModal, DonationModal } from './forms';

interface Overview {
  funds: Array<{ fundType: string; funds: number; balanceKobo: string }>;
  totalBalanceKobo: string;
  zakahBalanceKobo: string;
  waqfCashKobo: string;
  waqfCapitalKobo: string;
  waqfAssets: number;
  receivedThisMonthKobo: string;
  donationsThisMonth: number;
  receivedThisYearKobo: string;
  donors: number;
  activeBeneficiaries: number;
  pendingApprovalCount: number;
  pendingApprovalKobo: string;
  awaitingPaymentCount: number;
  awaitingPaymentKobo: string;
  distributedThisMonthKobo: string;
  distributedThisYearKobo: string;
  beneficiariesReachedThisYear: number;
  recentDonations: Array<{
    id: string;
    receipt_no: string;
    fund_name: string;
    donor_name: string;
    amount_kobo: string;
    donation_date: string;
  }>;
  awaiting: Array<{
    id: string;
    disbursement_no: string;
    fund_name: string;
    beneficiary_name: string;
    amount_kobo: string;
    purpose: string;
    status: string;
  }>;
  appeals: Array<{
    id: string;
    name: string;
    fund_name: string;
    target_amount_kobo: string;
    raised_kobo: string;
    end_date: string | null;
  }>;
  setup: {
    hasZakahFund: boolean;
    hasWaqfFund: boolean;
    funds: number;
    donors: number;
    donations: number;
    beneficiaries: number;
  };
}

/** The dashboard of the Zakah & Waqf workspace. */
export function FoundationDashboard({
  name,
  org,
  banner,
}: {
  name: string;
  org: string;
  /** shown under the heading, e.g. the trial notice */
  banner?: ReactNode;
}) {
  const { can } = useSession();
  const t = useTranslations('charity');
  const fundType = (f: string) => {
    const k = `fundTypes.${f}` as Parameters<typeof t>[0];
    return t.has(k) ? t(k) : f;
  };
  const toast = useToast();
  const qc = useQueryClient();
  const canFunds = can('islamic:fund:read');
  const q = useApi<Overview>('/foundation/overview', undefined, { enabled: canFunds });
  const [give, setGive] = useState(false);
  const [pay, setPay] = useState(false);
  const [busy, setBusy] = useState(false);
  const d = q.data;

  const setUp = async () => {
    setBusy(true);
    try {
      const r = await api<{ created: string[] }>('/foundation/setup', { method: 'POST' });
      await qc.invalidateQueries();
      toast(
        r.created.length ? t('created', { list: r.created.join(', ') }) : t('alreadySetUp'),
        'success',
      );
    } catch (e) {
      toast((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const quick = [
    can('islamic:donation:create') && {
      label: t('recordDonation'),
      icon: 'hand-coins',
      onClick: () => setGive(true),
    },
    can('islamic:disbursement:create') && {
      label: t('requestDisbursement'),
      icon: 'send',
      onClick: () => setPay(true),
    },
    can('islamic:donation:read') && {
      label: t('donors'),
      icon: 'users',
      href: '/foundation/donors',
    },
    can('islamic:disbursement:read') && {
      label: t('beneficiaries'),
      icon: 'heart-handshake',
      href: '/foundation/beneficiaries',
    },
    canFunds && { label: t('reports'), icon: 'file-check', href: '/foundation/reports' },
  ].filter(Boolean) as Array<{ label: string; icon: string; href?: string; onClick?: () => void }>;

  const steps = d && [
    {
      done: d.setup.funds > 0 && d.setup.hasZakahFund,
      label: t('steps.funds'),
    },
    { done: d.setup.donors > 0, label: t('steps.donors'), href: '/foundation/donors' },
    {
      done: d.setup.donations > 0,
      label: t('steps.donation'),
      href: '/foundation/donations',
    },
    {
      done: d.setup.beneficiaries > 0,
      label: t('steps.beneficiaries'),
      href: '/foundation/beneficiaries',
    },
  ];
  const stepsLeft = steps?.filter((s) => !s.done).length ?? 0;

  return (
    <>
      <PageHead
        title={t('greeting', { name })}
        sub={t('standing', { org, date: showDate(today()) })}
        actions={
          can('islamic:donation:create') && (
            <Button onClick={() => setGive(true)}>
              <Icon name="plus" size="sm" /> {t('recordDonation')}
            </Button>
          )
        }
      />
      {banner}
      {quick.length > 0 && (
        <nav className="quick-actions" aria-label={t('quickActions')}>
          {quick.map((it) =>
            it.href ? (
              <Link key={it.label} href={it.href} className="quick-action">
                <Icon name={it.icon} size="sm" />
                <span>{it.label}</span>
              </Link>
            ) : (
              <button key={it.label} type="button" className="quick-action" onClick={it.onClick}>
                <Icon name={it.icon} size="sm" />
                <span>{it.label}</span>
              </button>
            ),
          )}
        </nav>
      )}

      {!canFunds && (
        <Card>
          <p className="small muted">{t('noFigures')}</p>
        </Card>
      )}
      {canFunds && q.isLoading && <Skeleton />}

      {d && steps && stepsLeft > 0 && (
        <Card>
          <div className="card-head">
            <div>
              <h2>{t('gettingStarted')}</h2>
              <p className="small muted">
                {t('progress', { done: steps.length - stepsLeft, total: steps.length })}
              </p>
            </div>
            {!d.setup.hasZakahFund && can('islamic:fund:create') && (
              <Button loading={busy} onClick={setUp}>
                {t('setUpFunds')}
              </Button>
            )}
          </div>
          <ul className="list">
            {steps.map((s) => (
              <li key={s.label}>
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <Icon name={s.done ? 'circle-check' : 'circle'} size="sm" />
                  {s.href && !s.done ? <Link href={s.href}>{s.label}</Link> : s.label}
                </span>
                {s.done && <Badge tone="success">{t('done')}</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {d && (
        <>
          <div className="stats">
            <Link className="stat-link" href="/foundation/donations">
              <Stat
                label={t('receivedMonth')}
                icon="hand-coins"
                chip="gold"
                value={<Money kobo={d.receivedThisMonthKobo} />}
                hint={t('receivedHint', { donations: d.donationsThisMonth, donors: d.donors })}
              />
            </Link>
            <Link className="stat-link" href="/foundation/zakah">
              <Stat
                label={t('zakahHeld')}
                icon="moon"
                value={<Money kobo={d.zakahBalanceKobo} />}
                hint={t('zakahHint')}
              />
            </Link>
            <Link className="stat-link" href="/foundation/waqf">
              <Stat
                label={t('waqf')}
                icon="landmark"
                value={
                  <Money kobo={(BigInt(d.waqfCashKobo) + BigInt(d.waqfCapitalKobo)).toString()} />
                }
                hint={t('waqfHint', { count: d.waqfAssets })}
              />
            </Link>
            <Link className="stat-link" href="/foundation/disbursements">
              <Stat
                label={t('distributedYear')}
                icon="send"
                value={<Money kobo={d.distributedThisYearKobo} />}
                hint={t('distributedHint', { count: d.beneficiariesReachedThisYear })}
              />
            </Link>
          </div>

          <div className="cols-3-1">
            <Card>
              <div className="card-head">
                <div>
                  <h2>{t('waiting')}</h2>
                  <p className="small muted">
                    {t('waitingSummary', {
                      approve: d.pendingApprovalCount,
                      approveAmount: formatNaira(d.pendingApprovalKobo),
                      pay: d.awaitingPaymentCount,
                      payAmount: formatNaira(d.awaitingPaymentKobo),
                    })}
                  </p>
                </div>
                <Link className={buttonClass('secondary')} href="/foundation/disbursements">
                  {t('openDisbursements')}
                </Link>
              </div>
              {d.awaiting.length === 0 ? (
                <p className="small muted">{t('nothingWaiting')}</p>
              ) : (
                <ul className="list">
                  {d.awaiting.map((a) => (
                    <li key={a.id}>
                      <span>
                        <strong>{a.beneficiary_name}</strong>
                        <span className="muted">
                          {' '}
                          · {a.purpose} · {a.fund_name}
                        </span>
                      </span>
                      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <Money kobo={a.amount_kobo} />
                        <StatusBadge status={a.status} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={t('funds')}>
              {d.funds.length === 0 ? (
                <p className="small muted">{t('noFunds')}</p>
              ) : (
                <ul className="list">
                  {d.funds.map((f) => (
                    <li key={f.fundType}>
                      <span>{fundType(f.fundType)}</span>
                      <Money kobo={f.balanceKobo} />
                    </li>
                  ))}
                  <li>
                    <strong>{t('totalHeld')}</strong>
                    <strong>
                      <Money kobo={d.totalBalanceKobo} />
                    </strong>
                  </li>
                </ul>
              )}
              <p className="small" style={{ marginBlockStart: 12 }}>
                <Link href="/foundation/allocation">{t('allocation')}</Link>
              </p>
            </Card>
          </div>

          <div className="cols-2">
            <Card title={t('latestDonations')}>
              {d.recentDonations.length === 0 ? (
                <p className="small muted">{t('noDonations')}</p>
              ) : (
                <ul className="list">
                  {d.recentDonations.map((r) => (
                    <li key={r.id}>
                      <span>
                        {r.donor_name}
                        <span className="muted">
                          {' '}
                          · {r.fund_name} · {showDate(r.donation_date)}
                        </span>
                      </span>
                      <Money kobo={r.amount_kobo} />
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title={t('appeals')}>
              {d.appeals.length === 0 ? (
                <p className="small muted">
                  {t.rich('noAppeals', {
                    link: (c) => <Link href="/foundation/donations">{c}</Link>,
                  })}
                </p>
              ) : (
                <ul className="list">
                  {d.appeals.map((a) => (
                    <li key={a.id} style={{ display: 'grid', gap: 6 }}>
                      <span>
                        <strong>{a.name}</strong>
                        <span className="muted"> · {a.fund_name}</span>
                      </span>
                      <div className="progress" aria-hidden="true">
                        <i
                          style={{
                            inlineSize: `${percentOf(a.raised_kobo, a.target_amount_kobo)}%`,
                          }}
                        />
                      </div>
                      <span className="small muted">
                        {t('raised', {
                          raised: formatNaira(a.raised_kobo),
                          target: formatNaira(a.target_amount_kobo),
                        })}
                        {a.end_date ? t('ends', { date: showDate(a.end_date) }) : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
      <DonationModal open={give} onClose={() => setGive(false)} />
      <DisbursementModal open={pay} onClose={() => setPay(false)} />
    </>
  );
}
