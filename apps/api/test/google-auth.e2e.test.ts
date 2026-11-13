import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { EmailSender, MemoryEmailSender } from '../src/auth/email-sender.js';
import { GoogleService, type GoogleProfile } from '../src/auth/google.service.js';
import { base32Decode, totp } from '../src/auth/totp.js';
import { DomainError } from '../src/common/domain-error.js';
import { DbService } from '../src/db/db.service.js';
import { testEnv } from './helpers.js';

/** Stands in for Google: whoever the test says just signed in. The real class is the only thing that talks to Google. */
class FakeGoogle extends GoogleService {
  next: GoogleProfile | DomainError = { sub: 'x', email: 'x@example.ng', name: 'X' };
  override get enabled() {
    return true;
  }
  override async profileFromCode(): Promise<GoogleProfile> {
    if (this.next instanceof DomainError) throw this.next;
    return this.next;
  }
}

const PASSWORD = 'Harmattan-wind-2026';
const WEB = 'http://localhost:3001';
const mail = new MemoryEmailSender();
const google = new FakeGoogle({
  GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'test-client-secret',
  API_BASE_URL: 'http://localhost:3000',
} as never);

let app: INestApplication;
let http: ReturnType<typeof request>;
let db: DbService;
let n = 0;
const fresh = () => `g${Date.now()}${++n}@example.ng`;

beforeAll(async () => {
  Object.assign(process.env, testEnv());
  const mod = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(EmailSender)
    .useValue(mail)
    .overrideProvider(GoogleService)
    .useValue(google)
    .compile();
  app = mod.createNestApplication();
  await app.init();
  http = request(app.getHttpServer());
  db = app.get(DbService);
});
afterAll(async () => {
  await app.close();
});

const cookieOf = (res: request.Response, name: string) =>
  (res.headers['set-cookie'] as unknown as string[] | undefined)
    ?.find((c) => c.startsWith(`${name}=`))
    ?.split(';')[0];

/** Walks the real start and callback routes, as a browser would after Google says yes. */
async function signInAs(profile: GoogleProfile | DomainError, next = '/dashboard') {
  google.next = profile;
  const start = await http.get('/auth/google/start').query({ next }).expect(302);
  const state = new URL(start.headers.location as string).searchParams.get('state')!;
  return http
    .get('/auth/google/callback')
    .query({ code: 'any', state })
    .set('cookie', cookieOf(start, 'google_oauth')!);
}
const where = (res: request.Response) => new URL(res.headers.location as string);
const fragment = (res: request.Response) => new URLSearchParams(where(res).hash.slice(1));
const profile = (email = fresh(), over: Partial<GoogleProfile> = {}): GoogleProfile => ({
  sub: `sub-${randomUUID()}`,
  email,
  name: 'Amina Yusuf',
  ...over,
});
const business = (ticket: string, over: object = {}) => ({
  ticket,
  businessName: 'Al-Amin Stores',
  ownerName: 'Amina Yusuf',
  phone: '+234 803 000 0000',
  ...over,
});
const register = async (email: string, verified: boolean) => {
  await http
    .post('/auth/register')
    .send({
      businessName: 'Old Stores',
      ownerName: 'Old Owner',
      email,
      phone: '+234 803 000 0000',
      password: PASSWORD,
    })
    .expect(201);
  if (verified)
    await http
      .post('/auth/verify-email')
      .send({ token: mail.last('verify_email', email)!.token })
      .expect(204);
};
const userRow = (email: string) =>
  db.forSignIn(
    email,
    async (tx) =>
      (await tx.query('SELECT * FROM users WHERE lower(email)=lower($1)', [email])).rows[0],
  );

describe('Google sign-in: starting', () => {
  it('says whether Google is on', async () => {
    expect((await http.get('/auth/providers').expect(200)).body).toEqual({ google: true });
  });

  it('sends the browser to Google with a state, a nonce and a PKCE challenge, and keeps the secrets in an HttpOnly cookie', async () => {
    const res = await http.get('/auth/google/start').expect(302);
    const u = new URL(res.headers.location as string);
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('code_challenge')).toBeTruthy();
    expect(u.searchParams.get('state')).toBeTruthy();
    expect(u.searchParams.get('nonce')).toBeTruthy();
    expect(u.searchParams.get('scope')).toBe('openid email profile');
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('google_oauth='),
    )!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    // the verifier never leaves our side
    expect(res.headers.location).not.toContain(
      JSON.parse(Buffer.from(cookie.split('=')[1]!.split('.')[1]!, 'base64url').toString())
        .verifier,
    );
  });
});

