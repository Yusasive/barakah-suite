'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  PageHead,
  RowActions,
  SelectField,
  Skeleton,
  StatusBadge,
  TextAreaField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { PAGE_SIZE, Pager, SectionTabs } from '@/components/console';
import { act, ApiError, get } from '@/lib/api';

const PARTNER_HUB_URL = process.env.NEXT_PUBLIC_PARTNER_URL ?? 'http://localhost:3004';

interface OverviewKpis {
  total_partners: number;
  active_partners: number;
  pending_kyc: number;
  open_disputes: number;
  open_tickets: number;
  pending_payouts: number;
  pending_liability_kobo: string;
  available_liability_kobo: string;
  paid_total_kobo: string;
}

interface PartnerRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  category: string;
  organization_name: string | null;
  location_state: string | null;
  location_city: string | null;
  referral_code: string;
  partner_referral_code: string | null;
  status: string;
  onboarding_stage: string;
  lifecycle_status: string;
  tier: string;
  is_certified: boolean;
  kyc_status: string;
  kyc_id_type: string | null;
  kyc_id_number: string | null;
  kyc_cac_number: string | null;
  kyc_notes: string | null;
  bank_name: string | null;
  bank_account_no: string | null;
  bank_account_name: string | null;
  bank_verified: boolean;
  referred_tenants: number;
  active_paying_tenants: number;
  direct_recruits: number;
  balances: {
    pendingKobo: string;
    availableKobo: string;
    reservedKobo: string;
    paidKobo: string;
    totalEarnedKobo: string;
  };
}

interface SettlementBatch {
  id: string;
  period_year: number;
  period_month: number;
  status: 'draft' | 'approved' | 'cancelled';
  total_kobo: string;
  entry_count: number;
  initiated_by_name: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  notes: string | null;
  created_at: string;
}

interface PayoutRow {
  id: string;
  agent_id: string;
  agent_name: string;
  referral_code: string;
  amount_kobo: string;
  bank_reference: string | null;
  status: 'pending' | 'approved' | 'paid' | 'rejected';
  notes: string | null;
  created_at: string;
}

interface RateRow {
  id: string;
  version: number;
  category: string;
  l1_year1_bps: number;
  l1_later_bps: number;
  l2_year1_bps: number;
  l2_later_bps: number;
  l2_base: 'l1_commission' | 'subscription_revenue';
  effective_from: string;
  notes: string | null;
  approved_by_name: string | null;
  /** commission has been worked out with it: it is part of the record and cannot be edited */
  in_use: boolean;
  /** starts on a later date */
  scheduled: boolean;
  /** what a new commission in its category uses now */
  in_force: boolean;
}

/** basis points as the percentage staff type and read: 1000 → "10", 150 → "1.5" */
const toPct = (bps: number) => String(Number((bps / 100).toFixed(2)));
/** a typed percentage as basis points, or null when it is not a percentage from 0 to max */
function toBps(pct: string, max: number): number | null {
  const t = pct.trim().replace(/%$/, '');
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return bps <= max ? bps : null;
}
const L2_BASE_LABEL = {
  l1_commission: 'of the recruited partner’s commission',
  subscription_revenue: 'of what the business pays',
} as const;
/** the calendar day an instant falls on in Lagos, as 10 Dec 2026 */
const lagosDay = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  }).format(new Date(iso));
/** YYYY-MM-DD of an instant in Lagos, for a date field */
const lagosIso = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date(iso));

interface DisputeRow {
  id: string;
  tenant_id: string;
  company_name: string;
  requesting_partner_name: string;
  requesting_partner_code: string;
  current_referral_code: string | null;
  reason: string;
  status: 'open' | 'approved' | 'rejected';
  resolution_notes: string | null;
  created_at: string;
}

interface TicketRow {
  id: string;
  partner_name: string;
  partner_email: string;
  subject: string;
  category: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  priority: string;
  admin_reply: string | null;
  created_at: string;
}

const TABS = [
  'partners',
  'leaderboard',
  'settlements',
  'payouts',
  'rates',
  'disputes',
  'tickets',
] as const;
type Tab = (typeof TABS)[number];
const isTab = (v: string | null): v is Tab => (TABS as readonly string[]).includes(v ?? '');

interface LeaderRow {
  rank: number;
  id: string;
  name: string;
  organization_name: string | null;
  tier: string;
  referral_code: string;
  referred_companies: number;
  paying_customers: number;
  /** level 2: partners who joined with this partner's recruitment code */
  recruited_partners: number;
  earned_kobo: string;
}

interface CategoryRow {
  key: string;
  label: string;
  description: string | null;
  isActive: boolean;
  partnerCount: number;
}

