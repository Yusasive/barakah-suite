import { describe, expect, it } from 'vitest';
import {
  parseSender,
  ResendEmailSender,
  SesEmailSender,
  ZeptoMailEmailSender,
} from '../src/auth/email-sender.js';
import { loadEnv } from '../src/config/env.js';
import { bootstrap, ROLES } from '../src/db/bootstrap.js';
import { testEnv } from './helpers.js';

describe('e-mail through SES', () => {
  it('sends plain text from the verified sender and returns the message id', async () => {
    const seen: unknown[] = [];
    const sender = new SesEmailSender(
      { send: async (c) => (seen.push(c.input), { MessageId: 'ses-123' }) },
      'Barakah Suite <no-reply@example.ng>',
      (input) => ({ input }),
    );
    const out = await sender.send({
      to: 'a@example.ng',
      subject: 'Hello',
      text: 'Body',
      kind: 'notification',
      token: '',
    });
    expect(out).toEqual({ messageId: 'ses-123' });
    expect(seen[0]).toEqual({
      FromEmailAddress: 'Barakah Suite <no-reply@example.ng>',
      Destination: { ToAddresses: ['a@example.ng'] },
      Content: {
        Simple: {
          Subject: { Data: 'Hello', Charset: 'UTF-8' },
          Body: {
            Text: { Data: 'Body', Charset: 'UTF-8' },
            // the same message as a branded page, for mail programs that show one
            Html: { Data: expect.stringMatching(/^<!doctype html>.*Body/s), Charset: 'UTF-8' },
          },
        },
      },
    });
  });
  it('lets a refusal from SES reach the caller, who records the failure', async () => {
    const sender = new SesEmailSender(
      { send: async () => Promise.reject(new Error('MessageRejected')) },
      'x@example.ng',
      (i) => ({ input: i }),
    );
    await expect(
      sender.send({ to: 'a@example.ng', subject: 's', text: 't', kind: 'notification', token: '' }),
    ).rejects.toThrow('MessageRejected');
  });
});

describe('e-mail through Resend', () => {
  const msg = {
    to: 'a@example.ng',
    subject: 'Hello',
    text: 'A link',
    kind: 'notification' as const,
    token: 'secret-token',
  };
  it('posts plain text to the HTTPS API with the key, and returns the message id', async () => {
    const seen: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> =
      [];
    const sender = new ResendEmailSender(
      're_testkey123',
      'Barakah <no-reply@example.ng>',
      async (url, init) => (
        seen.push({ url, init }),
        { ok: true, status: 200, json: async () => ({ id: 'rs-1' }) }
      ),
    );
    expect(await sender.send(msg)).toEqual({ messageId: 'rs-1' });
    expect(seen[0]!.url).toBe('https://api.resend.com/emails');
    expect(seen[0]!.init.headers.authorization).toBe('Bearer re_testkey123');
    expect(JSON.parse(seen[0]!.init.body)).toEqual({
      from: 'Barakah <no-reply@example.ng>',
      to: ['a@example.ng'],
      subject: 'Hello',
      text: 'A link',
      html: expect.stringMatching(/^<!doctype html>.*A link/s),
    });
    expect(seen[0]!.init.body).not.toContain('secret-token'); // the token is only ever inside the link text, never a separate field
  });
  it('lets a refusal reach the caller without leaking the recipient or the link', async () => {
    const sender = new ResendEmailSender('re_testkey123', 'x@example.ng', async () => ({
      ok: false,
      status: 422,
      json: async () => ({ message: 'invalid to a@example.ng' }),
    }));
    const err = (await sender.send(msg).catch((e: unknown) => e)) as Error;
    expect(err.message).toBe('Resend refused the message (HTTP 422)');
  });
});

