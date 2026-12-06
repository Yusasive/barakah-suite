import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrivacyService } from '../src/privacy/privacy.service.js';
import { migratorPool } from './helpers.js';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

// SEC-10: data rights under Nigeria's data protection law.
let P: Platform;
const admin = migratorPool();
beforeAll(async () => {
  P = await bootPlatform();
});
afterAll(async () => {
  await P.close();
  await admin.end();
});

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = (email: string) => P.http.post('/auth/login').send({ email, password: PASSWORD });
async function ownerAndColleague(name: string) {
  const biz = await P.business(`${name} ${Date.now()}`, { confirm: true });
  const owner = (await login(biz.email).expect(200)).body.accessToken as string;
  const roles = await P.http.get('/org/roles').set(auth(owner)).expect(200);
  const roleId = roles.body.roles.find((r: { key: string }) => r.key === 'accountant').id;
  const email = `member.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@dir.test`;
  await P.http.post('/org/invitations').set(auth(owner)).send({ email, roleId }).expect(201);
  await P.http
    .post('/org/invitations/accept')
    .send({
      token: P.mail.last('invitation', email)!.token,
      name: 'Musa Member',
      password: PASSWORD,
    })
    .expect(201);
  const colleague = (await login(email).expect(200)).body.accessToken as string;
  return { biz, owner, email, colleague };
}

describe('a copy of your personal data [SEC-10]', () => {
  it('holds the profile, memberships and sign-ins, and never a secret', async () => {
    const { email, colleague } = await ownerAndColleague('Personal Co');
    const r = await P.http.get('/me/export').set(auth(colleague)).expect(200);
    expect(r.headers['content-disposition']).toContain('attachment');
    expect(r.body.profile.email).toBe(email);
    expect(r.body.memberships).toHaveLength(1);
    expect(r.body.signIns.length).toBeGreaterThan(0);
    const text = JSON.stringify(r.body);
    expect(text).not.toMatch(/password_hash|totp_secret|recovery_codes|token_hash/);
  });
});

describe('a full export of the business [SEC-10]', () => {
  it('only an owner gets it, it holds only this business, and it leaves secrets out', async () => {
    const a = await ownerAndColleague('Export Alpha');
    const b = await P.business(`Export Beta ${Date.now()}`, { confirm: true });
    await P.http.get('/org/export').set(auth(a.colleague)).expect(403);

    const r = await P.http
      .get('/org/export')
      .set(auth(a.owner))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(r.headers['content-type']).toContain('application/zip');
    const zip = await JSZip.loadAsync(r.body as Buffer);
    const names = Object.keys(zip.files);
    expect(names).toContain('README.txt');
    expect(names).toContain('company.csv');
    let all = '';
    for (const n of names) all += await zip.file(n)!.async('string');
    expect(all).toContain(a.biz.name);
    expect(all).not.toContain(b.name); // row-level security keeps other businesses out
    expect(all).not.toMatch(/token_hash|password_hash|_enc[,\r]/);
  });
});

describe('deleting your account [SEC-10]', () => {
  it('an owner must hand over or close the business first', async () => {
    const { owner } = await ownerAndColleague('Owner Stays');
    const r = await P.http
      .post('/me/deletion')
      .set(auth(owner))
      .send({ confirm: 'DELETE', password: PASSWORD })
      .expect(409);
    expect(r.body.code).toBe('OWNS_A_BUSINESS');
  });

  it('waits 14 days, can be cancelled, then removes who the person was but keeps the records', async () => {
    const { email, colleague, owner } = await ownerAndColleague('Leaver Co');
    await P.http
      .post('/me/deletion')
      .set(auth(colleague))
      .send({ confirm: 'DELETE', password: 'wrong' })
      .expect(401);
    const req = await P.http
      .post('/me/deletion')
      .set(auth(colleague))
      .send({ confirm: 'DELETE', password: PASSWORD })
      .expect(200);
    const due = new Date(req.body.deletionDueAt).getTime();
    expect(due - Date.now()).toBeGreaterThan(13 * 86_400_000);

    // they can come back and change their mind
    const back = (await login(email).expect(200)).body.accessToken as string;
    expect((await P.http.get('/me').set(auth(back)).expect(200)).body.deletionDueAt).toBeTruthy();
    await P.http.delete('/me/deletion').set(auth(back)).expect(204);
    expect((await P.http.get('/me').set(auth(back)).expect(200)).body.deletionDueAt).toBeNull();

    // asked again, and this time the 14 days pass
    await P.http
      .post('/me/deletion')
      .set(auth(back))
      .send({ confirm: 'DELETE', password: PASSWORD })
      .expect(200);
    await admin.query(
      `UPDATE users SET deletion_due_at = now() - interval '1 minute' WHERE lower(email) = lower($1)`,
      [email],
    );
    const out = await P.app.get(PrivacyService).anonymiseDue();
    expect(out.anonymised).toBeGreaterThanOrEqual(1);

    await login(email).expect(401);
    const left = (
      await admin.query(
        `SELECT name, email, phone, deleted_at FROM users WHERE name = 'Deleted user' AND email LIKE 'deleted+%' ORDER BY deleted_at DESC LIMIT 1`,
      )
    ).rows[0];
    expect(left.deleted_at).toBeTruthy();
    expect(left.phone).toBeNull();
    // the business keeps its records, and sees that the member left
    const team = await P.http.get('/org/users').set(auth(owner)).expect(200);
    expect(JSON.stringify(team.body)).not.toContain(email);
  });
});
