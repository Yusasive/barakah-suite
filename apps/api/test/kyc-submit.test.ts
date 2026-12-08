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
  it('needs a reference number and, the first time, a document; then it is pending', async () => {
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

    // a first submission without a document is refused, and nothing is saved
    const noDoc = await submit({ referenceNo: 'RC-1489203' });
    expect(noDoc.status).toBe(422);
    expect(noDoc.body.code).toBe('KYC_DOCUMENT_REQUIRED');

    // a file that is not what it claims is refused before anything is saved
    const fake = { name: 'cac.pdf', dataBase64: Buffer.from('not a pdf').toString('base64') };
    expect((await submit({ referenceNo: 'RC-1489203', document: fake })).status).toBe(422);

    const pdf = {
      name: 'cac.pdf',
      dataBase64: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64'),
    };
    const ok = await submit({ referenceNo: 'RC-1489203', document: pdf });
    expect(ok.status, JSON.stringify(ok.body)).toBeLessThan(300);
    const item = (ok.body.items as Array<{ id: string; criterion: string; status: string }>).find(
      (x) => x.criterion === 'cac_registration',
    );
    expect(item?.status).toBe('pending');
    const files = await ctx.http
      .get(`/attachments/kyc/${item!.id}`)
      .set({ Authorization: `Bearer ${token}` })
      .expect(200);
    expect(JSON.stringify(files.body)).toContain('cac.pdf');

    // an update may rely on the document already uploaded
    expect((await submit({ referenceNo: 'RC-1489204' })).status).toBeLessThan(300);
  });
});
