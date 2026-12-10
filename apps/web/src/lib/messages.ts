import { createTranslator } from 'next-intl';
import { ApiError } from './api';
import en from '@/i18n/messages/en.json';

/** the 'errors' messages, in the page's language (see I18nBridge); English until the page sets it, and in tests */
export interface ErrorsT {
  (key: string, values?: Record<string, string | number>): string;
  has(key: string): boolean;
}
let t: ErrorsT = createTranslator({
  locale: 'en-NG',
  messages: en,
  namespace: 'errors',
}) as unknown as ErrorsT;
export function setErrorTranslator(next: ErrorsT) {
  t = next;
}

// the error codes that have our own wording; any other keeps the server's message
const SAY = new Set(
  Object.entries(en.errors)
    .filter(([, v]) => typeof v === 'string')
    .map(([k]) => k)
    .filter((k) => k !== 'offline' && k !== 'unknown'),
);
const GOOGLE_SAY = new Set(Object.keys(en.errors.google).filter((k) => k !== 'general'));
const PASSWORD_ISSUE = new Set(Object.keys(en.errors.password));

export const googleErrorMessage = (code: string): string =>
  t(GOOGLE_SAY.has(code) ? `google.${code}` : 'google.general');

export function messageFor(e: unknown): string {
  if (e instanceof ApiError) return SAY.has(e.code) ? t(e.code) : e.message;
  if (e instanceof TypeError) return t('offline');
  return t('unknown');
}

export const referenceFor = (e: unknown): string | undefined =>
  e instanceof ApiError && e.status >= 500 ? e.requestId : undefined;

export const passwordProblems = (e: unknown): string[] =>
  e instanceof ApiError && e.code === 'WEAK_PASSWORD'
    ? e.errors.map((x) => (PASSWORD_ISSUE.has(x.code) ? t(`password.${x.code}`) : x.message))
    : [];
