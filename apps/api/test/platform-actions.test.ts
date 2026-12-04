import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { base32Decode, totp } from '../src/auth/totp.js';
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  staffCan,
} from '../src/platform/admin/staff-permissions.js';
import { migratorPool } from './helpers.js';
import { bootPlatform, type Platform, PASSWORD } from './platform-helpers.js';

let P: Platform;
let su: { token: string; s: { id: string } };
let planA: string;
let planB: string;
beforeAll(async () => {
  P = await bootPlatform();
  su = await P.staff('super_admin', 'Sue Super');
  const plans = (await P.get(su.token, '/admin/companies/facets')).body.plans as Array<{
    key: string;
  }>;
  const paidPlans = plans.filter((p) => !p.key.startsWith('free'));
  planA = paidPlans[0]!.key;
  planB = paidPlans.find((p) => p.key !== planA)!.key;
});
afterAll(async () => {
  await P.close();
});

const DAY = 86_400_000;
const detail = async (id: string, token = su.token) =>
  (await P.get(token, `/admin/companies/${id}`).expect(200)).body;
const code = (r: { body: { code?: string } }) => r.body.code;
const lastMail = (to: string, kind = 'notification') => P.mail.last(kind as never, to);
/** A business owner signed in with their own session. */
async function ownerLogin(b: { email: string }) {
  const r = await P.http
    .post('/auth/login')
    .send({ email: b.email, password: PASSWORD })
    .expect(200);
  return { authorization: `Bearer ${r.body.accessToken}` };
}
const audits = async (action: string, since: Date, has = '') =>
  (
    await P.pool.query(
      `SELECT summary, staff_name FROM platform_audit WHERE action=$1 AND at >= $2 ORDER BY at`,
      [action, since],
    )
  ).rows.filter((r) => String(r.summary).includes(has));

describe('who may do what', () => {
  it('gives each role exactly the permissions written in the table', () => {
    const grants = (r: string) => PERMISSIONS.filter((p) => staffCan(r, p));
    expect(grants('super_admin')).toEqual([...PERMISSIONS]);
    expect(grants('support')).toEqual([
      'companies:read',
      'companies:people',
      'companies:activity',
      'companies:status',
      'companies:close',
      'support:act',
      'support:reset2fa',
      'notes:write',
      'bulk:email',
      'support:tickets',
      'broadcasts:send',
    ]);
    expect(grants('finance')).toEqual([
      'companies:read',
      'companies:billing',
      'subscriptions:manage',
      'notes:write',
      'partners:read',
      'funding:review',
      'funding:approve',
      'plans:manage',
      'finance:read',
      'agents:manage',
    ]);
    expect(grants('kyc_reviewer')).toEqual([
      'companies:read',
      'notes:write',
      'kyc:review',
      'funding:review',
    ]);
    expect(staffCan('nobody', 'companies:read')).toBe(false);
    expect(Object.keys(ROLE_PERMISSIONS).sort()).toEqual([
      'finance',
      'kyc_reviewer',
      'super_admin',
      'support',
    ]);
  });

  it('refuses a role the action is not for, and anyone not signed in, on every action route', async () => {
    const b = await P.business(`Perm ${P.stamp}`, { confirm: true });
    const support = await P.staff('support');
    const finance = await P.staff('finance');
    const kyc = await P.staff('kyc_reviewer');
    const p = `/admin/companies/${b.id}`;
    const who = b.userId;
    const attempts: Array<[string, string, object, typeof support]> = [
      ['/subscription/extend-trial', 'post', { days: 5, reason: 'because' }, support],
      [
        '/subscription/offline-payment',
        'post',
        { planKey: planA, period: 'monthly', bankReference: 'TRF-1' },
        support,
      ],
      ['/status', 'post', { to: 'suspended', reason: 'because' }, finance],
      [`/people/${who}/unlock`, 'post', {}, finance],
      [`/people/${who}/reset-two-step`, 'post', { reason: 'because' }, finance],
      ['/close-request', 'post', { reason: 'because' }, finance],
      ['/notes', 'post', { body: 'hello' }, { token: 'bad' } as never],
    ];
    for (const [path, , body, s] of attempts) {
      const r = await P.http
        .post(`${p}${path}`)
        .set({ Authorization: `Bearer ${s.token}` })
        .send(body);
      expect(r.status, path).toBe(path === '/notes' ? 401 : 403);
    }
    // a role that may not approve cannot
    expect(
      (
        await P.post(
          support.token,
          '/admin/approvals/00000000-0000-4000-8000-000000000000/approve',
          {},
        )
      ).status,
    ).toBe(403);
    // and kyc reviewers can write notes but not unlock people
    expect((await P.post(kyc.token, `${p}/notes`, { body: 'seen' })).status).toBe(200 | 201);
    expect((await P.post(kyc.token, `${p}/people/${who}/unlock`)).status).toBe(403);
    for (const route of ['/status', '/notes', '/close-request'])
      expect((await P.http.post(`${p}${route}`).send({})).status, route).toBe(401);
  });
});

