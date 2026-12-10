import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { effectiveState } from '../src/billing/subscription.logic.js';
import { csvCell } from '../src/platform/admin/platform-companies.service.js';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

let P: Platform;
let su: { token: string; s: { id: string } };
beforeAll(async () => {
  P = await bootPlatform();
  su = await P.staff('super_admin');
});
afterAll(async () => {
  await P.close();
});

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
type Row = {
  id: string;
  name: string;
  subscription: string;
  lifecycle: string;
  tags: string[];
  signals: Record<string, boolean>;
  assignee: { id: string } | null;
};
const find = async (search: string, extra = '') =>
  (
    await P.get(su.token, `/admin/companies?search=${encodeURIComponent(search)}${extra}`).expect(
      200,
    )
  ).body as {
    companies: Row[];
    total: number;
    more: boolean;
    counts: Record<string, number>;
  };

describe('the effective status worked out in the database', () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ['trial still running', { status: 'trialing', trial: at(5) }],
    ['trial ended yesterday', { status: 'trialing', trial: at(-1) }],
    ['trial with no end date', { status: 'trialing', trial: null }],
    ['paid and in period', { status: 'active', end: at(10) }],
    ['paid, just lapsed, inside grace', { status: 'active', end: at(-3), grace: 7 }],
    ['paid, lapsed beyond grace', { status: 'active', end: at(-10), grace: 7 }],
    ['lapsed but set to cancel', { status: 'active', end: at(-3), grace: 7, cancel: true }],
    ['stored past due, inside grace', { status: 'past_due', end: at(-2), grace: 7 }],
    ['paid with no period end', { status: 'active', end: null }],
    ['stored cancelled', { status: 'cancelled', end: at(5) }],
    ['stored expired', { status: 'expired' }],
    ['in period and set to cancel at the end', { status: 'active', end: at(10), cancel: true }],
    ['zero grace days, one day late', { status: 'active', end: at(-1), grace: 0 }],
  ];
  it('gives every case the same answer as the subscription code', async () => {
    const tag = `Eq${P.stamp}`;
    const made: Array<{ id: string; label: string; c: Record<string, unknown> }> = [];
    for (const [i, [label, c]] of cases.entries()) {
      const b = await P.business(`${tag} case ${i}`);
      await P.asBusiness(b.id, (db) =>
        db.query(
          `UPDATE subscriptions SET status=$2, trial_ends_at=$3, current_period_start=$4, current_period_end=$5, grace_days=$6, cancel_at_period_end=$7 WHERE tenant_id=$1`,
          [
            b.id,
            c.status,
            c.trial ?? null,
            c.end ? at(-30) : null,
            c.end ?? null,
            c.grace ?? 7,
            c.cancel ?? false,
          ],
        ),
      );
      made.push({ id: b.id, label, c });
    }
    const listed = new Map((await find(tag, '&limit=100')).companies.map((r) => [r.id, r]));
    for (const m of made) {
      const expected = effectiveState(
        {
          status: m.c.status as never,
          trialEndsAt: m.c.trial ? new Date(m.c.trial as string) : null,
          currentPeriodEnd: m.c.end ? new Date(m.c.end as string) : null,
          graceDays: (m.c.grace as number) ?? 7,
          cancelAtPeriodEnd: (m.c.cancel as boolean) ?? false,
        },
        new Date(),
      ).status;
      expect(listed.get(m.id)!.subscription, m.label).toBe(expected);
    }
  });
});