describe('Google sign-in: coming back', () => {
  it('says WHICH step failed, so a phone that fails can be told apart from a computer that works', async () => {
    // the browser did not bring the sign-in cookie back (another browser or app finished the sign-in, or cookies are blocked)
    const noCookie = await http.get('/auth/google/callback').query({ code: 'c', state: 's' });
    expect(where(noCookie).hash).toBe('#google_error=GOOGLE_NO_COOKIE');

    // a cookie that is not ours, or has expired
    const junk = await http
      .get('/auth/google/callback')
      .query({ code: 'c', state: 's' })
      .set('cookie', 'google_oauth=not-a-real-token');
    expect(where(junk).hash).toBe('#google_error=GOOGLE_EXPIRED');

    // the cookie is fine but this is not the sign-in it belongs to
    const start = await http.get('/auth/google/start').expect(302);
    const wrong = await http
      .get('/auth/google/callback')
      .query({ code: 'c', state: 'not-the-state' })
      .set('cookie', cookieOf(start, 'google_oauth')!);
    expect(where(wrong).hash).toBe('#google_error=GOOGLE_STATE');
    expect(cookieOf(wrong, 'refresh_token')).toBeUndefined();

    // Google answered with nothing to use
    const empty = await http
      .get('/auth/google/callback')
      .set('cookie', cookieOf(start, 'google_oauth')!);
    expect(where(empty).hash).toBe('#google_error=GOOGLE_FAILED');

    // Google itself refused the code (used twice, or the redirect address is not the registered one)
    const refused = await signInAs(
      new DomainError('GOOGLE_FAILED', 502, 'Google did not accept the sign-in'),
    );
    expect(where(refused).hash).toBe('#google_error=GOOGLE_EXCHANGE');

    const denied = await http.get('/auth/google/callback').query({ error: 'access_denied' });
    expect(where(denied).hash).toBe('#google_error=GOOGLE_CANCELLED');
  });

  it('never redirects anywhere but our own site, whatever "next" says', async () => {
    const p = profile();
    const sent = await signInAs(p, '//evil.example/steal');
    expect(sent.headers.location).toMatch(new RegExp(`^${WEB}/signup/google`));
    expect(decodeURIComponent(where(sent).search)).not.toContain('evil');
  });

  it('shows a Google error the app can explain when the e-mail is not verified', async () => {
    const r = await signInAs(
      new DomainError(
        'GOOGLE_EMAIL_UNVERIFIED',
        403,
        'Google has not verified this e-mail address',
      ),
    );
    expect(where(r).hash).toBe('#google_error=GOOGLE_EMAIL_UNVERIFIED');
  });
});

describe('Google sign-in: a new person', () => {
  it('is asked to name their business, then gets an account with no password and a signed-in session', async () => {
    const p = profile();
    const r = await signInAs(p, '/accounting/invoices');
    expect(where(r).pathname).toBe('/signup/google');
    expect(cookieOf(r, 'refresh_token')).toBeUndefined(); // nothing is created until they confirm
    expect(await userRow(p.email)).toBeUndefined();
    const f = fragment(r);
    expect(f.get('email')).toBe(p.email);
    const ticket = f.get('ticket')!;

    const done = await http.post('/auth/google/complete').send(business(ticket)).expect(200);
    expect(done.body.accessToken).toBeTruthy();
    expect(done.body.tenant.name).toBe('Al-Amin Stores');
    expect(done.body.tenant.role).toBe('owner');
    expect(cookieOf(done, 'refresh_token')).toBeTruthy();

    const u = await userRow(p.email);
    expect(u.password_hash).toBeNull();
    expect(u.email_verified_at).not.toBeNull();
    // there is no password to guess
    await http.post('/auth/login').send({ email: p.email, password: PASSWORD }).expect(401);
  });

  it('does not make a second company when the form is sent twice', async () => {
    const p = profile();
    const ticket = fragment(await signInAs(p)).get('ticket')!;
    const a = await http.post('/auth/google/complete').send(business(ticket)).expect(200);
    const b = await http.post('/auth/google/complete').send(business(ticket)).expect(200);
    expect(b.body.tenant.id).toBe(a.body.tenant.id);
    const u = await userRow(p.email);
    const members = await db.forUser(u.id, (tx) => tx.query('SELECT 1 FROM tenant_users'));
    expect(members.rowCount).toBe(1);
  });

  it('refuses a forged or altered ticket, and one with bad business details', async () => {
    const ticket = fragment(await signInAs(profile())).get('ticket')!;
    await http
      .post('/auth/google/complete')
      .send(business(ticket.slice(0, -4) + 'AAAA'))
      .expect(401);
    await http
      .post('/auth/google/complete')
      .send(business('x'.repeat(40)))
      .expect(401);
    await http
      .post('/auth/google/complete')
      .send(business(ticket, { phone: 'abc' }))
      .expect(422);
  });
});

