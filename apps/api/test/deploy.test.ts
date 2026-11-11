import { describe, expect, it } from 'vitest';
import { SesEmailSender } from '../src/auth/email-sender.js';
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
          Body: { Text: { Data: 'Body', Charset: 'UTF-8' } },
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

describe('the production environment check', () => {
  const prod = (over: Record<string, string>) =>
    testEnv({
      NODE_ENV: 'production',
      PAYMENT_PROVIDER: 'paystack',
      PAYSTACK_SECRET_KEY: 'sk_test_12345678',
      EMAIL_TRANSPORT: 'ses',
      EMAIL_FROM: 'Barakah <no-reply@example.ng>',
      ...over,
    });
  it('accepts a complete production setup', () => {
    expect(loadEnv(prod({})).EMAIL_TRANSPORT).toBe('ses');
  });
  it('refuses e-mail that would be dropped, or that has no sender', () => {
    expect(() => loadEnv(prod({ EMAIL_TRANSPORT: 'log' }))).toThrow(/delivers nothing/);
    expect(() => loadEnv(prod({ EMAIL_FROM: '' }))).toThrow(/EMAIL_FROM/);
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