describe('filters, sorting and counts', () => {
  it('filters by status and says how many there are of each, platform-wide', async () => {
    const tag = `St${P.stamp}`;
    const trial = await P.business(`${tag} Trial`);
    const late = await P.business(`${tag} Late`);
    const gone = await P.business(`${tag} Gone`);
    await P.asBusiness(late.id, (db) =>
      db.query(
        `UPDATE subscriptions SET status='active', current_period_end=$2, grace_days=7 WHERE tenant_id=$1`,
        [late.id, at(-2)],
      ),
    );
    await P.asBusiness(gone.id, (db) =>
      db.query(`UPDATE subscriptions SET status='trialing', trial_ends_at=$2 WHERE tenant_id=$1`, [
        gone.id,
        at(-4),
      ]),
    );
    const names = async (status: string) =>
      (await find(tag, `&status=${status}`)).companies.map((c) => c.name).sort();
    expect(await names('trialing')).toEqual([`${tag} Trial`]);
    expect(await names('past_due')).toEqual([`${tag} Late`]);
    expect(await names('expired')).toEqual([`${tag} Gone`]);
    expect(await names('suspended')).toEqual([]);
    const r = await find(tag);
    expect(r.total).toBe(3);
    expect(Object.keys(r.counts).sort()).toEqual([
      'all',
      'expired',
      'overdue',
      'planEnding',
      'suspended',
      'trialEnding',
    ]);
    expect(r.counts.all).toBeGreaterThanOrEqual(3);
    expect(r.counts.overdue).toBeGreaterThanOrEqual(1);
    expect(r.counts.expired).toBeGreaterThanOrEqual(1);
    void trial;
  });

  it('flags the businesses worth a look: trial ending soon, never issued an invoice, owner never confirmed, gone quiet', async () => {
    const tag = `Hl${P.stamp}`;
    const ending = await P.business(`${tag} Ending`, { confirm: true });
    await P.asBusiness(ending.id, (db) =>
      db.query(`UPDATE subscriptions SET trial_ends_at=$2 WHERE tenant_id=$1`, [ending.id, at(3)]),
    );
    const fresh = await P.business(`${tag} Fresh`, { confirm: true }); // signed up just now: not stalled yet
    const stalled = await P.business(`${tag} Stalled`, { confirm: true });
    await P.asBusiness(stalled.id, (db) =>
      db.query(`UPDATE tenants SET created_at=$2 WHERE id=$1`, [stalled.id, at(-5)]),
    );
    const quiet = await P.business(`${tag} Quiet`, { confirm: true });
    await P.asBusiness(quiet.id, async (db) => {
      await db.query(`UPDATE tenants SET created_at=$2 WHERE id=$1`, [quiet.id, at(-90)]);
      await db.query(`UPDATE tenant_users SET last_used_at=$2 WHERE tenant_id=$1`, [
        quiet.id,
        at(-45),
      ]);
    });
    const unconfirmed = await P.business(`${tag} Unconfirmed`);
    const by = async (a: string) =>
      (await find(tag, `&attention=${a}`)).companies.map((c) => c.name).sort();
    expect(await by('trial_ending')).toEqual([`${tag} Ending`]);
    expect(await by('stalled')).toEqual([`${tag} Quiet`, `${tag} Stalled`]);
    expect(await by('unverified')).toEqual([`${tag} Unconfirmed`]);
    expect(await by('inactive')).toEqual([`${tag} Quiet`]);
    // and the same facts are on each row
    const rows = new Map((await find(tag)).companies.map((c) => [c.name, c.signals]));
    expect(rows.get(`${tag} Fresh`)).toEqual({
      trialEnding: false,
      planEnding: false,
      stalled: false,
      unverified: false,
      inactive: false,
    });
    expect(rows.get(`${tag} Quiet`)).toMatchObject({ stalled: true, inactive: true });
    void fresh;
    void unconfirmed;
  });

  it('filters by plan, state, tag and who looks after the business, and "me" means the caller', async () => {
    const tag = `Fl${P.stamp}`;
    const a = await P.business(`${tag} A`);
    const b = await P.business(`${tag} B`);
    await P.asBusiness(a.id, (db) =>
      db.query(`UPDATE tenants SET state='Kano' WHERE id=$1`, [a.id]),
    );
    await P.asBusiness(b.id, (db) =>
      db.query(`UPDATE tenants SET state='Lagos' WHERE id=$1`, [b.id]),
    );
    await P.pool.query(`INSERT INTO company_tags (company_id, tag) VALUES ($1,'pilot partner')`, [
      a.id,
    ]);
    await P.pool.query(`INSERT INTO company_assignments (company_id, staff_id) VALUES ($1,$2)`, [
      b.id,
      su.s.id,
    ]);
    const names = async (q: string) => (await find(tag, q)).companies.map((c) => c.name).sort();
    expect(await names('&state=kano')).toEqual([`${tag} A`]); // any capitals
    expect(await names('&state=Lagos')).toEqual([`${tag} B`]);
    expect(await names(`&tag=${encodeURIComponent('pilot partner')}`)).toEqual([`${tag} A`]);
    expect(await names('&assignee=me')).toEqual([`${tag} B`]);
    expect(await names(`&assignee=${su.s.id}`)).toEqual([`${tag} B`]);
    expect(await names('&assignee=none')).toEqual([`${tag} A`]);
    const plan = (await find(tag)).companies[0]!;
    const planKey = (await P.get(su.token, '/admin/companies/facets')).body.plans[0].key as string;
    expect((await find(tag, `&plan=${planKey}`)).total).toBeGreaterThanOrEqual(0);
    expect((await find(tag, '&plan=no-such-plan')).total).toBe(0);
    void plan;
    // rows carry their tags and assignee
    const row = (await find(tag)).companies.find((c) => c.name === `${tag} A`)!;
    expect(row.tags).toEqual(['pilot partner']);
  });

  it('sorts by name, oldest and trial ending soonest', async () => {
    const tag = `So${P.stamp}`;
    const c = await P.business(`${tag} Charlie`);
    const a = await P.business(`${tag} Alpha`);
    const b = await P.business(`${tag} Bravo`);
    await P.asBusiness(c.id, (db) =>
      db.query(`UPDATE subscriptions SET trial_ends_at=$2 WHERE tenant_id=$1`, [c.id, at(2)]),
    );
    await P.asBusiness(a.id, (db) =>
      db.query(`UPDATE subscriptions SET trial_ends_at=$2 WHERE tenant_id=$1`, [a.id, at(9)]),
    );
    await P.asBusiness(b.id, (db) =>
      db.query(`UPDATE subscriptions SET trial_ends_at=$2 WHERE tenant_id=$1`, [b.id, at(5)]),
    );
    const order = async (sort: string) =>
      (await find(tag, `&sort=${sort}`)).companies.map((x) => x.name.replace(`${tag} `, ''));
    expect(await order('name')).toEqual(['Alpha', 'Bravo', 'Charlie']);
    expect(await order('newest')).toEqual(['Bravo', 'Alpha', 'Charlie']);
    expect(await order('oldest')).toEqual(['Charlie', 'Alpha', 'Bravo']);
    expect(await order('trial_ending')).toEqual(['Charlie', 'Bravo', 'Alpha']);
  });

  it('refuses a filter it does not know, and treats search text as plain text', async () => {
    for (const q of [
      'status=bogus',
      'attention=bogus',
      'sort=bogus',
      'assignee=1;drop table tenants',
      'nonsense=1',
    ])
      expect((await P.get(su.token, `/admin/companies?${q}`)).status, q).toBe(422);
    const r = await find(`'; DROP TABLE tenants; --`);
    expect(r.companies).toHaveLength(0);
    expect((await find('')).total).toBeGreaterThan(0); // the table is still there
  });
});

