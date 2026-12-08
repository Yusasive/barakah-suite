'use client';

import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  formatNaira,
  Modal,
  MoneyField,
  PageHead,
  parseNairaToKobo,
  RowActions,
  SelectField,
  Skeleton,
  StatusBadge,
  TextField,
  useToast,
} from '@barakah/ui';
import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CompanySelect } from '@/components/company-select';
import { PAGE_SIZE, Pager, SectionTabs } from '@/components/console';
import { act, ApiError, get } from '@/lib/api';

interface AgentRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  referral_code: string;
  code_locked: boolean;
  commission_bps: number;
  status: 'active' | 'suspended';
  bank_name: string | null;
  bank_account_no: string | null;
  referred_tenants: number;
  total_earned_kobo: string;
  approved_earned_kobo: string;
  available_for_payout_kobo: string;
}

interface CommissionRow {
  id: string;
  agent_id: string;
  agent_name: string;
  referral_code: string;
  company_name: string;
  gross_amount_kobo: string;
  commission_bps: number;
  commission_amount_kobo: string;
  status: 'pending' | 'approved' | 'paid' | 'reversed';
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

interface LeaderboardRow {
  id: string;
  name: string;
  referral_code: string;
  referred_tenants: number;
  total_earned_kobo: string;
}

export default function AdminAgentsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'agents' | 'commissions' | 'payouts' | 'leaderboard'>('agents');
  const [agents, setAgents] = useState<AgentRow[] | null>(null);
  const [commissions, setCommissions] = useState<CommissionRow[] | null>(null);
  const [payouts, setPayouts] = useState<PayoutRow[] | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Onboard agent modal
  const [agentOpen, setAgentOpen] = useState(false);
  const [aName, setAName] = useState('');
  const [aEmail, setAEmail] = useState('');
  const [aPhone, setAPhone] = useState('');
  const [aCode, setACode] = useState('');
  const [aBps, setABps] = useState('1000');

  // Record commission modal
  const [commOpen, setCommOpen] = useState(false);
  const [cAgentId, setCAgentId] = useState('');
  const [cTenantId, setCTenantId] = useState('');
  const [cGross, setCGross] = useState('50000');
  const [cStatus, setCStatus] = useState<'pending' | 'approved'>('approved');

  // Request payout modal
  const [payOpen, setPayOpen] = useState(false);
  const [pAgentId, setPAgentId] = useState('');
  const [pAmount, setPAmount] = useState('');
  const [pNotes, setPNotes] = useState('');

  // Mark payout paid modal
  const [settleTarget, setSettleTarget] = useState<PayoutRow | null>(null);
  const [bankRef, setBankRef] = useState('');
  const [coOff, setCoOff] = useState(0);
  const [paOff, setPaOff] = useState(0);
  const [totals, setTotals] = useState<{ co?: number; pa?: number }>({});

