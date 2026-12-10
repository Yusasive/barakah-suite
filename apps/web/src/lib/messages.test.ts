import { describe, expect, it } from 'vitest';
import { googleErrorMessage } from './messages';

const GENERAL = googleErrorMessage('GOOGLE_FAILED');

describe('why a Google sign-in did not finish', () => {
  it.each([
    'GOOGLE_NO_COOKIE',
    'GOOGLE_EXPIRED',
    'GOOGLE_STATE',
    'GOOGLE_EXCHANGE',
    'GOOGLE_SESSION',
    'GOOGLE_CANCELLED',
    'GOOGLE_EMAIL_UNVERIFIED',
    'GOOGLE_MISMATCH',
    'GOOGLE_IN_USE',
    'ACCOUNT_DISABLED',
  ])('%s has its own explanation', (code) => {
    expect(googleErrorMessage(code)).not.toBe(GENERAL);
  });

  it('tells someone whose browser lost the sign-in what to do about it', () => {
    expect(googleErrorMessage('GOOGLE_NO_COOKIE')).toMatch(/Chrome or Safari/);
    expect(googleErrorMessage('GOOGLE_SESSION')).toMatch(/cookies/);
  });

  it('still has a general answer for anything unknown', () => {
    expect(googleErrorMessage('SOMETHING_NEW')).toBe(GENERAL);
    expect(GENERAL).toMatch(/try again/);
  });
});

describe('messages in the page language', () => {
  it('speak Hausa once the page hands over a Hausa translator, and English again after', async () => {
    const { createTranslator } = await import('next-intl');
    const { ApiError } = await import('./api');
    const { messageFor, setErrorTranslator } = await import('./messages');
    const en = (await import('@/i18n/messages/en.json')).default;
    const ha = (await import('@/i18n/messages/ha.json')).default;
    const forbidden = Object.assign(Object.create(ApiError.prototype), {
      code: 'FORBIDDEN',
      message: 'x',
    });
    const as = (locale: string, messages: object) =>
      createTranslator({ locale, messages, namespace: 'errors' } as never) as never;
    setErrorTranslator(as('ha-NG', ha));
    try {
      expect(messageFor(forbidden)).toBe('Ba ka da izinin yin wannan.');
      expect(googleErrorMessage('SOMETHING_NEW')).toBe(ha.errors.google.general);
      // a code we have no wording for keeps the server's own message
      expect(
        messageFor(
          Object.assign(Object.create(ApiError.prototype), {
            code: 'NEW',
            message: 'From the server',
          }),
        ),
      ).toBe('From the server');
    } finally {
      setErrorTranslator(as('en-NG', en));
    }
    expect(messageFor(forbidden)).toBe('You do not have permission to do that.');
  });
});
