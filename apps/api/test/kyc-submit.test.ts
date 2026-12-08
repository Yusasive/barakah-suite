import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootPlatform, PASSWORD } from './platform-helpers.js';

let ctx: Awaited<ReturnType<typeof bootPlatform>>;

beforeAll(async () => {
  ctx = await bootPlatform();
});

afterAll(async () => {
  await ctx.close();
});

describe('submitting a KYC check', () => {
  it('needs a reference number, and is pending once one is given', async () => {
    const b = await ctx.business('KYC Submit Ltd', { confirm: true });
    const token = (
      await ctx.http.post('/auth/login').send({ email: b.email, password: PASSWORD }).expect(200)
    ).body.accessToken as string;
    const submit = (body: object) =>
      ctx.http
        .post('/amanah/kyc/cac_registration')
        .set({ Authorization: `Bearer ${token}` })
        .send(body);

    for (const body of [
      {},
      { referenceNo: '' },
      { referenceNo: '   ' },
      { evidenceNote: 'only notes' },
    ]) {
      const res = await submit(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }

    const ok = await submit({ referenceNo: 'RC-1489203' });
    expect(ok.status).toBeLessThan(300);
    const item = (ok.body.items as Array<{ criterion: string; status: string }>).find(
      (x) => x.criterion === 'cac_registration',
    );
    expect(item?.status).toBe('pending');
  });
});