  const load = useCallback(async () => {
    try {
      const [agR, coR, paR, lbR] = await Promise.all([
        get<{ agents: AgentRow[] }>('/admin/agents'),
        get<{ commissions: CommissionRow[]; total: number }>(
          `/admin/agents/commissions?limit=${PAGE_SIZE}&offset=${coOff}`,
        ),
        get<{ payouts: PayoutRow[]; total: number }>(
          `/admin/agents/payouts?limit=${PAGE_SIZE}&offset=${paOff}`,
        ),
        get<{ leaderboard: LeaderboardRow[] }>('/admin/agents/leaderboard'),
      ]);
      setAgents(agR.agents);
      setCommissions(coR.commissions);
      setPayouts(paR.payouts);
      setTotals({ co: coR.total, pa: paR.total });
      setLeaderboard(lbR.leaderboard);
      if (!cAgentId && agR.agents[0]) setCAgentId(agR.agents[0].id);
      if (!pAgentId && agR.agents[0]) setPAgentId(agR.agents[0].id);
      setError(null);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'Your role cannot manage agents and commissions.'
          : (e as Error).message,
      );
    }
  }, [cAgentId, pAgentId, coOff, paOff]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onCreateAgent(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/admin/agents', {
        name: aName.trim(),
        email: aEmail.trim(),
        phone: aPhone.trim() || undefined,
        referralCode: aCode.trim().toUpperCase(),
        commissionBps: Number(aBps || 1000),
      });
      toast('Agent onboarded', 'success');
      setAgentOpen(false);
      setAName('');
      setAEmail('');
      setACode('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function toggleAgentStatus(ag: AgentRow) {
    setBusy(true);
    try {
      await act('PATCH', `/admin/agents/${ag.id}`, {
        status: ag.status === 'active' ? 'suspended' : 'active',
      });
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onRecordCommission(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/admin/agents/commissions', {
        agentId: cAgentId,
        tenantId: cTenantId.trim(),
        grossAmountKobo: Number(parseNairaToKobo(cGross) ?? 0n),
        status: cStatus,
      });
      toast('Commission recorded and referral code locked', 'success');
      setCommOpen(false);
      setCTenantId('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function setCommissionStatus(id: string, status: 'approved' | 'paid' | 'reversed') {
    setBusy(true);
    try {
      await act('POST', `/admin/agents/commissions/${id}/status`, { status });
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function onCreatePayout(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await act('POST', '/admin/agents/payouts', {
        agentId: pAgentId,
        amountKobo: Number(parseNairaToKobo(pAmount) ?? 0n),
        notes: pNotes.trim() || undefined,
      });
      toast('Payout requested', 'success');
      setPayOpen(false);
      setPAmount('');
      setPNotes('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function decidePayout(
    id: string,
    decision: 'approved' | 'paid' | 'rejected',
    reference?: string,
  ) {
    setBusy(true);
    try {
      await act('POST', `/admin/agents/payouts/${id}/approve`, {
        decision,
        bankReference: reference?.trim() || undefined,
      });
      toast(`Payout marked ${decision}`, 'success');
      setSettleTarget(null);
      setBankRef('');
      await load();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead
        title="Agents & Commissions"
        sub="Onboard field/channel agents, enforce immutable referral codes once commissions accrue, and cap payouts at approved commission balances."
        actions={
          <div className="actions">
            <Button variant="secondary" onClick={() => setCommOpen(true)}>
              Record commission
            </Button>
            <Button variant="secondary" onClick={() => setPayOpen(true)}>
              Request payout
            </Button>
            <Button onClick={() => setAgentOpen(true)}>Onboard agent</Button>
          </div>
        }
      />

      <Alert tone="info">
        Partner onboarding, KYC review, versioned L1/L2 rates, monthly settlements, attribution
        disputes, and partner support tickets now live in{' '}
        <Link className="link" href="/partners">
          <strong>Partner Hub Management</strong>
        </Link>
        .
      </Alert>

      {error && <Alert tone="danger">{error}</Alert>}

      <SectionTabs
        label="Agents sections"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'agents', label: 'Agents', icon: 'users', count: agents?.length },
          { key: 'commissions', label: 'Commissions', icon: 'coins', count: totals.co },
          { key: 'payouts', label: 'Payouts', icon: 'banknote', count: totals.pa },
          { key: 'leaderboard', label: 'Leaderboard', icon: 'trending-up' },
        ]}
      />

      {tab === 'agents' && (
        <Card>
          {!agents ? (
            <Skeleton lines={5} />
          ) : agents.length === 0 ? (
            <EmptyState icon="handshake" title="No agents onboarded yet" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Referral code</th>
                    <th className="num-col">Rate</th>
                    <th className="num-col">Referrals</th>
                    <th className="num-col">Total earned</th>
                    <th className="num-col">Available payout</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {agents.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <strong>{a.name}</strong>
                        <div className="small muted">{a.email}</div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <code>{a.referral_code}</code>
                          {a.code_locked && <Badge tone="neutral">Locked</Badge>}
                        </div>
                      </td>
                      <td className="num num-col">{(a.commission_bps / 100).toFixed(1)}%</td>
                      <td className="num num-col">{a.referred_tenants}</td>
                      <td className="num num-col">{formatNaira(a.total_earned_kobo)}</td>
                      <td className="num num-col">{formatNaira(a.available_for_payout_kobo)}</td>
                      <td>
                        <StatusBadge status={a.status} />
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={a.name}
                          sub={a.referral_code}
                          actions={[
                            {
                              label: a.status === 'active' ? 'Suspend' : 'Activate',
                              danger: a.status === 'active',
                              onSelect: () => toggleAgentStatus(a),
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

      {tab === 'commissions' && (
        <Card>
          {!commissions ? (
            <Skeleton lines={5} />
          ) : commissions.length === 0 ? (
            <EmptyState icon="handshake" title="No agent commissions yet" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Company</th>
                    <th className="num-col">Gross</th>
                    <th className="num-col">Commission</th>
                    <th>Status</th>
                    <th className="num-col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {commissions.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <strong>{c.agent_name}</strong> ({c.referral_code})
                      </td>
                      <td>{c.company_name}</td>
                      <td className="num num-col">{formatNaira(c.gross_amount_kobo)}</td>
                      <td className="num num-col">{formatNaira(c.commission_amount_kobo)}</td>
                      <td>
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="num-col">
                        <RowActions
                          title={c.agent_name}
                          sub={c.company_name}
                          actions={[
                            {
                              label: 'Approve',
                              hidden: c.status !== 'pending',
                              onSelect: () => setCommissionStatus(c.id, 'approved'),
                            },
                            {
                              label: 'Reverse',
                              danger: true,
                              hidden: c.status === 'reversed',
                              onSelect: () => setCommissionStatus(c.id, 'reversed'),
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
          <Pager total={totals.co} offset={coOff} onChange={setCoOff} noun="commissions" />
        </Card>
      )}

      {tab === 'payouts' && (
        <Card>
          {!payouts ? (
            <Skeleton lines={5} />
          ) : payouts.length === 0 ? (
            <EmptyState icon="landmark" title="No agent payouts yet" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Agent</th>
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
                              onSelect: () => decidePayout(p.id, 'approved'),
                            },
                            {
                              label: 'Reject',
                              danger: true,
                              hidden: p.status !== 'pending',
                              onSelect: () => decidePayout(p.id, 'rejected'),
                            },
                            {
                              label: 'Mark paid',
                              hidden: p.status !== 'pending' && p.status !== 'approved',
                              onSelect: () => {
                                setSettleTarget(p);
                                setBankRef('');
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
          <Pager total={totals.pa} offset={paOff} onChange={setPaOff} noun="payouts" />
        </Card>
      )}

      {tab === 'leaderboard' && (
        <Card title="Top Active Agents">
          {!leaderboard ? (
            <Skeleton lines={4} />
          ) : leaderboard.length === 0 ? (
            <EmptyState icon="handshake" title="No leaderboard data yet" />
          ) : (
            <div className="table-wrap stack">
              <table className="table">
                <thead>
                  <tr>
                    <th>Rank</th>
                    <th>Agent</th>
                    <th>Code</th>
                    <th className="num-col">Referred companies</th>
                    <th className="num-col">Earned</th>
                  </tr>
                </thead>
                <tbody>
                  {leaderboard.map((l, idx) => (
                    <tr key={l.id}>
                      <td className="num">#{idx + 1}</td>
                      <td>
                        <strong>{l.name}</strong>
                      </td>
                      <td>
                        <code>{l.referral_code}</code>
                      </td>
                      <td className="num num-col">{l.referred_tenants}</td>
                      <td className="num num-col">{formatNaira(l.total_earned_kobo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Modal open={agentOpen} title="Onboard agent" onClose={() => setAgentOpen(false)}>
        <form onSubmit={onCreateAgent} className="stack-form">
          <TextField
            label="Full name"
            value={aName}
            onChange={(e) => setAName(e.target.value)}
            required
          />
          <TextField
            label="Email"
            value={aEmail}
            onChange={(e) => setAEmail(e.target.value)}
            required
          />
          <TextField label="Phone" value={aPhone} onChange={(e) => setAPhone(e.target.value)} />
          <TextField
            label="Referral code (alphanumeric)"
            value={aCode}
            onChange={(e) => setACode(e.target.value)}
            placeholder="BARAKAH-KANO"
            required
          />
          <TextField
            label="Commission rate (bps, 1000 = 10%)"
            value={aBps}
            onChange={(e) => setABps(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setAgentOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Onboard agent
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={commOpen} title="Record agent commission" onClose={() => setCommOpen(false)}>
        <form onSubmit={onRecordCommission} className="stack-form">
          <SelectField label="Agent" value={cAgentId} onChange={(e) => setCAgentId(e.target.value)}>
            {(agents ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.referral_code})
              </option>
            ))}
          </SelectField>
          <CompanySelect
            label="Referred Company"
            value={cTenantId}
            onChange={setCTenantId}
            required
          />
          <MoneyField
            label="Gross payment amount"
            value={cGross}
            onChange={(e) => setCGross(e.target.value)}
          />
          <SelectField
            label="Initial status"
            value={cStatus}
            onChange={(e) => setCStatus(e.target.value as 'pending' | 'approved')}
          >
            <option value="approved">Approved immediately</option>
            <option value="pending">Pending review</option>
          </SelectField>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setCommOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save commission
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={payOpen} title="Request agent payout" onClose={() => setPayOpen(false)}>
        <form onSubmit={onCreatePayout} className="stack-form">
          <SelectField label="Agent" value={pAgentId} onChange={(e) => setPAgentId(e.target.value)}>
            {(agents ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} — Avail {formatNaira(a.available_for_payout_kobo)}
              </option>
            ))}
          </SelectField>
          <MoneyField
            label="Payout amount"
            value={pAmount}
            onChange={(e) => setPAmount(e.target.value)}
          />
          <TextField label="Notes" value={pNotes} onChange={(e) => setPNotes(e.target.value)} />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setPayOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Request payout
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(settleTarget)}
        title={`Mark payout paid (${settleTarget?.agent_name ?? ''})`}
        onClose={() => setSettleTarget(null)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (settleTarget) void decidePayout(settleTarget.id, 'paid', bankRef);
          }}
          className="stack-form"
        >
          <TextField
            label="Bank settlement reference"
            value={bankRef}
            onChange={(e) => setBankRef(e.target.value)}
            required
          />
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            <Button variant="secondary" type="button" onClick={() => setSettleTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Confirm paid
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