describe('Google sign-in: an existing person', () => {
  it('signs in a confirmed account without a password, links Google, and leaves the password working', async () => {
    const email = fresh();
    await register(email, true);
    const p = profile(email);
    const r = await signInAs(p, '/accounting/invoices');
    expect(where(r).pathname).toBe('/login');
    expect(where(r).searchParams.get('google')).toBe('ok');
    expect(where(r).searchParams.get('next')).toBe('/accounting/invoices');
    expect(cookieOf(r, 'refresh_token')).toBeTruthy();
    const linked = await db.forUser((await userRow(email)).id, (tx) =>
      tx.query('SELECT subject FROM user_identities'),
    );
    expect(linked.rows[0].subject).toBe(p.sub);
    await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    // and the next time round it is the same Google account
    expect(cookieOf(await signInAs(p), 'refresh_token')).toBeTruthy();
  });

  it('on an account never confirmed by e-mail, links Google but removes the password, so whoever registered it cannot get in', async () => {
    const email = fresh();
    await register(email, false); // someone registered this address; they may not own it
    await http.post('/auth/login').send({ email, password: PASSWORD }).expect(403); // not confirmed yet
    const r = await signInAs(profile(email));
    expect(cookieOf(r, 'refresh_token')).toBeTruthy();
    const u = await userRow(email);
    expect(u.email_verified_at).not.toBeNull();
    expect(u.password_hash).toBeNull();
    await http.post('/auth/login').send({ email, password: PASSWORD }).expect(401);
  });

  it('refuses a different Google account for an address already linked to one', async () => {
    const email = fresh();
    await register(email, true);
    await signInAs(profile(email));
    const r = await signInAs(profile(email)); // same address, a different Google account id
    expect(where(r).hash).toBe('#google_error=GOOGLE_MISMATCH');
    expect(cookieOf(r, 'refresh_token')).toBeUndefined();
  });

  it('refuses a disabled account', async () => {
    const email = fresh();
    await register(email, true);
    const u = await userRow(email);
    await db.forUser(u.id, (tx) =>
      tx.query(`UPDATE users SET status='disabled' WHERE id=$1`, [u.id]),
    );
    const r = await signInAs(profile(email));
    expect(where(r).hash).toBe('#google_error=ACCOUNT_DISABLED');
    expect(cookieOf(r, 'refresh_token')).toBeUndefined();
  });

  it('still asks for the two-factor code, and gives a session only once it is right', async () => {
    const email = fresh();
    await register(email, true);
    const l = await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    const auth = { authorization: `Bearer ${l.body.accessToken}` };
    const setup = await http.post('/me/2fa/enable').set(auth).expect(200);
    const code = () => totp(base32Decode(setup.body.secret), Date.now() / 1000);
    await http.post('/me/2fa/confirm').set(auth).send({ code: code() }).expect(200);

    const r = await signInAs(profile(email));
    expect(cookieOf(r, 'refresh_token')).toBeUndefined(); // no session yet
    const mfaToken = fragment(r).get('google_mfa')!;
    expect(where(r).search).not.toContain(mfaToken); // and the token is not in anything a server logs
    await http.post('/auth/2fa/verify').send({ mfaToken, code: '000000' }).expect(401);
  });
});

