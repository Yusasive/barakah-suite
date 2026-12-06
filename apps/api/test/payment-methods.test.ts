import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

// Settings gap: a business's own payment methods, each working like one built-in kind.
let P: Platform;
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
});

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const TODAY = new Date().toISOString().slice(0, 10);
interface Method {
  id: string;
  name: string;
  kind: string;
  isActive: boolean;
  isDefault: boolean;
  timesUsed: number;
}

async function owner() {
  const biz = await P.business(`Methods Co ${Date.now()}`, { confirm: true });
  const r = await P.http
    .post('/auth/login')
    .send({ email: biz.email, password: PASSWORD })
    .expect(200);
  return { biz, token: r.body.accessToken as string };
}
const list = async (t: string, all = false) =>
  (
    await P.http
      .get(`/accounting/payment-methods${all ? '?all=true' : ''}`)
      .set(auth(t))
      .expect(200)
  ).body.methods as Method[];

describe('payment methods', () => {
  it('starts every business with the usual methods, bank transfer first and default', async () => {
    const { token } = await owner();
    const m = await list(token);
    expect(m.map((x) => x.name)).toEqual([
      'Bank transfer',
      'Cash',
      'POS',
      'Card',
      'Mobile money',
      'Cheque',
    ]);
    expect(m[0]).toMatchObject({ isDefault: true, kind: 'bank_transfer' });
    // asking again does not add them twice
    expect(await list(token)).toHaveLength(6);
  });

  it('records a payment with the business’s own method, posted as the kind it works like', async () => {
    const { token } = await owner();
    const opay = (
      await P.http
        .post('/accounting/payment-methods')
        .set(auth(token))
        .send({ name: 'OPay', kind: 'mobile_money', description: 'OPay business wallet' })
        .expect(201)
    ).body as Method;
    await P.http
      .post('/accounting/payment-methods')
      .set(auth(token))
      .send({ name: 'opay', kind: 'cash' })
      .expect(409);

    const contact = (
      await P.http
        .post('/accounting/contacts')
        .set(auth(token))
        .send({ name: 'Wallet Buyer' })
        .expect(201)
    ).body;
    // the kind sent is replaced by the method's own kind
    const receipt = (
      await P.http
        .post('/accounting/receipts')
        .set(auth(token))
        .send({
          contactId: contact.id,
          receivedDate: TODAY,
          method: 'cash',
          paymentMethodId: opay.id,
          amount: '250000',
        })
        .expect(201)
    ).body;
    expect(receipt).toMatchObject({ method: 'mobile_money', methodName: 'OPay' });
    const listed = await P.http.get('/accounting/receipts').set(auth(token)).expect(200);
    expect(listed.body.receipts[0]).toMatchObject({ methodName: 'OPay' });

    // used: it can be switched off but not deleted, and then it cannot be chosen
    expect((await list(token)).find((x) => x.id === opay.id)?.timesUsed).toBe(1);
    const del = await P.http
      .delete(`/accounting/payment-methods/${opay.id}`)
      .set(auth(token))
      .expect(409);
    expect(del.body.code).toBe('METHOD_IN_USE');
    await P.http
      .patch(`/accounting/payment-methods/${opay.id}`)
      .set(auth(token))
      .send({ isActive: false })
      .expect(200);
    expect((await list(token)).some((x) => x.id === opay.id)).toBe(false);
    expect((await list(token, true)).some((x) => x.id === opay.id)).toBe(true);
    const refused = await P.http
      .post('/accounting/receipts')
      .set(auth(token))
      .send({
        contactId: contact.id,
        receivedDate: TODAY,
        method: 'cash',
        paymentMethodId: opay.id,
        amount: '1000',
      })
      .expect(422);
    expect(refused.body.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
  });

  it('keeps exactly one default, which cannot be switched off or deleted', async () => {
    const { token } = await owner();
    const m = await list(token);
    const bank = m.find((x) => x.isDefault)!;
    const cash = m.find((x) => x.name === 'Cash')!;
    const off = await P.http
      .patch(`/accounting/payment-methods/${bank.id}`)
      .set(auth(token))
      .send({ isActive: false })
      .expect(409);
    expect(off.body.code).toBe('DEFAULT_METHOD');
    await P.http
      .post(`/accounting/payment-methods/${cash.id}/default`)
      .set(auth(token))
      .expect(200);
    const after = await list(token);
    expect(after.filter((x) => x.isDefault).map((x) => x.name)).toEqual(['Cash']);
    // an unused method can be deleted
    await P.http.delete(`/accounting/payment-methods/${bank.id}`).set(auth(token)).expect(204);
    expect((await list(token, true)).some((x) => x.id === bank.id)).toBe(false);
  });

  it('every member can read the list; only settings managers change it', async () => {
    const { token } = await owner();
    const roles = await P.http.get('/org/roles').set(auth(token)).expect(200);
    const roleId = roles.body.roles.find((r: { key: string }) => r.key === 'accountant').id;
    const email = `pm.${Date.now()}@dir.test`;
    await P.http.post('/org/invitations').set(auth(token)).send({ email, roleId }).expect(201);
    await P.http
      .post('/org/invitations/accept')
      .send({
        token: P.mail.last('invitation', email)!.token,
        name: 'Ada Accounts',
        password: PASSWORD,
      })
      .expect(201);
    const acc = (await P.http.post('/auth/login').send({ email, password: PASSWORD }).expect(200))
      .body.accessToken as string;
    expect((await list(acc)).length).toBeGreaterThan(0);
    await P.http
      .post('/accounting/payment-methods')
      .set(auth(acc))
      .send({ name: 'Moniepoint', kind: 'pos' })
      .expect(403);
  });
});