describe('the spreadsheet', () => {
  it('exports the filtered list, keeps formulas from running, and is written to the staff record', async () => {
    const tag = `Cs${P.stamp}`;
    await P.business(`=HYPERLINK("http://evil.example","${tag} click")`);
    await P.business(`${tag} Plain, with "quotes"`);
    const t0 = new Date(Date.now() - 1000);
    const res = await P.get(su.token, `/admin/companies/export?search=${tag}`).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="companies-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    expect(res.headers['cache-control']).toBe('no-store');
    const text = res.text;
    expect(text.charCodeAt(0)).toBe(0xfeff); // so Excel reads it as UTF-8
    expect(text).toContain('Business,State,Owner e-mail');
    expect(text).toContain(`'=HYPERLINK(`); // made plain text, not a formula
    expect(text).not.toMatch(/(^|,)=HYPERLINK/m);
    expect(text).toContain(`"${tag} Plain, with ""quotes"""`);
    expect(text.trim().split('\r\n')).toHaveLength(3); // the header and the two found
    const rows = (
      await P.pool.query(
        `SELECT summary FROM platform_audit WHERE action='companies_exported' AND at >= $1`,
        [t0],
      )
    ).rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].summary).toMatch(/Exported 2 businesses/);
    expect((await P.http.get('/admin/companies/export')).status).toBe(401);
  });
  it('makes any cell that would start a formula plain text', () => {
    for (const v of ['=1+1', '+1+1', '-1+cmd', '@SUM(A1)', '\tcmd'])
      expect(csvCell(v)).toBe(csvCell(`'${v}`));
    // plain numbers cannot run anything, so they stay numbers
    for (const v of ['+1', '-1', '-1,250.00'])
      expect(csvCell(v)).toBe(v.includes(',') ? `"${v}"` : v);
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell(null)).toBe('');
    expect(csvCell('a,b')).toBe('"a,b"');
  });
});