describe('Google sign-in: joining a team by invitation', () => {
  /** A company owner who invites the given address, and that invitation's token. */
  async function invited(email: string) {
    const owner = fresh();
    await register(owner, true);
    const l = await http.post('/auth/login').send({ email: owner, password: PASSWORD }).expect(200);
    const auth = { authorization: `Bearer ${l.body.accessToken}` };
    const roles = await http.get('/org/roles').set(auth).expect(200);
    const roleId = roles.body.roles.find((r: { key: string }) => r.key === 'accountant').id;
    await http.post('/org/invitations').set(auth).send({ email, roleId }).expect(201);
    return { token: mail.last('invitation', email)!.token, tenantId: l.body.tenant.id as string };
  }
  /** Someone whose account came from Google, so has no password. */
  async function googleOnly(p: GoogleProfile) {
    const ticket = fragment(await signInAs(p)).get('ticket')!;
    const done = await http.post('/auth/google/complete').send(business(ticket)).expect(200);
    return { auth: { authorization: `Bearer ${done.body.accessToken}` } };
  }

  it('lets a Google-only person accept as themselves, with no password', async () => {
    const p = profile();
    const { token, tenantId } = await invited(p.email);
    const me = await googleOnly(p);
    // the public, password route cannot work for them: they have none
    await http.post('/org/invitations/accept').send({ token, password: PASSWORD }).expect(401);

    const r = await http
      .post('/org/invitations/accept-as-me')
      .set(me.auth)
      .send({ token })
      .expect(200);
    expect(r.body.tenantId).toBe(tenantId);
    const tenants = await http.get('/me/tenants').set(me.auth).expect(200);
    expect(tenants.body.tenants.map((t: { id: string }) => t.id)).toContain(tenantId);
    // the link works once
    await http.post('/org/invitations/accept-as-me').set(me.auth).send({ token }).expect(400);
  });

  it('refuses when the signed-in account is not the one invited, and when nobody is signed in', async () => {
    const invitee = fresh();
    const { token, tenantId } = await invited(invitee);
    const other = await googleOnly(profile());
    const r = await http
      .post('/org/invitations/accept-as-me')
      .set(other.auth)
      .send({ token })
      .expect(403);
    expect(r.body.code).toBe('INVITATION_WRONG_ACCOUNT');
    const tenants = await http.get('/me/tenants').set(other.auth).expect(200);
    expect(tenants.body.tenants.map((t: { id: string }) => t.id)).not.toContain(tenantId);
    await http.post('/org/invitations/accept-as-me').send({ token }).expect(401);
  });
});

describe('Google sign-in: turning two-factor off', () => {
  const enable = async (auth: Record<string, string>) => {
    const setup = await http.post('/me/2fa/enable').set(auth).expect(200);
    const secret = base32Decode(setup.body.secret);
    await http
      .post('/me/2fa/confirm')
      .set(auth)
      .send({ code: totp(secret, Date.now() / 1000) })
      .expect(200);
    return () => totp(secret, Date.now() / 1000 + 30); // the next step: the confirming code's step is already spent
  };

  it('needs only the authenticator code for someone with no password', async () => {
    const p = profile();
    const ticket = fragment(await signInAs(p)).get('ticket')!;
    const done = await http.post('/auth/google/complete').send(business(ticket)).expect(200);
    const auth = { authorization: `Bearer ${done.body.accessToken}` };
    expect((await http.get('/me').set(auth).expect(200)).body.localLogin).toBe(false);
    const code = await enable(auth);
    await http.post('/me/2fa/disable').set(auth).send({ code: '000000' }).expect(401); // a wrong code still fails
    await http.post('/me/2fa/disable').set(auth).send({ code: code() }).expect(204);
    expect((await http.get('/me').set(auth).expect(200)).body.twoFactorEnabled).toBe(false);
  });

  it('still needs the password for someone who has one, so leaving it out cannot skip it', async () => {
    const email = fresh();
    await register(email, true);
    const l = await http.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    const auth = { authorization: `Bearer ${l.body.accessToken}` };
    expect((await http.get('/me').set(auth).expect(200)).body.localLogin).toBe(true);
    const code = await enable(auth);
    await http.post('/me/2fa/disable').set(auth).send({ code: code() }).expect(401);
    await http
      .post('/me/2fa/disable')
      .set(auth)
      .send({ code: code(), password: 'wrong-pass-1' })
      .expect(401);
  });
});