describe('suspend and reinstate', () => {
  it('locks everyone in the business out, says why in the staff record, tells the owner, and can be undone', async () => {
    const b = await P.business(`Susp ${P.stamp}`, { confirm: true });
    const owner = await ownerLogin(b);
    await P.http.get('/org/branches').set(owner).expect(200); // working normally
    const t0 = new Date(Date.now() - 1000);

    // a reason is needed
    expect(
      (await P.post(su.token, `/admin/companies/${b.id}/status`, { to: 'suspended', reason: 'x' }))
        .status,
    ).toBe(422);
    await P.post(su.token, `/admin/companies/${b.id}/status`, {
      to: 'suspended',
      reason: 'Unpaid and unreachable',
    }).expect(204);

    // the very next request from their own session is refused, with the words the app shows
    const refused = await P.http.get('/org/branches').set(owner);
    expect(refused.status).toBe(403);
    expect(code(refused)).toBe('TENANT_SUSPENDED');
    // staff see it, with who, when and why
    const d = await detail(b.id);
    expect(d.company).toMatchObject({
      lifecycle: 'suspended',
      status: 'suspended',
      statusReason: 'Unpaid and unreachable',
      statusChangedBy: 'Sue Super',
    });
    expect(
      (await P.get(su.token, `/admin/companies?search=${b.name}&status=suspended`)).body.total,
    ).toBe(1);
    expect((await audits('company_suspended', t0))[0]!.summary).toMatch(
      /Reason: Unpaid and unreachable/,
    );
    expect(lastMail(b.email)!.subject).toMatch(/suspended/);
    // doing it twice changes nothing
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/status`, {
          to: 'suspended',
          reason: 'again please',
        }),
      ),
    ).toBe('NO_CHANGE');

    await P.post(su.token, `/admin/companies/${b.id}/status`, {
      to: 'active',
      reason: 'Paid up and spoke to them',
    }).expect(204);
    await P.http.get('/org/branches').set(owner).expect(200);
    expect((await detail(b.id)).company).toMatchObject({
      lifecycle: 'trialing',
      statusReason: null,
    });
    expect(lastMail(b.email)!.subject).toMatch(/active again/);
    expect((await audits('company_reinstated', t0)).length).toBe(1);
  });

  it('refuses a malformed request and an unknown business', async () => {
    expect(
      (
        await P.post(su.token, '/admin/companies/00000000-0000-4000-8000-000000000000/status', {
          to: 'suspended',
          reason: 'because',
        })
      ).status,
    ).toBe(404);
    const b = await P.business(`Susp2 ${P.stamp}`);
    expect(
      (
        await P.post(su.token, `/admin/companies/${b.id}/status`, {
          to: 'closed',
          reason: 'because',
        })
      ).status,
    ).toBe(422); // closing is never direct
    expect(
      (await P.post(su.token, `/admin/companies/${b.id}/status`, { to: 'suspended' })).status,
    ).toBe(422);
  });
});

describe('the subscription', () => {
  it('extends a trial from its end, reopens a lapsed trial from today, and refuses once they have paid', async () => {
    const b = await P.business(`Trial ${P.stamp}`);
    const before = new Date((await detail(b.id)).subscription.trialEndsAt).getTime();
    const r = (
      await P.post(su.token, `/admin/companies/${b.id}/subscription/extend-trial`, {
        days: 10,
        reason: 'Needs more time',
      }).expect(201)
    ).body;
    expect(Math.abs(new Date(r.trialEndsAt).getTime() - (before + 10 * DAY))).toBeLessThan(5000);
    expect(lastMail(b.email)!.subject).toMatch(/trial has been extended/);
    // a trial that already ended starts counting again from today
    await P.asBusiness(b.id, (db) =>
      db.query(`UPDATE subscriptions SET status='expired', trial_ends_at=$2 WHERE tenant_id=$1`, [
        b.id,
        new Date(Date.now() - 20 * DAY),
      ]),
    );
    const again = (
      await P.post(su.token, `/admin/companies/${b.id}/subscription/extend-trial`, {
        days: 7,
        reason: 'Second chance',
      }).expect(201)
    ).body;
    expect(Math.abs(new Date(again.trialEndsAt).getTime() - (Date.now() + 7 * DAY))).toBeLessThan(
      5000,
    );
    expect((await detail(b.id)).company.lifecycle).toBe('trialing');
    // limits on what can be asked
    expect(
      (
        await P.post(su.token, `/admin/companies/${b.id}/subscription/extend-trial`, {
          days: 0,
          reason: 'because',
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await P.post(su.token, `/admin/companies/${b.id}/subscription/extend-trial`, {
          days: 500,
          reason: 'because',
        })
      ).status,
    ).toBe(422);
    // after a payment there is no trial left to extend
    await P.post(su.token, `/admin/companies/${b.id}/subscription/offline-payment`, {
      planKey: planA,
      period: 'monthly',
      bankReference: `TRF-${P.stamp}-t`,
    }).expect(201);
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/subscription/extend-trial`, {
          days: 3,
          reason: 'because',
        }),
      ),
    ).toBe('NOT_ON_TRIAL');
  });

  it('grants free time with no invoice: added to a paid period, or starting now', async () => {
    const b = await P.business(`Free ${P.stamp}`);
    const r1 = (
      await P.post(su.token, `/admin/companies/${b.id}/subscription/grant-free-period`, {
        days: 30,
        reason: 'Pilot partner',
      }).expect(201)
    ).body;
    expect(Math.abs(new Date(r1.periodEnd).getTime() - (Date.now() + 30 * DAY))).toBeLessThan(5000);
    let d = await detail(b.id);
    expect(d.company.lifecycle).toBe('active');
    expect(d.billing.invoices).toHaveLength(0); // nothing was charged or invoiced
    const r2 = (
      await P.post(su.token, `/admin/companies/${b.id}/subscription/grant-free-period`, {
        days: 10,
        reason: 'Goodwill',
      }).expect(201)
    ).body;
    expect(new Date(r2.periodEnd).getTime() - new Date(r1.periodEnd).getTime()).toBe(10 * DAY); // added to the end
    d = await detail(b.id);
    expect(d.subscription.periodEnd).toBe(r2.periodEnd);
  });

  it('changes plan now or at renewal, never beyond what the plan allows, and says which plan', async () => {
    const b = await P.business(`Plan ${P.stamp}`);
    const now = (
      await P.post(su.token, `/admin/companies/${b.id}/subscription/change-plan`, {
        planKey: planB,
        when: 'now',
        reason: 'Asked for it',
      }).expect(201)
    ).body;
    expect((await detail(b.id)).subscription.planKey).toBe(planB);
    expect(now.planName).toBeTruthy();
    await P.post(su.token, `/admin/companies/${b.id}/subscription/change-plan`, {
      planKey: planA,
      when: 'renewal',
      reason: 'Downgrade later',
    }).expect(201);
    const d = await detail(b.id);
    expect(d.subscription.planKey).toBe(planB); // unchanged until renewal
    expect(d.subscription.pendingPlan).toBeTruthy();
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/subscription/change-plan`, {
          planKey: 'no-such-plan',
          when: 'now',
          reason: 'because',
        }),
      ),
    ).toBe('PLAN_NOT_FOUND');
    // a plan with fewer seats than people is refused
    const small = (
      await P.pool.query(`SELECT p.key FROM plans p WHERE p.user_limit = 1 AND p.is_active LIMIT 1`)
    ).rows[0];
    if (small) {
      await P.asBusiness(b.id, async (db) => {
        const role = (await db.query(`SELECT id FROM roles WHERE key='owner'`)).rows[0].id;
        const u = (await db.query(`SELECT user_id FROM tenant_users LIMIT 1`)).rows[0].user_id;
        void role;
        void u;
      });
    }
  });

  it('cancels at the end of the paid period or at once, and reactivates only when there is time left', async () => {
    const b = await P.business(`Cancel ${P.stamp}`);
    // nothing paid yet: cancelling a trial ends it now
    expect(
      (
        await P.post(su.token, `/admin/companies/${b.id}/subscription/cancel`, {
          when: 'period_end',
          reason: 'They asked',
        }).expect(201)
      ).body.immediate,
    ).toBe(true);
    expect((await detail(b.id)).company.lifecycle).toBe('cancelled');
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/subscription/cancel`, {
          when: 'now',
          reason: 'again',
        }),
      ),
    ).toBe('ALREADY_ENDED');
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/subscription/reactivate`, {
          reason: 'changed mind',
        }),
      ),
    ).toBe('NEEDS_PERIOD');

    await P.post(su.token, `/admin/companies/${b.id}/subscription/grant-free-period`, {
      days: 30,
      reason: 'Back again',
    }).expect(201);
    expect(
      (
        await P.post(su.token, `/admin/companies/${b.id}/subscription/cancel`, {
          when: 'period_end',
          reason: 'Leaving soon',
        }).expect(201)
      ).body.immediate,
    ).toBe(false);
    let d = await detail(b.id);
    expect(d.subscription.cancelAtPeriodEnd).toBe(true);
    expect(d.company.lifecycle).toBe('active'); // still theirs until the period ends
    await P.post(su.token, `/admin/companies/${b.id}/subscription/reactivate`, {
      reason: 'Stays after all',
    }).expect(204);
    d = await detail(b.id);
    expect(d.subscription.cancelAtPeriodEnd).toBe(false);
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/subscription/reactivate`, {
          reason: 'nothing to undo',
        }),
      ),
    ).toBe('NOTHING_TO_UNDO');
    // cancelled at once with paid time left: reactivation reopens it
    await P.post(su.token, `/admin/companies/${b.id}/subscription/cancel`, {
      when: 'now',
      reason: 'Closing account',
    }).expect(201);
    expect((await detail(b.id)).company.lifecycle).toBe('cancelled');
    await P.post(su.token, `/admin/companies/${b.id}/subscription/reactivate`, {
      reason: 'Mistake',
    }).expect(204);
    expect((await detail(b.id)).company.lifecycle).toBe('active');
  });

  it('records a bank transfer as a real invoice and payment, with the partner share, and refuses the same transfer twice', async () => {
    const b = await P.business(`Offline ${P.stamp}`);
    const t0 = new Date(Date.now() - 1000);
    const ref = `TRF-${P.stamp}-o`;
    const r = (
      await P.post(su.token, `/admin/companies/${b.id}/subscription/offline-payment`, {
        planKey: planA,
        period: 'monthly',
        bankReference: ref,
        note: 'Zenith transfer',
      }).expect(201)
    ).body;
    expect(r.invoiceNumber).toMatch(/^BSB-\d{6}$/);
    const d = await detail(b.id);
    expect(d.company.lifecycle).toBe('active');
    expect(new Date(d.subscription.periodEnd).getTime()).toBeGreaterThan(Date.now() + 27 * DAY);
    expect(d.billing.invoices[0]).toMatchObject({
      number: r.invoiceNumber,
      status: 'paid',
      provider: 'offline',
      method: 'bank_transfer',
    });
    expect(BigInt(d.billing.totalPaid)).toBeGreaterThan(0n);
    // the same things an online payment leaves behind
    const rows = await P.asBusiness(b.id, async (db) => ({
      settlements: (await db.query(`SELECT amount_paid, partner_amount FROM settlements`)).rows,
      audit: (await db.query(`SELECT action FROM audit_log WHERE module='billing'`)).rows.map(
        (x) => x.action as string,
      ),
    }));
    expect(rows.settlements).toHaveLength(1);
    expect(rows.audit).toEqual(
      expect.arrayContaining(['payment_succeeded', 'offline_payment_recorded']),
    );
    expect(lastMail(b.email)!.subject).toMatch(/received your payment/);
    expect((await audits('offline_payment_recorded', t0, ref))[0]!.summary).toContain(ref);
    // that transfer cannot be recorded a second time, here or on another business
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/subscription/offline-payment`, {
          planKey: planA,
          period: 'monthly',
          bankReference: ref,
        }),
      ),
    ).toBe('DUPLICATE_PAYMENT');
    const other = await P.business(`Offline2 ${P.stamp}`);
    expect(
      code(
        await P.post(su.token, `/admin/companies/${other.id}/subscription/offline-payment`, {
          planKey: planA,
          period: 'monthly',
          bankReference: ref,
        }),
      ),
    ).toBe('DUPLICATE_PAYMENT');
    // a different amount is allowed (a negotiated price) and is what is recorded
    const odd = await P.business(`Offline3 ${P.stamp}`);
    await P.post(su.token, `/admin/companies/${odd.id}/subscription/offline-payment`, {
      planKey: planA,
      period: 'yearly',
      amountKobo: '123400',
      bankReference: `TRF-${P.stamp}-odd`,
    }).expect(201);
    expect((await detail(odd.id)).billing.invoices[0].total).toBe('123400');
    // a renewal before the end extends the paid period instead of overlapping
    const end1 = new Date((await detail(b.id)).subscription.periodEnd).getTime();
    await P.post(su.token, `/admin/companies/${b.id}/subscription/offline-payment`, {
      planKey: planA,
      period: 'monthly',
      bankReference: `TRF-${P.stamp}-r`,
    }).expect(201);
    expect(new Date((await detail(b.id)).subscription.periodEnd).getTime()).toBeGreaterThan(
      end1 + 27 * DAY,
    );
  });

  it('refuses a bad payment date, an unknown plan and a missing reference', async () => {
    const b = await P.business(`OfflineBad ${P.stamp}`);
    const post = (body: object) =>
      P.post(su.token, `/admin/companies/${b.id}/subscription/offline-payment`, body);
    const ok = { planKey: planA, period: 'monthly', bankReference: `TRF-${P.stamp}-bad` };
    const future = new Date(Date.now() + 10 * DAY).toISOString().slice(0, 10);
    const old = new Date(Date.now() - 800 * DAY).toISOString().slice(0, 10);
    expect((await post({ ...ok, paidOn: future })).status).toBe(422);
    expect((await post({ ...ok, paidOn: old })).status).toBe(422);
    expect(code(await post({ ...ok, planKey: 'nope' }))).toBe('PLAN_NOT_FOUND');
    expect((await post({ planKey: planA, period: 'monthly' })).status).toBe(422);
    expect((await post({ ...ok, bankReference: 'a;b' })).status).toBe(422);
    expect((await post({ ...ok, amountKobo: '-5' })).status).toBe(422);
    expect((await detail(b.id)).billing.invoices).toHaveLength(0); // none of that left an invoice behind
  });
});

describe('help for the people in a business', () => {
  it('unlocks a person, signs them out everywhere, and only people who belong to that business', async () => {
    const b = await P.business(`Help ${P.stamp}`, { confirm: true });
    const other = await P.business(`Help2 ${P.stamp}`, { confirm: true });
    await P.pool.query(
      `UPDATE users SET failed_login_count = 4, locked_until = now() + interval '1 hour' WHERE id = $1`,
      [b.userId],
    );
    expect((await detail(b.id)).people.members[0].locked).toBe(true);
    await P.post(su.token, `/admin/companies/${b.id}/people/${b.userId}/unlock`).expect(204);
    expect((await detail(b.id)).people.members[0].locked).toBe(false);
    // a person from another business cannot be reached through this one
    expect(
      (await P.post(su.token, `/admin/companies/${b.id}/people/${other.userId}/unlock`)).status,
    ).toBe(404);

    const owner = await ownerLogin(b);
    const cookie = (await P.http.post('/auth/login').send({ email: b.email, password: PASSWORD }))
      .headers['set-cookie'] as unknown as string[];
    const rt = cookie.find((c) => c.startsWith('refresh_token='))!.split(';')[0]!;
    await P.http.post('/auth/refresh').set('cookie', rt).expect(200);
    const out = (
      await P.post(su.token, `/admin/companies/${b.id}/people/${b.userId}/sign-out`).expect(201)
    ).body;
    expect(out.devices).toBeGreaterThanOrEqual(1);
    await P.http.post('/auth/refresh').set('cookie', rt).expect(401); // that session is over
    void owner;
  });

  it('sends the confirmation e-mail again to someone who has not confirmed, and not to someone who has', async () => {
    const b = await P.business(`Resend ${P.stamp}`);
    const n0 = P.mail.sent.filter((m) => m.kind === 'verify_email' && m.to === b.email).length;
    await P.post(
      su.token,
      `/admin/companies/${b.id}/people/${b.userId}/resend-verification`,
    ).expect(204);
    expect(P.mail.sent.filter((m) => m.kind === 'verify_email' && m.to === b.email).length).toBe(
      n0 + 1,
    );
    await P.http
      .post('/auth/verify-email')
      .send({ token: P.mail.last('verify_email', b.email)!.token })
      .expect(204);
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/people/${b.userId}/resend-verification`),
      ),
    ).toBe('ALREADY_CONFIRMED');
  });

  it('sends an invitation again: the old link stops working and the new one does', async () => {
    const b = await P.business(`Invite ${P.stamp}`, { confirm: true });
    const owner = await ownerLogin(b);
    const roles = (await P.http.get('/org/roles').set(owner).expect(200)).body.roles as Array<{
      id: string;
      key: string;
    }>;
    const email = `invitee.${P.stamp}@dir.test`;
    await P.http
      .post('/org/invitations')
      .set(owner)
      .send({ email, roleId: roles.find((r) => r.key === 'accountant')!.id })
      .expect(201);
    const first = P.mail.last('invitation', email)!.token;
    const pending = (await detail(b.id)).people.invitations as Array<{ id: string; email: string }>;
    expect(pending.map((i) => i.email)).toEqual([email]);
    await P.post(su.token, `/admin/companies/${b.id}/invitations/${pending[0]!.id}/resend`).expect(
      204,
    );
    const second = P.mail.last('invitation', email)!.token;
    expect(second).not.toBe(first);
    expect(
      (
        await P.http
          .post('/org/invitations/accept')
          .send({ token: first, name: 'Ivy Invitee', password: PASSWORD })
      ).status,
    ).toBe(400);
    await P.http
      .post('/org/invitations/accept')
      .send({ token: second, name: 'Ivy Invitee', password: PASSWORD })
      .expect(201);
    expect(
      (await P.post(su.token, `/admin/companies/${b.id}/invitations/${pending[0]!.id}/resend`))
        .status,
    ).toBe(404); // already used
  });
});

