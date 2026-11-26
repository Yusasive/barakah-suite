import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DOCUMENT_SETTINGS,
  effectiveDocumentSettings,
  isPayingState,
  storedDocumentSettings,
} from '../src/accounting/document-settings.js';

describe('invoice settings', () => {
  const chosen = {
    template: 'modern',
    terms: '  No refunds after 7 days. ',
    paymentDetails: 'GTBank 0123456789',
    showSignatures: false,
    showBranding: false,
    showQrCode: false,
  };

  it('a paying company prints with what it chose', () => {
    expect(effectiveDocumentSettings(chosen, true)).toEqual({
      ...chosen,
      terms: 'No refunds after 7 days.',
    });
  });

  it('a company that is not paying prints with the defaults, whatever was saved', () => {
    expect(effectiveDocumentSettings(chosen, false)).toEqual(DEFAULT_DOCUMENT_SETTINGS);
    expect(DEFAULT_DOCUMENT_SETTINGS.showBranding).toBe(true);
  });

  it('unknown or missing values fall back to the defaults', () => {
    expect(storedDocumentSettings({ template: 'neon', showBranding: 'no', terms: '' })).toEqual(
      DEFAULT_DOCUMENT_SETTINGS,
    );
    expect(storedDocumentSettings(null)).toEqual(DEFAULT_DOCUMENT_SETTINGS);
  });

  it('paying means a current subscription, or one in its grace period', () => {
    expect(isPayingState({ status: 'active' })).toBe(true);
    expect(isPayingState({ status: 'past_due' })).toBe(true);
    expect(isPayingState({ status: 'trialing' })).toBe(false);
    expect(isPayingState({ status: 'expired' })).toBe(false);
    expect(isPayingState(null)).toBe(false);
  });
});
