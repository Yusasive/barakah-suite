import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { lagosDate } from '../src/accounting/shared.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { DocumentsService } from '../src/accounting/documents.service.js';
import { sha256Hex } from '../src/auth/crypto.js';
import { TokenService } from '../src/auth/token.service.js';
import { loadEnv } from '../src/config/env.js';
import { DbService } from '../src/db/db.service.js';
import { qty } from '../src/accounting/document-pdf.js';
import { configureApp } from '../src/security/http.js';
import { testEnv } from './helpers.js';

const mail = new MemoryEmailSender();
let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let tokens: TokenService;
let n = 0;
const PASSWORD = 'Harmattan-wind-2026';
const TODAY = lagosDate(new Date());

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .compile();
  app = mod.createNestApplication();
  configureApp(app, loadEnv(testEnv()));
  await app.init();
  http = request(app.getHttpServer());
  db = app.get(DbService);
  tokens = app.get(TokenService);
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
  const email = `dc${Date.now()}${++n}@example.ng`;
  const r = await http
    .post('/auth/register')
    .send({
      businessName: 'Documents Co',
      ownerName: 'Owner One',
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
async function person(c: Co, roleKey: string): Promise<Co> {
  const userId = randomUUID();
  await db.run({ tenantId: c.tenantId, userId }, async (tx) => {
    await tx.query(
      `INSERT INTO users (id, email, password_hash, name, email_verified_at) VALUES ($1,$2,'x',$3,now())`,
      [userId, `${roleKey}.${userId.slice(0, 8)}@example.ng`, roleKey],
    );
    const role = await tx.query(`SELECT id FROM roles WHERE key=$1`, [roleKey]);
    await tx.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id) VALUES ($1,$2,$3,$4)`,
      [randomUUID(), c.tenantId, userId, role.rows[0].id],
    );
  });
  return {
    ...c,
    userId,
    token: (await tokens.signAccess({ userId, tenantId: c.tenantId, sessionId: randomUUID() }))
      .token,
  };
}
const rows = <T = any>(c: Co, sql: string, args: unknown[] = []) =>
  db.forTenant(c.tenantId, async (tx) => (await tx.query(sql, args)).rows as T[]);
const customer = async (c: Co, over: Record<string, unknown> = {}) =>
  (
    await http
      .post('/accounting/contacts')
      .set(bearer(c.token))
      .send({ name: `Customer ${++n}`, email: `cust${n}@example.ng`, ...over })
      .expect(201)
  ).body;
const draft = async (c: Co, contactId: string) =>
  (
    await http
      .post('/accounting/invoices')
      .set(bearer(c.token))
      .send({
        contactId,
        issueDate: TODAY,
        lines: [{ description: 'Consulting', quantity: '2.5', unitPrice: '1000000' }],
        notes: 'Thank you for your business',
      })
      .expect(201)
  ).body;
const invoice = async (c: Co, contactId: string) =>
  (
    await http
      .post(`/accounting/invoices/${(await draft(c, contactId)).id}/issue`)
      .set(bearer(c.token))
      .expect(200)
  ).body;
const pdf = (c: Co, path: string) =>
  http
    .get(`/accounting/${path}`)
    .set(bearer(c.token))
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
const isPdf = (b: Buffer) =>
  b.subarray(0, 5).toString() === '%PDF-' && b.subarray(-8).toString().includes('%%EOF');
const publicPdf = (path: string) =>
  http
    .get(path)
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });

describe('printable documents', () => {
  it('prints quantities the way people write them', () => {
    expect([qty('1000'), qty('1500'), qty('2500'), qty('1'), qty('12345')]).toEqual([
      '1',
      '1.5',
      '2.5',
      '0.001',
      '12.345',
    ]);
  });

  it('an invoice, a receipt, a credit note and a waybill each download as a real PDF with a safe file name', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id);
    const receipt = (
      await http
        .post('/accounting/receipts')
        .set(bearer(c.token))
        .send({ contactId: k.id, receivedDate: TODAY, method: 'bank_transfer', amount: '1000000' })
        .expect(201)
    ).body;
    const cn = (
      await http
        .post('/accounting/credit-notes')
        .set(bearer(c.token))
        .send({
          invoiceId: inv.id,
          issueDate: TODAY,
          reason: 'Returned',
          lines: [{ description: 'Return', quantity: '1', unitPrice: '100000' }],
        })
        .expect(201)
    ).body;
    await http.post(`/accounting/credit-notes/${cn.id}/issue`).set(bearer(c.token)).expect(200);
    const wb = (
      await http
        .post('/accounting/waybills')
        .set(bearer(c.token))
        .send({
          invoiceId: inv.id,
          deliveryAddress: '12 Allen Avenue, Ikeja',
          driver: 'Musa',
          lines: [{ invoiceLineNo: 1, description: 'Consulting kit', quantity: '1' }],
        })
        .expect(201)
    ).body;
    for (const [path, name] of [
      [`invoices/${inv.id}/pdf`, 'INVOICE-INV-00001'],
      [`receipts/${receipt.id}/pdf`, 'RECEIPT-RCT-00001'],
      [`credit-notes/${cn.id}/pdf`, 'CREDIT_NOTE-CN-00001'],
      [`waybills/${wb.id}/pdf`, 'WAYBILL-draft'],
    ] as const) {
      const r = await pdf(c, path).expect(200);
      expect(isPdf(r.body as Buffer), path).toBe(true);
      expect((r.body as Buffer).length).toBeGreaterThan(2000);
      expect(r.headers['content-type']).toBe('application/pdf');
      expect(r.headers['content-disposition']).toBe(`attachment; filename="${name}.pdf"`);
      expect(r.headers['cache-control']).toContain('no-store');
    }
    expect(
      await rows(c, `SELECT 1 FROM audit_log WHERE action='document_downloaded'`),
    ).toHaveLength(4);

    // an issued credit note carries a QR code like the invoice and receipt; a draft waybill has none yet
    const docs = app.get(DocumentsService);
    expect((await docs.creditNoteLayout(c.tenantId, cn.id)).qr).toContain('Credit note CN-00001');
    expect((await docs.waybillLayout(c.tenantId, wb.id)).qr).toBeUndefined();
  });

  it('a draft invoice prints (marked as a draft) and a cancelled one prints as cancelled', async () => {
    const c = await company();
    const k = await customer(c);
    const d = await draft(c, k.id);
    expect(isPdf((await pdf(c, `invoices/${d.id}/pdf`).expect(200)).body as Buffer)).toBe(true);
    const inv = await invoice(c, k.id);
    await http
      .post(`/accounting/invoices/${inv.id}/cancel`)
      .set(bearer(c.token))
      .send({ reason: 'Raised in error' })
      .expect(200);
    expect(isPdf((await pdf(c, `invoices/${inv.id}/pdf`).expect(200)).body as Buffer)).toBe(true);
  });

  it('needs the export permission for that kind of document, and cannot reach another company’s', async () => {
    const c = await company();
    const other = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id);
    const viewer = await person(c, 'read_only'); // may read invoices, may not export them
    await http.get(`/accounting/invoices/${inv.id}`).set(bearer(viewer.token)).expect(200);
    expect((await pdf(viewer, `invoices/${inv.id}/pdf`)).status).toBe(403);
    expect((await pdf(other, `invoices/${inv.id}/pdf`)).status).toBe(404);
    await http.get(`/accounting/invoices/${inv.id}/pdf`).expect(401);
  });
});

describe('share links', () => {
  const share = async (c: Co, id: string, body: Record<string, unknown> = {}) =>
    (
      await http
        .post(`/accounting/invoices/${id}/share`)
        .set(bearer(c.token))
        .send(body)
        .expect(201)
    ).body;
  const tokenOf = (url: string) => url.split('/invoice/')[1]!;

  it('a customer opens the invoice with no account, sees only what they should, and can print it', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id);
    const s = await share(c, inv.id);
    expect(s.url).toMatch(/\/invoice\/[0-9a-f-]{36}\.[A-Za-z0-9_-]{30,}$/);
    const token = tokenOf(s.url);
    const pub = (await http.get(`/public/invoices/${token}`).expect(200)).body;
    expect(pub).toMatchObject({
      number: 'INV-00001',
      status: 'submitted',
      billTo: k.name,
      currency: 'NGN',
      balanceDue: '2687500',
      company: { name: 'Documents Co' },
    });
    expect(pub.lines[0]).toMatchObject({ description: 'Consulting', quantityMilli: '2500' });
    // nothing internal leaks: no ids of any kind
    const text = JSON.stringify(pub);
    for (const secret of [inv.id, c.tenantId, k.id, c.userId]) expect(text).not.toContain(secret);
    const file = await publicPdf(`/public/invoices/${token}/pdf`).expect(200);
    expect(isPdf(file.body as Buffer)).toBe(true);
    expect(file.headers['content-disposition']).toBe('inline; filename="INVOICE-INV-00001.pdf"');
    const [row] = await rows(c, `SELECT view_count FROM document_shares`);
    expect(row!.view_count).toBe(2);
  });

  it('shows the current balance, not the balance when it was sent', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id);
    const token = tokenOf((await share(c, inv.id)).url);
    await http
      .post('/accounting/receipts')
      .set(bearer(c.token))
      .send({ contactId: k.id, receivedDate: TODAY, method: 'cash', amount: '2687500' })
      .expect(201);
    const pub = (await http.get(`/public/invoices/${token}`).expect(200)).body;
    expect(pub).toMatchObject({ status: 'paid', balanceDue: '0', paid: '2687500' });
  });

  it('only a hash of the link is kept', async () => {
    const c = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id);
    const token = tokenOf((await share(c, inv.id)).url);
    const [row] = await rows(c, `SELECT token_hash FROM document_shares`);
    expect(row!.token_hash).toBe(sha256Hex(token));
    expect(JSON.stringify(await rows(c, `SELECT * FROM document_shares`))).not.toContain(
      token.split('.')[1],
    );
  });

  it('every way of being wrong gets the same answer: forged, tampered, other company, expired, withdrawn, malformed', async () => {
    const c = await company();
    const other = await company();
    const k = await customer(c);
    const inv = await invoice(c, k.id);
    const good = tokenOf((await share(c, inv.id)).url);
    const expired = tokenOf((await share(c, inv.id, { expiresInDays: 1 })).url);
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(
        `UPDATE document_shares SET expires_at = now() - interval '1 minute' WHERE token_hash=$1`,
        [sha256Hex(expired)],
      ),
    );
    const withdrawn = tokenOf((await share(c, inv.id)).url);
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(`UPDATE document_shares SET revoked_at = now() WHERE token_hash=$1`, [
        sha256Hex(withdrawn),
      ]),
    );
    const [tenant, secret] = good.split('.');
    const bad = [
      `${tenant}.${secret!.slice(0, -1)}${secret!.endsWith('A') ? 'B' : 'A'}`, // one character changed
      `${other.tenantId}.${secret}`, // the right secret under another company
      expired,
      withdrawn,
      'not-a-token',
      `${tenant}.short`,
      `${randomUUID()}.${'a'.repeat(32)}`,
    ];
    const bodies = new Set<string>();
    for (const t of bad) {
      const r = await http.get(`/public/invoices/${encodeURIComponent(t)}`);
      expect(r.status, t).toBe(404);
      expect(r.body.code).toBe('INVALID_LINK');
      bodies.add(r.body.detail ?? r.body.message ?? '');
      expect((await publicPdf(`/public/invoices/${encodeURIComponent(t)}/pdf`)).status).toBe(404);
    }
    expect(bodies.size).toBe(1);
    await http.get(`/public/invoices/${good}`).expect(200);
  });

  it('can be withdrawn at any time; a draft cannot be shared; sharing needs the export permission', async () => {
    const c = await company();
    const k = await customer(c);
    const d = await draft(c, k.id);
    expect(
      (await http.post(`/accounting/invoices/${d.id}/share`).set(bearer(c.token)).send({})).body
        .code,
    ).toBe('INVOICE_NOT_ISSUED');
    const inv = await invoice(c, k.id);
    const a = tokenOf((await share(c, inv.id)).url);
    const b = tokenOf((await share(c, inv.id)).url);
    expect(
      (await http.delete(`/accounting/invoices/${inv.id}/share`).set(bearer(c.token)).expect(200))
        .body,
    ).toEqual({ revoked: 2 });
    for (const t of [a, b]) await http.get(`/public/invoices/${t}`).expect(404);
    const viewer = await person(c, 'read_only');
    expect(
      (await http.post(`/accounting/invoices/${inv.id}/share`).set(bearer(viewer.token)).send({}))
        .status,
    ).toBe(403);
    expect(
      (
        await http
          .post(`/accounting/invoices/${inv.id}/share`)
          .set(bearer(c.token))
          .send({ expiresInDays: 365 })
      ).status,
    ).toBe(422);
  });

  it('e-mails the link to the customer, to another address if asked, and the message log keeps no secret', async () => {
    const c = await company();
    const k = await customer(c, { email: 'ap@customer.ng' });
    const inv = await invoice(c, k.id);
    const r = (
      await http
        .post(`/accounting/invoices/${inv.id}/send`)
        .set(bearer(c.token))
        .send({})
        .expect(200)
    ).body;
    expect(r).toMatchObject({ sentTo: 'ap@customer.ng', delivered: true });
    const m = mail.last('document_share', 'ap@customer.ng')!;
    expect(m.subject).toBe('Invoice INV-00001 from Documents Co');
    expect(m.text).toContain('/invoice/');
    await http.get(`/public/invoices/${m.token}`).expect(200); // the mailed link works
    await http
      .post(`/accounting/invoices/${inv.id}/send`)
      .set(bearer(c.token))
      .send({ to: 'boss@elsewhere.ng' })
      .expect(200);
    expect(mail.last('document_share', 'boss@elsewhere.ng')).toBeTruthy();
    const log = await rows(c, `SELECT * FROM email_log WHERE kind='document_share'`);
    expect(log).toHaveLength(2);
    expect(JSON.stringify(log)).not.toContain(m.token.split('.')[1]);
  });

  it('sends a reminder in its own words when asked, with a working link', async () => {
    const c = await company();
    const k = await customer(c, { email: 'late@customer.ng' });
    const inv = await invoice(c, k.id);
    await http
      .post(`/accounting/invoices/${inv.id}/send`)
      .set(bearer(c.token))
      .send({ reminder: true })
      .expect(200);
    const m = mail.last('document_share', 'late@customer.ng')!;
    expect(m.subject).toBe('Reminder: invoice INV-00001 from Documents Co');
    expect(m.text).toContain('still waiting for payment');
    await http.get(`/public/invoices/${m.token}`).expect(200);
    await http
      .post(`/accounting/invoices/${inv.id}/send`)
      .set(bearer(c.token))
      .send({ reminder: 'yes' })
      .expect(422); // only a real boolean is accepted
  });

  it('says so when the customer has no e-mail address and none is given', async () => {
    const c = await company();
    const k = await customer(c, { email: undefined });
    await db.forTenant(c.tenantId, (tx) =>
      tx.query(`UPDATE contacts SET email=NULL WHERE id=$1`, [k.id]),
    );
    const inv = await invoice(c, k.id);
    const r = await http.post(`/accounting/invoices/${inv.id}/send`).set(bearer(c.token)).send({});
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('NO_EMAIL');
    expect(await rows(c, `SELECT 1 FROM document_shares`)).toHaveLength(0); // nothing was created that nobody received
    expect(
      (
        await http
          .post(`/accounting/invoices/${inv.id}/send`)
          .set(bearer(c.token))
          .send({ to: 'not-an-email' })
      ).status,
    ).toBe(422);
  });

  it('is isolated between companies, and the table cannot be read across them', async () => {
    const a = await company();
    const b = await company();
    const k = await customer(a);
    const inv = await invoice(a, k.id);
    await share(a, inv.id);
    expect(await rows(b, `SELECT 1 FROM document_shares`)).toHaveLength(0);
    expect(
      (await http.post(`/accounting/invoices/${inv.id}/share`).set(bearer(b.token)).send({}))
        .status,
    ).toBe(404);
    expect(
      (await http.delete(`/accounting/invoices/${inv.id}/share`).set(bearer(b.token)).expect(200))
        .body,
    ).toEqual({ revoked: 0 });
  });

  it('returns contact phone & email on invoice/receipt details and emails a receipt PDF attachment', async () => {
    const c = await company();
    const k = await customer(c, { email: 'pay@customer.ng', phone: '08035554444' });
    const inv = await invoice(c, k.id);

    const invDetail = await http
      .get(`/accounting/invoices/${inv.id}`)
      .set(bearer(c.token))
      .expect(200);
    expect(invDetail.body.contact.phone).toBe('08035554444');
    expect(invDetail.body.contact.email).toBe('pay@customer.ng');

    const rcpt = (
      await http
        .post('/accounting/receipts')
        .set(bearer(c.token))
        .send({
          contactId: k.id,
          receivedDate: TODAY,
          method: 'cash',
          amount: '50000',
          allocations: [{ invoiceId: inv.id, amount: '50000' }],
        })
        .expect(201)
    ).body;
    expect(rcpt.contact.phone).toBe('08035554444');

    const sentRes = await http
      .post(`/accounting/receipts/${rcpt.id}/send`)
      .set(bearer(c.token))
      .send({})
      .expect(200);
    expect(sentRes.body.sentTo).toBe('pay@customer.ng');
    const emailed = mail.last('notification', 'pay@customer.ng');
    expect(emailed?.subject).toContain(`Receipt ${rcpt.number}`);
    expect(emailed?.attachments?.[0]?.contentType).toBe('application/pdf');
  });
});

describe('waybill QR scan confirmation', () => {
  it('opens a dispatched waybill from its QR link, confirms delivery publicly, and rejects forged tokens', async () => {
    const c = await company();
    const k = await customer(c);
    const wb = (
      await http
        .post('/accounting/waybills')
        .set(bearer(c.token))
        .send({
          contactId: k.id,
          deliveryAddress: '14 Broad Street, Lagos',
          lines: [{ description: 'Cartons of flour', quantity: '8' }],
        })
        .expect(201)
    ).body;

    await http.post(`/accounting/waybills/${wb.id}/pack`).set(bearer(c.token)).send({}).expect(200);
    await http
      .post(`/accounting/waybills/${wb.id}/dispatch`)
      .set(bearer(c.token))
      .send({ driver: 'Bala Driver', vehicle: 'KNO-456-AB' })
      .expect(200);

    const docs = app.get(DocumentsService);
    const url = docs.waybillConfirmUrl(c.tenantId, wb.id);
    const token = url.split('/waybill/')[1]!;

    // the printed copy carries the link as a QR code, and spaces for each person to sign
    const onTheWay = await docs.waybillLayout(c.tenantId, wb.id);
    expect(onTheWay).toMatchObject({ qr: url, qrCaption: 'Scan to confirm' });
    expect(onTheWay.signatures).toEqual(['Inventory officer', 'Driver', 'Customer']);

    // Forged and tampered tokens are refused with 404
    await http.get('/public/waybills/not-a-valid-token').expect(404);
    await http.get(`/public/waybills/${token.slice(0, -1)}X`).expect(404);

    // Scanning the QR link shows the dispatched waybill without authentication
    const pub = (await http.get(`/public/waybills/${token}`).expect(200)).body;
    expect(pub).toMatchObject({
      company: 'Documents Co',
      status: 'dispatched',
      customer: k.name,
      driver: 'Bala Driver',
      vehicle: 'KNO-456-AB',
      receiver: null,
    });
    expect(pub.lines).toHaveLength(1);
    expect(pub.lines[0]).toMatchObject({ description: 'Cartons of flour', quantityMilli: '8000' });

    // Receiver confirms delivery on the scan page
    const confirmed = (
      await http
        .post(`/public/waybills/${token}/confirm`)
        .send({
          receiverName: 'Amina Receiver',
          receiverPhone: '08091112222',
          lines: [{ lineNo: 1, delivered: '8' }],
        })
        .expect(200)
    ).body;
    expect(confirmed.status).toBe('delivered');
    expect(confirmed.receiver?.name).toBe('Amina Receiver');
    expect(confirmed.lines[0].deliveredMilli).toBe('8000');

    // A second confirmation attempt on an already-delivered waybill is refused
    await http
      .post(`/public/waybills/${token}/confirm`)
      .send({
        receiverName: 'Duplicate Receiver',
        lines: [{ lineNo: 1, delivered: '8' }],
      })
      .expect(409);

    // once delivered, the copy keeps its QR code: scanning it shows what was delivered
    expect(await docs.waybillLayout(c.tenantId, wb.id)).toMatchObject({
      qr: url,
      qrCaption: 'Scan to check',
    });
  });
});
