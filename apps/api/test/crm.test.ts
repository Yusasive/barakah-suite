import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
let n = 0;
const PASSWORD = 'Harmattan-wind-2026';

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .compile();
  app = mod.createNestApplication();
  await app.init();
  http = request(app.getHttpServer());
});
afterAll(async () => {
  await app.close();
});

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
interface Co {
  tenantId: string;
  userId: string;
  token: string;
}

async function company(): Promise<Co> {
  const email = `crm${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'CRM Test Co',
      ownerName: 'CRM Owner',
      email,
      phone: '+234 803 000 0000',
      password: PASSWORD,
    })
    .expect(201);
  await http
    .post('/auth/verify-email')
    .send({ token: mail.last('verify_email', email)!.token })
    .expect(204);
  const l = await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
  return { tenantId: r.body.tenantId, userId: r.body.userId, token: l.body.accessToken };
}

const get = (c: Co, path: string) => http.get(path).set(bearer(c.token));
const post = (c: Co, path: string, body: object) => http.post(path).set(bearer(c.token)).send(body);
const patch = (c: Co, path: string, body: object) =>
  http.patch(path).set(bearer(c.token)).send(body);

describe('CRM module (M4-S4)', () => {
  it('serves one contact to CRM and Accounting, with tags, owner and E.164 phone numbers', async () => {
    const c = await company();
    const contact = (
      await post(c, '/crm/contacts', {
        name: 'Amina Stores',
        contactType: 'company',
        phone: '0803 123 4567',
        email: 'amina@example.ng',
        tags: ['vip', 'lagos', 'vip'],
        notes: 'Prefers WhatsApp',
        ownerId: c.userId,
      }).expect(201)
    ).body;
    expect(contact).toMatchObject({
      contactType: 'company',
      phoneE164: '+2348031234567',
      tags: ['vip', 'lagos'],
      ownerId: c.userId,
      isCustomer: true,
    });

    // The same record is visible to Accounting, and can be a supplier too
    const acc = (await get(c, `/accounting/contacts/${contact.id}`).expect(200)).body;
    expect(acc.id).toBe(contact.id);
    const both = (await patch(c, `/crm/contacts/${contact.id}`, { isSupplier: true }).expect(200))
      .body;
    expect(both).toMatchObject({ isCustomer: true, isSupplier: true });

    // Filter by tag and owner
    const byTag = (await get(c, '/crm/contacts?tag=vip').expect(200)).body.contacts;
    expect(byTag).toHaveLength(1);
    expect((await get(c, '/crm/contacts?tag=nope').expect(200)).body.contacts).toHaveLength(0);

    // A spreadsheet-mangled phone number is refused, not stored
    const bad = await post(c, '/crm/contacts', {
      name: 'Mangled Phone Ltd',
      phone: '7.04E+13',
    }).expect(422);
    expect(bad.body.code).toBe('INVALID_PHONE');

    // CSV export carries the E.164 number, and CSV import preserves CRM fields (Type, Tags, Notes)
    const csv = await get(c, '/crm/contacts/export').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('+2348031234567');

    const importCsv = [
      'Name,Type,Phone,Tags,Notes',
      'Halima Sadiq,person,08091234567,"retail; abuja",Walk-in buyer',
    ].join('\n');
    const imp = (
      await post(c, '/crm/contacts/import', { csv: importCsv, commit: true }).expect(200)
    ).body;
    expect(imp.willAdd).toBe(1);
    const imported = (await get(c, '/crm/contacts?tag=abuja').expect(200)).body.contacts;
    expect(imported).toHaveLength(1);
    expect(imported[0]).toMatchObject({
      contactType: 'person',
      phoneE164: '+2348091234567',
      tags: ['retail', 'abuja'],
      notes: 'Walk-in buyer',
    });
  });

  it('moves leads through the pipeline and converts a won lead into a customer with a draft invoice', async () => {
    const c = await company();

    const sources = (await get(c, '/crm/lead-sources').expect(200)).body.sources;
    expect(sources.map((s: { name: string }) => s.name)).toContain('Referral');
    const referral = sources.find((s: { name: string }) => s.name === 'Referral');

    // A lead for someone who is not yet a contact
    const lead = (
      await post(c, '/crm/leads', {
        title: 'Shop fit-out',
        prospectName: 'Chidi Okafor',
        prospectPhone: '08051112222',
        prospectEmail: 'chidi@example.ng',
        sourceId: referral.id,
        expectedValue: '150000000',
        expectedCloseDate: '2026-12-31',
      }).expect(201)
    ).body;
    expect(lead).toMatchObject({
      stage: 'new',
      name: 'Chidi Okafor',
      phoneE164: '+2348051112222',
      sourceName: 'Referral',
    });

    // Must be won before it can be converted
    const early = await post(c, `/crm/leads/${lead.id}/convert`, {}).expect(409);
    expect(early.body.code).toBe('NOT_WON');

    // Lost needs a reason
    await post(c, `/crm/leads/${lead.id}/stage`, { stage: 'lost' }).expect(422);

    for (const stage of ['contacted', 'qualified', 'proposal', 'won'])
      await post(c, `/crm/leads/${lead.id}/stage`, { stage }).expect(200);

    const converted = (await post(c, `/crm/leads/${lead.id}/convert`, {}).expect(200)).body;
    expect(converted.contactId).toBeTruthy();
    expect(converted.invoiceId).toBeTruthy();

    // Details carry over: a customer exists, and the draft invoice is for the expected value
    const cust = (await get(c, `/accounting/contacts/${converted.contactId}`).expect(200)).body;
    expect(cust).toMatchObject({
      name: 'Chidi Okafor',
      isCustomer: true,
      phoneE164: '+2348051112222',
    });
    const inv = (await get(c, `/accounting/invoices/${converted.invoiceId}`).expect(200)).body;
    expect(inv.contact.id).toBe(converted.contactId);
    expect(inv.totals.net).toBe('150000000');
    expect(inv.totals.total).toBe('150000000');
    expect(inv.status).toBe('draft');

    // Converting twice, or editing a converted lead, is refused
    expect((await post(c, `/crm/leads/${lead.id}/convert`, {}).expect(409)).body.code).toBe(
      'ALREADY_CONVERTED',
    );
    await patch(c, `/crm/leads/${lead.id}`, { title: 'Changed' }).expect(409);

    // A lost lead keeps its reason
    const l2 = (
      await post(c, '/crm/leads', { title: 'Cold call', prospectName: 'Nobody Ltd' }).expect(201)
    ).body;
    const lost = (
      await post(c, `/crm/leads/${l2.id}/stage`, {
        stage: 'lost',
        lostReason: 'Went with a competitor',
      }).expect(200)
    ).body;
    expect(lost).toMatchObject({ stage: 'lost', lostReason: 'Went with a competitor' });

    // Pipeline and conversion reports
    const pipe = (await get(c, '/crm/reports/pipeline').expect(200)).body;
    expect(pipe.stages.find((s: { stage: string }) => s.stage === 'won')).toMatchObject({
      count: 1,
      value: '150000000',
    });
    const conv = (await get(c, '/crm/reports/conversion?by=source').expect(200)).body;
    const ref = conv.rows.find((r: { label: string }) => r.label === 'Referral');
    expect(ref).toMatchObject({ total: 1, won: 1, winRateBps: 10000 });
    const noSrc = conv.rows.find((r: { label: string }) => r.label === 'No source');
    expect(noSrc).toMatchObject({ lost: 1, winRateBps: 0 });
    const xlsx = await get(c, '/crm/reports/conversion?by=owner&format=xlsx').expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
  });

  it('imports leads from CSV with a preview, tracks activities and reports overdue tasks', async () => {
    const c = await company();
    const csv = [
      'Title,Name,Phone,Source,Stage,Value',
      'Roof repair,Bello Traders,08061234567,Walk-in,qualified,"250,000"',
      'Bad phone,Zainab,7.04E+13,,,',
    ].join('\n');
    const prev = (await post(c, '/crm/leads/import', { csv, commit: false }).expect(200)).body;
    expect(prev).toMatchObject({ willAdd: 1, skipped: 1, imported: 0 });
    expect((await get(c, '/crm/leads').expect(200)).body.leads).toHaveLength(0);
    const done = (await post(c, '/crm/leads/import', { csv, commit: true }).expect(200)).body;
    expect(done.imported).toBe(1);
    const leads = (await get(c, '/crm/leads').expect(200)).body.leads;
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({
      stage: 'qualified',
      expectedValue: '25000000',
      sourceName: 'Walk-in',
    });

    const exported = await get(c, '/crm/leads/export').expect(200);
    expect(exported.text).toContain('250000.00');

    // Activities: one overdue task, one in the future
    await post(c, '/crm/activities', {
      kind: 'task',
      subject: 'Send quotation',
      dueAt: '2020-01-01T09:00:00+01:00',
      leadId: leads[0].id,
    }).expect(201);
    const future = (
      await post(c, '/crm/activities', {
        kind: 'call',
        subject: 'Follow-up call',
        dueAt: '2099-01-01T09:00:00+01:00',
      }).expect(201)
    ).body;
    let sum = (await get(c, '/crm/summary').expect(200)).body;
    expect(sum).toMatchObject({ openLeads: 1, overdueActivities: 1, openActivities: 2 });
    const overdue = (await get(c, '/crm/activities?status=overdue').expect(200)).body.activities;
    expect(overdue).toHaveLength(1);
    expect(overdue[0].overdue).toBe(true);
    await post(c, `/crm/activities/${future.id}/complete`, { done: true }).expect(200);
    sum = (await get(c, '/crm/summary').expect(200)).body;
    expect(sum.openActivities).toBe(1);
  });

  it('enforces tenant isolation across CRM tables', async () => {
    const a = await company();
    const b = await company();
    const lead = (
      await post(a, '/crm/leads', { title: 'Secret deal', prospectName: 'Hidden Ltd' }).expect(201)
    ).body;
    await get(b, `/crm/leads/${lead.id}`).expect(404);
    await post(b, `/crm/leads/${lead.id}/stage`, { stage: 'won' }).expect(404);
    expect((await get(b, '/crm/leads').expect(200)).body.leads).toHaveLength(0);
  });
});
