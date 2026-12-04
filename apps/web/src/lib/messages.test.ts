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
