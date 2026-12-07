import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { base32Decode, totp } from '../src/auth/totp.js';
import { bootPlatform, PASSWORD, type Platform } from './platform-helpers.js';

const ADMIN_ORIGIN = 'http://localhost:3003';
let P: Platform;
let su: { token: string; s: { id: string } };
beforeAll(async () => {
  P = await bootPlatform();
  su = await P.staff('super_admin', 'Bea Boss');
});
afterAll(async () => {
  await P.close();
});

const now = () => Math.floor(Date.now() / 1000);
/** The link's token, read from the invitation e-mail. */
const tokenIn = (email: string) => {
  const text = P.mail.last('notification', email)!.text!;
  const m = /\/accept-invite#([A-Za-z0-9_-]+)/.exec(text);
  if (!m) throw new Error('no invitation link in the e-mail');
  return m[1]!;
};

describe('a staff member joins by invitation', () => {
  it('chooses their own password, scans the authenticator QR, confirms a code and is signed in', async () => {
    const email = `invitee.${P.stamp}@barakah.test`;
    const created = (
      await P.post(su.token, '/admin/staff', {
        email,
        name: 'Ivy Invitee',
        role: 'support',
      }).expect(201)
    ).body;
    expect(created).toMatchObject({ status: 'invited', inviteSent: true });
    expect(created).not.toHaveProperty('password');
    expect(created).not.toHaveProperty('secret');
    expect(created).not.toHaveProperty('inviteUrl');

    // until they finish, the account cannot sign in at all
    expect(
      (await P.http.post('/admin/auth/login').send({ email, password: PASSWORD })).status,
    ).toBe(401);

    const token = tokenIn(email);
    expect((await P.http.post('/admin/auth/invite').send({ token }).expect(200)).body).toEqual({
      email,
      name: 'Ivy Invitee',
      role: 'support',
    });

    // a weak password is refused in words
    const weak = await P.http
      .post('/admin/auth/invite/password')
      .send({ token, password: 'short' });
    expect(weak.status).toBe(422);
    expect(weak.body.message).toMatch(/at least 10 characters/);

    const setup = (
      await P.http
        .post('/admin/auth/invite/password')
        .send({ token, password: PASSWORD })
        .expect(200)
    ).body;
    expect(setup.otpauthUrl).toMatch(/^otpauth:\/\/totp\/Barakah%20Suite%20Admin:/);
    const secret = base32Decode(setup.secret);

    // a wrong code does not finish set-up
    expect(
      (
        await P.http
          .post('/admin/auth/invite/confirm')
          .set('Origin', ADMIN_ORIGIN)
          .send({ token, code: '000000' })
      ).status,
    ).toBe(401);

    const done = await P.http
      .post('/admin/auth/invite/confirm')
      .set('Origin', ADMIN_ORIGIN)
      .send({ token, code: totp(secret, now()) })
      .expect(200);
    expect(done.body.staff).toMatchObject({ email, role: 'support' });
    expect(done.body.accessToken).toBeTruthy();
    expect(String(done.headers['set-cookie'])).toContain('platform_refresh=');

    // the link is spent; the new password and authenticator are what sign them in from now on
    expect((await P.http.post('/admin/auth/invite').send({ token })).status).toBe(410);
    const l = await P.http
      .post('/admin/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    expect(l.body.mfaToken).toBeTruthy();
    const audit = await P.pool.query(
      `SELECT action FROM platform_audit WHERE entity_id = $1 ORDER BY at`,
      [created.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['staff.invited', 'staff.invitation_accepted']);
  });

  it('a resent link replaces the old one; an invited account cannot be switched on by hand', async () => {
    const email = `resend.${P.stamp}@barakah.test`;
    const { id } = (
      await P.post(su.token, '/admin/staff', { email, name: 'Ray Resend', role: 'finance' }).expect(
        201,
      )
    ).body;
    const first = tokenIn(email);
    await P.post(su.token, `/admin/staff/${id}/resend-invite`).expect(200);
    const second = tokenIn(email);
    expect(second).not.toBe(first);
    expect((await P.http.post('/admin/auth/invite').send({ token: first })).status).toBe(410);
    expect((await P.http.post('/admin/auth/invite').send({ token: second })).status).toBe(200);

    const on = await P.http
      .patch(`/admin/staff/${id}`)
      .set({ Authorization: `Bearer ${su.token}` })
      .send({ status: 'active' });
    expect(on.status).toBe(409);
    expect(on.body.code).toBe('INVITE_PENDING');

    // switching the account off ends the link too
    await P.http
      .patch(`/admin/staff/${id}`)
      .set({ Authorization: `Bearer ${su.token}` })
      .send({ status: 'disabled' })
      .expect(200);
    expect((await P.http.post('/admin/auth/invite').send({ token: second })).status).toBe(410);
  });

  it('resending to someone already set up resets their sign-in: old password out, signed out, new link', async () => {
    const old = await P.staff('support', 'Olu Older');
    await P.post(su.token, `/admin/staff/${old.s.id}/resend-invite`).expect(200);
    expect(P.mail.last('notification', old.s.email)!.subject).toBe(
      'Set up your Barakah Suite admin sign-in again',
    );
    // the old password no longer works, and the session they had is over
    expect(
      (
        await P.http
          .post('/admin/auth/login')
          .send({ email: old.s.email, password: old.s.password })
      ).status,
    ).toBe(401);
    expect((await P.get(old.token, '/admin/me')).status).toBe(401);
    // the new link takes them through set-up like any invitation
    const token = tokenIn(old.s.email);
    expect((await P.http.post('/admin/auth/invite').send({ token }).expect(200)).body.email).toBe(
      old.s.email,
    );
    const audit = await P.pool.query(
      `SELECT action FROM platform_audit WHERE entity_id = $1 AND action = 'staff.signin_reset'`,
      [old.s.id],
    );
    expect(audit.rowCount).toBe(1);
  });

  it('refuses an expired link and a staff member who already accepted', async () => {
    const email = `late.${P.stamp}@barakah.test`;
    const { id } = (
      await P.post(su.token, '/admin/staff', { email, name: 'Lee Late', role: 'support' }).expect(
        201,
      )
    ).body;
    const token = tokenIn(email);
    await P.pool.query(
      `UPDATE platform_users SET invite_expires_at = now() - interval '1 minute' WHERE id = $1`,
      [id],
    );
    expect((await P.http.post('/admin/auth/invite').send({ token })).status).toBe(410);
    expect((await P.post(su.token, `/admin/staff/${su.s.id}/resend-invite`)).status).toBe(409);
  });
});