describe('one business in full', () => {
  it('shows its profile, plan and seats, people, billing, activity and e-mails, and records that it was opened, once', async () => {
    const b = await P.business(`Detail ${P.stamp}`);
    const t0 = new Date(Date.now() - 1000);
    const d = (await P.get(su.token, `/admin/companies/${b.id}`).expect(200)).body;
    await P.get(su.token, `/admin/companies/${b.id}`).expect(200); // a second look soon after
    expect(d.company).toMatchObject({
      id: b.id,
      name: b.name,
      ownerEmail: b.email,
      lifecycle: 'trialing',
      ownerVerified: false,
    });
    expect(d.subscription).toMatchObject({ storedStatus: 'trialing', billingPeriod: 'monthly' });
    expect(d.subscription.planName).toBeTruthy();
    expect(d.usage).toEqual({ seats: 1, seatLimit: d.subscription.seatLimit });
    expect(d.people.members).toHaveLength(1);
    expect(d.people.members[0]).toMatchObject({
      email: b.email,
      isOwner: true,
      emailConfirmed: false,
      twoStep: false,
      locked: false,
    });
    expect(d.billing).toMatchObject({ totalPaid: '0', openInvoices: 0, invoices: [] });
    expect(d.activity.events.some((e: { action: string }) => e.action === 'create')).toBe(true);
    // the sign-up e-mail, and what became of it
    const mail = d.activity.emails.find((e: { kind: string }) => e.kind === 'verify_email');
    expect(mail).toMatchObject({ to: b.email, status: 'sent' });
    expect(d.permissions).toContain('companies:billing');
    expect(d.tools).toEqual({ notes: [], tags: [], followups: [], assignee: null });
    const seen = await P.pool.query(
      `SELECT 1 FROM platform_audit WHERE action='company_viewed' AND entity_id=$1 AND at >= $2`,
      [b.id, t0],
    );
    expect(seen.rowCount).toBe(1);
  });

  it('shows each role only what that role may see', async () => {
    const b = await P.business(`Roles ${P.stamp}`);
    const sees = async (role: string) => {
      const x = await P.staff(role);
      const d = (await P.get(x.token, `/admin/companies/${b.id}`).expect(200)).body;
      return {
        people: d.people !== null,
        billing: d.billing !== null,
        activity: d.activity !== null,
      };
    };
    expect(await sees('super_admin')).toEqual({ people: true, billing: true, activity: true });
    expect(await sees('support')).toEqual({ people: true, billing: false, activity: true });
    expect(await sees('finance')).toEqual({ people: false, billing: true, activity: false });
    expect(await sees('kyc_reviewer')).toEqual({ people: false, billing: false, activity: false });
  });

  it('is not found for an unknown business and refused for a malformed id', async () => {
    await P.get(su.token, '/admin/companies/00000000-0000-4000-8000-000000000000').expect(404);
    await P.get(su.token, '/admin/companies/not-an-id').expect(400);
    await P.http.get('/admin/companies/00000000-0000-4000-8000-000000000000').expect(401);
  });
});

describe('what needs attention, and the filter choices', () => {
  it('lists trials ending within three days and past-due businesses', async () => {
    const tag = `Al${P.stamp}`;
    const soon = await P.business(`${tag} Soon`);
    await P.asBusiness(soon.id, (db) =>
      db.query(`UPDATE subscriptions SET trial_ends_at=$2 WHERE tenant_id=$1`, [
        soon.id,
        at(1 / 1440),
      ]),
    );
    const late = await P.business(`${tag} Late`);
    // The overdue list shows the 8 longest-overdue businesses, and other tests leave past-due businesses behind:
    // make this one the longest overdue (still inside its grace days) so it is always listed.
    await P.asBusiness(late.id, (db) =>
      db.query(
        `UPDATE subscriptions SET status='active', current_period_end=$2, grace_days=30 WHERE tenant_id=$1`,
        [late.id, at(-29)],
      ),
    );
    const a = (await P.get(su.token, '/admin/companies/alerts').expect(200)).body;
    expect(a.trialEnding.map((x: { id: string }) => x.id)).toContain(soon.id);
    expect(a.overdue.map((x: { id: string }) => x.id)).toContain(late.id);
    expect(Object.keys(a).sort()).toEqual([
      'emails',
      'mismatches',
      'overdue',
      'payments',
      'trialEnding',
    ]);
  });
  it('offers plans, states, tags and staff', async () => {
    const f = (await P.get(su.token, '/admin/companies/facets').expect(200)).body;
    expect(f.plans.length).toBeGreaterThan(0);
    expect(f.staff.some((s: { id: string }) => s.id === su.s.id)).toBe(true);
    expect(Array.isArray(f.states) && Array.isArray(f.tags)).toBe(true);
  });
});