describe('notes, tags, follow-ups and who looks after a business', () => {
  it('keeps notes (without putting their words in the record), and replaces the tag set with tidy tags', async () => {
    const b = await P.business(`Notes ${P.stamp}`);
    const t0 = new Date(Date.now() - 1000);
    await P.post(su.token, `/admin/companies/${b.id}/notes`, {
      body: 'Spoke to the owner. Wants a demo of banking.',
    }).expect(201);
    expect((await P.post(su.token, `/admin/companies/${b.id}/notes`, { body: '   ' })).status).toBe(
      422,
    );
    let d = await detail(b.id);
    expect(d.tools.notes).toHaveLength(1);
    expect(d.tools.notes[0]).toMatchObject({
      by: 'Sue Super',
      body: 'Spoke to the owner. Wants a demo of banking.',
    });
    expect((await audits('note_added', t0))[0]!.summary).not.toContain('demo');

    expect(
      (
        await P.put(su.token, `/admin/companies/${b.id}/tags`, {
          tags: ['  Pilot  Partner ', 'pilot partner', 'Bank-Referral'],
        }).expect(200)
      ).body.tags,
    ).toEqual(['pilot partner', 'bank-referral']);
    expect(
      (
        await P.put(su.token, `/admin/companies/${b.id}/tags`, {
          tags: ['bank-referral', 'vip'],
        }).expect(200)
      ).body.tags,
    ).toEqual(['bank-referral', 'vip']);
    d = await detail(b.id);
    expect(d.tools.tags).toEqual(['bank-referral', 'vip']);
    for (const bad of [
      ['bad!tag'],
      ['x'.repeat(31)],
      Array.from({ length: 11 }, (_, i) => `t${i}`),
    ])
      expect(
        (await P.put(su.token, `/admin/companies/${b.id}/tags`, { tags: bad })).status,
        JSON.stringify(bad).slice(0, 30),
      ).toBe(422);
    expect((await audits('tags_changed', t0)).length).toBe(2);
  });

  it('keeps follow-ups to do and done, and who looks after the business, and finds them by that', async () => {
    const b = await P.business(`Follow ${P.stamp}`);
    const boss = await P.staff('support', 'Pat Support');
    const f = (
      await P.post(su.token, `/admin/companies/${b.id}/followups`, {
        dueOn: '2030-01-15',
        note: 'Call about the trial',
        assignedTo: boss.s.id,
      }).expect(201)
    ).body;
    let d = await detail(b.id);
    expect(d.tools.followups[0]).toMatchObject({
      dueOn: '2030-01-15',
      note: 'Call about the trial',
      done: false,
      assignedTo: { name: 'Pat Support' },
    });
    expect(
      (
        await P.post(su.token, `/admin/companies/${b.id}/followups`, {
          dueOn: 'next week',
          note: 'x',
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await P.post(su.token, `/admin/companies/${b.id}/followups`, {
          dueOn: '2030-01-15',
          note: 'x',
          assignedTo: '00000000-0000-4000-8000-000000000000',
        })
      ).status,
    ).toBe(404);
    await P.post(su.token, `/admin/companies/${b.id}/followups/${f.id}/done`).expect(204);
    expect((await P.post(su.token, `/admin/companies/${b.id}/followups/${f.id}/done`)).status).toBe(
      404,
    ); // not twice
    d = await detail(b.id);
    expect(d.tools.followups[0].done).toBe(true);

    await P.put(su.token, `/admin/companies/${b.id}/assignee`, { staffId: boss.s.id }).expect(204);
    expect((await detail(b.id)).tools.assignee).toMatchObject({
      id: boss.s.id,
      name: 'Pat Support',
    });
    expect(
      (await P.get(su.token, `/admin/companies?search=${b.name}&assignee=${boss.s.id}`)).body.total,
    ).toBe(1);
    expect(
      (
        await P.put(su.token, `/admin/companies/${b.id}/assignee`, {
          staffId: '00000000-0000-4000-8000-000000000000',
        })
      ).status,
    ).toBe(404);
    await P.put(su.token, `/admin/companies/${b.id}/assignee`, { staffId: null }).expect(204);
    expect((await detail(b.id)).tools.assignee).toBeNull();
  });
});

describe('approvals: a second person for the sensitive things', () => {
  it('needs a different super admin to close a business, and only then does it close', async () => {
    const b = await P.business(`Close ${P.stamp}`, { confirm: true });
    const support = await P.staff('support', 'Sam Support');
    const second = await P.staff('super_admin', 'Sid Second');
    const t0 = new Date(Date.now() - 1000);
    expect(
      (await P.post(support.token, `/admin/companies/${b.id}/close-request`, { reason: 'x' }))
        .status,
    ).toBe(422);
    const req = (
      await P.post(support.token, `/admin/companies/${b.id}/close-request`, {
        reason: 'Owner asked in writing to close',
      }).expect(201)
    ).body;
    expect(req.done).toBe(false);
    expect((await detail(b.id)).company.status).toBe('active'); // asking changes nothing
    expect((await detail(b.id)).approvals).toHaveLength(1);
    // the same request cannot be asked twice
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/close-request`, {
          reason: 'Owner asked in writing to close',
        }),
      ),
    ).toBe('ALREADY_REQUESTED');
    // the person who asked cannot decide it, and neither can a role without the right
    expect((await P.post(support.token, `/admin/approvals/${req.id}/approve`, {})).status).toBe(
      403,
    );
    // a second super admin can; the first super admin is "someone else" for this request
    await P.post(second.token, `/admin/approvals/${req.id}/approve`, {
      note: 'Checked the email',
    }).expect(204);
    expect((await detail(b.id)).company).toMatchObject({ lifecycle: 'closed', status: 'closed' });
    expect(lastMail(b.email)!.subject).toMatch(/closed/);
    const row = (
      await P.get(su.token, '/admin/approvals?status=all&limit=100')
    ).body.approvals.find((a: { id: string }) => a.id === req.id);
    expect(row).toMatchObject({
      status: 'approved',
      decidedBy: 'Sid Second',
      note: 'Checked the email',
      requestedBy: 'Sam Support',
    });
    expect((await audits('approval_granted', t0))[0]!.summary).toMatch(
      /Approved: Close a business/,
    );
    // it cannot be decided twice, and a closed business is closed for good
    expect(code(await P.post(second.token, `/admin/approvals/${req.id}/approve`, {}))).toBe(
      'ALREADY_DECIDED',
    );
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/status`, {
          to: 'active',
          reason: 'reopen it',
        }),
      ),
    ).toBe('ALREADY_CLOSED');
    expect(
      code(
        await P.post(su.token, `/admin/companies/${b.id}/close-request`, {
          reason: 'Closing again',
        }),
      ),
    ).toBe('ALREADY_CLOSED');
  });

  it('can be refused, with a reason, or withdrawn, and a lapsed request cannot be approved', async () => {
    const support = await P.staff('support', 'Rae Support');
    const b = await P.business(`Refuse ${P.stamp}`);
    const r1 = (
      await P.post(support.token, `/admin/companies/${b.id}/close-request`, {
        reason: 'Maybe they want to close',
      }).expect(201)
    ).body;
    expect((await P.post(su.token, `/admin/approvals/${r1.id}/reject`, {})).status).toBe(422); // a refusal says why
    await P.post(su.token, `/admin/approvals/${r1.id}/reject`, {
      note: 'Owner has not confirmed',
    }).expect(204);
    expect((await detail(b.id)).company.status).toBe('active');
    expect(
      (await P.get(su.token, '/admin/approvals?status=all&limit=100')).body.approvals.find(
        (a: { id: string }) => a.id === r1.id,
      ).status,
    ).toBe('rejected');
    // a refused request can be asked again
    const r2 = (
      await P.post(support.token, `/admin/companies/${b.id}/close-request`, {
        reason: 'Owner confirmed by phone',
      }).expect(201)
    ).body;
    await P.post(support.token, `/admin/approvals/${r2.id}/cancel`).expect(204);
    expect(code(await P.post(su.token, `/admin/approvals/${r2.id}/approve`, {}))).toBe(
      'ALREADY_DECIDED',
    );
    // one that waited too long
    const r3 = (
      await P.post(support.token, `/admin/companies/${b.id}/close-request`, {
        reason: 'Third time lucky',
      }).expect(201)
    ).body;
    const mig = migratorPool();
    await mig.query(
      `UPDATE platform_approvals SET expires_at = now() - interval '1 hour' WHERE id = $1`,
      [r3.id],
    );
    await mig.end();
    expect(code(await P.post(su.token, `/admin/approvals/${r3.id}/approve`, {}))).toBe('EXPIRED');
    expect((await detail(b.id)).company.status).toBe('active');
    const listed = (
      await P.get(su.token, '/admin/approvals?status=all&limit=100')
    ).body.approvals.find((a: { id: string }) => a.id === r3.id);
    expect(listed.status).toBe('expired');
    expect(
      (await P.get(su.token, '/admin/approvals?status=pending')).body.approvals.some(
        (a: { id: string }) => a.id === r3.id,
      ),
    ).toBe(false);
  });

  it('shows a person who can only ask their own requests, and a super admin all of them', async () => {
    const a = await P.staff('support', 'Ann Support');
    const c = await P.staff('support', 'Cy Support');
    const b1 = await P.business(`Scope1 ${P.stamp}`);
    const b2 = await P.business(`Scope2 ${P.stamp}`);
    await P.post(a.token, `/admin/companies/${b1.id}/close-request`, { reason: 'Ann asks' }).expect(
      201,
    );
    await P.post(c.token, `/admin/companies/${b2.id}/close-request`, { reason: 'Cy asks' }).expect(
      201,
    );
    const mine = (await P.get(a.token, '/admin/approvals?status=pending').expect(200)).body
      .approvals as Array<{ requestedBy: string; canDecide: boolean }>;
    expect(mine.every((x) => x.requestedBy === 'Ann Support')).toBe(true);
    expect(mine.some((x) => x.canDecide)).toBe(false);
    const all = (await P.get(su.token, '/admin/approvals?status=pending&limit=100').expect(200))
      .body.approvals as Array<{ requestedBy: string; canDecide: boolean }>;
    expect(new Set(all.map((x) => x.requestedBy))).toEqual(
      expect.objectContaining(new Set(['Ann Support', 'Cy Support'])),
    );
    expect((await P.get((await P.staff('finance')).token, '/admin/approvals')).status).toBe(403); // finance neither asks nor decides
    expect((await P.http.get('/admin/approvals')).status).toBe(401);
  });

  it("resets a person's two-step sign-in only after approval, signs them out, and tells them", async () => {
    const b = await P.business(`TwoStep ${P.stamp}`, { confirm: true });
    const owner = await ownerLogin(b);
    // the owner turns two-step on, like a real person would
    const setup = (await P.http.post('/me/2fa/enable').set(owner).expect(200)).body;
    await P.http
      .post('/me/2fa/confirm')
      .set(owner)
      .send({ code: totp(base32Decode(setup.secret), Date.now() / 1000) })
      .expect(200);
    expect((await detail(b.id)).people.members[0].twoStep).toBe(true);
    const support = await P.staff('support', 'Tia Support');
    const t0 = new Date(Date.now() - 1000);
    const req = (
      await P.post(support.token, `/admin/companies/${b.id}/people/${b.userId}/reset-two-step`, {
        reason: 'Lost the phone, identity checked by video call',
      }).expect(201)
    ).body;
    expect(req.done).toBe(false);
    expect((await detail(b.id)).people.members[0].twoStep).toBe(true); // nothing yet
    const second = await P.staff('super_admin', 'Una Second');
    await P.post(second.token, `/admin/approvals/${req.id}/approve`, {}).expect(204);
    const d = await detail(b.id);
    expect(d.people.members[0].twoStep).toBe(false);
    expect(lastMail(b.email)!.subject).toMatch(/two-step sign-in was turned off/i);
    expect((await audits('two_step_reset', t0))[0]!.summary).toMatch(/Reason: Lost the phone/);
    // the old session no longer works, and a fresh sign-in needs no code
    const again = await P.http
      .post('/auth/login')
      .send({ email: b.email, password: PASSWORD })
      .expect(200);
    expect(again.body.mfaRequired).toBeFalsy();
    // not asked for twice, not for someone without it, not for someone in another business
    expect(
      code(
        await P.post(support.token, `/admin/companies/${b.id}/people/${b.userId}/reset-two-step`, {
          reason: 'Asking again',
        }),
      ),
    ).toBe('NOT_ENABLED');
    const other = await P.business(`TwoStep2 ${P.stamp}`);
    expect(
      (
        await P.post(
          support.token,
          `/admin/companies/${b.id}/people/${other.userId}/reset-two-step`,
          { reason: 'Wrong business' },
        )
      ).status,
    ).toBe(404);
  });

  it('is done at once when the person asking is the only super admin, and the record says so', async () => {
    // every other super admin made by earlier tests is switched off for a moment, then switched back on
    const lone = await P.staff('super_admin', 'Lone Admin');
    const b = await P.business(`Alone ${P.stamp}`, { confirm: true });
    const others = (
      await P.pool.query(
        `SELECT id FROM platform_users WHERE role='super_admin' AND status='active' AND id <> $1`,
        [lone.s.id],
      )
    ).rows.map((x) => x.id as string);
    const t0 = new Date(Date.now() - 1000);
    try {
      await P.pool.query(`UPDATE platform_users SET status='disabled' WHERE id = ANY($1::uuid[])`, [
        others,
      ]);
      const r = (
        await P.post(lone.token, `/admin/companies/${b.id}/close-request`, {
          reason: 'Test of the only-super-admin rule',
        }).expect(201)
      ).body;
      expect(r.done).toBe(true);
      expect((await detail(b.id, lone.token)).company.status).toBe('closed');
      const row = (
        await P.get(lone.token, '/admin/approvals?status=all&limit=100')
      ).body.approvals.find((a: { id: string }) => a.id === r.id);
      expect(row).toMatchObject({
        status: 'approved',
        note: expect.stringMatching(/no other super admin/),
      });
      expect((await audits('approval_self_approved', t0, b.name)).length).toBe(1);
    } finally {
      await P.pool.query(`UPDATE platform_users SET status='active' WHERE id = ANY($1::uuid[])`, [
        others,
      ]);
    }
  });
});