describe('e-mail through ZeptoMail', () => {
  const msg = {
    to: 'a@example.ng',
    subject: 'Hello',
    text: 'A link',
    kind: 'notification' as const,
    token: 'secret-token',
  };
  const ok =
    (seen: Array<{ url: string; init: { headers: Record<string, string>; body: string } }>) =>
    async (url: string, init: { headers: Record<string, string>; body: string }) => (
      seen.push({ url, init }),
      { ok: true, status: 201, json: async () => ({ request_id: 'zm-1', message: 'OK' }) }
    );
  it('posts plain text to the HTTPS API with the Zoho token, and returns the request id', async () => {
    const seen: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> =
      [];
    const sender = new ZeptoMailEmailSender(
      'PHtE6r-testtoken',
      'Barakah Suite <no-reply@example.ng>',
      ok(seen),
    );
    expect(await sender.send(msg)).toEqual({ messageId: 'zm-1' });
    expect(seen[0]!.url).toBe('https://api.zeptomail.com/v1.1/email');
    expect(seen[0]!.init.headers.authorization).toBe('Zoho-enczapikey PHtE6r-testtoken');
    expect(JSON.parse(seen[0]!.init.body)).toEqual({
      from: { address: 'no-reply@example.ng', name: 'Barakah Suite' },
      to: [{ email_address: { address: 'a@example.ng' } }],
      subject: 'Hello',
      textbody: 'A link',
      htmlbody: expect.stringMatching(/^<!doctype html>.*A link/s),
    });
    expect(seen[0]!.init.body).not.toContain('secret-token'); // the token is only ever inside the link text
  });
  it('accepts the token pasted with its prefix, and posts to the data centre the account is in', async () => {
    const seen: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> =
      [];
    const sender = new ZeptoMailEmailSender(
      'Zoho-enczapikey PHtE6r-testtoken',
      'no-reply@example.ng',
      ok(seen),
      'https://api.zeptomail.eu/v1.1/email',
    );
    await sender.send(msg);
    expect(seen[0]!.url).toBe('https://api.zeptomail.eu/v1.1/email');
    expect(seen[0]!.init.headers.authorization).toBe('Zoho-enczapikey PHtE6r-testtoken');
    expect(JSON.parse(seen[0]!.init.body).from).toEqual({ address: 'no-reply@example.ng' });
  });
  it('lets a refusal reach the caller without leaking the recipient or the link', async () => {
    const sender = new ZeptoMailEmailSender('PHtE6r-testtoken', 'x@example.ng', async () => ({
      ok: false,
      status: 422,
      json: async () => ({ error: { message: 'invalid to a@example.ng' } }),
    }));
    const err = (await sender.send(msg).catch((e: unknown) => e)) as Error;
    expect(err.message).toBe('ZeptoMail refused the message (HTTP 422)');
  });
  it('reads a sender with or without a display name', () => {
    expect(parseSender('Barakah Suite <no-reply@example.ng>')).toEqual({
      address: 'no-reply@example.ng',
      name: 'Barakah Suite',
    });
    expect(parseSender('"Barakah, Suite" <no-reply@example.ng>')).toEqual({
      address: 'no-reply@example.ng',
      name: 'Barakah, Suite',
    });
    expect(parseSender('<no-reply@example.ng>')).toEqual({ address: 'no-reply@example.ng' });
    expect(parseSender('no-reply@example.ng')).toEqual({ address: 'no-reply@example.ng' });
  });
});

describe('the production environment check', () => {
  const prod = (over: Record<string, string>) =>
    testEnv({
      NODE_ENV: 'production',
      PAYMENT_PROVIDER: 'paystack',
      PAYSTACK_SECRET_KEY: 'sk_test_12345678',
      EMAIL_TRANSPORT: 'ses',
      EMAIL_FROM: 'Barakah <no-reply@example.ng>',
      WEBHOOK_ALLOW_PRIVATE_URLS: 'false',
      ...over,
    });
  it('accepts a complete production setup', () => {
    expect(loadEnv(prod({})).EMAIL_TRANSPORT).toBe('ses');
  });
  it('refuses e-mail that would be dropped, or that has no sender', () => {
    expect(() => loadEnv(prod({ EMAIL_TRANSPORT: 'log' }))).toThrow(/delivers nothing/);
    expect(() => loadEnv(prod({ EMAIL_FROM: '' }))).toThrow(/EMAIL_FROM/);
  });
  it('accepts Resend in production, but only with its key and a sender', () => {
    const r = { EMAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_testkey123' };
    expect(loadEnv(prod(r)).EMAIL_TRANSPORT).toBe('resend');
    expect(() => loadEnv(prod({ ...r, RESEND_API_KEY: '' }))).toThrow(/RESEND_API_KEY/);
    expect(() => loadEnv(prod({ ...r, EMAIL_FROM: '' }))).toThrow(/EMAIL_FROM/);
  });
  it('accepts ZeptoMail in production, but only with its token and a sender', () => {
    const z = { EMAIL_TRANSPORT: 'zeptomail', ZEPTOMAIL_API_KEY: 'PHtE6r-testtoken' };
    const ok = loadEnv(prod(z));
    expect(ok.EMAIL_TRANSPORT).toBe('zeptomail');
    expect(ok.ZEPTOMAIL_API_URL).toBe('https://api.zeptomail.com/v1.1/email');
    expect(() => loadEnv(prod({ ...z, ZEPTOMAIL_API_KEY: '' }))).toThrow(/ZEPTOMAIL_API_KEY/);
    expect(() => loadEnv(prod({ ...z, EMAIL_FROM: '' }))).toThrow(/EMAIL_FROM/);
    // a dashboard that leaves the optional address blank means "use the default"
    expect(loadEnv(prod({ ...z, ZEPTOMAIL_API_URL: '' })).ZEPTOMAIL_API_URL).toContain(
      'zeptomail.com',
    );
    expect(
      loadEnv(prod({ ...z, ZEPTOMAIL_API_URL: 'https://api.zeptomail.eu/v1.1/email' }))
        .ZEPTOMAIL_API_URL,
    ).toContain('.eu');
  });
  it('refuses webhooks to private networks in production [FEAT-05]', () => {
    expect(() => loadEnv(prod({ WEBHOOK_ALLOW_PRIVATE_URLS: 'true' }))).toThrow(/private networks/);
  });
  it('still lets development use the log', () => {
    expect(loadEnv(testEnv()).EMAIL_TRANSPORT).toBe('log');
  });
});

describe('preparing a managed database', () => {
  it('refuses a missing or short password before touching the database', async () => {
    const pw = Object.fromEntries(ROLES.map((r) => [r, 'x'.repeat(24)])) as Record<
      (typeof ROLES)[number],
      string
    >;
    await expect(
      bootstrap('postgres://nobody@127.0.0.1:1/none', { ...pw, barakah_app: 'short' }),
    ).rejects.toThrow(/barakah_app/);
  });
});