export default function AdminPartnersPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('partners');
  // a link can open a tab: /partners?tab=rates (the settings page links straight to the rates)
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (isTab(asked)) setTab(asked);
  }, []);
  const [leaders, setLeaders] = useState<Record<string, LeaderRow[]> | null>(null);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [catFilter, setCatFilter] = useState('all');
  const catLabel = (key: string) => categories.find((c) => c.key === key)?.label ?? key;
  const [kycFilter, setKycFilter] = useState('');
  const [kpis, setKpis] = useState<OverviewKpis | null>(null);
  const [partners, setPartners] = useState<PartnerRow[] | null>(null);
  const [batches, setBatches] = useState<SettlementBatch[] | null>(null);
  const [payouts, setPayouts] = useState<PayoutRow[] | null>(null);
  const [payoutTotal, setPayoutTotal] = useState<number>();
  const [payoutOff, setPayoutOff] = useState(0);
  const [rates, setRates] = useState<RateRow[] | null>(null);
  const [disputes, setDisputes] = useState<DisputeRow[] | null>(null);
  const [tickets, setTickets] = useState<TicketRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // KYC Review modal
  const [kycTarget, setKycTarget] = useState<PartnerRow | null>(null);
  const [kycDecision, setKycDecision] = useState<'approved' | 'correction_requested' | 'rejected'>(
    'approved',
  );
  const [kycNotes, setKycNotes] = useState('');

  // Partner Controls modal
  const [ctrlTarget, setCtrlTarget] = useState<PartnerRow | null>(null);
  const [ctrlCategory, setCtrlCategory] = useState('referral');

  // Categories modal
  const [catsOpen, setCatsOpen] = useState(false);
  const [newCatLabel, setNewCatLabel] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');

  // Suspend / delete confirmations
  const [suspendTarget, setSuspendTarget] = useState<PartnerRow | null>(null);
  const [removeTarget, setRemoveTarget] = useState<PartnerRow | null>(null);
  const [removeReason, setRemoveReason] = useState('');
  const [ctrlLifecycle, setCtrlLifecycle] = useState('active');
  const [ctrlCertified, setCtrlCertified] = useState(false);

  // Draft settlement modal
  const now = new Date();
  const [draftOpen, setDraftOpen] = useState(false);
  const [sYear, setSYear] = useState(String(now.getFullYear()));
  const [sMonth, setSMonth] = useState(String(now.getMonth() + 1));
  const [sNotes, setSNotes] = useState('');

  // Payout mark-paid / reject modal
  const [payTarget, setPayTarget] = useState<PayoutRow | null>(null);
  const [payDecision, setPayDecision] = useState<'paid' | 'rejected'>('paid');
  const [payRef, setPayRef] = useState('');

  // Rate version modal: publish a new version, or correct one nothing has used yet
  const [rateOpen, setRateOpen] = useState(false);
  const [rEditing, setREditing] = useState<RateRow | null>(null);
  const [rTried, setRTried] = useState(false);
  const [rCat, setRCat] = useState('all');
  const [rL1Y1, setRL1Y1] = useState('10');
  const [rL1Later, setRL1Later] = useState('5');
  const [rL2Y1, setRL2Y1] = useState('3');
  const [rL2Later, setRL2Later] = useState('1.5');
  const [rL2Base, setRL2Base] = useState<'l1_commission' | 'subscription_revenue'>('l1_commission');
  const [rFrom, setRFrom] = useState('');
  const [rNotes, setRNotes] = useState('');

  // Dispute resolve modal
  const [dispTarget, setDispTarget] = useState<DisputeRow | null>(null);
  const [dispDecision, setDispDecision] = useState<'approved' | 'rejected'>('approved');
  const [dispNotes, setDispNotes] = useState('');

  // Ticket reply modal
  const [tkTarget, setTkTarget] = useState<TicketRow | null>(null);
  const [tkStatus, setTkStatus] = useState<'in_progress' | 'resolved' | 'closed'>('resolved');
  const [tkReply, setTkReply] = useState('');

  // Broadcast alert modal
  const [alertOpen, setAlertOpen] = useState(false);
  const [alKind, setAlKind] = useState<
    'campaign' | 'training' | 'release' | 'commission' | 'renewal'
  >('campaign');
  const [alTitle, setAlTitle] = useState('');
  const [alBody, setAlBody] = useState('');

  const load = useCallback(async () => {
    try {
      const pQs = new URLSearchParams();
      if (catFilter !== 'all') pQs.set('category', catFilter);
      if (kycFilter) pQs.set('kycStatus', kycFilter);
      const pUrl = `/admin/partner-hub/partners${pQs.toString() ? `?${pQs.toString()}` : ''}`;

      const [ov, pr, st, pa, rt, dp, tk, lb, cats] = await Promise.all([
        get<{ kpis: OverviewKpis }>('/admin/partner-hub/overview'),
        get<{ partners: PartnerRow[] }>(pUrl),
        get<{ batches: SettlementBatch[] }>('/admin/partner-hub/settlements'),
        get<{ payouts: PayoutRow[]; total: number }>(
          `/admin/agents/payouts?limit=${PAGE_SIZE}&offset=${payoutOff}`,
        ).catch(() => ({ payouts: [] as PayoutRow[], total: 0 })),
        get<{ rates: RateRow[] }>('/admin/partner-hub/rates'),
        get<{ disputes: DisputeRow[] }>('/admin/partner-hub/disputes'),
        get<{ tickets: TicketRow[] }>('/admin/partner-hub/tickets'),
        get<Record<string, LeaderRow[]>>('/admin/partner-hub/leaderboard'),
        get<{ categories: CategoryRow[] }>('/admin/partner-hub/categories'),
      ]);
      setLeaders(lb);
      setCategories(cats.categories);
      setKpis(ov.kpis);
      setPartners(pr.partners);
      setBatches(st.batches);
      setPayouts(pa.payouts);
      setPayoutTotal(pa.total);
      setRates(rt.rates);
      setDisputes(dp.disputes);
      setTickets(tk.tickets);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Your role does not have access to Partner Hub management.'
          : (e as Error).message,
      );
    }
  }, [payoutOff, catFilter, kycFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onReviewKyc(e: FormEvent) {
    e.preventDefault();
    if (!kycTarget) return;
    setBusy(true);
    try {
      await act('POST', `/admin/partner-hub/partners/${kycTarget.id}/kyc`, {
        decision: kycDecision,
        notes: kycNotes.trim() || undefined,
      });
      toast(`KYC marked ${kycDecision.replace('_', ' ')}`, 'success');
      setKycTarget(null);
      setKycNotes('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onSaveControls(e: FormEvent) {
    e.preventDefault();
    if (!ctrlTarget) return;
    setBusy(true);
    try {
      await act('PATCH', `/admin/partner-hub/partners/${ctrlTarget.id}/control`, {
        category: ctrlCategory,
        lifecycleStatus: ctrlLifecycle,
        isCertified: ctrlCertified,
      });
      toast('Partner controls updated', 'success');
      setCtrlTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onAddCategory(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const made = await act<{ label: string }>('POST', '/admin/partner-hub/categories', {
        label: newCatLabel.trim(),
        description: newCatDesc.trim() || undefined,
      });
      toast(`Category "${made.label}" added`, 'success');
      setNewCatLabel('');
      setNewCatDesc('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onToggleCategory(c: CategoryRow) {
    setBusy(true);
    try {
      await act('PATCH', `/admin/partner-hub/categories/${c.key}`, { isActive: !c.isActive });
      toast(c.isActive ? `"${c.label}" retired` : `"${c.label}" restored`, 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function setSuspended(p: PartnerRow, suspend: boolean) {
    setBusy(true);
    try {
      await act('PATCH', `/admin/partner-hub/partners/${p.id}/control`, {
        lifecycleStatus: suspend ? 'suspended' : 'active',
      });
      toast(suspend ? `${p.name} suspended` : `${p.name} reinstated`, 'success');
      setSuspendTarget(null);
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onRemovePartner(e: FormEvent) {
    e.preventDefault();
    if (!removeTarget) return;
    setBusy(true);
    try {
      const res = await act<{ outcome: 'deleted' | 'archived' }>(
        'DELETE',
        `/admin/partner-hub/partners/${removeTarget.id}`,
        { reason: removeReason.trim() },
      );
      toast(
        res.outcome === 'deleted'
          ? `${removeTarget.name} deleted`
          : `${removeTarget.name} archived: their commission history is kept`,
        'success',
      );
      setRemoveTarget(null);
      setRemoveReason('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onActivatePartner(p: PartnerRow) {
    setBusy(true);
    try {
      await act('PATCH', `/admin/partner-hub/partners/${p.id}/control`, { activate: true });
      toast(`${p.name} activated`, 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onDraftSettlement(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/admin/partner-hub/settlements/draft', {
        periodYear: Number(sYear),
        periodMonth: Number(sMonth),
        notes: sNotes.trim() || undefined,
      });
      toast('Settlement batch drafted for review', 'success');
      setDraftOpen(false);
      setSNotes('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onApproveSettlement(batchId: string) {
    setBusy(true);
    try {
      await act('POST', `/admin/partner-hub/settlements/${batchId}/approve`, {});
      toast('Settlement batch approved — funds moved to available balance', 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onApprovePayout(id: string) {
    setBusy(true);
    try {
      await act('POST', `/admin/partner-hub/payouts/${id}/decide`, { decision: 'approved' });
      toast('Payout approved by Finance', 'success');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onFinalizePayout(e: FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    setBusy(true);
    try {
      await act('POST', `/admin/partner-hub/payouts/${payTarget.id}/decide`, {
        decision: payDecision,
        bankReference: payDecision === 'paid' ? payRef.trim() : undefined,
        failureReason: payDecision === 'rejected' ? payRef.trim() : undefined,
      });
      toast(
        payDecision === 'paid'
          ? 'Payout confirmed and settled in ledger'
          : 'Payout rejected and reservation released',
        'success',
      );
      setPayTarget(null);
      setPayRef('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  /** open the rate form: empty for a new version, filled from `from` to edit it or to start a new one from it */
  function openRate(from: RateRow | null, mode: 'new' | 'edit') {
    setREditing(mode === 'edit' ? from : null);
    setRTried(false);
    setRCat(from?.category ?? 'all');
    setRL1Y1(from ? toPct(from.l1_year1_bps) : '10');
    setRL1Later(from ? toPct(from.l1_later_bps) : '5');
    setRL2Y1(from ? toPct(from.l2_year1_bps) : '3');
    setRL2Later(from ? toPct(from.l2_later_bps) : '1.5');
    setRL2Base(from?.l2_base ?? 'l1_commission');
    setRFrom(mode === 'edit' && from ? lagosIso(from.effective_from) : '');
    setRNotes(mode === 'edit' ? (from?.notes ?? '') : '');
    setRateOpen(true);
  }

  const rBps = {
    l1Year1Bps: toBps(rL1Y1, 5000),
    l1LaterBps: toBps(rL1Later, 5000),
    l2Year1Bps: toBps(rL2Y1, 2000),
    l2LaterBps: toBps(rL2Later, 2000),
  };

  async function onCreateRate(e: FormEvent) {
    e.preventDefault();
    setRTried(true);
    if (Object.values(rBps).some((v) => v === null)) return;
    setBusy(true);
    try {
      const body = {
        ...(rBps as Record<keyof typeof rBps, number>),
        l2Base: rL2Base,
        // a chosen day starts at midnight in Lagos; none means straight away
        effectiveFrom: rFrom ? `${rFrom}T00:00:00+01:00` : undefined,
        notes: rNotes.trim() || undefined,
      };
      if (rEditing) {
        await act('PATCH', `/admin/partner-hub/rates/${rEditing.id}`, body);
        toast(`Rate version v${rEditing.version} updated`, 'success');
      } else {
        const made = await act<{ version: number }>('POST', '/admin/partner-hub/rates', {
          category: rCat,
          ...body,
        });
        toast(`Rate version v${made?.version ?? ''} published`, 'success');
      }
      setRateOpen(false);
      setRNotes('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onResolveDispute(e: FormEvent) {
    e.preventDefault();
    if (!dispTarget) return;
    setBusy(true);
    try {
      await act('POST', `/admin/partner-hub/disputes/${dispTarget.id}/resolve`, {
        decision: dispDecision,
        resolutionNotes: dispNotes.trim(),
      });
      toast(`Dispute ${dispDecision}`, 'success');
      setDispTarget(null);
      setDispNotes('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onReplyTicket(e: FormEvent) {
    e.preventDefault();
    if (!tkTarget) return;
    setBusy(true);
    try {
      await act('POST', `/admin/partner-hub/tickets/${tkTarget.id}/reply`, {
        status: tkStatus,
        adminReply: tkReply.trim(),
      });
      toast('Reply sent to partner', 'success');
      setTkTarget(null);
      setTkReply('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onSendAlert(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/admin/partner-hub/alerts', {
        kind: alKind,
        title: alTitle.trim(),
        body: alBody.trim(),
      });
      toast('Broadcast alert delivered to Partner Hub', 'success');
      setAlertOpen(false);
      setAlTitle('');
      setAlBody('');
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Partner Hub Management"
        sub="Centralized administration for the Barakah Suite Partner Ecosystem — KYC review, activation, L1/L2 commission rates, monthly settlements, payouts, attribution disputes, and partner support."
        actions={
          <div className="actions">
            <Button variant="secondary" onClick={() => setAlertOpen(true)}>
              Broadcast alert
            </Button>
            <Button variant="secondary" onClick={() => setDraftOpen(true)}>
              Draft settlement
            </Button>
            <a className="btn btn-primary" href={PARTNER_HUB_URL} target="_blank" rel="noreferrer">
              Open Partner Hub
            </a>
          </div>
        }
      />

      {error && <Alert tone="danger">{error}</Alert>}

      {kpis && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
            gap: 12,
            marginBottom: 20,
          }}
        >
          <Card>
            <div className="small muted">Active / Total Partners</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: 4 }}>
              {kpis.active_partners} / {kpis.total_partners}
            </div>
          </Card>
          <Card>
            <div className="small muted">Pending KYC Review</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: 4 }}>
              {kpis.pending_kyc}
            </div>
          </Card>
          <Card>
            <div className="small muted">Pending Commission Liability</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: 4 }}>
              {formatNaira(kpis.pending_liability_kobo)}
            </div>
          </Card>
          <Card>
            <div className="small muted">Available Payable</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: 4 }}>
              {formatNaira(kpis.available_liability_kobo)}
            </div>
          </Card>
          <Card>
            <div className="small muted">Pending Payouts</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: 4 }}>
              {kpis.pending_payouts}
            </div>
          </Card>
          <Card>
            <div className="small muted">Disputes / Tickets</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 700, marginTop: 4 }}>
              {kpis.open_disputes} / {kpis.open_tickets}
            </div>
          </Card>
        </div>
      )}

      <SectionTabs
        label="Partner Hub sections"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'partners', label: 'Partners & KYC', icon: 'users', count: partners?.length },
          { key: 'leaderboard', label: 'Leaderboard', icon: 'trending-up' },
          { key: 'settlements', label: 'Settlements', icon: 'check-check', count: batches?.length },
          { key: 'payouts', label: 'Payouts', icon: 'banknote', count: kpis?.pending_payouts },
          { key: 'rates', label: 'Commission Rates', icon: 'coins', count: rates?.length },
          {
            key: 'disputes',
            label: 'Attribution Disputes',
            icon: 'shield-check',
            count: kpis?.open_disputes,
          },
          {
            key: 'tickets',
            label: 'Support Tickets',
            icon: 'life-buoy',
            count: kpis?.open_tickets,
          },
        ]}
      />

      {tab === 'partners' && (
        <Card>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 12,
              alignItems: 'flex-end',
              marginBottom: 14,
            }}
          >
            <div className="segmented" aria-label="Filter partners by category">
              {[
                { key: 'all', label: 'All categories' },
                ...categories.filter((c) => c.isActive || c.partnerCount > 0),
              ].map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  aria-pressed={catFilter === cat.key}
                  onClick={() => setCatFilter(cat.key)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <div style={{ minWidth: 180 }}>
              <SelectField
                label="KYC Status"
                value={kycFilter}
                onChange={(e) => setKycFilter(e.target.value)}
              >
                <option value="">All KYC statuses</option>
                <option value="pending">Pending</option>
                <option value="submitted">Submitted (awaiting review)</option>
                <option value="approved">Approved</option>
                <option value="correction_requested">Correction requested</option>
                <option value="rejected">Rejected</option>
              </SelectField>
            </div>
            <div style={{ marginLeft: 'auto' }}>
              <Button small variant="secondary" onClick={() => setCatsOpen(true)}>
                Manage categories
              </Button>
            </div>
          </div>
          {!partners ? (
            <Skeleton lines={5} />
          ) : partners.length === 0 ? (
            <EmptyState icon="handshake" title="No partners registered yet">
              Partners can apply directly through the Barakah Partner Hub.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Partner</th>
                    <th>Category & Tier</th>
                    <th>Stage / KYC</th>
                    <th className="num-col">Customers / L2</th>
                    <th className="num-col">Pending</th>
                    <th className="num-col">Available</th>
                    <th className="num-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {partners.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.name}</strong>
                        <div className="small muted">
                          {p.email}
                          {p.organization_name ? ` · ${p.organization_name}` : ''}
                        </div>
                        <div className="small">
                          <code>{p.referral_code}</code>
                          {p.is_certified && (
                            <span style={{ marginLeft: 6 }}>
                              <Badge tone="success">Certified</Badge>
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div>
                          {catLabel(p.category)} ·{' '}
                          <strong style={{ textTransform: 'capitalize' }}>{p.tier}</strong>
                        </div>
                        <div className="small muted">{p.lifecycle_status.replace('_', ' ')}</div>
                      </td>
                      <td>
                        <StatusBadge status={p.onboarding_stage} />
                        <div className="small muted" style={{ marginTop: 4 }}>
                          KYC: {p.kyc_status.replace('_', ' ')}
                        </div>
                      </td>
                      <td className="num num-col">
                        {p.active_paying_tenants}/{p.referred_tenants} · L2: {p.direct_recruits}
                      </td>
                      <td className="num num-col">{formatNaira(p.balances.pendingKobo)}</td>
                      <td className="num num-col">{formatNaira(p.balances.availableKobo)}</td>
                      <td className="num-col">
                        <RowActions
                          title={p.name}
                          sub={p.organization_name ?? p.referral_code}
                          actions={[
                            {
                              label: p.kyc_status === 'submitted' ? 'Review KYC' : 'KYC',
                              onSelect: () => {
                                setKycTarget(p);
                                setKycDecision('approved');
                                setKycNotes(p.kyc_notes ?? '');
                              },
                            },
                            {
                              label: 'Activate',
                              hidden: p.onboarding_stage === 'active',
                              onSelect: () => onActivatePartner(p),
                            },
                            {
                              label: 'Manage',
                              onSelect: () => {
                                setCtrlTarget(p);
                                setCtrlCategory(p.category);
                                setCtrlLifecycle(p.lifecycle_status);
                                setCtrlCertified(p.is_certified);
                              },
                            },
                            {
                              label: 'Reinstate',
                              hidden: p.lifecycle_status !== 'suspended',
                              onSelect: () => setSuspended(p, false),
                            },
                            {
                              label: 'Suspend',
                              danger: true,
                              hidden: p.lifecycle_status === 'suspended',
                              onSelect: () => setSuspendTarget(p),
                            },
                            {
                              label: 'Delete',
                              danger: true,
                              onSelect: () => {
                                setRemoveTarget(p);
                                setRemoveReason('');
                              },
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
      )}

      {tab === 'settlements' && (
        <Card title="Monthly Commission Settlement Batches">
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
            <Button small onClick={() => setDraftOpen(true)}>
              Draft batch
            </Button>
          </div>
          {!batches ? (
            <Skeleton lines={4} />
          ) : batches.length === 0 ? (
            <EmptyState icon="check-check" title="No settlement batches yet">
              Draft a monthly settlement batch to review pending commissions and move them to
              partners&apos; available withdrawable balances.
            </EmptyState>
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Period</th>
                    <th className="num-col">Entries</th>
                    <th className="num-col">Total</th>
                    <th>Initiated / Approved</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((b) => (
                    <tr key={b.id}>
                      <td>
                        <strong>
                          {b.period_year}-{String(b.period_month).padStart(2, '0')}
                        </strong>
                        {b.notes && <div className="small muted">{b.notes}</div>}
                      </td>
                      <td className="num num-col">{b.entry_count}</td>
                      <td className="num num-col">{formatNaira(b.total_kobo)}</td>
                      <td>
                        <div className="small">By: {b.initiated_by_name ?? '—'}</div>
                        <div className="small muted">
                          Approved: {b.approved_by_name ?? 'Pending'}
                        </div>
                      </td>
                      <td>
                        <StatusBadge status={b.status} />
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={`Settlement ${b.period_month}/${b.period_year}`}
                          actions={[
                            {
                              label: 'Approve & Release',
                              hidden: b.status !== 'draft',
                              onSelect: () => onApproveSettlement(b.id),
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
      )}

      {tab === 'payouts' && (
        <Card title="Partner Payout Queue">
          {!payouts ? (
            <Skeleton lines={4} />
          ) : payouts.length === 0 ? (
            <EmptyState icon="landmark" title="No partner payouts requested yet" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Partner</th>
                    <th className="num-col">Amount</th>
                    <th>Bank Ref</th>
                    <th>Status</th>
                    <th className="num-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {payouts.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.agent_name}</strong> ({p.referral_code})
                        {p.notes && <div className="small muted">{p.notes}</div>}
                      </td>
                      <td className="num num-col">{formatNaira(p.amount_kobo)}</td>
                      <td>{p.bank_reference ?? '—'}</td>
                      <td>
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={p.agent_name}
                          sub={p.referral_code}
                          actions={[
                            {
                              label: 'Approve',
                              hidden: p.status !== 'pending',
                              onSelect: () => onApprovePayout(p.id),
                            },
                            {
                              label: 'Confirm paid',
                              hidden: p.status !== 'pending' && p.status !== 'approved',
                              onSelect: () => {
                                setPayTarget(p);
                                setPayDecision('paid');
                                setPayRef('');
                              },
                            },
                            {
                              label: 'Reject / Release',
                              danger: true,
                              hidden: p.status !== 'pending' && p.status !== 'approved',
                              onSelect: () => {
                                setPayTarget(p);
                                setPayDecision('rejected');
                                setPayRef('');
                              },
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
          <Pager total={payoutTotal} offset={payoutOff} onChange={setPayoutOff} noun="payouts" />
        </Card>
      )}

      {tab === 'rates' && (
        <Card title="Commission rate versions">
          <div className="card-head" style={{ alignItems: 'flex-start' }}>
            <p className="small muted" style={{ margin: 0, maxInlineSize: '70ch' }}>
              New commission uses the version in force for the partner&rsquo;s category on the day
              it is earned. A version commission has been worked out with is part of the record and
              is locked; a version nothing has used yet, such as one scheduled ahead, can be edited.
            </p>
            <Button small onClick={() => openRate(null, 'new')}>
              Publish new version
            </Button>
          </div>
          {!rates ? (
            <Skeleton lines={4} />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <caption className="visually-hidden">Commission rate versions</caption>
                <thead>
                  <tr>
                    <th>Version</th>
                    <th>Category</th>
                    <th className="num-col">Direct (year 1 / later)</th>
                    <th className="num-col">Recruiter (year 1 / later)</th>
                    <th>Recruiter earns</th>
                    <th>From</th>
                    <th>
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rates.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>v{r.version}</strong>{' '}
                        {r.in_force ? (
                          <Badge tone="success">In force</Badge>
                        ) : r.scheduled ? (
                          <Badge tone="info">Scheduled</Badge>
                        ) : (
                          <Badge tone="neutral">Earlier</Badge>
                        )}{' '}
                        {r.in_use && <Badge tone="neutral">Used · locked</Badge>}
                        {r.notes && <div className="small muted">{r.notes}</div>}
                      </td>
                      <td style={{ textTransform: 'capitalize' }}>{r.category}</td>
                      <td className="num num-col">
                        {toPct(r.l1_year1_bps)}% / {toPct(r.l1_later_bps)}%
                      </td>
                      <td className="num num-col">
                        {toPct(r.l2_year1_bps)}% / {toPct(r.l2_later_bps)}%
                      </td>
                      <td className="small">{L2_BASE_LABEL[r.l2_base]}</td>
                      <td className="small">{lagosDay(r.effective_from)}</td>
                      <td className="num-col">
                        <RowActions
                          title={`Rate version v${r.version}`}
                          sub={
                            r.in_use
                              ? 'Commission has been worked out with this version, so it is locked.'
                              : 'Nothing has used this version yet.'
                          }
                          actions={[
                            {
                              label: 'Edit',
                              icon: 'pencil',
                              hidden: r.in_use,
                              onSelect: () => openRate(r, 'edit'),
                            },
                            {
                              label: 'Start a new version from this',
                              icon: 'copy',
                              onSelect: () => openRate(r, 'new'),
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
      )}

      {tab === 'disputes' && (
        <Card title="Customer Attribution Disputes">
          {!disputes ? (
            <Skeleton lines={4} />
          ) : disputes.length === 0 ? (
            <EmptyState icon="shield-check" title="No attribution disputes" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Business</th>
                    <th>Claiming Partner</th>
                    <th>Current Code</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {disputes.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <strong>{d.company_name}</strong>
                      </td>
                      <td>
                        {d.requesting_partner_name} (<code>{d.requesting_partner_code}</code>)
                      </td>
                      <td>
                        {d.current_referral_code ? <code>{d.current_referral_code}</code> : 'None'}
                      </td>
                      <td className="small">{d.reason}</td>
                      <td>
                        <StatusBadge status={d.status} />
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={d.company_name}
                          sub={d.requesting_partner_name}
                          actions={[
                            {
                              label: 'Review',
                              hidden: d.status !== 'open',
                              onSelect: () => {
                                setDispTarget(d);
                                setDispDecision('approved');
                                setDispNotes('');
                              },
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
      )}

      {tab === 'tickets' && (
        <Card title="Partner Support Tickets">
          {!tickets ? (
            <Skeleton lines={4} />
          ) : tickets.length === 0 ? (
            <EmptyState icon="life-buoy" title="No partner support tickets" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Partner</th>
                    <th>Subject & Message</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.map((tk) => (
                    <tr key={tk.id}>
                      <td>
                        <strong>{tk.partner_name}</strong>
                        <div className="small muted">{tk.partner_email}</div>
                      </td>
                      <td>
                        <strong>{tk.subject}</strong>
                        <div className="small muted">{tk.message}</div>
                        {tk.admin_reply && (
                          <div className="small" style={{ marginTop: 4 }}>
                            Reply: {tk.admin_reply}
                          </div>
                        )}
                      </td>
                      <td style={{ textTransform: 'capitalize' }}>{tk.category}</td>
                      <td>
                        <StatusBadge status={tk.status} />
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={tk.subject}
                          sub={tk.partner_name}
                          actions={[
                            {
                              label: 'Reply',
                              onSelect: () => {
                                setTkTarget(tk);
                                setTkStatus('resolved');
                                setTkReply(tk.admin_reply ?? '');
                              },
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
      )}

      {tab === 'leaderboard' && (
        <div className="stack">
          {!leaders ? (
            <Card>
              <Skeleton lines={4} />
            </Card>
          ) : (
            categories
              .filter((c) => leaders[c.key])
              .map((c) => ({
                key: c.key,
                title: `Top ${c.label.toLowerCase()} partners`,
                who: c.description,
                rows: leaders[c.key]!,
              }))
              .map((c) => (
                <Card key={c.key} title={c.title}>
                  {c.who && <p className="small muted">{c.who}</p>}
                  {c.rows.length === 0 ? (
                    <EmptyState
                      icon="trending-up"
                      title="No active partners in this category yet"
                    />
                  ) : (
                    <div className="table-wrap">
                      <table className="table">
                        <caption className="visually-hidden">{c.title}</caption>
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>Partner</th>
                            <th>Tier</th>
                            <th className="num-col">Companies referred</th>
                            <th className="num-col">Paying customers</th>
                            <th className="num-col">Partners recruited (L2)</th>
                            <th className="num-col">Commission earned</th>
                          </tr>
                        </thead>
                        <tbody>
                          {c.rows.map((l) => (
                            <tr key={l.id}>
                              <td className="num">{l.rank}</td>
                              <td>
                                <strong>{l.name}</strong>
                                <div className="small muted">
                                  {l.organization_name ? `${l.organization_name} · ` : ''}
                                  {l.referral_code}
                                </div>
                              </td>
                              <td style={{ textTransform: 'capitalize' }}>{l.tier}</td>
                              <td className="num num-col">{l.referred_companies}</td>
                              <td className="num num-col">{l.paying_customers}</td>
                              <td className="num num-col">{l.recruited_partners}</td>
                              <td className="num num-col">{formatNaira(l.earned_kobo)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              ))
          )}
        </div>
      )}

      {/* KYC Review Modal */}
      <Modal
        open={Boolean(kycTarget)}
        title={`KYC Review · ${kycTarget?.name ?? ''}`}
        onClose={() => setKycTarget(null)}
      >
        {kycTarget && (
          <form onSubmit={onReviewKyc} className="stack-form">
            <div className="small">
              <div>
                <strong>ID:</strong> {kycTarget.kyc_id_type ?? '—'} ·{' '}
                {kycTarget.kyc_id_number ?? 'Not submitted'}
              </div>
              {kycTarget.kyc_cac_number && (
                <div>
                  <strong>CAC:</strong> {kycTarget.kyc_cac_number}
                </div>
              )}
              <div>
                <strong>Payout Bank:</strong> {kycTarget.bank_name ?? '—'} ·{' '}
                {kycTarget.bank_account_no ?? '—'} ({kycTarget.bank_account_name ?? '—'})
              </div>
            </div>
            <SelectField
              label="Decision"
              value={kycDecision}
              onChange={(e) =>
                setKycDecision(e.target.value as 'approved' | 'correction_requested' | 'rejected')
              }
            >
              <option value="approved">Approve KYC & Verify Bank</option>
              <option value="correction_requested">Request Corrections</option>
              <option value="rejected">Reject Application</option>
            </SelectField>
            <TextField
              label="Reviewer notes"
              value={kycNotes}
              onChange={(e) => setKycNotes(e.target.value)}
              placeholder="Document verification notes or required corrections"
            />
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button type="button" variant="secondary" onClick={() => setKycTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Save decision
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Partner Controls Modal */}
      <Modal
        open={Boolean(ctrlTarget)}
        title={`Manage Partner · ${ctrlTarget?.name ?? ''}`}
        onClose={() => setCtrlTarget(null)}
      >
        <form onSubmit={onSaveControls} className="stack-form">
          <SelectField
            label="Partner Category"
            value={ctrlCategory}
            onChange={(e) => setCtrlCategory(e.target.value)}
          >
            {categories
              .filter((c) => c.isActive || c.key === ctrlCategory)
              .map((c) => (
                <option key={c.key} value={c.key} disabled={!c.isActive}>
                  {c.label}
                  {c.isActive ? '' : ' (retired)'}
                </option>
              ))}
          </SelectField>
          <SelectField
            label="Lifecycle Status"
            value={ctrlLifecycle}
            onChange={(e) => setCtrlLifecycle(e.target.value)}
          >
            <option value="active">Active</option>
            <option value="underperforming">Underperforming</option>
            <option value="inactive_30d">Inactive (30 days)</option>
            <option value="dormant_60d">Dormant (60 days)</option>
            <option value="suspended">Suspended</option>
            <option value="terminated">Terminated</option>
          </SelectField>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={ctrlCertified}
              onChange={(e) => setCtrlCertified(e.target.checked)}
            />
            <span>Certified Partner (qualified to demo, onboard & train customers)</span>
          </label>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setCtrlTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* Draft Settlement Modal */}
      <Modal
        open={draftOpen}
        title="Draft Monthly Settlement Batch"
        onClose={() => setDraftOpen(false)}
      >
        <form onSubmit={onDraftSettlement} className="stack-form">
          <TextField
            label="Year"
            value={sYear}
            onChange={(e) => setSYear(e.target.value)}
            required
          />
          <TextField
            label="Month (1-12)"
            value={sMonth}
            onChange={(e) => setSMonth(e.target.value)}
            required
          />
          <TextField label="Notes" value={sNotes} onChange={(e) => setSNotes(e.target.value)} />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDraftOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Draft batch
            </Button>
          </div>
        </form>
      </Modal>

      {/* Finalize Payout Modal */}
      <Modal
        open={Boolean(payTarget)}
        title={payDecision === 'paid' ? 'Confirm Bank Payout' : 'Reject & Release Reservation'}
        onClose={() => setPayTarget(null)}
      >
        <form onSubmit={onFinalizePayout} className="stack-form">
          <TextField
            label={
              payDecision === 'paid' ? 'Confirmed bank reference' : 'Rejection / failure reason'
            }
            value={payRef}
            onChange={(e) => setPayRef(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setPayTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={payDecision === 'paid' ? 'primary' : 'danger'}
              loading={busy}
            >
              {payDecision === 'paid' ? 'Confirm paid' : 'Reject & release'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Partner categories */}
      <Modal open={catsOpen} title="Partner categories" onClose={() => setCatsOpen(false)}>
        <div className="stack">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="num-col">Partners</th>
                  <th className="num-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.key}>
                    <td>
                      <strong>{c.label}</strong>{' '}
                      {!c.isActive && <Badge tone="neutral">Retired</Badge>}
                      {c.description && <div className="small muted">{c.description}</div>}
                    </td>
                    <td className="num num-col">{c.partnerCount}</td>
                    <td className="num-col">
                      <Button
                        small
                        variant={c.isActive ? 'danger' : 'secondary'}
                        disabled={busy}
                        onClick={() => onToggleCategory(c)}
                      >
                        {c.isActive ? 'Retire' : 'Restore'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            A retired category is no longer offered to applicants or to partners being moved.
            Partners already in it keep it.
          </p>
          <form onSubmit={onAddCategory} className="stack-form">
            <TextField
              label="New category name"
              value={newCatLabel}
              onChange={(e) => setNewCatLabel(e.target.value)}
              placeholder="e.g. Faith-based organisations"
              required
              minLength={2}
              maxLength={60}
            />
            <TextField
              label="Who it is for (optional)"
              value={newCatDesc}
              onChange={(e) => setNewCatDesc(e.target.value)}
              placeholder="Shown to applicants on the Partner Hub"
              maxLength={300}
            />
            <div className="actions" style={{ justifyContent: 'flex-end' }}>
              <Button type="submit" loading={busy}>
                Add category
              </Button>
            </div>
          </form>
        </div>
      </Modal>

      {/* Suspend partner */}
      <Modal
        open={Boolean(suspendTarget)}
        title={`Suspend ${suspendTarget?.name ?? ''}?`}
        onClose={() => setSuspendTarget(null)}
      >
        <div className="stack">
          <p style={{ margin: 0 }}>
            They are signed out of the Partner Hub straight away and cannot sign back in. Their
            referral code stops earning commission until you reinstate them. Nothing is deleted.
          </p>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setSuspendTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={() => suspendTarget && setSuspended(suspendTarget, true)}
            >
              Suspend partner
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete partner */}
      <Modal
        open={Boolean(removeTarget)}
        title={`Delete ${removeTarget?.name ?? ''}?`}
        onClose={() => setRemoveTarget(null)}
      >
        <form onSubmit={onRemovePartner} className="stack-form">
          <p style={{ margin: 0 }}>
            A partner with no commissions, payouts, recruits or referred businesses is deleted for
            good. If they have any of these, they are archived instead: removed from this list and
            locked out, with their commission history kept for the records.
          </p>
          <TextAreaField
            label="Reason (kept in the audit log)"
            value={removeReason}
            onChange={(e) => setRemoveReason(e.target.value)}
            required
            minLength={4}
            maxLength={400}
            rows={3}
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setRemoveTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={busy}>
              Delete partner
            </Button>
          </div>
        </form>
      </Modal>

      {/* Rate version modal: publish a new version, or edit one nothing has used yet */}
      <Modal
        open={rateOpen}
        title={rEditing ? `Edit rate version v${rEditing.version}` : 'Publish a rate version'}
        onClose={() => setRateOpen(false)}
      >
        <form onSubmit={onCreateRate} className="stack-form" noValidate>
          {rEditing ? (
            <Alert tone="info">
              No commission has been worked out with v{rEditing.version} yet, so it can be
              corrected. The change is recorded in the audit log.
            </Alert>
          ) : (
            <SelectField label="Category" value={rCat} onChange={(e) => setRCat(e.target.value)}>
              <option value="all">All categories</option>
              {categories
                .filter((c) => c.isActive)
                .map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
            </SelectField>
          )}
          <fieldset className="rate-fields">
            <legend>Businesses a partner refers directly</legend>
            <div className="form-grid">
              <TextField
                label="First year (%)"
                inputMode="decimal"
                value={rL1Y1}
                onChange={(e) => setRL1Y1(e.target.value)}
                required
                error={
                  rTried && rBps.l1Year1Bps === null ? 'A percentage from 0 to 50.' : undefined
                }
              />
              <TextField
                label="Later years (%)"
                inputMode="decimal"
                value={rL1Later}
                onChange={(e) => setRL1Later(e.target.value)}
                required
                error={
                  rTried && rBps.l1LaterBps === null ? 'A percentage from 0 to 50.' : undefined
                }
              />
            </div>
          </fieldset>
          <fieldset className="rate-fields">
            <legend>Businesses brought by a partner they recruited</legend>
            <div className="form-grid">
              <TextField
                label="First year (%)"
                inputMode="decimal"
                value={rL2Y1}
                onChange={(e) => setRL2Y1(e.target.value)}
                required
                error={
                  rTried && rBps.l2Year1Bps === null ? 'A percentage from 0 to 20.' : undefined
                }
              />
              <TextField
                label="Later years (%)"
                inputMode="decimal"
                value={rL2Later}
                onChange={(e) => setRL2Later(e.target.value)}
                required
                error={
                  rTried && rBps.l2LaterBps === null ? 'A percentage from 0 to 20.' : undefined
                }
              />
            </div>
            <SelectField
              label="The recruiter's percentage is"
              value={rL2Base}
              onChange={(e) =>
                setRL2Base(e.target.value as 'l1_commission' | 'subscription_revenue')
              }
            >
              <option value="l1_commission">{L2_BASE_LABEL.l1_commission}</option>
              <option value="subscription_revenue">{L2_BASE_LABEL.subscription_revenue}</option>
            </SelectField>
          </fieldset>
          <TextField
            label="Starts on"
            type="date"
            value={rFrom}
            onChange={(e) => setRFrom(e.target.value)}
            hint={rEditing ? 'Midnight in Lagos.' : 'Optional. Leave empty to start straight away.'}
          />
          <TextAreaField
            label="Notes"
            value={rNotes}
            onChange={(e) => setRNotes(e.target.value)}
            maxLength={400}
            hint="Why these rates, and who approved them."
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setRateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              {rEditing ? 'Save changes' : 'Publish version'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Resolve Dispute Modal */}
      <Modal
        open={Boolean(dispTarget)}
        title={`Resolve Attribution Dispute · ${dispTarget?.company_name ?? ''}`}
        onClose={() => setDispTarget(null)}
      >
        <form onSubmit={onResolveDispute} className="stack-form">
          <SelectField
            label="Decision"
            value={dispDecision}
            onChange={(e) => setDispDecision(e.target.value as 'approved' | 'rejected')}
          >
            <option value="approved">Approve & Reassign Customer Attribution</option>
            <option value="rejected">Reject Dispute</option>
          </SelectField>
          <TextField
            label="Documented resolution notes"
            value={dispNotes}
            onChange={(e) => setDispNotes(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setDispTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Resolve dispute
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reply Ticket Modal */}
      <Modal
        open={Boolean(tkTarget)}
        title={`Reply to ${tkTarget?.partner_name ?? ''}`}
        onClose={() => setTkTarget(null)}
      >
        <form onSubmit={onReplyTicket} className="stack-form">
          <SelectField
            label="Ticket Status"
            value={tkStatus}
            onChange={(e) => setTkStatus(e.target.value as 'in_progress' | 'resolved' | 'closed')}
          >
            <option value="in_progress">In progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </SelectField>
          <TextField
            label="Response message"
            value={tkReply}
            onChange={(e) => setTkReply(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setTkTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Send reply
            </Button>
          </div>
        </form>
      </Modal>

      {/* Broadcast Alert Modal */}
      <Modal
        open={alertOpen}
        title="Broadcast Alert to Partners"
        onClose={() => setAlertOpen(false)}
      >
        <form onSubmit={onSendAlert} className="stack-form">
          <SelectField
            label="Alert Type"
            value={alKind}
            onChange={(e) =>
              setAlKind(
                e.target.value as 'campaign' | 'training' | 'release' | 'commission' | 'renewal',
              )
            }
          >
            <option value="campaign">Campaign</option>
            <option value="training">Training</option>
            <option value="release">Product release</option>
            <option value="commission">Commission notice</option>
            <option value="renewal">Renewal reminder</option>
          </SelectField>
          <TextField
            label="Title"
            value={alTitle}
            onChange={(e) => setAlTitle(e.target.value)}
            required
          />
          <TextField
            label="Message"
            value={alBody}
            onChange={(e) => setAlBody(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="secondary" onClick={() => setAlertOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Send broadcast
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