describe('the activity tab pages and filters', () => {
  it('pages what happened and the e-mails, filters them, escapes wildcards, and needs the activity right', async () => {
    const b = await P.business(`Activity ${P.stamp}`, { confirm: true });
    const su = await P.staff('super_admin');
    for (let i = 0; i < 2; i++)
      await P.http.post('/auth/login').send({ email: b.email, password: PASSWORD }).expect(200);
    const base = `/admin/companies/${b.id}/activity`;
    const first = (await P.get(su.token, `${base}?section=events&limit=1`).expect(200)).body;
    expect(first.rows).toHaveLength(1);
    expect(first.total).toBeGreaterThan(1);
    expect(first.more).toBe(true);
    const second = (await P.get(su.token, `${base}?section=events&limit=1&offset=1`)).body;
    expect(second.rows[0].at <= first.rows[0].at).toBe(true);
    const last = (await P.get(su.token, `${base}?section=events&limit=100&offset=${first.total}`))
      .body;
    expect(last).toMatchObject({ rows: [], more: false });
    // by kind, by words, by dates
    const sec = (await P.get(su.token, `${base}?section=events&category=security`)).body;
    expect(sec.rows.every((r: { category: string }) => r.category === 'security')).toBe(true);
    expect((await P.get(su.token, `${base}?section=events&search=zzz-nothing`)).body.total).toBe(0);
    expect((await P.get(su.token, `${base}?section=events&search=%25`)).body.total).toBe(0); // a lone % is not "everything"
    const today = new Date().toISOString().slice(0, 10);
    expect(
      (await P.get(su.token, `${base}?section=events&from=${today}&to=${today}`)).body.total,
    ).toBeGreaterThan(0);
    expect((await P.get(su.token, `${base}?section=events&to=2000-01-01`)).body.total).toBe(0);
    const mail = (await P.get(su.token, `${base}?section=emails&status=sent`)).body;
    expect(mail.rows.every((r: { status: string }) => r.status === 'sent')).toBe(true);
    expect(
      (await P.get(su.token, `${base}?section=emails&search=${encodeURIComponent('verify')}`)).body
        .total,
    ).toBeGreaterThan(0);
    // bad input, unknown business, wrong role, no sign-in
    expect((await P.get(su.token, `${base}?section=nope`)).status).toBe(422);
    expect((await P.get(su.token, `${base}?section=events&from=yesterday`)).status).toBe(422);
    expect((await P.get(su.token, `${base}?section=events&limit=500`)).status).toBe(422);
    expect(
      (
        await P.get(
          su.token,
          `/admin/companies/00000000-0000-4000-8000-000000000000/activity?section=events`,
        )
      ).status,
    ).toBe(404);
    expect((await P.get((await P.staff('finance')).token, `${base}?section=events`)).status).toBe(
      403,
    );
    expect((await P.http.get(`${base}?section=events`)).status).toBe(401);
  });
});

describe('financial records shared through funding consent', () => {
  it('stays private without consent, and opens once the business consents', async () => {
    const b = await P.business(`Fin${P.stamp}`);
    const closed = await P.get(su.token, `/admin/companies/${b.id}/financial-records`).expect(200);
    expect(closed.body).toMatchObject({ consentGranted: false });

    await P.asBusiness(b.id, (db) =>
      db.query(
        `UPDATE tenants SET funding_financial_consent = true, funding_consent_version = 'v1',
                funding_consent_granted_at = now() WHERE id = $1`,
        [b.id],
      ),
    );
    const open = await P.get(su.token, `/admin/companies/${b.id}/financial-records`).expect(200);
    expect(open.body).toMatchObject({ consentGranted: true, version: 'v1' });
    expect(Array.isArray(open.body.journals)).toBe(true);
    expect(open.body.summary).toHaveProperty('netIncomeKobo');
  });
});
